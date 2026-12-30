import fs from "fs";
import { exactHit } from "./algorithm/footprint-reference.js";
import { indexedFiles } from "./algorithm/index-files.js";
import { strategies } from "./algorithm/spatial-index.js";
import { batchOptions, flushReason } from "./stream-options.js";
import path from "path";
import http from "http";
import { once } from "node:events";
import WebSocket, { WebSocketServer } from "ws";

import { geojsonToIndices } from "./algorithm/earcut.js";
import { cities } from "./cities.js";
import { footprintOverlaps, selectTiles } from "./algorithm/tile-query.js";

import * as h3 from "h3-js";

import readline from "readline";

async function* readNdjsonTile(filePath, signal) {
    const rs = fs.createReadStream(filePath, { encoding: "utf8", signal });
    const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });

    try {
        for await (const line of rl) {
            if (line) yield JSON.parse(line);
        }
    } finally {
        rl.close();
        rs.destroy();
    }
}

// const TILE_ROOT = path.resolve("../data_hex_tiles");
const TILE_ROOT = process.env.TILE_ROOT ?? path.resolve(process.cwd(), "data_hex_tiles");
const PORT = Number(process.env.PORT ?? 8080);

function tileDirectory(request, layer, res) {
    const city = request.city ?? "seattle";
    const root = city === "seattle" && request.dataset !== "study"
        ? TILE_ROOT : path.join(TILE_ROOT, "cities", city);
    return path.join(root, layer, `r${res}`);
}

const server = http.createServer()
const wss = new WebSocketServer({
    server,
    perMessageDeflate: { serverNoContextTakeover: true, zlibDeflateOptions: { level: 1 } },
})

// Await writes to preserve batch order through the final completion message.
function sendBatch(ws, layer, features, metrics, reason, compress) {
    const start = metrics && performance.now();
    const payload = JSON.stringify({ type: "batch", layer, features });
    if (metrics) {
        metrics.serializeMs += performance.now() - start;
        metrics.batches.push({ count: features.length, bytes: Buffer.byteLength(payload), reason });
    }
    return new Promise((resolve, reject) => {
        ws.send(payload, { compress }, error => error ? reject(error) : resolve());
    });
}

function prepareBuilding(feature, tile) {
    const properties = feature.properties ?? {};
    const parts = geojsonToIndices(feature).filter(part =>
        part.data.length >= 6 && part.indices.length >= 3
    );
    if (!parts.length) throw new Error("Empty building geometry");
    const { building, type, height, levels, neighborhood, neighbourhood } = properties;
    return {
        id: { h3: tile, osm: properties.osm_id ?? null },
        parts,
        properties: {
            building, type, height, levels, neighborhood, neighbourhood,
            "building:levels": properties["building:levels"],
            "building:height": properties["building:height"],
            "building:use": properties["building:use"],
        },
    };
}

