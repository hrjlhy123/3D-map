import fs from "node:fs";
import { cities, viewBounds } from "../function/cities.js";

const rows = ["product,city,lon,lat,minLon,minLat,maxLon,maxLat,viewport,heading,pitch,cache,mode,interactiveMs,panMs,zoomMs,stableMs,permission"];
for (const product of ["Google Maps", "Apple Maps", "AMap", "Baidu Maps", "OpenStreetMap"]) {
    for (const [id, city] of Object.entries(cities)) {
        const bbox = viewBounds(city.center, 1260 / Math.tan(Math.PI / 12), 1);
        for (const cache of ["cold", "warm"]) {
            for (const pitch of [0, 45]) {
                rows.push([product, id, ...city.center, ...Object.values(bbox), "1620x1000", 0, pitch, cache,
                    "NA", "NA", "NA", "NA", "NA", "NA"].join(","));
            }
        }
    }
}
fs.writeFileSync("research/products-tasks.csv", rows.join("\n") + "\n");
