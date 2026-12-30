import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

// CareerTimeline quantile, outcome and grouping definitions, using OSM strings.
export function quantile(values, q = .95) {
    const a = values.filter(Number.isFinite).sort((x,y) => x-y);
    if (!a.length) return null;
    const pos = (a.length-1) * q, i = Math.floor(pos);
    return a[i] + (pos-i) * (a[Math.ceil(pos)]-a[i]);
}
export function outcome(target, actual) {
    if (!target) throw Error("Missing target");
    return actual == null ? "miss" : actual === target ? "hit" : "wrong";
}

export function timingRows(steps, events) {
    const byKey = new Map(events.filter(e => e.pass === "timing").map(e => [e.version + "/" + e.kind, e]));
    return steps.map(step => {
        const get = kind => byKey.get(step.version + "/" + kind);
        const write = get("html");
        return { ...step, disposition: write ? "delivered" : get("skipped")?.reason ?? "missing",
            writeAt: write?.t ?? null, enqueueToWriteMs: write?.enqueueToWriteMs ?? null,
            submitToWriteMs: write?.submitToWriteMs ?? null,
            htmlWriteMs: write?.writeMs ?? null, labelsWritten: write?.writes ?? null,
            projectionMs: get("scene")?.projectionMs ?? null,
            decorationMs: get("decoration")?.paintMs ?? null, decorationAt: get("decoration")?.t ?? null,
            gpuPassMs: get("gpu")?.gpuMs ?? null, queueDoneObservedAt: get("queueDoneObserved")?.t ?? null };
    });
}

export function csv(rows) {
    const columns = [...new Set(rows.flatMap(Object.keys))];
    const cell = v => {
        if (v == null) return "";
        const text = typeof v === "object" ? JSON.stringify(v) : String(v);
        return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"','""') + '"' : text;
    };
    return [columns.join(","), ...rows.map(row => columns.map(k=>cell(row[k])).join(","))].join("\n") + "\n";
}
export function counts(rows) {
    const [hits,wrong,misses] = ["hit","wrong","miss"].map(k => rows.filter(v=>v.outcome===k).length);
    if (hits+wrong+misses !== rows.length) throw Error("Missing outcome");
    return { n:rows.length, hits, wrong, misses, hitPct:rows.length ? 100*hits/rows.length : null,
        medianPx:quantile(rows.map(v=>v.distance),.5), p95Px:quantile(rows.map(v=>v.distance)) };
}

export function tables(data) {
    const trials = [], timing = [], devices = [], summary = [], byMotion = [];
    for (const run of data.runs) {
        const key = {id:run.id, strategy:run.strategy, layout:"desktop", delta:run.delta};
        for (const [pass,cfg] of Object.entries(run.passes)) devices.push({ ...key, pass,
            ...cfg.device, gpu:cfg.device.gpu.vendor, ...cfg.device.gpu, browser:data.browser,
            sceneHash:cfg.sceneHash, buildings:cfg.buildings, viewport:cfg.viewport, texture:cfg.texture, dpr:cfg.dpr });
        if (!run.valid) continue;
        for (const row of run.timing) if (!row.warmup) timing.push({ ...key, pass:"timing", ...row });
        for (const s of run.samples) {
            const p = run.steps[s.step];
            const location = (s.index ? "neighbour" : "central") + (s.fraction ? "-edge" : "-centre");
            trials.push({ ...key, pass:"geometry", task:"query-" + p.stage, yaw:p.angle, motion:p.motion,
                location, ...s, recovered:run.recovered, offsetPx:s.distance });
        }
        for (const c of run.clicks) trials.push({ ...key, pass:"inputs", task:c.stage, yaw:0,
            location:"central-centre", ...c, motion:c.motion ? "pan" : "rest", offsetPx:c.down?.distance ?? null });
    }
    function group(rows, output, split) {
        const groups = new Map();
        for (const s of rows) {
            const key = {strategy:s.strategy, layout:s.layout, yaw:s.yaw, delta:s.delta, scale:s.scale,
                stage:s.task, location:s.location, covered:s.covered, ...(split && {motion:s.motion})};
            const id = JSON.stringify(key);
            if (!groups.has(id)) groups.set(id,{key,values:[]});
            groups.get(id).values.push(s);
        }
        for (const {key,values} of groups.values()) output.push({...key,...counts(values)});
    }
    group(trials,summary,false);
    group(trials,byMotion,true);
    return { summary, trials, timing, devices, "by-motion":byMotion };
}

export function writeReports(dir, data) {
    for (const [name,rows] of Object.entries(tables(data))) fs.writeFileSync(path.join(dir,name+".csv"),csv(rows));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const file = path.resolve(process.argv[2]);
    writeReports(path.dirname(file), JSON.parse(fs.readFileSync(file,"utf8")));
}
