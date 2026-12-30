import { mat4, vec3 } from "/node_modules/gl-matrix/esm/index.js";
import { delivery } from "./delivery.js";
import { scene } from "./config.js";
import { projectRoof } from "./reference.js";
import { exercises } from "./trace.js";

const now = () => performance.now();
const frames = async (n = 6) => {
    while (n-- > 0) await new Promise(resolve => requestAnimationFrame(resolve));
};

function makeLabel(id, index, choose) {
    const button = document.createElement("button");
    button.dataset.osm = id;
    button.type = "button";
    button.setAttribute("aria-label", "Show building details · OSM " + id);
    button.textContent = "i " + (index + 1);
    button.style.cssText = "position:fixed;top:0;left:0;z-index:500;border:1px solid white;" +
        "box-sizing:border-box;border-radius:8px;color:white;background:#234a70;font:600 12px system-ui;" +
        "width:calc(44px * var(--size));height:calc(32px * var(--size));cursor:pointer;padding:0";
    button.addEventListener("click", choose);
    document.body.append(button);
    return button;
}

// Production label path for the prototype. Project unique roof corners with
// the application's matrix library. The independent check uses all triangles.
function labelPosition(points, mvp, rect) {
    const pixels = points.map(p => vec3.transformMat4(vec3.create(), p, mvp));
    const mid = axis => {
        const values = pixels.map(p => p[axis]);
        return (Math.min(...values) + Math.max(...values)) * .5;
    };
    const x = mid(0), y = mid(1);
    return { x: rect.left + (1 + x) * rect.width * .5, y: rect.top + (1 - y) * rect.height * .5,
        visible: Math.abs(x) <= 1 && Math.abs(y) <= 1 && mid(2) >= 0 && mid(2) <= 1 };
}

