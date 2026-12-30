import { buildMysteryBuildings, prepareMysteryBuilding } from "./buildings.js";
import { buildMysteryStreets } from "./streets.js";
import { cityById, metersPerDegree } from "../cities.js";

let origin;
let metres;
const regionRadius = 1260;
const buildingLimit = 22_000;
const byteLimit = 96 * 1024 * 1024;
const encoder = new TextEncoder();
let socket;
let generation = 0;
let buildings = [];
let received = 0;
let bytes = 0;
let payloadBytes = 0;
let seen = new Set();
let request;
let timer;
let metrics;
let matched;
let started;

const project = (lon, lat) => [(lon - origin[0]) * metres[0], (lat - origin[1]) * metres[1]];
const unproject = (x, y) => [origin[0] + x / metres[0], origin[1] + y / metres[1]];

function send(type, data = {}, transfer = []) {
    postMessage({ type, generation, ...data }, transfer);
}

function stop() {
    clearTimeout(timer);
    if (!socket) return;
    const old = socket;
    socket = undefined;
    old.close();
}

function start(next) {
    stop();
    request = next;
    started = performance.now();
    metrics = next.options?.trace ? { batches: [], receivedIds: [], uploadedIds: [], decodeMs: 0, meshMs: 0 } : null;
    matched = null;
    origin = cityById(next.city).mysteryOrigin;
    metres = next.city === "seattle" ? [75_126, 111_180] : metersPerDegree(origin[1]);
    generation = next.generation;
    buildings = [];
    seen = new Set();
    received = 0;
    bytes = 0;
    payloadBytes = 0;
    const { x, y } = next;
    const [minLon, minLat] = unproject(x - regionRadius, y - regionRadius);
    const [maxLon, maxLat] = unproject(x + regionRadius, y + regionRadius);
    const bbox = { minLon, minLat, maxLon, maxLat };
    const query = {
        type: "start", city: next.city, dataset: next.dataset, bbox,
        layer: "gis_osm_buildings_a_free_1", res: 7, coverage: "viewport",
        ...next.options,
    };
    send("region", { bbox, query });
    const stream = new WebSocket(next.url);
    socket = stream;
    const fail = () => {
        if (socket !== stream) return;
        stop();
        send("streamError");
    };
    const waitForData = () => {
        clearTimeout(timer);
        timer = setTimeout(fail, 25_000);
    };
    waitForData();
    stream.onopen = () => stream.send(JSON.stringify(query));
    stream.onerror = fail;
    stream.onclose = fail;
    stream.onmessage = ({ data }) => {
        if (socket !== stream) return;
        waitForData();
        try {
            const arrivalMs = performance.now() - started;
            const event = JSON.parse(data);
            if (event.type === "error") {
                fail();
            } else if (event.type === "status" && event.message === "completed") {
                matched = event.metrics;
                finish();
            } else if (event.type === "batch" && Array.isArray(event.features)) {
                received += event.features.length;
                const decodeMs = metrics && performance.now() - started - arrivalMs;
                const bytes = encoder.encode(data).byteLength;
                payloadBytes += bytes;
                if (metrics) {
                    metrics.decodeMs += decodeMs;
                    metrics.batches.push({ arrivalMs, count: event.features.length, bytes, decodeMs });
                    for (const feature of event.features) metrics.receivedIds.push(feature.id?.osm ?? null);
                }
                const before = performance.now();
                append(event.features);
                if (metrics) metrics.meshMs += performance.now() - before;
            }
        } catch (error) {
            console.error("Mystery building stream:", error);
            fail();
        }
    };
}

function finish(limit = null) {
    stop();
    if (metrics) {
        metrics.server = matched;
        metrics.limit = limit;
        metrics.streamEndMs = performance.now() - started;
        metrics.uploadedIds = buildings.map(building => building.id?.osm ?? null);
    }
    send("complete", { received, count: buildings.length, payloadBytes, metrics });
}

function append(features) {
    const batch = [];
    const bounds = [Infinity, Infinity, -Infinity, -Infinity];
    const { x, y } = request;
    for (const feature of features) {
        const building = prepareMysteryBuilding(feature, project);
        if (!building || building.minX > x + regionRadius || building.maxX < x - regionRadius ||
            building.minY > y + regionRadius || building.maxY < y - regionRadius) continue;
        const key = feature.id?.osm;
        if (key != null && seen.has(key)) continue;
        if (key != null) seen.add(key);
        building.renderId = buildings.length + batch.length + 1;
        batch.push(building);
        bounds[0] = Math.min(bounds[0], building.minX);
        bounds[1] = Math.min(bounds[1], building.minY);
        bounds[2] = Math.max(bounds[2], building.maxX);
        bounds[3] = Math.max(bounds[3], building.maxY);
        if (buildings.length + batch.length >= buildingLimit) break;
    }
    if (!batch.length) return;
    const { vertices, indices } = buildMysteryBuildings(batch);
    const size = vertices.byteLength + indices.byteLength;
    if (bytes + size > byteLimit) {
        finish("96 MiB");
        return;
    }
    bytes += size;
    for (const building of batch) buildings.push(building);
    send("mesh", { vertices, indices, bounds, received, count: buildings.length,
        ids: metrics ? batch.map(building => building.id?.osm ?? null) : undefined },
        [vertices.buffer, indices.buffer]);
    if (buildings.length >= buildingLimit) finish("22000 buildings");
}