async function streamTiles(ws, request, signal, priorStream) {
    const { bbox, res = 7, layer = "gis_osm_buildings_a_free_1" } = request;
    const directory = tileDirectory(request, layer, 7);
    const settings = batchOptions(request);
    const overview = request.overview === true && request.city && request.city !== "seattle" &&
        request.dataset !== "study" && request.coverage === "viewport" && res === 7 &&
        !request.index && !request.trace && !request.exact;
    const directories = [directory];
    if (overview && ["detroit", "new-york"].includes(request.city)) {
        const neighbor = path.join(TILE_ROOT, "neighbors", request.city);
        // Keep the base map usable during a partial WinSCP upload.
        const baseFile = path.resolve(directory, "../../summary.json");
        const extraFile = path.join(neighbor, "summary.json");
        if (fs.existsSync(baseFile) && fs.existsSync(extraFile)) {
            try {
                const source = JSON.parse(fs.readFileSync(extraFile, "utf8"));
                const base = JSON.parse(fs.readFileSync(baseFile, "utf8"));
                if (source.id === request.city && source.asOf && source.asOf === base.asOf &&
                    source.snapshot && source.snapshot === base.snapshot) {
                    directories.push(path.join(neighbor, layer, "r7"));
                }
            } catch (error) {
                console.warn("Neighbor tiles unavailable:", error.message);
            }
        }
    }
    // The client keeps previously loaded geometry. Suppress a building only
    // when its actual file and footprint were both in the previous request.
    const previous = overview && request.exclude;
    const loaded = previous ? new Set(selectTiles(previous, 7, true)) : null;
    // Reuse only fully covered files from a completed, matching request.
    // Boundary files still need per-footprint tests as the view grows.
    const reuse = previous && priorStream?.city === request.city &&
        ["minLon", "minLat", "maxLon", "maxLat"].every(key => previous[key] === priorStream.bbox[key]);
    const coveredFiles = new Set(reuse ? priorStream.coveredFiles : []);
    const started = performance.now();
    const metrics = request.trace ? {
        requestId: request.requestId, settings, files: 0, candidates: 0, matched: 0,
        batches: [], serializeMs: 0, readMs: 0, triangulateMs: 0, writeMs: 0,
        matchedIds: [], failedIds: [], missingFiles: [], invalidIds: [],
    } : null;
    if (metrics) {
        const summary = path.resolve(directory, "../..", "summary.json");
        metrics.snapshot = fs.existsSync(summary) ? JSON.parse(fs.readFileSync(summary)).asOf : null;
    }
    if (!fs.existsSync(directory)) {
        ws.send(JSON.stringify({ type: "error", message: "Building tiles are unavailable for this city." }));
        return;
    }
    const centerLon = (bbox.minLon + bbox.maxLon) / 2;
    const centerLat = (bbox.minLat + bbox.maxLat) / 2;
    const strategy = request.index ?? (request.coverage === "viewport" ? "overlap" : "center");
    const clipped = strategy !== "center" || request.index !== undefined || request.exact;
    let lastProgress = 0;
    const indexProgress = (count, total) => {
        if (performance.now() - lastProgress < 1000) return;
        lastProgress = performance.now();
        ws.send(JSON.stringify({ type: "status", message: "indexing", count, total }));
    };
    const selected = request.index || res === 8
        ? await indexedFiles(directory, cities[request.city ?? "seattle"], strategy, res, bbox, signal, indexProgress) : null;
    const cellIds = selected ? [...selected.keys()] : selectTiles(bbox, res, clipped);
    if (metrics) {
        metrics.strategy = strategy;
        metrics.res = res;
        metrics.scannedRows = 0;
    }
    const tiles = cellIds.map(id => {
        const [lat, lon] = h3.cellToLatLng(id);
        return { id, distance: (lon - centerLon) ** 2 + (lat - centerLat) ** 2 };
    }).sort((a, b) => a.distance - b.distance);

    if (metrics) metrics.indexMs = performance.now() - started;
    let sent = 0;
    let errors = 0;
    let tilesProcessed = 0;
    function status(message) {
        const status = { type: "status", message, tiles: tiles.length, tilesProcessed, sent, errors };
        if (metrics && message === "completed") {
            metrics.elapsedMs = performance.now() - started;
            metrics.writeMs -= metrics.serializeMs;
            metrics.memory = process.memoryUsage();
            status.metrics = metrics;
        }
        ws.send(JSON.stringify(status), { compress: false });
    }

    status("started");
    let lastFlush = Date.now();
    let batch = [];
    async function flush(reason) {
        if (!batch.length || signal.aborted) return;
        const before = metrics && performance.now();
        await sendBatch(ws, layer, batch, metrics, reason, !!overview);
        if (metrics) metrics.writeMs += performance.now() - before;
        sent += batch.length;
        batch = [];
        lastFlush = Date.now();
    }

    for (const tile of tiles) {
        if (signal.aborted) return;
        const files = directories.map(dir => path.join(dir, `${tile.id}.ndjson`)).filter(file => fs.existsSync(file));
        if (!files.length && metrics) metrics.missingFiles.push(tile.id);
        for (const file of files) {
            if (coveredFiles.has(file)) continue;
            let fullyCovered = overview;
            if (metrics) metrics.files++;
            let readStart = metrics && performance.now();
            let row = 0;
            for await (const feature of readNdjsonTile(file, signal)) {
                if (metrics) {
                    metrics.scannedRows++;
                    metrics.readMs += performance.now() - readStart;
                    readStart = performance.now();
                }
                if (signal.aborted) return;
                if (selected && !selected.get(tile.id).has(row++)) {
                    if (metrics) readStart = performance.now();
                    continue;
                }
                if (metrics) metrics.candidates++;
                try {
                    if (loaded?.has(tile.id) && footprintOverlaps(feature, previous)) continue;
                    if (clipped && !footprintOverlaps(feature, bbox)) {
                        fullyCovered = false;
                        if (metrics) readStart = performance.now();
                        continue;
                    }
                    if (request.exact) {
                        const hit = exactHit(feature, bbox);
                        if (!hit) {
                            if (metrics && hit === null) metrics.invalidIds.push(feature.properties?.osm_id ?? null);
                            if (metrics) readStart = performance.now();
                            continue;
                        }
                    }
                    if (metrics) {
                        metrics.matched++;
                        metrics.matchedIds.push(feature.properties?.osm_id ?? null);
                    }
                    const before = metrics && performance.now();
                    batch.push(prepareBuilding(feature, tile.id));
                    if (metrics) metrics.triangulateMs += performance.now() - before;
                } catch {
                    fullyCovered = false;
                    errors++;
                    if (metrics) metrics.failedIds.push(feature.properties?.osm_id ?? null);
                    continue;
                }
                // Prioritize the first visible buildings, then amortize later writes.
                const reason = flushReason(settings, sent, batch.length, Date.now() - lastFlush);
                if (reason) await flush(reason);
                if (metrics) readStart = performance.now();
            }
            if (fullyCovered) coveredFiles.add(file);
        }
        await flush("tile");
        if (signal.aborted) return;
        tilesProcessed++;
        status("progress");
    }
    status("completed");
    if (overview) return { city: request.city, bbox, coveredFiles };
}

