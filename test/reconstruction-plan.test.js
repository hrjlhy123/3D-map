import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cities, viewBounds } from "../function/cities.js";
import { DEFAULTS, METHODS, makePlan, summarize, parsePlan, exportPlan, progressAt } from "../function/reconstruction/plan.js";

const meta = { city:"seattle", snapshot:"261228", bounds:viewBounds(cities.seattle.center,2520/(2*Math.tan(Math.PI/12)),1) };
const house = {id:"100",gpuId:5,type:"house",heightM:null,footprintM2:120,structure:null,year:null};
const buildings = [house,{...house,id:"110",gpuId:3,type:"unknown"},
    {...house,id:"130",gpuId:6,type:"office",footprintM2:1100,heightM:21},
    {...house,id:"115",gpuId:1,type:"house",footprintM2:null}];
const base = makePlan(buildings,"original",{},meta);
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-7*Math.max(1,b),a+" vs "+b);

test("six reproducible process scenarios preserve OSM and GPU identities and expose blocked cases",()=>{
    assert.equal(METHODS.length,6);
    for (const {id} of METHODS) {
        const plan=makePlan(buildings,id,DEFAULTS,meta);
        assert.equal(plan.demo,true);
        assert.deepEqual(plan,makePlan([...buildings].reverse(),id,{},meta));
        assert.deepEqual(plan.rows.map(r=>r.gpuId),[5,3,1,6]);
        const {eligible,infeasible,unknown,active,completed}=summarize(plan,plan.duration);
        assert.equal(eligible+infeasible+unknown,4);
        assert.equal(active,0);
        assert.equal(completed,eligible);
        assert.equal(plan.rows[2].status,"unknown");
        assert.equal(plan.rows[2].cost,null);
        assert.match(plan.source,/Simulated data/);
        assert.equal(progressAt(plan.rows[2],plan.duration),0);
        assert.equal(summarize(plan,plan.duration).spent,plan.cost);
    }
    assert.deepEqual(makePlan(buildings,"modular",{},meta).rows.map(r=>r.status),
        ["feasible","unknown","unknown","infeasible"]);
    assert.equal(makePlan([{...house,craneAccess:false}],"prefab",{},meta).rows[0].status,"infeasible");
    assert.equal(makePlan([{...house,structure:"unknown masonry type"}],"modular",{},meta).rows[0].status,"unknown");
    assert.equal(makePlan([{...house,allowedMethods:[]}],"hybrid",{},meta).rows[0].status,"infeasible");
    assert.equal(makePlan([{...house,year:1791}],"standard",{},meta).rows[0].status,"unknown");
    assert.equal(makePlan([{...house,renderedHeight:104}],"original",{},meta).cost,
        makePlan([house],"original",{},meta).cost);
});

test("rate overrides and hybrid selection honor compatibility and capacity",()=>{
    const custom=makePlan([house],"standard",{},meta,{rates:{standard:{usd:1000}}});
    assert.equal(custom.cost,120000);
    const p=makePlan([house],"hybrid",{},meta,{selector:(b,choices)=>choices.at(-1).method});
    assert.equal(p.rows[0].method,"printing");
    const constrained=makePlan([house],"hybrid",{factory:0},meta);
    assert.ok(!["prefab","modular"].includes(constrained.rows[0].method));
    assert.throws(()=>makePlan([house],"hybrid",{factory:0},meta,{selector:()=>"prefab"}),/unavailable/);
    assert.throws(()=>makePlan([house],"original",{budget:NaN},meta),/Invalid resource/);
    assert.throws(()=>makePlan([house],"original",{equipment:1.2},meta),/Invalid resource/);
    assert.throws(()=>makePlan([house,house],"original",{},meta),/duplicate/);
    assert.throws(()=>makePlan([house],"bad",{},meta),/Unknown/);
    assert.throws(()=>makePlan([house],"prefab",{},meta,{rates:{prefab:{steel:-2}}}),/Invalid rate/);
    const none=makePlan([house],"prefab",{factory:0},meta);
    assert.equal(none.duration,0);
    assert.equal(summarize(none,90).infeasible,1);
});

