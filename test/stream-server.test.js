import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { once } from "node:events";
import { WebSocket } from "ws";
import { latLngToCell } from "h3-js";

test("stream cancellation, retry, actual batch telemetry and default compatibility", async t => {
    const root = fs.mkdtempSync(path.resolve("node_modules/.cache/stream-test-"));
    process.env.TILE_ROOT = root;
    process.env.PORT = "0";
    const tile = latLngToCell(42.3315, -83.046, 7);
    const directory = path.join(root, "cities", "detroit", "gis_osm_buildings_a_free_1", "r7");
    fs.mkdirSync(directory, { recursive: true });
    const ring = [[-83.046, 42.3315], [-83.046, 42.3316], [-83.0459, 42.3316], [-83.046, 42.3315]];
    const rows = Array.from({ length: 150 }, (_, id) => JSON.stringify({
        type: "Feature", properties: { osm_id: String(id) }, geometry: { type: "Polygon", coordinates: [ring] },
    }));
    fs.writeFileSync(path.join(directory, tile + ".ndjson"), rows.join("\n"));
    const { server, wss } = await import("../function/tessellate_geojson.js");
    const ws = new WebSocket("ws://127.0.0.1:" + server.address().port);
    t.after(() => {
        ws.terminate();
        wss.close();
        server.close();
        fs.unlinkSync(path.join(directory, tile + ".ndjson"));
        for (let dir = directory; dir !== root; dir = path.dirname(dir)) fs.rmdirSync(dir);
        fs.rmdirSync(root);
    });
    await once(ws, "open");
    const request = { type: "start", city: "detroit", coverage: "viewport",
        bbox: { minLon: -83.05, minLat: 42.33, maxLon: -83.04, maxLat: 42.34 } };
    const events = [];
    const wait = message => new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(Error("Timeout " + message)), 5000);
        function receive(data) {
            const event = JSON.parse(data);
            events.push(event);
            if (event.message === message) {
                clearTimeout(timeout);
                ws.off("message", receive);
                resolve(event);
            }
        }
        ws.on("message", receive);
    });
    ws.send(JSON.stringify(request));
    ws.send(JSON.stringify({ type: "stop" }));
    await wait("stopped");
    events.length = 0;
    ws.send(JSON.stringify({ ...request, first: 20, batch: 50, flushMs: 10000, trace: true, requestId: "retry" }));
    const { metrics } = await wait("completed");
    const batches = events.filter(event => event.type === "batch");
    assert.deepEqual(batches.map(event => event.features.length), [20, 50, 50, 30]);
    assert.equal(metrics.requestId, "retry");
    assert.equal(metrics.matched, 150);
    assert.deepEqual(metrics.batches.map(batch => batch.bytes), batches.map(batch => Buffer.byteLength(JSON.stringify(batch))));
    assert.equal(metrics.matchedIds.length, 150);
    assert.equal(metrics.failedIds.length, 0);
    events.length = 0;
    ws.send(JSON.stringify(request));
    assert.equal((await wait("completed")).metrics, undefined);
    assert.equal(events.filter(event => event.type === "batch")[0].features.length, 64);

    await t.test("only ordinary browsing merges matching neighbor tiles and sends the new strip", async () => {
        const extra = path.join(root, "neighbors", "detroit", "gis_osm_buildings_a_free_1", "r7");
        const baseInfo = path.resolve(directory, "../../summary.json");
        const extraInfo = path.resolve(extra, "../../summary.json");
        const extraTile = path.join(extra, tile + ".ndjson");
        const summary = { id: "detroit", asOf: "2026-12-28T21:21:02Z", snapshot: "261228" };
        fs.mkdirSync(extra, { recursive: true });
        const feature = JSON.parse(rows[0]);
        feature.properties.osm_id = "neighbor";
        for (const position of feature.geometry.coordinates[0]) position[0] += .002;
        const query = async options => {
            events.length = 0;
            ws.send(JSON.stringify({ ...request, overview: true, ...options }));
            await wait("completed");
            return events.filter(e => e.type === "batch").flatMap(e => e.features.map(f => f.id.osm));
        };
        try {
            fs.writeFileSync(extraTile, JSON.stringify(feature));
            fs.writeFileSync(extraInfo, JSON.stringify(summary));
            assert.equal((await query({})).length, 150);
            fs.writeFileSync(baseInfo, JSON.stringify({ ...summary, asOf: "older" }));
            assert.equal((await query({})).length, 150);
            fs.writeFileSync(baseInfo, JSON.stringify(summary));
            assert.equal((await query({ dataset: "study" })).length, 150);
            assert.equal((await query({ overview: false })).length, 150);
            const inner = { ...request.bbox, maxLon: -83.045 };
            const initial = await query({ bbox: inner });
            assert.equal(initial.length, 150);
            const delta = await query({ exclude: inner });
            assert.deepEqual(delta, ["neighbor"]);
            assert.deepEqual(await query({ exclude: request.bbox }), []);
            assert.deepEqual(await query({}), [...initial, ...delta]);
            ws.send(JSON.stringify({ ...request, overview: true, exclude: { ...inner, minLat: 40 } }));
            assert.equal((await wait("Invalid previous bounds")).type, "error");
        } finally {
            for (const file of [extraTile, extraInfo, baseInfo]) if (fs.existsSync(file)) fs.unlinkSync(file);
            for (let dir = extra; dir !== root; dir = path.dirname(dir)) fs.rmdirSync(dir);
        }
    });
});