wss.on("connection", ws => {
    let current = null;
    let priorStream;

    ws.on("message", async raw => {
        let request;
        try {
            request = JSON.parse(raw.toString());
        } catch {
            ws.send(JSON.stringify({ type: "error", message: "Invalid JSON" }));
            return;
        }
        if (request?.type === "stop") {
            current?.abort();
            current = null;
            ws.send(JSON.stringify({ type: "status", message: "stopped" }));
            return;
        }
        if (request?.type !== "start" && request?.type !== "study-region-v1") {
            ws.send(JSON.stringify({ type: "error", message: "Unknown message type" }));
            return;
        }
        if (current) return;

        if (!Object.hasOwn(cities, request.city ?? "seattle")) {
            ws.send(JSON.stringify({ type: "error", message: "Unknown city" }));
            return;
        }

        const bounds = request.bbox;
        if (!bounds || ![bounds.minLon, bounds.maxLon, bounds.minLat, bounds.maxLat].every(Number.isFinite)) {
            ws.send(JSON.stringify({ type: "error", message: "bbox invalid" }));
            return;
        }
        try {
            batchOptions(request);
            const prior = request.exclude;
            if (prior != null && (![prior.minLon, prior.minLat, prior.maxLon, prior.maxLat].every(Number.isFinite) ||
                prior.minLon < bounds.minLon || prior.maxLon > bounds.maxLon || prior.minLon >= prior.maxLon ||
                prior.minLat < bounds.minLat || prior.maxLat > bounds.maxLat || prior.minLat >= prior.maxLat)) {
                throw new Error("Invalid previous bounds");
            }
            if (request.exact !== undefined && typeof request.exact !== "boolean") throw new Error("Invalid exact flag");
            if (request.index !== undefined && !strategies.includes(request.index)) throw new Error("Invalid index");
            if (![7, 8].includes(request.res ?? 7) || (request.layer ?? "gis_osm_buildings_a_free_1") !== "gis_osm_buildings_a_free_1") {
                throw new Error("Invalid layer or resolution");
            }
        } catch (error) {
            ws.send(JSON.stringify({ type: "error", message: error.message }));
            return;
        }
        const task = new AbortController();
        current = task;
        try {
            if (request.type === "study-region-v1") {
                const { streamRegion } = await import("./reconstruction/region-stream.js");
                await streamRegion(ws, request, TILE_ROOT, readNdjsonTile, task.signal);
                return;
            }
            const result = await streamTiles(ws, request, task.signal, priorStream);
            if (current === task) priorStream = result;
        } catch (error) {
            if (!task.signal.aborted && ws.readyState === WebSocket.OPEN) {
                console.error("Tile stream failed:", error);
                ws.send(JSON.stringify({ type: "error", message: "Tile stream failed" }));
            }
        } finally {
            if (current === task) current = null;
        }
    });

    ws.on("close", () => current?.abort());
    ws.on("error", () => current?.abort());
});

export { server, wss };
const listening = once(wss, "listening");
server.listen(PORT, "127.0.0.1");
await listening;
console.log(`WS server listening on ${server.address().port}`);
