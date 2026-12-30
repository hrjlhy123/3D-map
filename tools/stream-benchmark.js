import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { cities } from "../function/cities.js";

const mode = process.argv[2] ?? "smoke";
if (!["smoke", "full", "open", "open-smoke", "matched", "mystery", "indexes", "compat", "overview"].includes(mode)) {
    throw new Error("Unknown benchmark");
}
const out = mode === "overview" ? path.resolve("data_hex_tiles/overview-preview") : path.resolve("research", mode);
fs.mkdirSync(out, { recursive: true });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
process.env.PORT = "0";
const { server: socket, wss } = await import("../function/tessellate_geojson.js");
const wsPort = socket.address().port;
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
    ".wgsl": "text/plain", ".avif": "image/avif", ".png": "image/png", ".jpg": "image/jpeg",
    ".svg": "image/svg+xml", ".mp4": "video/mp4", ".gz": "application/gzip" };
const server = http.createServer((req, res) => {
    const asset = new URL(req.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
    if (asset.includes("..") || asset.includes("\\") ||
        (!["index.html", "chat.html", "tools/compare-renderers.js"].includes(asset) &&
            !/^(css|function|shader|img|vid|node_modules\/(chart\.js|gl-matrix|earcut|dompurify|marked|\.cache\/package\/build))\//.test(asset))) {
        return res.writeHead(404).end();
    }
    const type = mime[path.extname(asset)];
    if (!type || !fs.existsSync(asset)) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" });
    if (asset.endsWith("/map.js")) {
        return res.end(fs.readFileSync(asset, "utf8").replace("ws://127.0.0.1:8080", "ws://127.0.0.1:" + wsPort));
    }
    fs.createReadStream(asset).pipe(res);
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
const address = "http://127.0.0.1:" + server.address().port + "/";
const profile = fs.mkdtempSync(path.resolve("node_modules/.cache/stream-chrome-"));
const browser = spawn(process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", [
    "--headless=new", "--disable-background-networking", "--no-first-run", "--enable-unsafe-webgpu",
    "--use-angle=d3d11", "--disable-gpu-sandbox", "--no-sandbox", "--enable-dawn-features=allow_unsafe_apis", "--ignore-gpu-blocklist", "--enable-webgpu-developer-features",
    "--remote-debugging-port=0", "--window-size=1620,1000", "--user-data-dir=" + profile, "about:blank",
], { windowsHide: true, stdio: "ignore" });
browser.on("error", console.error);
let connection;
const tasks = [];
for (const [cityNumber, city] of Object.keys(cities).entries()) {
    if (mode === "overview") {
        if (process.argv.length < 4 || process.argv.slice(3).includes(city)) tasks.push({ city, overview: true });
        continue;
    }
    if (mode === "compat") {
        if (city === "seattle") tasks.push({ city, legacy: true }, { city, legacy: true, renderer: "mystery" });
        continue;
    }
    if (mode === "indexes") {
        if (city === "detroit") {
            for (const index of ["center", "overlap", "envelope", "grid", "grid-envelope", "strtree"]) {
                tasks.push({ city, index, res: 8, exact: 1 });
            }
        }
        continue;
    }
    if (mode === "smoke" && city !== "detroit") continue;
    if (mode === "open-smoke" && city !== "detroit") continue;
    if (mode === "mystery" || mode === "smoke" || mode === "full") tasks.push({ city, renderer: "mystery" });
    if (mode === "mystery") continue;
    if (mode === "open" || mode === "open-smoke") {
        tasks.push({ city, compare: "three" });
        continue;
    }
    const levels = [64, 128, 256, 512, 1024, 2048];
    for (let i = 0; i < (mode === "smoke" ? 1 : levels.length); i++) {
        const batch = mode === "smoke" ? 128 : levels[(i + cityNumber) % levels.length];
        const uploads = ["scatter", "append", "rewrite"];
        for (let j = 0; j < uploads.length; j++) tasks.push({ city, batch, upload: uploads[(j + i + cityNumber) % 3] });
    }
}
const errors = [];
if (mode === "full" || mode === "matched") tasks.unshift({ city: "detroit", upload: "scatter", warmup: "1" });
try {
    const portFile = path.join(profile, "DevToolsActivePort");
    for (let i = 0; i < 70 && !fs.existsSync(portFile); i++) await pause(200);
    const port = Number(fs.readFileSync(portFile, "utf8").split("\n")[0]);
    const [tab] = (await (await fetch("http://127.0.0.1:" + port + "/json/list")).json()).filter(t => t.type === "page");
    connection = new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
        connection.onopen = resolve;
        connection.onerror = reject;
    });
    let id = 0;
    const pending = new Map();
    connection.onmessage = event => {
        const result = JSON.parse(event.data);
        if (result.id) {
            pending.get(result.id)?.(result);
            pending.delete(result.id);
        } else if (result.method === "Runtime.exceptionThrown") {
            errors.push(result.params.exceptionDetails.exception?.description ?? result.params.exceptionDetails.text);
        } else if (result.method === "Runtime.consoleAPICalled" && result.params.type === "error") {
            errors.push(result.params.args.map(a => a.description ?? a.value).join(" "));
        }
    };
    async function cdp(method, params = {}) {
        const key = ++id;
        const reply = new Promise(resolve => pending.set(key, resolve));
        connection.send(JSON.stringify({ id: key, method, params }));
        const data = await reply;
        if (data.error) throw new Error(JSON.stringify(data.error));
        return data.result;
    }
    async function run(expression) {
        const result = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
        if (result.exceptionDetails) throw Error(result.exceptionDetails.text);
        return result.result.value;
    }
    await cdp("Page.enable");
    if (mode === "overview") await cdp("Emulation.setDeviceMetricsOverride",
        { width: 1920, height: 945, deviceScaleFactor: 1, mobile: false });
    await cdp("Runtime.enable");
    await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
        window.validationErrors = [];
        if (globalThis.GPUAdapter) {
            const request = GPUAdapter.prototype.requestDevice;
            GPUAdapter.prototype.requestDevice = async function(options) {
                const device = await request.call(this, options);
                window.adapterInfo = this.info?.description;
                device.addEventListener("uncapturederror", e => validationErrors.push(e.error.message));
                return device;
            };
        }` });
    for (const task of tasks) {
        const name = [task.city, task.renderer ?? task.compare ?? task.upload ?? task.index ?? "default", task.batch, task.warmup && "warmup"].filter(Boolean).join("-");
        const file = path.join(out, name + ".json.gz");
        if (fs.existsSync(file) && !mode.endsWith("smoke")) continue;
        errors.length = 0;
        if (task.overview) {
            await cdp("Page.navigate", { url: address + "?city=" + task.city });
            async function waitReady(far) {
                for (let i = 0; i < 900; i++) {
                    await pause(180);
                    const state = await run(`({
                        status: document.getElementById("mapStatus")?.dataset.state,
                        bbox: window.currentMapBbox, zoom: window.zoom, errors: window.validationErrors
                    })`).catch(() => null);
                    if (state?.status === "failed" || state?.errors?.length) {
                        throw Error(JSON.stringify([task.city, state, errors]));
                    }
                    if (state?.status === "ready" && state.bbox && (!far || state.zoom === 19300 &&
                        (task.city === "seattle" || state.bbox.maxLat - state.bbox.minLat > .11))) return;
                }
                throw Error("Timeout " + task.city + JSON.stringify(errors));
            }
            await waitReady(false);
            const initial = await run("window.currentMapBbox");
            const start = performance.now();
            await run("for(let i=0;i<14;i++)document.getElementById('zoomOut').click()");
            await waitReady(true);
            await pause(950);
            const result = await run(`({
                city:document.querySelector(".city-select").value, bbox:window.currentMapBbox,
                zoom:window.zoom, errors:validationErrors, stats:Object.fromEntries(
                    [...document.querySelectorAll("#log [data-stat]")].map(n=>[n.dataset.stat,n.textContent])),
                rect:document.getElementById("building").getBoundingClientRect().toJSON()
            })`);
            if (result.city !== task.city || result.stats.pending !== "0" ||
                result.stats.received !== result.stats.processed || errors.length) throw Error(JSON.stringify([result, errors]));
            result.initial = initial;
            result.elapsedMs = performance.now() - start;
            const {x, y, width, height} = result.rect;
            const shot = await cdp("Page.captureScreenshot", { format: "png", clip: {x, y, width, height, scale: 1} });
            fs.writeFileSync(path.join(out, task.city + ".png"), Buffer.from(shot.data, "base64"));
            if (task.city === "detroit") {
                for (const fraction of [.68, .35, .18, .81, .12, .55]) {
                    const point = { x: x + width * fraction, y: y + height * .24, button: "left", clickCount: 1 };
                    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...point });
                    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...point });
                    await pause(200);
                    result.selected = await run("window.selectedBuilding");
                    if (result.selected) break;
                }
                if (!result.selected?.osmId) throw Error("Expanded building pick failed");
                // Wheel zoom at the right edge moves the viewport west, then
                // returning to the same view should reuse all loaded pages.
                const wheelAtEdge = async () => {
                    await run("document.getElementById('resetBtn').click()");
                    await pause(250);
                    await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", deltaX: 0, deltaY: -6500,
                        x: x + width * .80, y: y + height * .5 });
                    await pause(650);
                    await waitReady(true);
                    await pause(950);
                    return run(`({ bbox:currentMapBbox, errors:validationErrors,
                        received:document.querySelector('[data-stat="received"]').textContent,
                        processed:document.querySelector('[data-stat="processed"]').textContent })`);
                };
                result.offCenter = await wheelAtEdge();
                const repeated = await wheelAtEdge();
                if (result.offCenter.bbox.minLon >= result.bbox.minLon ||
                    result.offCenter.processed === result.stats.processed ||
                    repeated.processed !== result.offCenter.processed || repeated.received !== repeated.processed ||
                    repeated.errors.length || errors.length) throw Error(JSON.stringify([result, repeated, errors]));
                result.repeatProcessed = repeated.processed;
            }
            fs.writeFileSync(path.join(out, task.city + ".json"), JSON.stringify(result, null, 2));
            console.log(task.city, result.stats.processed, result.stats.vertex, result.stats.index, Math.round(result.elapsedMs));
            await cdp("Page.navigate", { url: "about:blank" });
            await pause(350);
            continue;
        }
        const query = new URLSearchParams(task.legacy ? { renderer: task.renderer ?? "classic" } :
            { dataset: "study", log: "json", side: 2520, order: "stream", ...task });
        await cdp("Page.navigate", { url: address + "?" + query });
        let ready = false;
        for (let i = 0; i < 400; i++) {
            await pause(120);
            const state = await run(task.legacy
                ? "window.__firstBuildingRendered && document.querySelector('[data-stat=pending]').textContent==='0' && document.getElementById('mapStatus').dataset.state==='ready' ? 'done' : document.getElementById('mapStatus')?.dataset.state"
                : "window.lastStreamLog?.request.city === '" + task.city + "' && location.search.includes('" + query + "') ? 'done' : document.getElementById('mapStatus')?.dataset.state").catch(() => null);
            if (state === "failed") break;
            if (state === "done") { ready = true; break; }
        }
        if (!ready) throw Error(name + " " + JSON.stringify(errors.slice(-4)));
        if (task.legacy) {
            const result = await run(`({city:document.querySelector('.city-select').value,
                processed:document.querySelector('[data-stat=processed]').textContent,
                camera:window.currentMapBbox, errors:window.validationErrors,
                logHidden:document.getElementById('downloadStreamLog').hidden})`);
            console.log(name, result);
            if (result.errors.length || !result.logHidden) throw Error("Compatibility failure");
            fs.writeFileSync(path.join(out, name + ".json"), JSON.stringify(result, null, 2));
            await cdp("Page.navigate", { url: "about:blank" });
            await pause(200);
            continue;
        }
        const record = await run("window.lastStreamLog");
        if (!record.request.requestId || !record.receivedIds.length ||
            record.missingTransfer?.length || record.missingUpload?.length) throw Error("Incomplete transfer " + name);
        if (task.compare) record.comparison = await run("window.compareGeometry()");
        record.adapter = await run("window.adapterInfo");
        record.validationErrors = await run("window.validationErrors");
        record.browserErrors = errors.slice();
        record.task = task;
        record.url = query.toString();
        record.environment = { viewport: [1620, 1000], connection: "loopback", profile: "fresh per run series, shared within series", node: process.version };
        record.idHash = createHash("sha256").update(JSON.stringify([...record.uploadedIds].sort())).digest("hex");
        fs.writeFileSync(file, gzipSync(JSON.stringify(record)));
        console.log(name, record.receivedIds.length, record.uploadedIds.length, record.completeFrameMs.toFixed(1), record.limit, record.validationErrors.length);
        if (record.validationErrors.length) throw Error(JSON.stringify(record.validationErrors));
        await cdp("Page.navigate", { url: "about:blank" });
        await pause(180);
    }
} finally {
    connection?.close();
    browser.kill();
    server.closeAllConnections();
    server.close();
    wss.close();
    socket.close();
    await pause(350);
    if (path.dirname(profile) === path.resolve("node_modules/.cache") && path.basename(profile).startsWith("stream-chrome-")) {
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 }); } catch (error) { console.warn(error.message); }
    }
}