export function createAudit({ adapter, device, canvas, setSelection, resize, stats, matrix, graphics, buildingContextByGpuId }) {
    if (location.hostname !== "127.0.0.1" || !window.frameElement) throw Error("Local audit fixture required");
    let pass, strategy, active, queued, pose, view, overlay, latest, previousStart, renderStart;
    let version = 0, painted = 0, stopped = false, dropped = 0;
    const roofs = new Map(), buttons = new Map(), events = [], errors = [], pending = [];
    const cover = document.createElement("div");
    cover.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:#444;pointer-events:auto";
    cover.hidden = true;
    const log = (kind, v, details = {}, t = now()) => {
        if (events.length >= 8192) { dropped++; return; }
        events.push({ kind, version: v, pass, t, ...details });
    };
    const invalidate = reason => { stopped = true; overlay?.reset(reason); errors.push(reason); };
    device.addEventListener("uncapturederror", e => invalidate(e.error.message));
    device.lost.then(() => invalidate("device-lost"));
    document.addEventListener("visibilitychange", () => { if (document.hidden) invalidate("hidden"); });
    let dom = null;
    function paint(frame, separate = true) {
        if (frame.version < painted || dom?.version !== frame.version || stopped) return;
        const start = now();
        for (const { target, shade } of frame.items) {
            const button = buttons.get(target);
            button.style.backgroundColor = shade;
            button.style.boxShadow = button.getAttribute("aria-pressed") === "true"
                ? "0 0 0 3px #ffba52" : "0 2px 5px #15263744";
        }
        painted = frame.version;
        if (separate) log("decoration", frame.version, { paintMs: now() - start });
    }
    function controls(frame, full) {
        if (stopped || frame.version <= (dom?.version ?? -1)) return;
        const start = now();
        for (const item of frame.items) {
            const b = buttons.get(item.target);
            b.style.transform = "translate(" + item.x + "px," + item.y + "px) translate(-50%,-50%)";
            b.hidden = !item.visible;
            b.style.pointerEvents = item.visible ? "auto" : "none";
            b.tabIndex = item.visible ? 0 : -1;
            b.setAttribute("aria-hidden", String(!item.visible));
            b.setAttribute("aria-pressed", String(item.target === window.selectedBuilding?.osmId));
        }
        dom = frame;
        if (full) paint(frame, false);
        const end = now();
        log("html", frame.version, { writeMs: end - start, writes: frame.items.length,
            enqueueToWriteMs: end - frame.enqueue, submitToWriteMs: end - frame.submitAt }, end);
    }
    const sample = () => ({
        version, domVersion: dom?.version ?? null, decorationVersion: painted,
        versionGap: dom ? version - dom.version : null,
        stateLagMs: dom ? latest.submitAt - dom.submitAt : null,
    });
    const targets = () => scene.targets.map((target, slot) => ({
        slot, target, ...projectRoof(roofs.get(target).vertices, matrix, canvas.getBoundingClientRect()),
    }));
    const settled = () => !active && !queued && overlay.idle() && version === dom?.version && painted === version;
    function step(command, measured = false) {
        if (queued || active || stopped) throw Error("Invalid step");
        return new Promise(resolve => {
            queued = { command, measured, resolve, enqueue: now() };
        });
    }
    function pump() {
        if (!queued || stopped) return;
        active = queued;
        queued = null;
        active.pumpStart = now();
        pose = active.command;
        if (innerWidth !== pose.width || innerHeight !== pose.height) {
            const frame = window.frameElement;
            frame.style.width = pose.width + "px";
            frame.style.height = pose.height + "px";
            // Force the parent layout before resizing the real map's swap chain.
            frame.getBoundingClientRect();
            resize();
            view = canvas.getBoundingClientRect();
        }
    }
    function camera() {
        if (!pose) return null;
        const yaw = pose.angle * Math.PI / 180, distance = pose.zoom;
        const pitch = -1.15, fov = Math.PI / 6, back = distance * Math.cos(pitch);
        const x = pose.pan * (2 * scene.distance * Math.tan(fov / 2)) / view.height;
        return { pitch, fov, up: [0,0,1], target: [x,0,0],
            eye: [x + Math.sin(yaw)*back, -Math.cos(yaw)*back, -Math.sin(pitch)*distance] };
    }

    let query, resolveBuffer, readback, busy = false;
    function timestamps() {
        if (!active || !query || busy || !pose.i || pose.i % 12) return;
        busy = active.timestamp = true;
        return { querySet: query, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 };
    }
    function resolve(encoder) {
        if (!active?.timestamp) return;
        encoder.resolveQuerySet(query, 0, 2, resolveBuffer, 0);
        encoder.copyBufferToBuffer(resolveBuffer, 0, readback, 0, 16);
    }
    function submitted() {
        if (!active) return;
        const submitAt = now(), v = ++version;
        const { enqueue, pumpStart, measured, timestamp } = active;
        const intervalMs = previousStart == null ? null : pumpStart - previousStart;
        previousStart = pumpStart;
        log("submit", v, { pumpStart, intervalMs, cpuMs: submitAt - renderStart, measured }, submitAt);
        if (pass === "timing") pending.push(device.queue.onSubmittedWorkDone().then(() =>
            log("queueDoneObserved", v, { measured })));
        if (timestamp) pending.push(readback.mapAsync(GPUMapMode.READ).then(() => {
            const [a,b] = new BigUint64Array(readback.getMappedRange());
            readback.unmap();
            log("gpu", v, { measured, gpuMs: b >= a && a > 0n ? Number(b-a) / 1e6 : null });
        }).catch(err => errors.push(err.message)).finally(() => { busy = false; }));
        const start = now();
        const mvp = mat4.multiply(mat4.create(), matrix.projection, matrix.view);
        mat4.multiply(mvp, mvp, matrix.world);
        const items = scene.targets.map(target => {
            const p = labelPosition(roofs.get(target).corners, mvp, view);
            return { target, ...p, shade: "hsl(211 52% " + Math.round(32 + 12*p.x/pose.width) + "%)" };
        });
        log("scene", v, { projectionMs: now() - start, measured });
        latest = { version: v, layout: "desktop", items, submitAt, enqueue };
        overlay.push(latest);
        const publishedAt = now();
        log("published", v, { measured }, publishedAt);
        const done = active.resolve;
        active = null;
        done({ ...pose, ...sample(), measured, enqueue, pumpStart, submitAt, publishedAt, intervalMs,
            renderCpuMs: submitAt - renderStart, viewport: [innerWidth,innerHeight], texture: [canvas.width,canvas.height] });
    }
    const info = adapter.info;
    const deviceInfo = { gpu: { vendor: info?.vendor, architecture: info?.architecture, description: info?.description,
        fallback: info?.isFallbackAdapter ?? null, timestampQuery: device.features.has("timestamp-query") },
        userAgent: navigator.userAgent, graphics, timeOrigin: performance.timeOrigin };
    const api = exercises({ buttons, cover, sample, targets, step, frames, settled, log });
    window.__gisAudit = {
        ...api,
        async prepare(config) {
            if (pass || stopped) throw Error("Use a fresh document for each pass");
            ({ pass, strategy } = config);
            await document.fonts.ready;
            await frames();
            if (pass === "timing" && deviceInfo.gpu.timestampQuery) {
                query = device.createQuerySet({ type: "timestamp", count: 2 });
                resolveBuffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC });
                readback = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
            }
            overlay = delivery(strategy, controls, paint, { skip: (f, reason) => log("skipped", f.version, {reason}) });
            view = canvas.getBoundingClientRect();
            document.body.append(cover);
            for (const [index, target] of scene.targets.entries()) {
                const model = roofs.get(target);
                if (!model) throw Error("Missing Seattle target " + target);
                const button = makeLabel(target, index, () => {
                    setSelection(model.gpuId);
                    for (const [id, b] of buttons) b.setAttribute("aria-pressed", String(id === target));
                    api.activated(String(window.selectedBuilding.osmId), now());
                });
                buttons.set(target, button);
            }
            api.configure(1, false);
            const geometry = Array.from(buildingContextByGpuId.values(), b => [b.osmId, b.heightMeters]).sort();
            const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(geometry)));
            const sceneHash = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2,"0")).join("");
            log("device", 0, deviceInfo);
            return { ...config, device: deviceInfo, sceneHash, buildings: stats.processed, dpr: devicePixelRatio,
                viewport: [innerWidth, innerHeight], canvas: view.toJSON(), texture: [canvas.width, canvas.height],
                roofs: scene.targets.map(target => ({target, corners: roofs.get(target).corners})) };
        },
        async finish() {
            await frames();
            await Promise.all(pending);
            return { events, errors, dropped, recovered: settled() && !stopped };
        },
    };
    return { pump, camera, timestamps, resolve, submitted, active: () => !!active,
        beginRender() { renderStart = now(); },
        capture(target, gpuId, vertices) {
            if (!scene.targets.includes(target)) return;
            if (roofs.has(target)) throw Error("Pilot expects a single-part target");
            const unique = new Map();
            for (let i = 0; i < vertices.length; i += 6) {
                if (vertices[i+5] !== 1) continue;
                const xyz = Array.from(vertices.subarray(i, i+3));
                unique.set(xyz.join(","), xyz);
            }
            roofs.set(target, { gpuId, vertices, corners: [...unique.values()] });
        },
    };
}
