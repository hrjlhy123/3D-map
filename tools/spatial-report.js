import fs from "node:fs";
import { gunzipSync } from "node:zlib";
import { cities } from "../function/cities.js";

const lines = ["city,window,strategy,res,phase,expected,actual,missed,extra,recall,precision,candidates,source"];
const chart = ["city,window,strategy,res,missed,extra,source"];
const totals = new Map();
for (const id of Object.keys(cities)) {
    const source = "spatial/" + id + ".json.gz";
    const data = JSON.parse(gunzipSync(fs.readFileSync("research/" + source)));
    for (const [i, q] of data.queries.entries()) {
        const expected = new Set(q.expected);
        if (expected.size !== q.expected.length) throw Error("Duplicate reference " + id);
        for (const [j, arm] of q.arms.entries()) {
            const actual = new Set(arm.actual);
            const missed = q.expected.filter(key => !actual.has(key));
            const extra = arm.actual.filter(key => !expected.has(key));
            if (actual.size !== arm.actual.length || JSON.stringify(missed) !== JSON.stringify(arm.missed) ||
                JSON.stringify(extra) !== JSON.stringify(arm.extra)) throw Error("Set mismatch " + id);
            const ref = source + "#/queries/" + i + "/arms/" + j;
            const correct = expected.size - missed.length;
            const phase = arm.phase.join(":");
            const row = [id, q.name, arm.strategy, arm.res, phase, expected.size, actual.size, missed.length,
                extra.length, expected.size ? correct / expected.size : "NA", actual.size ? correct / actual.size : "NA",
                arm.candidates, ref];
            lines.push(row.join(","));
            if (phase !== "0:0" || arm.strategy.startsWith("grid") || arm.strategy === "legacy") continue;
            chart.push([id, q.name, arm.strategy, arm.res, missed.length, extra.length, ref].join(","));
            const key = arm.strategy + "-" + arm.res;
            const counts = totals.get(key) ?? { expected: 0, missed: 0, extra: 0, windows: 0 };
            counts.windows++;
            counts.expected += expected.size;
            counts.missed += missed.length;
            counts.extra += extra.length;
            totals.set(key, counts);
        }
    }
}
fs.writeFileSync("research/spatial-summary.csv", lines.join("\n") + "\n");
fs.writeFileSync("research/spatial-chart-data.csv", chart.join("\n") + "\n");
const svg = ['<svg xmlns="http://www.w3.org/2000/svg" width="910" height="410"><rect width="100%" height="100%" fill="white"/>',
    '<g font-family="Arial,sans-serif" fill="#19354c" font-size="16">',
    '<text x="22" y="35" font-size="22">Missed building records across 70 local windows</text>',
    '<text x="22" y="65" font-size="14">Closed polygon intersection reference · repeated hits counted per window · linear scale</text>'];
const max = Math.max(...[...totals.values()].map(row => row.missed));
for (const [i, [key, row]] of [...totals].entries()) {
    const top = 105 + i * 40;
    const width = row.missed / max * 500;
    svg.push('<text x="20" y="' + top + '">' + key + '</text>');
    svg.push('<rect x="180" y="' + (top - 15) + '" width="' + width + '" height="20" fill="#217a96"/>');
    svg.push('<text x="' + (190 + width) + '" y="' + top + '">' + row.missed.toLocaleString("en-US") + '</text>');
}
svg.push('</g></svg>');
fs.writeFileSync("research/spatial-misses.svg", svg.join("\n"));
console.log(Object.fromEntries(totals));
