import { mat4, vec3 } from "../../node_modules/gl-matrix/esm/index.js";
import { createMysteryRenderer } from "./renderer.js";
import { streamOptions } from "../stream-options.js";
import { startLog } from "../stream-log.js";
import { cityById } from "../cities.js";

const zoomMin = 8;
const zoomMax = 1420;
// The default view follows an open corridor at the edge of the Pike/Pine block.
const initialView = { x: -29, y: -5, zoom: 150, yaw: -0.015, tilt: 0 };
const clamp = (n, min, max) => Math.max(min, Math.min(n, max));
const smooth = v => v * v * (3 - 2 * v);
const mib = bytes => (bytes / 1048576).toFixed(1) + " MiB";

function buildingSocketUrl() {
    const { hostname, host, pathname, protocol } = location;
    if (hostname === "127.0.0.1" || hostname === "localhost") return "ws://127.0.0.1:8080";
    const prefix = pathname.startsWith("/3D-map/") ? "/3D-map" : "";
    return `${protocol === "https:" ? "wss:" : "ws:"}//${host}${prefix}/ws`;
}

export async function startMysteryMap({ settings, cityId = "seattle", dataset = null } = {}) {
    const city = cityById(cityId);
    const options = streamOptions(new URLSearchParams(location.search));
    let trace;
    let finalFrame = false;
    const canvas = document.getElementById("building");
    const map = document.getElementById("map");
    const status = document.getElementById("mapStatus");
    const statusText = document.getElementById("mapStatusText");
    const retry = document.getElementById("retryMap");
    const card = document.getElementById("buildingCard");
    const perf = document.getElementById("mapPerformanceContext");
    const stats = Object.fromEntries(Array.from(document.querySelectorAll("#log [data-stat]"),
        cell => [cell.dataset.stat, cell]));
    const gpuStats = Array.from(document.querySelectorAll("#log [data-gpu-stat]"));
    const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    map.classList.add("map-simple-shadows");
    canvas.tabIndex = 0;
    const streetView = document.createElement("button");
    streetView.type = "button";
    streetView.setAttribute("aria-label", "Street view");
    streetView.title = "Street view";
    streetView.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="4.5" r="1.6"/><path d="m7.5 22 3-8-1.2-3.8L6 14m9.8 8-3.1-6.2 1-5.5 2.4 3.2H19m-9.7-3.3 1.3-1.8h2.3l.8 1.9"/></svg>';
    document.getElementById("resetBtn").before(streetView);
    retry.onclick = () => location.reload();

    function setStatus(state, text) {
        status.dataset.state = state;
        statusText.textContent = text;
        status.hidden = state === "ready";
        retry.hidden = state !== "failed";
    }
    setStatus("loading", "Starting Mystery…");
    stats.quality.textContent = "Mystery";
    const renderer = await createMysteryRenderer(canvas);
    let effects = settings?.preferences.mysteryEffects;
    let reportedGpuTimings;
    let reportedActiveEffects;

    function reportGpuTimings() {
        const readings = renderer.gpuTimings;
        const active = renderer.activeEffects;
        if (readings === reportedGpuTimings && active === reportedActiveEffects) return;
        reportedGpuTimings = readings;
        reportedActiveEffects = active;
        for (const element of gpuStats) {
            const name = element.dataset.gpuStat;
            const value = readings?.[name];
            let label = Number.isFinite(value) ? `${value.toFixed(2)} ms` : "–";
            if (readings && value === undefined && (name === "shadows" || name === "probes")) label = "Cached";
            if (active[name] === false) label = effects?.[name] === false ? "Off" : "Paused";
            else if (name === "total" && !renderer.supportsGpuTimings) label = "Unavailable";
            if (label !== element.textContent) element.textContent = label;
        }
    }
    const worker = new Worker(new URL("./stream-worker.js?v=4", import.meta.url), { type: "module" });
    const events = new AbortController();
    const on = (target, type, callback, options) =>
        target.addEventListener(type, callback, { ...options, signal: events.signal });
    const view = { ...initialView, goalZoom: initialView.zoom };
    const matrix = {
        eye: vec3.create(), target: vec3.create(), projection: mat4.create(), view: mat4.create(),
        viewProjection: mat4.create(), inverseViewProjection: mat4.create(),
    };
    const chunkList = [];
    let pieces = [];
    let reflectors = null;
    let reflectionOrigin = null;
    let generation = 0;
    let meshGeneration = 0;
    let detailRevision = 0;
    let pickRevision = 0;
    let shadowRevision = 0;
    let complete = false;
    let hasBuildings = false;
    let needsFrame = true;
    let framePending = false;
    let stopped = false;
    let orbit = false;
    let selectedId = 0;
    let quality = 2;
    let lastDraw = 0;
    let lastUpdate = 0;
    let lastMotion = 0;
    let sampleUntil = 0;
    let received = 0;
    let processed = 0;
    let payloadBytes = 0;
    let regionX = NaN;
    let regionY = NaN;
    let detailX = NaN;
    let detailY = NaN;
    let detailNearProps = false;
    let detailTimer;
    let regionTimer;
    let frames = [];
    let queueTimes = [];
    let sampleStart = performance.now();
    let slowerSamples = 0;
    let fasterSamples = 0;
    let lastQualityChange = 0;
    let animation;
    let cloudTime = 0;
    let streamFailed = false;
    let reportedAttachmentBytes;

    window.currentMapBbox = null;
    window.selectedBuilding = null;
    window.setOrbitMode = enabled => { orbit = enabled; needsFrame = true; };
    window.toggleOrbitMode = () => window.setOrbitMode(!orbit);
    window.setOrbitMode(document.getElementById("chat")?.classList.contains("open"));

    function reportResources() {
        const meshes = [...chunkList, ...pieces, ...(reflectors ? [reflectors] : [])];
        stats.received.textContent = received.toLocaleString();
        stats.processed.textContent = processed.toLocaleString();
        stats.pending.textContent = complete ? "0" : "…";
        stats.vertex.textContent = mib(meshes.reduce((sum, mesh) => sum + mesh.vertexBytes, 0));
        stats.index.textContent = mib(meshes.reduce((sum, mesh) => sum + mesh.indexBytes, 0));
        perf.hidden = false;
        reportedAttachmentBytes = renderer.attachmentBytes;
        perf.textContent = `${["Compact", "Balanced", "High"][quality]} · ${mib(reportedAttachmentBytes)} render targets` +
            (payloadBytes ? ` · ${mib(payloadBytes)} building stream` : "") +
            (renderer.skyTextureBytes ? ` · ${mib(renderer.skyTextureBytes)} sky texture` : "");
    }

    function setSelected(building) {
        window.selectedBuilding = building;
        selectedId = building?.gpuId ?? 0;
        card.hidden = !building;
        document.getElementById("buildingLabel").textContent =
            building?.osmId != null ? `Building · OSM ${building.osmId}` : "Selected building";
        document.getElementById("buildingDetails").textContent = building
            ? `${Math.round(building.heightMeters)} m rendered height · Imagined exterior` : "";
        window.dispatchEvent(new CustomEvent("building-selection", { detail: building }));
        needsFrame = true;
    }

    function replacePieces(next, environmentMesh = null, origin = null) {
        for (const mesh of pieces) mesh.destroy();
        reflectors?.destroy();
        pieces = next.filter(Boolean);
        reflectors = environmentMesh;
        reflectionOrigin = origin;
        shadowRevision++;
        needsFrame = true;
    }

    function requestRegion() {
        generation++;
        complete = false;
        payloadBytes = 0;
        streamFailed = false;
        pickRevision++;
        setSelected(null);
        regionX = Math.round(view.x / 480) * 480;
        regionY = Math.round(view.y / 480) * 480;
        detailX = detailY = NaN;
        if (!hasBuildings) setStatus("loading", `Loading ${city.name.split(",")[0]} buildings…`);
        const query = { ...options.request };
        if (query.trace) query.requestId = crypto.randomUUID();
        trace = null;
        finalFrame = false;
        worker.postMessage({ type: "start", city: cityId, dataset, generation, x: regionX, y: regionY,
            url: buildingSocketUrl(), options: query });
    }

    function scheduleDetails(delay = 140) {
        clearTimeout(detailTimer);
        detailTimer = undefined;
        if (!complete || view.zoom > 510) return;
        detailTimer = setTimeout(() => {
            detailTimer = undefined;
            if (view.zoom > 510 || stopped) return;
            const x = Math.round(view.x / 36) * 36;
            const y = Math.round(view.y / 36) * 36;
            const nearProps = quality > 0 && view.zoom < 100;
            if (x === detailX && y === detailY && nearProps === detailNearProps) return;
            detailX = x;
            detailY = y;
            detailNearProps = nearProps;
            worker.postMessage({ type: "details", generation, revision: ++detailRevision, x, y, nearProps });
        }, delay);
    }

    worker.onmessage = ({ data }) => {
        if (stopped || data.generation !== generation) return;
        try {
            switch (data.type) {
                case "region":
                    window.currentMapBbox = data.bbox;
                    trace = startLog(options, data.query, "mystery", canvas);
                    break;
                case "mesh": {
                    // Drop the previous region before allocating its replacement.
                    if (meshGeneration !== generation) {
                        for (const mesh of chunkList.splice(0)) mesh.destroy();
                        replacePieces([]);
                        meshGeneration = generation;
                    }
                    const before = performance.now();
                    const mesh = renderer.mesh(data.vertices, data.indices);
                    if (trace) trace.log.uploadMs += performance.now() - before;
                    if (mesh) chunkList.push(Object.assign(mesh, { bounds: data.bounds, ids: data.ids }));
                    received = data.received;
                    processed = data.count;
                    shadowRevision++;
                    needsFrame = true;
                    break;
                }
                case "complete":
                    complete = true;
                    if (trace) Object.assign(trace.log, data.metrics);
                    sampleUntil = performance.now() + 1400;
                    received = data.received;
                    processed = data.count;
                    payloadBytes = data.payloadBytes;
                    if (meshGeneration !== generation) {
                        for (const mesh of chunkList.splice(0)) mesh.destroy();
                        replacePieces([]);
                        meshGeneration = generation;
                        if (!hasBuildings) setStatus("failed", "No buildings were found in this area.");
                        else setStatus("ready", "");
                    }
                    scheduleDetails(0);
                    needsFrame = true;
                    break;
                case "details": {
                    if (data.revision !== detailRevision || view.zoom > 510) break;
                    const props = renderer.mesh(data.props.vertices, data.props.indices);
                    let streets;
                    let environmentMesh;
                    try {
                        streets = renderer.mesh(data.streets.vertices, data.streets.indices);
                        if (data.origin) environmentMesh = renderer.mesh(data.reflectors.vertices, data.reflectors.indices);
                    } catch (error) {
                        props?.destroy();
                        streets?.destroy();
                        throw error;
                    }
                    replacePieces([props, streets], environmentMesh, data.origin);
                    break;
                }
                case "pick":
                    if (data.revision === pickRevision) setSelected(data.building);
                    break;
                case "streamError":
                    streamFailed = true;
                    setStatus("failed", "Mystery could not load the building data. Retry or switch to Auto.");
                    break;
            }
            reportResources();
        } catch (error) {
            fail(error);
        }
    };

    function fail(error) {
        if (stopped) return;
        console.error("Mystery map:", error);
        stop();
        setStatus("failed", "Mystery stopped rendering. Retry or switch to Auto in Graphics settings.");
    }
    function stop() {
        if (stopped) return;
        stopped = true;
        events.abort();
        clearTimeout(regionTimer);
        clearTimeout(detailTimer);
        cancelAnimationFrame(animation);
        observer.disconnect();
        worker.terminate();
        renderer.destroy();
    }

    worker.onerror = fail;
    renderer.lost.then(info => {
        if (!stopped) fail(new Error(info.message || "WebGPU device lost."));
    });
    on(window, "pagehide", event => { if (!event.persisted) stop(); });

    function applyCamera() {
        const { x, y, zoom, yaw, tilt } = view;
        const transition = smooth(clamp((zoom - 14) / 165, 0, 1));
        const pitch = clamp(-0.043 + transition + tilt, -0.32, 1.38);
        const horizontal = zoom * Math.cos(pitch);
        const vertical = Math.max(1.75, 1.55 + zoom * Math.max(0, Math.sin(pitch)));
        vec3.set(matrix.eye, x + Math.sin(yaw) * horizontal, y - Math.cos(yaw) * horizontal, vertical);
        vec3.set(matrix.target, x, y, vertical - horizontal * Math.tan(pitch));
        mat4.lookAt(matrix.view, matrix.eye, matrix.target, [0, 0, 1]);
        mat4.perspectiveZO(matrix.projection, 0.81, canvas.width / canvas.height, 0.32, 4500);
        mat4.multiply(matrix.viewProjection, matrix.projection, matrix.view);
        mat4.invert(matrix.inverseViewProjection, matrix.viewProjection);
        matrix.zoom = zoom;
        window.zoom = zoom;
        window.currentCameraDistanceMeters = zoom;
    }

    function setZoom(factor) {
        view.goalZoom = clamp(view.goalZoom * factor, zoomMin, zoomMax);
        needsFrame = true;
        lastMotion = performance.now();
    }
    on(document.getElementById("zoomIn"), "click", () => setZoom(0.66));
    on(document.getElementById("zoomOut"), "click", () => setZoom(1.52));
    on(streetView, "click", () => {
        view.tilt = 0;
        setZoom(18 / view.goalZoom);
    });
    on(document.getElementById("resetBtn"), "click", () => {
        Object.assign(view, initialView, { goalZoom: initialView.zoom });
        setSelected(null);
        needsFrame = true;
    });
    on(document.getElementById("clearBuilding"), "click", () => { pickRevision++; setSelected(null); });
    on(canvas, "wheel", event => {
        event.preventDefault();
        const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
        setZoom(Math.exp(clamp(event.deltaY * multiplier, -240, 240) * 0.0025));
    }, { passive: false });
    on(canvas, "contextmenu", event => event.preventDefault());

    const pointers = new Map();
    let multiTouch = false;
    function point(event) {
        return { x: event.clientX, y: event.clientY, button: event.button,
            startX: event.clientX, startY: event.clientY };
    }
    on(canvas, "pointerdown", event => {
        if (event.button > 2) return;
        if (!pointers.size) multiTouch = false;
        pointers.set(event.pointerId, point(event));
        if (pointers.size > 1) multiTouch = true;
        canvas.setPointerCapture(event.pointerId);
    });
    function pan(dx, dy) {
        const scale = Math.max(0.040, view.zoom * 0.85 / Math.max(180, canvas.clientHeight));
        view.x = clamp(view.x - (dx * Math.cos(view.yaw) - dy * Math.sin(view.yaw)) * scale, -15_000, 15_000);
        view.y = clamp(view.y + (dx * Math.sin(view.yaw) + dy * Math.cos(view.yaw)) * scale, -15_000, 15_000);
    }
    on(canvas, "pointermove", event => {
        const p = pointers.get(event.pointerId);
        if (!p) return;
        const dx = event.clientX - p.x;
        const dy = event.clientY - p.y;
        if (pointers.size === 2) {
            const other = [...pointers.values()].find(value => value !== p);
            const from = Math.hypot(p.x - other.x, p.y - other.y);
            const to = Math.hypot(event.clientX - other.x, event.clientY - other.y);
            if (from > 6 && to > 6) setZoom(from / to);
        } else if (p.button === 2 || event.shiftKey) {
            view.yaw -= dx * 0.006;
            view.tilt = clamp(view.tilt + dy * 0.004, -0.70, 0.58);
        } else {
            pan(dx, dy);
        }
        p.x = event.clientX;
        p.y = event.clientY;
        lastMotion = performance.now();
        needsFrame = true;
    });
    on(canvas, "pointerup", event => {
        const p = pointers.get(event.pointerId);
        pointers.delete(event.pointerId);
        if (!p || p.button !== 0 || multiTouch || meshGeneration !== generation ||
            Math.hypot(event.clientX - p.startX, event.clientY - p.startY) > 5) return;
        const rect = canvas.getBoundingClientRect();
        const clip = [2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height, 1];
        const ray = vec3.transformMat4(vec3.create(), clip, matrix.inverseViewProjection);
        vec3.normalize(ray, vec3.subtract(ray, ray, matrix.eye));
        worker.postMessage({ type: "pick", generation, revision: ++pickRevision, eye: matrix.eye, ray });
    });
    on(canvas, "lostpointercapture", event => pointers.delete(event.pointerId));
    on(canvas, "keydown", event => {
        const directions = { ArrowLeft: [26, 0], ArrowRight: [-26, 0], ArrowUp: [0, 26], ArrowDown: [0, -26] };
        if (directions[event.key]) pan(...directions[event.key]);
        else if (event.key === "+" || event.key === "=") setZoom(0.74);
        else if (event.key === "-") setZoom(1.35);
        else return;
        event.preventDefault();
        lastMotion = performance.now();
        needsFrame = true;
    });
    const observer = new ResizeObserver(() => { needsFrame = true; });
    observer.observe(canvas);

    function sample(now, interval, active) {
        if (active && interval < 500) frames.push(interval);
        if (now - sampleStart < 1000) return;
        if (frames.length >= 8) {
            frames.sort((a, b) => a - b);
            const median = frames[Math.floor(frames.length / 2)];
            const mean = frames.reduce((total, frame) => total + frame, 0) / frames.length;
            stats.fps.textContent = String(Math.round(1000 / mean));
            stats.time.textContent = median.toFixed(1) + " ms";
            if (now - lastQualityChange > 3500) {
                queueTimes.sort((a, b) => a - b);
                const queueTail = queueTimes[Math.floor(queueTimes.length * 0.8)];
                slowerSamples = mean > 40 ? slowerSamples + 1 : 0;
                fasterSamples = mean < 38 && queueTail < 22 ? fasterSamples + 1 : 0;
                const next = slowerSamples >= 2 ? Math.max(0, quality - 1) : fasterSamples >= 4 ? Math.min(2, quality + 1) : quality;
                if (next !== quality) {
                    quality = next;
                    slowerSamples = fasterSamples = 0;
                    lastQualityChange = now;
                    needsFrame = true;
                    reportResources();
                }
            }
        }
        frames = [];
        queueTimes = [];
        sampleStart = now;
    }

    function draw(now) {
        if (stopped) return;
        animation = requestAnimationFrame(draw);
        try {
            if (document.hidden) return;
            const nextEffects = settings?.preferences.mysteryEffects;
            if (nextEffects !== effects) {
                effects = nextEffects;
                needsFrame = true;
            }
            reportGpuTimings();
            const elapsed = Math.min(55, now - (lastUpdate || now));
            lastUpdate = now;
            cloudTime += elapsed * 0.001;
            const moving = Math.abs(view.zoom - view.goalZoom) > 0.02;
            const orbiting = orbit && !reducedMotion.matches;
            if (moving) {
                view.zoom = reducedMotion.matches ? view.goalZoom
                    : view.zoom + (view.goalZoom - view.zoom) * (1 - Math.exp(-elapsed / 65));
                needsFrame = true;
                lastMotion = now;
            } else if (view.zoom !== view.goalZoom) {
                view.zoom = view.goalZoom;
                needsFrame = true;
            }
            if (orbiting) {
                view.yaw += elapsed * 0.00018;
                needsFrame = true;
            }
            if (!streamFailed && !regionTimer && Math.hypot(view.x - regionX, view.y - regionY) > 490) {
                regionTimer = setTimeout(() => { regionTimer = undefined; requestRegion(); }, 160);
            }
            if (view.zoom > 540 && pieces.length) {
                detailX = detailY = NaN;
                replacePieces([]);
            }
            const detailMoved = !Number.isFinite(detailX) || Math.hypot(view.x - detailX, view.y - detailY) > 43;
            const propDetailChanged = detailNearProps !== (quality > 0 && view.zoom < 100);
            if (complete && view.zoom <= 510 && (detailMoved || propDetailChanged) &&
                now - lastMotion > 145 && !detailTimer) scheduleDetails(0);
            const clouds = renderer.skyAnimating && !reducedMotion.matches && view.zoom < 175 &&
                -0.043 + smooth(clamp((view.zoom - 14) / 165, 0, 1)) + view.tilt < 0.42;
            const sampling = now < sampleUntil;
            const animationDue = (clouds || sampling || renderer.environmentPending || renderer.temporalPending) && now - lastDraw >= 33;
            if (framePending || (!needsFrame && !animationDue) || !renderer.resize(quality)) return;
            const interval = now - lastDraw;
            lastDraw = now;
            const active = hasBuildings && complete && (clouds || sampling || moving || orbiting || now - lastMotion < 200);
            sample(now, interval, active);
            needsFrame = false;
            applyCamera();
            window.updateDashboardFromZoom?.(view.zoom);
            framePending = true;
            const submitAt = performance.now();
            const frameLog = trace;
            const frameCount = processed;
            const done = complete;
            const submitted = trace && done ? [] : null;
            renderer.render({
                camera: matrix, buildings: chunkList, pieces, reflectors, reflectionOrigin, quality, revision: shadowRevision, submitted,
                now: reducedMotion.matches ? 0 : cloudTime, selectedId, effects,
            }).then(() => {
                framePending = false;
                if (frameLog && trace === frameLog && !finalFrame && frameCount) {
                    finalFrame = done;
                    if (done) {
                        trace.log.submittedIds = submitted;
                        trace.log.screen = [canvas.width, canvas.height];
                        trace.log.quality = quality;
                    }
                    trace.frame(frameCount, done, renderer.gpuTimings, {
                        renderTargets: renderer.attachmentBytes,
                        meshBytes: chunkList.reduce((n, mesh) => n + mesh.vertexBytes + mesh.indexBytes, 0),
                    });
                }
                if (reportedAttachmentBytes !== renderer.attachmentBytes) reportResources();
                if (active && interval < 500) queueTimes.push(performance.now() - submitAt);
                if (!hasBuildings && chunkList.length) {
                    hasBuildings = true;
                    if (!streamFailed) setStatus("ready", "");
                    window.__firstBuildingRendered = true;
                    window.__firstBuildingRenderZoom = view.zoom;
                    window.dispatchEvent(new CustomEvent("map:first-building-rendered", {
                        detail: { zoom: view.zoom, processedBuildings: processed },
                    }));
                    reportResources();
                }
            }, fail);
        } catch (error) {
            fail(error);
        }
    }
    reportResources();
    requestRegion();
    animation = requestAnimationFrame(draw);
}