function details({ x, y, revision, nearProps }) {
    const nearby = buildings.filter(b => b.minX < x + 215 && b.maxX > x - 215 &&
        b.minY < y + 215 && b.maxY > y - 215);
    const props = buildMysteryBuildings(nearby, { propsOnly: true, detailOrigin: [x, y] });
    const streets = buildMysteryStreets(nearby, x, y, { nearProps });
    const reflectors = buildMysteryBuildings(nearby.filter(b => b.minX < x + 108 && b.maxX > x - 108 &&
        b.minY < y + 108 && b.maxY > y - 108));
    let origin = null;
    for (const [dx, dy] of [[0, 0], [7, 0], [-7, 0], [0, 7], [0, -7], [14, 0], [-14, 0], [0, 14], [0, -14]]) {
        const px = x + dx, py = y + dy;
        if (nearby.every(b => px < b.minX - 1.5 || px > b.maxX + 1.5 || py < b.minY - 1.5 || py > b.maxY + 1.5)) {
            origin = [px, py, 4.2];
            break;
        }
    }
    send("details", { props, streets, reflectors, origin, revision }, [
        props.vertices.buffer, props.indices.buffer, streets.vertices.buffer, streets.indices.buffer,
        reflectors.vertices.buffer, reflectors.indices.buffer,
    ]);
}

function inRing(x, y, points, start, end) {
    let inside = false;
    for (let i = start, j = end - 1; i < end; j = i++) {
        const a = points[i];
        const b = points[j];
        if ((a[1] > y) !== (b[1] > y) && x < a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) {
            inside = !inside;
        }
    }
    return inside;
}

function pick({ eye, ray, revision }) {
    let closest = 1600;
    let selected = null;
    for (const b of buildings) {
        const reachX = eye[0] + ray[0] * closest;
        const reachY = eye[1] + ray[1] * closest;
        if (b.minX > Math.max(eye[0], reachX) || b.maxX < Math.min(eye[0], reachX) ||
            b.minY > Math.max(eye[1], reachY) || b.maxY < Math.min(eye[1], reachY)) continue;
        for (const part of b.parts) {
            const { points, holes } = part;
            const rings = [0, ...holes, points.length];
            const roofT = (b.height - eye[2]) / ray[2];
            if (roofT > 0 && roofT < closest) {
                const x = eye[0] + ray[0] * roofT;
                const y = eye[1] + ray[1] * roofT;
                if (inRing(x, y, points, 0, rings[1]) &&
                    !holes.some((start, i) => inRing(x, y, points, start, rings[i + 2]))) {
                    closest = roofT;
                    selected = b;
                }
            }
            for (let ring = 1; ring < rings.length; ring++) {
                for (let a = rings[ring - 1], j = rings[ring] - 1; a < rings[ring]; j = a++) {
                    const [ax, ay] = points[a];
                    const [bx, by] = points[j];
                    const dx = bx - ax;
                    const dy = by - ay;
                    const k = ray[0] * dy - ray[1] * dx;
                    if (Math.abs(k) < 1e-7) continue;
                    const px = ax - eye[0];
                    const py = ay - eye[1];
                    const t = (px * dy - py * dx) / k;
                    const along = (px * ray[1] - py * ray[0]) / k;
                    const z = eye[2] + ray[2] * t;
                    if (t > 0 && t < closest && along >= 0 && along <= 1 && z >= 0 && z <= b.height) {
                        closest = t;
                        selected = b;
                    }
                }
            }
        }
    }
    if (!selected) {
        send("pick", { building: null, revision });
        return;
    }
    const [longitude, latitude] = unproject(selected.x, selected.y);
    send("pick", { revision, building: {
        gpuId: selected.renderId,
        osmId: selected.id?.osm ?? null,
        buildingId: selected.id?.osm ?? `Building ${selected.renderId}`,
        h3Cell: selected.id?.h3 ?? null,
        propertyType: selected.properties["building:use"] ?? selected.properties.building ?? selected.properties.type,
        heightMeters: selected.height,
        longitude,
        latitude,
        simulatedAppearance: true,
    } });
}

onmessage = ({ data }) => {
    if (data.type === "start") start(data);
    else if (data.generation === generation) {
        if (data.type === "details") {
            try {
                details(data);
            } catch (error) {
                console.warn("Mystery street detail:", error);
                send("detailError", { revision: data.revision });
            }
        } else if (data.type === "pick") pick(data);
    }
};
