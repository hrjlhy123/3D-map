import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { scene, passes, strategies, cases, scales, trajectory } from "./config.js";
import { withFixture } from "./fixture.mjs";
import { outcome, timingRows, writeReports } from "./report.mjs";

const root = path.resolve("tools/overlay-audit/results");
const metadata = JSON.parse(fs.readFileSync("data_hex_tiles/cities/" + scene.city + "/summary.json"));
assert.equal(metadata.snapshot,scene.snapshot);
const sources = ["function/map.js","function/tessellate_geojson.js","shader/vertex.wgsl","index.html","css/style.css",
    ...fs.readdirSync("tools/overlay-audit").filter(f=>f.endsWith(".js")||f.endsWith(".mjs")).map(f=>"tools/overlay-audit/"+f)];
const hashes = () => Object.fromEntries(sources.map(f=>[f,createHash("sha256").update(fs.readFileSync(f)).digest("hex")]));
const data = { started:new Date().toISOString(), pilot:true, node:process.version, scene, scales, strategies,
    sourceHashes:hashes(), asOf:metadata.asOf, runs:[] };
fs.mkdirSync(root,{recursive:true});
const dir = fs.mkdtempSync(path.join(root,"overlay-"));
console.log(dir);
const save = () => fs.writeFileSync(path.join(dir,"raw.json"),JSON.stringify(data));

async function collect(fixture,run,pass) {
    const {call,open,click,errors} = fixture;
    await open();
    try {
        const config = await call("prepare",{strategy:run.strategy,pass,delta:run.delta});
        run.passes[pass] = config;
        assert.deepEqual(config.viewport,scene.viewport);
        assert.equal(config.dpr,scene.dpr);
        if (pass === "timing") {
            run.timing = await call("timing",run.delta);
        } else if (pass === "geometry") {
            run.config = config;
            Object.assign(run,await call("trace",run.delta));
            for (const s of run.samples) s.outcome = outcome(s.target,s.actual);
        } else {
            for (const motion of [false,true]) for (const scale of scales) {
                for (const covered of motion ? [false] : [true,false]) {
                    const point = await call("arm",run.delta,scale,covered,motion);
                    await click(point);
                    const result = await call("collect");
                    run.clicks.push({...result, outcome:outcome(point.target,result.actual)});
                }
            }
        }
    } finally {
        const result = await call("finish");
        run.events.push(...result.events);
        run.errors.push(...errors,...result.errors);
        assert.equal(result.dropped,0);
        assert.ok(result.recovered,"Failed to drain " + pass);
        if (run.errors.length) throw Error("Browser error");
    }
}

function check(run, baseline) {
    const {steps,samples,clicks,strategy} = run;
    const lag = strategy.startsWith("delay") ? Number(strategy.at(-1)) : 0;
    for (const pass of passes) {
        const cfg = run.passes[pass];
        for (const k of ["sceneHash","canvas","texture","roofs","buildings"]) assert.deepEqual(cfg[k],baseline.config[k],k);
        assert.deepEqual(cfg.device.gpu,baseline.config.device.gpu);
        const events = run.events.filter(e=>e.pass===pass);
        let last=0, painted=0;
        for (const e of events) {
            if (e.kind === "html") assert.equal(e.version,++last);
            if (e.kind === "decoration") {
                assert.equal(e.version,last,"Stale paint");
                painted=e.version;
            }
        }
        assert.equal(last,events.filter(e=>e.kind==="submit").length);
        if (strategy==="priority") assert.equal(painted,last);
    }
    assert.ok(run.recovered);
    assert.equal(steps.length,22);
    assert.equal(samples.length,22*scales.length*12);
    const commands = trajectory(run.delta,"geometry");
    for (const [i,s] of steps.entries()) {
        const expected = baseline.steps[i];
        assert.deepEqual(s.targets,expected.targets,"Unmatched roof coordinates at " + i);
        assert.deepEqual(s.texture,expected.texture);
        assert.deepEqual(s.viewport,[s.width,s.height]);
        if (commands[i]) for (const k of Object.keys(commands[i])) assert.equal(s[k],commands[i][k]);
        assert.equal(s.versionGap,s.command ? Math.min(lag,i) : 0);
    }
    for (const [i,s] of samples.entries()) {
        for (const k of ["target","x","y","scale","fraction","covered"]) assert.equal(s[k],baseline.samples[i][k]);
        assert.ok(Math.abs(s.width-scene.button[0]*s.scale)<.1 && Math.abs(s.height-scene.button[1]*s.scale)<.1);
        if (s.covered) assert.ok(s.surface==="cover" && s.outcome==="miss");
        if (!s.covered && !s.fraction && !steps[s.step].command) assert.equal(s.outcome,"hit");
        if (!lag) assert.ok(s.distance < .1,"Reference projection disagrees with current label " + s.distance);
    }
    assert.equal(clicks.length,9);
    for (const [i,c] of clicks.entries()) {
        assert.ok(c.trusted && c.recovered && c.versionsToDown>=0 && Number.isFinite(c.eventX));
        for (const k of ["target","x","y","scale","covered","motion"]) assert.equal(c[k],baseline.clicks[i][k]);
        if (!c.motion) assert.equal(c.outcome,c.covered ? "miss" : "hit");
    }
    assert.equal(run.timing.length,24);
    for (const [i,row] of run.timing.entries()) {
        assert.equal(row.disposition,"delivered");
        for (const k of ["pan","zoom","angle","viewport","texture","warmup"]) assert.deepEqual(row[k],baseline.timing[i][k]);
    }
}

try {
    await withFixture(async fixture=>{
        data.browser=fixture.browser;
        data.launchArgs=fixture.args;
        for (const delta of cases) {
            let baseline;
            for (const strategy of strategies) {
                const run={id:"seattle-"+delta+"-"+strategy,strategy,delta,angle:0,mobile:false,
                    errors:[],passes:{},clicks:[],events:[],valid:false};
                data.runs.push(run);
                try {
                    for (const pass of passes) await collect(fixture,run,pass);
                    run.timing=timingRows(run.timing,run.events);
                    if (strategy==="sync") baseline=run;
                    check(run,baseline);
                    run.valid=true;
                    console.log("PASS",run.id,run.samples.length,run.clicks.length);
                } catch (error) {
                    run.errors.push(error.stack);
                    console.error(run.id,run.errors);
                    throw error;
                } finally { save(); }
            }
        }
    });
    assert.deepEqual(hashes(),data.sourceHashes,"Source changed during audit");
    data.completed=new Date().toISOString();
} finally {
    save();
    writeReports(dir,data);
}
