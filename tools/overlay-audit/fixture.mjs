import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
import { instrument } from "./plugin.mjs";
import { scene } from "./config.js";

const mime = { ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".wgsl":"text/plain",
    ".avif":"image/avif", ".png":"image/png", ".jpg":"image/jpeg", ".svg":"image/svg+xml", ".mp4":"video/mp4" };

function fixture(port) {
    const source = instrument(fs.readFileSync("function/map.js", "utf8"), port);
    const page = "index.html?" + new URLSearchParams({city:scene.city, dataset:scene.dataset, side:scene.side});
    return http.createServer((req,res) => {
        const url = new URL(req.url, "http://127.0.0.1");
        const name = url.pathname.slice(1);
        const fail = () => res.writeHead(404).end();
        if (req.method !== "GET" || name.includes("..") || name.includes("\\")) return fail();
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Content-Security-Policy", "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; " +
            "script-src 'self' 'unsafe-inline' blob:; connect-src 'self' ws://127.0.0.1:" + port);
        if (!name) {
            res.setHeader("Content-Type", "text/html");
            return res.end(`<!doctype html><style>body{margin:0;overflow:hidden}iframe{border:0;display:block}</style>
                <script>localStorage.setItem("geoestate.graphics.v1",JSON.stringify({mode:"manual",preset:2,
                  effects:{blur:false,shadows:0,sky:0}}))</script>
                <iframe id="pilot" width="1440" height="900" src="/${page}"></iframe>`);
        }
        const type = mime[path.extname(name)];
        if (!type) return fail();
        res.setHeader("Content-Type", type);
        if (name === "function/map.js") return res.end(source);
        const audit = /^audit\/(browser|config|delivery|reference|trace)\.js$/.test(name);
        if (!audit && !/^(css|function|shader|img|vid|node_modules\/(chart\.js|gl-matrix|earcut|dompurify|marked))\//.test(name)
            && !["index.html","chat.html"].includes(name)) return fail();
        const file = audit ? name.replace("audit/", "tools/overlay-audit/") : name;
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return fail();
        fs.createReadStream(file).on("error", () => res.destroy()).pipe(res);
    });
}

async function connect(profile, errors) {
    const file = path.join(profile, "DevToolsActivePort");
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await pause(100);
    const port = Number(fs.readFileSync(file, "utf8").split("\n")[0]);
    const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
    const ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
    await once(ws, "open");
    let id = 0;
    const pending = new Map();
    ws.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id) pending.get(message.id)?.(message);
        if (message.method === "Runtime.exceptionThrown") {
            const d = message.params.exceptionDetails;
            errors.push(d.exception?.description ?? d.text);
        }
        if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
            errors.push(message.params.args.map(a => a.description ?? a.value).join(" "));
        }
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
        const key = ++id;
        const timer = setTimeout(() => { pending.delete(key); reject(Error("Timeout " + method)); }, 30000);
        pending.set(key, ({ error, result }) => {
            clearTimeout(timer);
            pending.delete(key);
            if (error) reject(Error(error.message));
            else resolve(result);
        });
        ws.send(JSON.stringify({ id: key, method, params }));
    });
    return { send, close: () => ws.close() };
}

export async function withFixture(task) {
    const base = path.resolve("node_modules/.cache");
    fs.mkdirSync(base, {recursive:true});
    const profile = fs.mkdtempSync(path.join(base,"gis-pilot-"));
    process.env.PORT = "0";
    process.env.TILE_ROOT = path.resolve("data_hex_tiles");
    const { server, wss } = await import("../../function/tessellate_geojson.js");
    let browser, session, site;
    const errors = [];
    try {
        site = fixture(server.address().port);
        await new Promise(resolve => site.listen(0, "127.0.0.1", resolve));
        const origin = "http://127.0.0.1:" + site.address().port;
        const exe = process.env.BROWSER_PATH || process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
        const args = ["--headless=new", "--disable-background-networking", "--no-first-run",
            "--remote-debugging-port=0", "--window-size=1440,900", "--user-data-dir=" + profile, "about:blank"];
        // Restricted Windows hosts may require the existing GIS benchmark's
        // launch profile. Keep this opt-in and scoped to this temporary browser.
        if (process.env.GIS_PILOT_CHROME === "benchmark") args.splice(1, 0,
            "--use-angle=d3d11", "--disable-gpu-sandbox", "--no-sandbox",
            "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--enable-webgpu-developer-features");
        browser = spawn(exe, args, {windowsHide:true, stdio:"ignore"});
        browser.on("error", e => errors.push(e.message));
        session = await connect(profile, errors);
        const { send } = session;
        await send("Page.enable");
        await send("Runtime.enable");
        await send("Emulation.setDeviceMetricsOverride", {width:1440, height:900, deviceScaleFactor:1, mobile:false});
        await send("Emulation.setEmulatedMedia", {features:[{name:"prefers-reduced-motion",value:"reduce"}]});
        async function evaluate(expression) {
            const { result, exceptionDetails } = await send("Runtime.evaluate", {expression, awaitPromise:true, returnByValue:true});
            if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
            return result.value;
        }
        async function open() {
            await send("Page.navigate", {url:"about:blank"});
            await pause(100);
            errors.length = 0;
            await send("Page.navigate", {url:origin});
            for (let i=0; i<240; i++) {
                await pause(100);
                const state = await evaluate(`(()=>{const w=window.pilot?.contentWindow;
                    const d=w?.document.getElementById('mapStatus');
                    return [d?.dataset.state,!!w?.__gisAudit,d?.textContent]})()`);
                if (errors.length || ["failed","unsupported"].includes(state?.[0])) throw Error(JSON.stringify([state,errors]));
                if (state?.[0] === "ready" && state[1]) return;
            }
            throw Error("Map did not become ready");
        }
        async function click({x,y}) {
            for (const type of ["mousePressed","mouseReleased"]) {
                await send("Input.dispatchMouseEvent", {type, x, y, button:"left", clickCount:1});
            }
        }
        const call = (name,...args) => evaluate("pilot.contentWindow.__gisAudit." + name + "(..." + JSON.stringify(args) + ")");
        const { product } = await send("Browser.getVersion");
        await task({open, call, click, errors, browser:product, args:args.filter(a => !a.startsWith("--user-data"))});
    } finally {
        session?.close();
        browser?.kill();
        site?.closeAllConnections();
        site?.close();
        for (const ws of wss.clients) ws.terminate();
        wss.close();
        server.close();
        await pause(400);
        if (path.dirname(profile) === base && path.basename(profile).startsWith("gis-pilot-")) {
            try { fs.rmSync(profile, {recursive:true,force:true,maxRetries:4}); } catch (e) { console.warn(e.message); }
        }
    }
}
