import fs from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { csv, percentile } from "../function/stream-log.js";

const root = "research";
const rows = [];
const ids = new Map();
const optical = [];
const reference = new Map();
const difference = (a, b) => {
    const set = new Set(b);
    return a.filter(id => !set.has(id));
};
for (const folder of ["matched", "full", "open"]) {
    const dir = path.join(root, folder);
    if (!fs.existsSync(dir)) continue;
    for (const file of fs.readdirSync(dir).filter(file => file.endsWith(".json.gz"))) {
        const source = folder + "/" + file;
        const r = JSON.parse(gunzipSync(fs.readFileSync(path.join(root, source))));
        const { city, batch, warmup } = r.task;
        if (warmup) continue;
        const server = r.server;
        const sent = server?.matchedIds.filter(id => !server.failedIds.includes(id));
        let oracle;
        if (r.renderer === "classic") {
            const location = path.join(root, "spatial", city + ".json.gz");
            if (!reference.has(city) && fs.existsSync(location)) {
                const data = JSON.parse(gunzipSync(fs.readFileSync(location)));
                reference.set(city, data.queries.find(q => q.name === "center"));
            }
            oracle = reference.get(city);
            if (oracle && JSON.stringify(oracle.bbox) !== JSON.stringify(r.request.bbox)) throw Error("Window mismatch " + source);
        }
        const actual = r.batches.map(t => t.count);
        const serverCounts = server?.batches.map(t => t.count);
        const row = {
            source, requestId: r.request.requestId, city, renderer: r.renderer, upload: r.upload,
            reference: oracle ? "spatial/" + city + ".json.gz#/queries/1" : null,
            expected: oracle?.expected.length,
            missedQuery: oracle ? difference(oracle.expected, server.matchedIds).length : null,
            extraQuery: oracle ? difference(server.matchedIds, oracle.expected).length : null,
            missedSubmitted: oracle ? difference(oracle.expected, r.submittedIds).length : null,
            batch: batch ?? r.request.batch, limit: r.limit, first: r.request.first, flushMs: r.request.flushMs,
            candidates: server?.candidates, files: server?.files, matched: server?.matched,
            failed: server?.failedIds.length, received: r.receivedIds.length, uploaded: r.uploadedIds.length,
            submitted: r.submittedIds?.length, missingTransfer: sent ? difference(sent, r.receivedIds).length : null,
            extraTransfer: sent ? difference(r.receivedIds, sent).length : null,
            missingUpload: difference(r.receivedIds, r.uploadedIds).length,
            actualBatches: actual.length, meanBatch: r.receivedIds.length / actual.length,
            maxBatch: Math.max(...actual), batchMatch: server ? JSON.stringify(actual) === JSON.stringify(serverCounts) : null,
            payloadBytes: r.payloadBytes, uploadBytes: r.memory.bytes, writes: r.memory.calls,
            firstBatchMs: r.firstBatchMs, firstFrameMs: r.firstFrameMs, streamEndMs: r.streamEndMs,
            completeFrameMs: r.completeFrameMs, frameP50: r.frameP50, frameP95: r.frameP95,
            gpuSceneP50: percentile(r.gpu.map(sample => sample.scene).filter(Number.isFinite), .5),
            readMs: server?.readMs, triangulateMs: server?.triangulateMs, serializeMs: server?.serializeMs,
            decodeMs: r.decodeMs, uploadMs: r.uploadMs, hash: r.idHash, drawIndices: r.drawnIndices,
            errors: r.validationErrors.length, adapter: r.adapter,
        };
        if (folder === "matched" || (folder === "full" && r.renderer === "mystery")) {
            rows.push(row);
            if (r.renderer === "classic") {
                const previous = ids.get(city);
                const key = JSON.stringify([r.idHash, r.drawnIndices, r.totalIndices, r.screen, r.camera, r.submittedIds, r.uploadedIds]);
                if (previous && previous !== key) throw Error("Scene mismatch: " + source);
                ids.set(city, key);
            }
        } else if (r.comparison) {
            const { samples, webgpuIds, threeIds, differingPixels, width, height } = r.comparison;
            optical.push({ source, city, webgpu: webgpuIds.length, three: threeIds.length,
                onlyWebGPU: difference(webgpuIds, threeIds).length, onlyThree: difference(threeIds, webgpuIds).length,
                differingPixels, pixels: width * height, webgpuMs: percentile(samples.webgpu, .5),
                threeMs: percentile(samples.three, .5) });
        }
    }
}
function save(name, data) {
    if (!data.length) return;
    fs.writeFileSync(path.join(root, name + ".csv"), data.map((entry, i) => {
        const lines = csv(entry).split("\r\n");
        return i ? lines[1] : lines.slice(0, 2).join("\r\n");
    }).join("\r\n") + "\r\n");
}
save("streams", rows);
save("renderers", optical);
const classic = rows.filter(row => row.renderer === "classic");
const points = [];
for (const city of ids.keys()) {
    for (const upload of ["scatter", "append", "rewrite"]) {
        const runs = classic.filter(row => row.city === city && row.upload === upload);
        for (const row of runs) points.push({ city, upload, batch: row.batch, ms: row.completeFrameMs, source: row.source });
    }
}
save("chart-data", points);
const max = Math.max(...points.map(point => point.ms));
const colors = { scatter: "#126287", append: "#158051", rewrite: "#ba4d29" };
const svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="740" viewBox="0 0 1120 740">',
    '<rect width="100%" height="100%" fill="white"/>',
    '<g font-family="Arial,sans-serif" fill="#1c2f40" font-size="14">',
    '<text x="30" y="34" font-size="21">Complete GPU frame after stream request (ms)</text>',
    '<text x="30" y="60">First batch 64 · 60 ms flush threshold · 2.52 km square · one run per configuration</text>'];
