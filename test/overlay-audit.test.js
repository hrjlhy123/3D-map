import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { delivery } from "../tools/overlay-audit/delivery.js";
import { projectRoof, planPoints } from "../tools/overlay-audit/reference.js";
import { trajectory, cases } from "../tools/overlay-audit/config.js";
import { counts, csv, quantile, timingRows, outcome } from "../tools/overlay-audit/report.mjs";
import { instrument } from "../tools/overlay-audit/plugin.mjs";

function fakeFrames(strategy) {
    const pending = [], writes = [], paints = [], skipped = [];
    const d = delivery(strategy, (f, full) => writes.push([f.version, full]), f=>paints.push(f.version), {
        request: callback => pending.push(callback),
        // Invoke even cancelled callbacks to exercise the invalidation check.
        cancel() {},
        skip: (f, why) => skipped.push([f.version,why]),
    });
    return { writes, paints, skipped, d, push: (version,layout="desktop")=>d.push({version,layout}),
        tick: () => pending.splice(0).forEach(callback=>callback()) };
}

test("GIS sync writes immediately and B drains every submitted version after exactly N callbacks", () => {
    const a=fakeFrames("sync");
    a.push(1);
    assert.deepEqual(a.writes,[[1,true]]);
    for(const n of [1,2,3]){
        const q=fakeFrames("delay-"+n);
        q.push(1);
        q.tick();
        q.push(2);
        for(let i=1;i<n;i++) {
            assert.equal(q.writes.length,0);
            q.tick();
        }
        assert.deepEqual(q.writes,[[1,true]]);
        q.tick();
        assert.deepEqual(q.writes,[[1,true],[2,true]]);
        assert.ok(q.d.idle());
    }
});

test("priority coalesces only paint, also across stale callbacks and old versions",()=>{
    const q=fakeFrames("priority");
    q.push(1); q.push(2); q.push(1);
    assert.deepEqual(q.writes,[[1,false],[2,false]]);
    assert.deepEqual(q.paints,[]);
    q.tick();
    q.push(3); q.d.reset("hidden"); q.push(3); q.push(4,"new-layout"); q.tick();
    assert.deepEqual(q.paints,[2,4]);
    const delayed=fakeFrames("delay-2");
    delayed.push(1); delayed.push(2,"new-layout"); delayed.tick();
    assert.deepEqual(delayed.writes,[]);
    delayed.tick();
    assert.deepEqual(delayed.writes,[[2,true]]);
    assert.deepEqual(delayed.skipped,[[1,"layout"]]);
});

test("independent roof projection respects perspective divide, canvas offset, and screen Y",()=>{
    const identity=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
    const matrices={world:identity,view:identity,projection:[...identity]};
    matrices.projection[15]=2;
    const mesh=[-1,0,1,0,0,1, 1,1,1,0,0,1, 1,0,1,0,0,1, 50,50,0,0,0,-1];
    const viewport={left:50,top:15,width:200,height:100};
    const result=projectRoof(mesh,matrices,viewport);
    assert.deepEqual(result,{x:150,y:52.5,width:100,height:25});
    assert.deepEqual(planPoints([{...result,target:"42"}],"pan").map(p=>p.x),[150,110,190]);
    assert.deepEqual(planPoints([{...result,target:"42"}],"rotate").map(p=>p.y),[52.5,42.5,62.5]);
    matrices.projection[15]=-1;
    assert.throws(()=>projectRoof(mesh,matrices,viewport),/depth/);
});

test("paired trajectory is determined before testing and returns to the original viewport",()=>{
    for (const delta of cases) {
        const poses=trajectory(delta,"geometry");
        assert.equal(poses.length,21);
        assert.deepEqual(poses,trajectory(delta,"geometry"));
        for (const k of ["pan","zoom","angle","width","height"]) {
            assert.equal(poses[0][k],poses.at(-1)[k]);
            assert.ok(poses.some(p=>p[k]!==poses[0][k]));
        }
    }
});

test("CareerTimeline quantiles, exhaustive outcomes and empty times",()=>{
    assert.equal(quantile([0,10,20,null]),19);
    assert.equal(quantile([undefined,null]),null);
    const r=counts(["2","1",null].map(actual=>({outcome:outcome("1",actual)})));
    assert.deepEqual([r.n,r.hits,r.wrong,r.misses],[3,1,1,1]);
    const [v]=timingRows([{version:3}],[{kind:"html",pass:"inputs",version:3,t:20}]);
    assert.equal(v.disposition,"missing");
    assert.equal(v.gpuPassMs,null);
    assert.equal(csv([{a:null,b:0}]),"a,b\n,0\n");
});

test("GIS audit is absent from normal entry points and the in-memory transform fails closed",()=>{
    for(const file of ["index.html","function/map.js","function/map-entry.js","function/mystery/map.js","function/tessellate_geojson.js","package.json"]) {
        assert.doesNotMatch(fs.readFileSync(file,"utf8"), /__gisAudit|overlay-audit|\/audit\/browser/);
    }
    const source=fs.readFileSync("function/map.js","utf8");
    assert.match(instrument(source,8888),/ws:\/\/127\.0\.0\.1:8888/);
    assert.throws(()=>instrument(source+source,8888),/integration point/);
    assert.throws(()=>instrument(source.replace("profile?.read();",""),8888),/integration point/);
    assert.equal(fs.readFileSync("function/map.js","utf8"),source);
});
