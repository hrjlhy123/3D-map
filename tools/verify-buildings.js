import fs from "node:fs";
import path from "node:path";
import { latLngToCell } from "h3-js";
import { cities, studyBounds } from "../function/cities.js";
import { geojsonToIndices } from "../function/algorithm/earcut.js";
import { footprintOverlaps, selectTiles } from "../function/algorithm/tile-query.js";

import { verifySpatial } from "./spatial-verification.js";

if (process.argv[2] === "--spatial") {
    verifySpatial(process.argv.length > 3 ? process.argv.slice(3) : Object.keys(cities));
} else {
    const root = path.resolve(process.env.TILE_ROOT ?? "data_hex_tiles", "cities");
    const results = [];
    for (const [id, city] of Object.entries(cities)) {
        const folder = path.join(root, id);
        const summary = JSON.parse(fs.readFileSync(path.join(folder, "summary.json"), "utf8"));
        const dir = path.join(folder, "gis_osm_buildings_a_free_1", "r7");
        const bounds = studyBounds(city);
        const classic = new Set(selectTiles(bounds, 7, false));
        const viewport = new Set(selectTiles(bounds, 7, true));
        const counts = {
            features: 0, bytes: 0, earcutErrors: 0, reference: 0, classic: 0,
            classicMissed: 0, classicOutside: 0, viewport: 0, viewportMissed: 0,
        };
        const files = fs.readdirSync(dir).filter(file => file.endsWith(".ndjson"));
        for (const file of files) {
            const tile = path.basename(file, ".ndjson");
            const data = fs.readFileSync(path.join(dir, file));
            counts.bytes += data.length;
            for (const row of data.toString("utf8").trimEnd().split("\n")) {
                const feature = JSON.parse(row);
                const { __cLat, __cLon, __h3 } = feature.properties;
                if (__h3 !== tile || latLngToCell(__cLat, __cLon, 7) !== tile) throw new Error(`Wrong tile in ${file}`);
                counts.features++;
                const parts = geojsonToIndices(feature);
                if (!parts.some(part => part.indices.length >= 3)) {
                    counts.earcutErrors++;
                    continue;
                }
                const inside = footprintOverlaps(feature, bounds);
                if (inside) counts.reference++;
                if (classic.has(tile)) {
                    counts.classic++;
                    if (!inside) counts.classicOutside++;
                } else if (inside) counts.classicMissed++;
                if (inside && viewport.has(tile)) counts.viewport++;
                else if (inside) counts.viewportMissed++;
            }
        }
        if (counts.features !== summary.features || counts.bytes !== summary.bytes || files.length !== summary.tiles) {
            throw new Error(`Incomplete tile set for ${id}`);
        }
        results.push({ ...summary, viewBounds: bounds, view: counts });
        console.log(id, counts);
    }
    fs.writeFileSync(path.join(root, "comparison.json"), JSON.stringify(results, null, 2) + "\n");
}
