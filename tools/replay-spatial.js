import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import { once } from "node:events";
import { WebSocket } from "ws";

process.env.PORT = "0";
const { server, wss } = await import("../function/tessellate_geojson.js");
const results = [];
try {
    for (const city of ["phoenix", "tokyo"]) {
        const source = "research/spatial/" + city + ".json.gz";
        const data = JSON.parse(gunzipSync(fs.readFileSync(source)));
        for (const [i, q] of data.queries.entries()) {
            const probe = q.arms.find(arm => arm.strategy === "overlap" && arm.res === 8);
            if (!probe.missed.length) continue;
            for (const index of ["overlap", "envelope"]) {
                const request = { type: "start", requestId: crypto.randomUUID(), city, dataset: "study",
                    bbox: q.bbox, index, res: 8, exact: true, trace: true };
                const ws = new WebSocket("ws://127.0.0.1:" + server.address().port);
                await once(ws, "open");
                const ids = [];
                const batches = [];
                const metrics = await new Promise((resolve, reject) => {
                    ws.on("error", reject);
                    ws.on("message", raw => {
                        const event = JSON.parse(raw);
                        if (event.type === "error") reject(new Error(event.message));
                        if (event.type === "batch") {
                            batches.push(event.features.length);
                            for (const feature of event.features) ids.push(feature.id.osm);
                        }
                        if (event.message === "completed") resolve(event.metrics);
                    });
                    ws.send(JSON.stringify(request));
                });
                ws.close();
                const actual = new Set(ids);
                const expected = new Set(q.expected);
                const missing = q.expected.filter(id => !actual.has(id));
                const extra = ids.filter(id => !expected.has(id));
                const arm = q.arms.find(arm => arm.strategy === index && arm.res === 8);
                if (JSON.stringify(missing) !== JSON.stringify(arm.missed) || extra.length || ids.length !== actual.size) {
                    throw Error("Replay mismatch " + city + " " + index);
                }
                results.push({ request, source: source + "#/queries/" + i, missing, extra, ids, batches, metrics });
                console.log(city, q.name, index, ids.length, missing);
            }
        }
    }
    fs.writeFileSync("research/spatial-replay.json", JSON.stringify(results));
} finally {
    for (const client of wss.clients) client.terminate();
    wss.close();
    server.close();
}
