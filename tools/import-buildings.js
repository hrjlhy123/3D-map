import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { latLngToCell } from "h3-js";
import { cities, metersPerDegree } from "../function/cities.js";
import { buildingSource } from "./geofabrik.js";
import { readBuildings } from "./shapefile.js";

const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { snapshot: { type: "string", default: "261228" }, "keep-cache": { type: "boolean" } },
});
const targets = positionals.length === 1 && positionals[0] === "all" ? Object.keys(cities) : positionals;
if (!targets.length || targets.some(id => !Object.hasOwn(cities, id)) || !/^\d{6}$/.test(values.snapshot)) {
    throw new Error("Usage: node tools/import-buildings.js <city ... | all> [--snapshot YYMMDD] [--keep-cache]");
}

const root = path.resolve(process.env.TILE_ROOT ?? "data_hex_tiles", "cities");
const layer = "gis_osm_buildings_a_free_1";
const sideKm = 30;
const resolution = 7;
fs.mkdirSync(root, { recursive: true });

async function build(id) {
    const output = path.join(root, id);
    if (fs.existsSync(output)) {
        const existing = JSON.parse(fs.readFileSync(path.join(output, "summary.json"), "utf8"));
        if (existing.snapshot !== values.snapshot) throw new Error(`Existing snapshot at ${output}. Use another TILE_ROOT.`);
        console.log(`Already imported ${id} (${existing.features} buildings)`);
        return;
    }
    const center = cities[id].center;
    const [lon, lat] = center;
    const [mx, my] = metersPerDegree(lat);
    const dx = sideKm * 500 / mx, dy = sideKm * 500 / my;
    const bounds = { minLon: lon - dx, minLat: lat - dy, maxLon: lon + dx, maxLat: lat + dy };
    const source = await buildingSource(id, values.snapshot);
    const temp = fs.mkdtempSync(path.join(root, `.${id}-`));
    const dest = path.join(temp, layer, `r${resolution}`);
    fs.mkdirSync(dest, { recursive: true });
    const stats = {
        id, center, bounds, sideKm, snapshot: values.snapshot, source: source.url, asOf: source.asOf,
        sourceRecords: 0, features: 0, invalid: 0, missingType: 0, missingId: 0, duplicateIds: 0,
        multipart: 0, withHoles: 0, tiles: 0, bytes: 0, occupiedKmCells: 0,
    };
    const cells = new Set(), ids = new Set();
    const buckets = new Map();
    let buffered = 0;
    function flush() {
        for (const [tile, lines] of buckets) {
            const data = lines.join("");
            fs.appendFileSync(path.join(dest, tile + ".ndjson"), data);
            stats.bytes += Buffer.byteLength(data);
        }
        buckets.clear();
        buffered = 0;
    }
    function add(feature, x, y) {
        const tile = latLngToCell(y, x, resolution);
        const props = feature.properties;
        Object.assign(props, { __cLat: y, __cLon: x, __h3: tile });
        if (!props.osm_id) stats.missingId++;
        else if (ids.has(props.osm_id)) stats.duplicateIds++;
        else ids.add(props.osm_id);
        if (!props.type) stats.missingType++;
        const multi = feature.geometry.type === "MultiPolygon";
        const polygons = multi ? feature.geometry.coordinates : [feature.geometry.coordinates];
        if (multi) stats.multipart++;
        if (polygons.some(poly => poly.length > 1)) stats.withHoles++;
        cells.add(Math.floor((x - bounds.minLon) * mx / 1000) + sideKm * Math.floor((y - bounds.minLat) * my / 1000));
        if (!buckets.has(tile)) buckets.set(tile, []);
        buckets.get(tile).push(JSON.stringify(feature) + "\n");
        stats.features++;
        if (++buffered >= 16000) flush();
    }
    for (const layer of source.data) await readBuildings(layer, bounds, add, stats);
    flush();
    if (!stats.features) throw new Error(`No buildings in ${id}`);
    // Match the original Seattle ordering within each H3 cell.
    const tiles = fs.readdirSync(dest);
    for (const tile of tiles) {
        const file = path.join(dest, tile);
        const rows = fs.readFileSync(file, "utf8").trimEnd().split("\n").map(line => {
            const { __cLat, __cLon } = JSON.parse(line).properties;
            return { line, __cLat, __cLon };
        });
        rows.sort((a, b) => b.__cLat - a.__cLat || a.__cLon - b.__cLon);
        fs.writeFileSync(file, rows.map(row => row.line).join("\n") + "\n");
    }
    stats.tiles = tiles.length;
    stats.occupiedKmCells = cells.size;
    fs.writeFileSync(path.join(temp, "summary.json"), JSON.stringify(stats, null, 2) + "\n");
    fs.renameSync(temp, output);
    if (!values["keep-cache"]) source.cleanup();
    console.log(JSON.stringify(stats));
}

for (const id of targets) await build(id);