Object.keys(colors).forEach((name, i) => svg.push('<text x="' + (760 + i * 110) + '" y="34" fill="' + colors[name] + '">' + name + '</text>'));
[...ids.keys()].forEach((city, i) => {
    const x = 32 + i % 3 * 365;
    const y = 100 + Math.floor(i / 3) * 210;
    const runs = points.filter(point => point.city === city);
    const top = Math.ceil(Math.max(...runs.map(point => point.ms)) / 100) * 100;
    svg.push('<g transform="translate(' + x + ',' + y + ')"><text x="0" y="0" font-weight="bold">' + city + '</text>');
    for (const val of [0, top / 2, top]) {
        const py = 150 - val / top * 125;
        svg.push('<text x="0" y="' + (py + 4) + '" font-size="11">' + val + '</text><path stroke="#d0d9e0" d="M40 ' + py + 'H340"/>');
    }
    for (const [j, batch] of [64,128,256,512,1024,2048].entries()) {
        svg.push('<text x="' + (65 + j * 49) + '" y="170" text-anchor="middle" font-size="11">' + batch + '</text>');
        for (const [k, upload] of Object.keys(colors).entries()) {
            const point = runs.find(p => p.batch === batch && p.upload === upload);
            if (!point) continue;
            const height = point.ms / top * 125;
            svg.push('<rect x="' + (47 + j * 49 + k * 12) + '" y="' + (150 - height) + '" width="11" height="' + height + '" fill="' + colors[upload] + '"><title>' + point.source + ' ' + point.ms.toFixed(1) + ' ms</title></rect>');
        }
    }
    svg.push('</g>');
});
svg.push('</g></svg>');
fs.writeFileSync(path.join(root, "stream-times.svg"), svg.join("\n"));
console.log({ rows: rows.length, matchedScenes: ids.size, optical: optical.length, max,
    missing: rows.filter(row => row.missingTransfer || row.missingUpload || row.errors || row.batchMatch === false).length });
