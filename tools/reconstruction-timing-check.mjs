// Isolated diagnostics for the single 12 px Priority outlier. Never merge with the paired pilot.
import fs from "node:fs";
import assert from "node:assert/strict";
import { withFixture } from "./overlay-audit/fixture.mjs";
import { timingRows, quantile } from "./overlay-audit/report.mjs";

const dir=fs.mkdtempSync("tools/reconstruction-results/priority-check-");
const original=JSON.parse(fs.readFileSync("tools/overlay-audit/results/overlay-oJXhZA/raw.json"));
const reference=original.runs.find(r=>r.id==="seattle-12-priority");
console.log(dir);
await withFixture(async fixture=>{
    assert.equal(fixture.browser,original.browser);
    for (let i=1;i<=2;i++) {
        await fixture.open();
        const config=await fixture.call("prepare",{strategy:"priority",pass:"timing",delta:12});
        const steps=await fixture.call("timing",12);
        const result=await fixture.call("finish");
        const timing=timingRows(steps,result.events);
        const measured=timing.filter(s=>!s.warmup && s.measured);
        const p95=quantile(measured.map(s=>s.intervalMs));
        const maxWrite=Math.max(...measured.map(s=>s.htmlWriteMs));
        fs.writeFileSync(dir+"/timing-"+i+".json",JSON.stringify({
            browser:fixture.browser,args:fixture.args,errors:fixture.errors,config,result,timing,p95,maxWrite
        }));
        assert.equal(config.sceneHash,reference.passes.timing.sceneHash);
        assert.deepEqual(config.device.gpu,reference.passes.timing.device.gpu);
        assert.equal(measured.length,12);
        assert(measured.every(s=>s.versionGap===0 && s.disposition==="delivered"));
        assert.equal(result.dropped,0);
        assert(result.recovered && !fixture.errors.length && !result.errors.length);
        console.log(i,{p95,maxWrite});
    }
});
