import fs from "node:fs";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { cities, metersPerDegree } from "../function/cities.js";
import { extent, intersects, boxOf, makeIndex, strategies } from "../function/algorithm/spatial-index.js";
import { exactHit } from "../function/algorithm/footprint-reference.js";
import { footprintOverlaps, selectTiles } from "../function/algorithm/tile-query.js";
import { geojsonToIndices } from "../function/algorithm/earcut.js";
import { windows } from "./spatial-windows.js";

const base = path.resolve(process.env.TILE_ROOT ?? "data_hex_tiles", "cities");
const out = path.resolve("research/spatial");
const columns = ["city", "window", "strategy", "res", "phase", "expected", "actual", "missed",
    "extra", "candidates", "files", "invalid", "triangulated", "failed", "record"];
const dirOf = id => path.join(base, id, "gis_osm_buildings_a_free_1", "r7");
const hash = content => createHash("sha256").update(content).digest("hex");
const missing = (a, b) => {
    const set = new Set(b);
    return a.filter(id => !set.has(id));
};

function analyze(id) {
    const city = cities[id];
    const directory = dirOf(id);
    const summary = JSON.parse(fs.readFileSync(path.join(base, id, "summary.json")));
    const files = fs.readdirSync(directory).filter(file => file.endsWith(".ndjson")).sort();
    const [mx, my] = metersPerDegree(city.center[1]);
    const density = new Map();
    const indexes = [];
    for (const res of [7, 8]) {
        for (const strategy of strategies) {
            if (strategy === "strtree" && res === 8) continue;
            const phases = strategy.startsWith("grid") ? [[0, 0], [0, .5], [.5, 0], [.5, .5]] : [[0, 0]];
            for (const phase of phases) indexes.push({ res, strategy, phase, index: makeIndex(city, strategy, res, phase) });
        }
    }
    const sources = [];
    const allIds = new Map();
    let total = 0, bytes = 0;
    // The candidate lists retain source row numbers. IDs are read from the same snapshot
    // for every arm, so no secondary import or regenerated building geometry is involved.
    for (const file of files) {
        const tile = file.slice(0, -7);
        const data = fs.readFileSync(path.join(directory, file));
        const ids = [];
        const lines = data.toString().trimEnd().split("\n");
        for (const [row, line] of lines.entries()) {
            const feature = JSON.parse(line);
            const b = extent(feature);
            const key = String(feature.properties.osm_id ?? tile + ":" + row);
            ids.push(key);
            if (!b) continue;
            const x = Math.floor(((b[0] + b[2]) / 2 - city.center[0]) * mx / 1000 + 15);
            const y = Math.floor(((b[1] + b[3]) / 2 - city.center[1]) * my / 1000 + 15);
            const cell = x + 30 * y;
            density.set(cell, (density.get(cell) ?? 0) + 1);
            for (const arm of indexes) arm.index.add(b, tile, row);
        }
        allIds.set(tile, ids);
        bytes += data.length;
        total += ids.length;
        sources.push({ tile, bytes: data.length, rows: ids.length, sha256: hash(data) });
    }
    if (total !== summary.features || bytes !== summary.bytes || files.length !== summary.tiles) {
        throw Error("Incomplete tile set " + id);
    }
    const queries = windows(city, density).map(q => ({
        ...q, box: boxOf(q.bbox), expected: [], invalid: [], bboxIds: [], failed: [], hits: new Map(),
    }));
    // Independent scan: no cell or tree can exclude a feature from the oracle.
    for (const file of files) {
        const tile = file.slice(0, -7);
        const lines = fs.readFileSync(path.join(directory, file), "utf8").trimEnd().split("\n");
        for (const [row, line] of lines.entries()) {
            const feature = JSON.parse(line);
            const key = allIds.get(tile)[row];
            const b = extent(feature);
            const relevant = queries.filter(q => !b || intersects(q.box, b));
            if (!relevant.length) continue;
            let mesh;
            for (const q of relevant) {
                const hit = exactHit(feature, q.bbox);
                if (hit === null) {
                    q.invalid.push(key);
                    continue;
                }
                if (hit) q.expected.push(key);
                if (!footprintOverlaps(feature, q.bbox)) continue;
                q.bboxIds.push(key);
                if (!q.hits.has(tile)) q.hits.set(tile, []);
                q.hits.get(tile).push(row);
                if (mesh === undefined) {
                    try { mesh = geojsonToIndices(feature).some(part => part.indices.length >= 3); }
                    catch { mesh = false; }
                }
                if (!mesh) q.failed.push(key);
            }
        }
    }
    const result = { city: id, snapshot: summary.asOf, source: summary.source, sourceCoverage: null,
        sourceCoverageNote: "No independently surveyed ground truth", files: sources, queries: [] };
    const records = [];
    for (const q of queries) {
        const { hits, box, ...record } = q;
        record.arms = [];
        const valid = new Set(q.expected);
        const invalid = new Set(q.invalid);
        for (const { index, res, strategy, phase } of indexes) {
            const selected = index.select(q.bbox);
            const actual = [];
            let candidates = 0;
            for (const [tile, rows] of selected) {
                candidates += rows.size;
                for (const row of hits.get(tile) ?? []) if (rows.has(row)) actual.push(allIds.get(tile)[row]);
            }
            const arm = { strategy, res, phase, side: index.grid?.side, files: selected.size, candidates,
                actual, missed: missing(q.expected, actual), extra: actual.filter(key => !valid.has(key)),
                exact: actual.filter(key => valid.has(key)) };
            if (["envelope", "grid-envelope", "strtree"].includes(strategy) && arm.missed.length) {
                throw Error("Incomplete conservative index " + id + "/" + q.name + "/" + strategy);
            }
            record.arms.push(arm);
        }
        const legacy = [];
        for (const cell of selectTiles(q.bbox, 7, false)) {
            for (const key of allIds.get(cell) ?? []) if (!invalid.has(key)) legacy.push(key);
        }
        record.arms.push({ strategy: "legacy", res: 7, phase: [0, 0], actual: legacy,
            candidates: legacy.length, files: selectTiles(q.bbox, 7, false).filter(cell => allIds.has(cell)).length,
            missed: missing(q.expected, legacy), extra: legacy.filter(key => !valid.has(key)),
            exact: legacy.filter(key => valid.has(key)) });
        for (const arm of record.arms) {
            records.push([id, q.name, arm.strategy, arm.res, arm.phase.join(":"), q.expected.length,
                arm.actual.length, arm.missed.length, arm.extra.length, arm.candidates, arm.files,
                q.invalid.length, q.bboxIds.length - q.failed.length, q.failed.length,
                id + ".json.gz#/queries/" + result.queries.length + "/arms/" + record.arms.indexOf(arm)]);
        }
        result.queries.push(record);
    }
    fs.writeFileSync(path.join(out, id + ".json.gz"), gzipSync(JSON.stringify(result)));
    fs.writeFileSync(path.join(out, id + ".csv"), [columns, ...records].map(row => row.join(",")).join("\n") + "\n");
    console.log(id, total, queries.length, records.length, "reference", queries[1].expected.length);
}

export function verifySpatial(targets) {
    fs.mkdirSync(out, { recursive: true });
    for (const id of targets) {
        if (!Object.hasOwn(cities, id)) throw Error("Unknown city " + id);
        analyze(id);
        global.gc?.();
    }
}