test("resource changes reschedule work and all six limits hold through every event",()=>{
    const input=Array.from({length:20},(_,i)=>({...house,id:String(200+i),gpuId:i+1,footprintM2:45+i*4}));
    const limits={budget:560000,skilled:11,helpers:15,materials:280,equipment:4,factory:230};
    const plan=makePlan(input,"prefab",limits,meta);
    assert.ok(plan.duration>makePlan(input,"prefab",{},meta).duration);
    const days=new Set(plan.rows.flatMap(r=>[r.start,r.start+.5,r.end,Math.max(0,r.end-.5)]));
    for (const day of days) {
        const s=summarize(plan,day);
        const active=plan.rows.filter(r=>r.start<=day&&day<r.end);
        assert.equal(active.length,s.active);
        assert.equal(s.completed,plan.rows.filter(r=>r.end<=day).length);
        for (const k of ["skilled","helpers","equipment"]) {
            assert.equal(s[k],active.reduce((n,r)=>n+r[k],0));
            assert.ok(s[k]<=limits[k]);
        }
        const perMonth=fn=>active.reduce((n,r)=>n+fn(r)*30/(r.end-r.start),0);
        assert.ok(perMonth(r=>r.cost)<=limits.budget+1e-6);
        assert.ok(perMonth(r=>Object.values(r.materials).reduce((a,b)=>a+b,0))<=limits.materials+1e-6);
        close(s.factory,perMonth(r=>r.factoryM2));
        assert.ok(s.factory<=limits.factory+1e-6);
        const integral=fn=>plan.rows.reduce((n,r)=>n+fn(r)*Math.max(0,Math.min(1,(day-r.start)/(r.end-r.start))),0);
        close(s.spent,integral(r=>r.cost));
        close(s.materials.concrete,integral(r=>r.materials.concrete));
        close(s.skilledHours,integral(r=>r.skilledHours));
        close(s.equipmentDays,integral(r=>r.equipment*(r.end-r.start)));
    }
    for (const key of Object.keys(DEFAULTS)) {
        const reduced=makePlan(input,"prefab",{[key]:key==="budget"?10000:1},meta);
        assert.ok(reduced.duration>makePlan(input,"prefab",{},meta).duration,key);
    }
});

test("stages support arbitrary forward/backward seeks and deterministic recovery",()=>{
    const r=base.rows[0];
    assert.equal(progressAt(r,-1),0);
    assert.equal(progressAt(r,100000),1);
    assert.equal(summarize(base,0).active,0);
    assert.equal(r.start,1);
    for (const [t,expected] of [[.5,.5],[.1,.05],[.8,.9]]) {
        close(progressAt(r,r.start+(r.end-r.start)*t),expected);
    }
    assert.equal(summarize(base,-1000).spent,0);
    const selected=summarize(base,2.25);
    summarize(base,base.duration);
    assert.deepEqual(summarize(base,2.25),selected);
});

test("JSON and quoted CSV round trip without relying on temporary GPU IDs",()=>{
    for(const f of ["json","csv"]) {
        const value=structuredClone(base);
        value.rows[0].source='Fixture, "north"';
        const text=exportPlan(value,f);
        assert.ok(!text.includes("gpuId"));
        const decoded=parsePlan("\ufeff"+text,buildings.map(b=>({...b,gpuId:b.gpuId+1})),meta);
        assert.equal(decoded.cost,value.cost);
        assert.equal(decoded.rows[0].gpuId,6);
        assert.equal(decoded.rows[0].source,value.rows[0].source);
        assert.deepEqual(summarize(decoded,5),summarize(value,5));
    }
});

test("sparse Seattle example uses two explicitly simulated jobs and keeps the full denominator",()=>{
    const path=new URL("../tools/reconstruction-examples/seattle.",import.meta.url);
    const input=[{...house,id:"4712941"},{...house,id:"233322269",gpuId:2},house];
    const load=format=>parsePlan(fs.readFileSync(new URL(path.href+format),"utf8"),input,meta);
    const plan=load("json");
    assert.deepEqual(plan,load("csv"));
    assert.equal(plan.missingRows,1);
    assert.equal(plan.cost,1600000);
    assert.equal(plan.duration,255);
    assert.equal(summarize(plan,90).active,2);
    assert.equal(summarize(plan,90).unknown,1);
    assert.equal(summarize(plan,255).total,3);
    assert.equal(summarize(plan,255).completed,2);
});

test("strict import rejects bad identifiers, units, scope, schedule, demand and spreadsheet formulas",()=>{
    function fails(mutate) {
        const plan=JSON.parse(exportPlan(base));
        mutate(plan,plan.rows[0]);
        assert.throws(()=>parsePlan(JSON.stringify(plan),buildings,meta));
    }
    fails(p=>p.schema="v2");
    fails(p=>p.city="tokyo");
    fails(p=>p.snapshot="210101");
    fails(p=>p.bounds.minLat+=.0001);
    fails(p=>p.currency="EUR");
    fails(p=>p.epoch="2027-02-30");
    fails(p=>delete p.demo);
    fails(p=>p.rows[1].id=p.rows[0].id);
    fails((p,r)=>r.id="404");
    fails((p,r)=>r.start=r.end);
    fails((p,r)=>r.end=Infinity);
    fails((p,r)=>r.stages[2].progress=.99);
    fails((p,r)=>r.stages[1].end=r.start);
    fails((p,r)=>r.cost=-1);
    fails((p,r)=>delete r.materials.other);
    fails((p,r)=>r.skilled=0);
    fails((p,r)=>r.source="=SUM(1,2)");
    fails((p,r)=>r.method="modular");
    fails(p=>p.rows[2].end=0);
    assert.throws(()=>parsePlan(exportPlan(base,"csv").replace('"',""),buildings,meta));
    assert.throws(()=>parsePlan("bad,csv",buildings,meta));
});
