// Preload only with the unmodified local tools/overlay-audit/run.mjs.
// Keep requests in memory. Write once after the pilot and all its GPU work.
import fs from "node:fs";
import path from "node:path";
import { channel } from "node:diagnostics_channel";

const root = path.resolve("tools/overlay-audit/results");
const prior = new Set(fs.readdirSync(root));
const started = new Date().toISOString();
const requests = { root: 0, index: 0, browser: 0, reconstruction: [] };
const probe = channel("http.server.request.start");
probe.subscribe(({ request }) => {
    const url = request.url ?? "";
    const pathname = url.split("?", 1)[0];
    if (pathname === "/") requests.root++;
    if (pathname === "/index.html") requests.index++;
    if (pathname === "/audit/browser.js") requests.browser++;
    if (/reconstruct|research-mode|rebuild/i.test(url)) requests.reconstruction.push(url);
});

process.once("exit", code => {
    const added = fs.readdirSync(root).filter(id => id.startsWith("overlay-") && !prior.has(id));
    if (added.length !== 1) {
        console.error("Cannot associate HTTP observations with exactly one new overlay pilot", added);
        process.exitCode = 1;
        return;
    }
    const id = added[0];
    const dir = path.resolve("tools/reconstruction-results", id);
    fs.mkdirSync(dir, { recursive: true });
    const result = { id, started, ended: new Date().toISOString(), code,
        channel: "http.server.request.start", requests };
    fs.writeFileSync(path.join(dir, "requests.json"), JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
    console.log("Pilot HTTP observations", dir, requests);
});
