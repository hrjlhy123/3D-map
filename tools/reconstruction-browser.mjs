import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";
const mime = { ".json":"application/json", ".html":"text/html", ".js":"text/javascript", ".css":"text/css", ".wgsl":"text/plain",
    ".avif":"image/avif", ".png":"image/png", ".jpg":"image/jpeg", ".svg":"image/svg+xml", ".mp4":"video/mp4" };


function fixture(port,requests) {
    return http.createServer((req,res)=>{
        const name=new URL(req.url, "http://127.0.0.1").pathname.slice(1)||"index.html";
        requests.push(name);
        const type=mime[path.extname(name)];
        if (!type || req.method!=="GET" || name.includes("..") || name.includes("\\") ||
            !/^(css|function|shader|img|vid|node_modules\/(chart\.js|gl-matrix|earcut|dompurify|marked))\//.test(name)
            && !["index.html","chat.html"].includes(name) || !fs.existsSync(name)) return res.writeHead(404).end();
        res.setHeader("Content-Type",type);
        res.setHeader("Content-Security-Policy", "default-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "+
            "script-src 'self' 'unsafe-inline' blob:; connect-src 'self' ws://127.0.0.1:" + port);
        if (["function/map.js","function/mystery/map.js"].includes(name)) {
            return res.end(fs.readFileSync(name,"utf8").replace("ws://127.0.0.1:8080","ws://127.0.0.1:"+port));
        }
        fs.createReadStream(name).on("error",()=>res.destroy()).pipe(res);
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
    const profile = fs.mkdtempSync(path.join(base,"gis-reconstruction-"));
    process.env.PORT = "0";
    process.env.TILE_ROOT = path.resolve("data_hex_tiles");
    const { server, wss } = await import("../function/tessellate_geojson.js");
    let browser, session, site;
    const errors = [];
    try {
        const requests = [];
        site = fixture(server.address().port,requests);
        await new Promise(resolve => site.listen(0, "127.0.0.1", resolve));
        const origin = "http://127.0.0.1:" + site.address().port;
        const exe = process.env.BROWSER_PATH || process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
        const args = ["--headless=new", "--disable-background-networking", "--no-first-run",
            "--remote-debugging-port=0", "--window-size=1440,900", "--user-data-dir=" + profile, "about:blank"];
        // Restricted Windows hosts may require the temporary Chrome process's
        // launch profile. Keep this opt-in and scoped to this temporary browser.
        if (process.env.GIS_SIM_CHROME === "benchmark") args.splice(1, 0,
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
        async function click({x,y}) {
            for (const type of ["mousePressed","mouseReleased"]) {
                await send("Input.dispatchMouseEvent", {type, x, y, button:"left", clickCount:1});
            }
        }
        const { product } = await send("Browser.getVersion");
        await task({send,evaluate,origin,requests,click, errors, browser:product, args:args.filter(a => !a.startsWith("--user-data"))});
    } finally {
        session?.close();
        browser?.kill();
        site?.closeAllConnections();
        site?.close();
        for (const ws of wss.clients) ws.terminate();
        wss.close();
        server.close();
        await pause(400);
        if (path.dirname(profile) === base && path.basename(profile).startsWith("gis-reconstruction-")) {
            try { fs.rmSync(profile, {recursive:true,force:true,maxRetries:4}); } catch (e) { console.warn(e.message); }
        }
    }
}
