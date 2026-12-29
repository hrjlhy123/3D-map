import fs from "fs";
import path from "path";
import http from "http";
import { once } from "node:events";
import WebSocket, { WebSocketServer } from "ws";

import { geojsonToIndices } from "./algorithm/earcut.js";
import { cities } from "./cities.js";
import { footprintOverlaps, selectTiles } from "./algorithm/tile-query.js";

import * as h3 from "h3-js";

import readline from "readline";

async function* readNdjsonTile(filePath) {
    const rs = fs.createReadStream(filePath, { encoding: "utf8" });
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
const wss = new WebSocketServer({ server })

// Await writes to preserve batch order through the final completion message.
function sendBatch(ws, layer, features) {
    const payload = JSON.stringify({ type: "batch", layer, features });
    return new Promise((resolve, reject) => {
        ws.send(payload, error => error ? reject(error) : resolve());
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

async function streamTiles(ws, request, signal) {
    const { bbox, res = 7, layer = "gis_osm_buildings_a_free_1" } = request;
    const directory = tileDirectory(request, layer, res);
    if (!fs.existsSync(directory)) {
        ws.send(JSON.stringify({ type: "error", message: "Building tiles are unavailable for this city." }));
        return;
    }
    const centerLon = (bbox.minLon + bbox.maxLon) / 2;
    const centerLat = (bbox.minLat + bbox.maxLat) / 2;
    const clipped = request.coverage === "viewport";
    const cellIds = selectTiles(bbox, res, clipped);
    const tiles = cellIds.map(id => {
        const [lat, lon] = h3.cellToLatLng(id);
        return { id, distance: (lon - centerLon) ** 2 + (lat - centerLat) ** 2 };
    }).sort((a, b) => a.distance - b.distance);

    let sent = 0;
    let errors = 0;
    let tilesProcessed = 0;
    function status(message) {
        ws.send(JSON.stringify({
            type: "status", message, tiles: tiles.length, tilesProcessed, sent, errors,
        }));
    }

    status("started");
    let lastFlush = Date.now();
    let batch = [];
    async function flush() {
        if (!batch.length || signal.aborted) return;
        await sendBatch(ws, layer, batch);
        sent += batch.length;
        batch = [];
        lastFlush = Date.now();
    }

    for (const tile of tiles) {
        if (signal.aborted) return;
        const file = path.join(directory, `${tile.id}.ndjson`);
        if (fs.existsSync(file)) {
            for await (const feature of readNdjsonTile(file)) {
                if (signal.aborted) return;
                try {
                    if (clipped && !footprintOverlaps(feature, bbox)) continue;
                    batch.push(prepareBuilding(feature, tile.id));
                } catch {
                    errors++;
                    continue;
                }
                // Prioritize the first visible buildings, then amortize later writes.
                if (batch.length >= (sent ? 512 : 64) || Date.now() - lastFlush >= 60) {
                    await flush();
                }
            }
        }
        await flush();
        if (signal.aborted) return;
        tilesProcessed++;
        status("progress");
    }
    status("completed");
}

wss.on("connection", ws => {
    let current = null;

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
        if (request?.type !== "start") {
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
        const task = new AbortController();
        current = task;
        try {
            await streamTiles(ws, request, task.signal);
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

const listening = once(wss, "listening");
server.listen(PORT, "127.0.0.1");
await listening;
console.log(`WS server listening on ${server.address().port}`);
