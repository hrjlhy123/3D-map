import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { cities } from "../function/cities.js";

const hash = data => createHash("sha256").update(data).digest("hex");
const files = {};
const sources = {};
for (const name of ["function", "tools", "test", "shader", "css", "research"]) {
    for (const file of fs.readdirSync(name, { recursive: true })) {
        const key = path.join(name, file).replaceAll("\\", "/");
        if (key.endsWith("manifest.json") || key.includes("old & tool/") || !fs.statSync(key).isFile()) continue;
        const content = fs.readFileSync(key);
        const target = name === "research" ? files : sources;
        target[key] = { bytes: content.length, sha256: hash(content) };
    }
}
for (const key of ["index.html", "package.json", "package-lock.json"]) {
    const data = fs.readFileSync(key);
    sources[key] = { bytes: data.length, sha256: hash(data) };
}
const sourceRows = ["city,snapshot,records,occupied1kmCells,cellFraction,groundTruthCoverage,reference"];
const stages = ["city,query,expected,selected,missingQuery,extraQuery,received,uploaded,submitted,visibleWebGPU,visibleThree,records"];
for (const city of Object.keys(cities)) {
    const source = JSON.parse(fs.readFileSync("data_hex_tiles/cities/" + city + "/summary.json"));
    const data = JSON.parse(gunzipSync(fs.readFileSync("research/spatial/" + city + ".json.gz")));
    sourceRows.push([city, source.asOf, source.features, source.occupiedKmCells, source.occupiedKmCells / 900,
        "NA", "spatial/" + city + ".json.gz"].join(","));
    const record = JSON.parse(gunzipSync(fs.readFileSync("research/open/" + city + "-three.json.gz")));
    const q = data.queries.find(query => query.name === "center");
    const selected = new Set(record.server.matchedIds);
    const expected = new Set(q.expected);
    if (JSON.stringify(q.bbox) !== JSON.stringify(record.request.bbox)) throw Error("Different bounds " + city);
    stages.push([city, "center", expected.size, selected.size, q.expected.filter(id => !selected.has(id)).length,
        [...selected].filter(id => !expected.has(id)).length, record.receivedIds.length, record.uploadedIds.length,
        record.submittedIds.length, record.comparison.webgpuIds.length, record.comparison.threeIds.length,
        "open/" + city + "-three.json.gz"].join(","));
}
for (const [name, rows] of [["sources", sourceRows], ["stages", stages]]) {
    const key = "research/" + name + ".csv";
    const text = rows.join("\n") + "\n";
    fs.writeFileSync(key, text);
    files[key] = { bytes: Buffer.byteLength(text), sha256: hash(text) };
}
const manifest = { baseline: "b1ee981", snapshot: "261228", node: process.version, created: new Date().toISOString(),
    note: "Source hashes reflect the working tree at packaging, not a claim of an identical revision for all earlier runs.",
    sources, files };
fs.writeFileSync("research/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
