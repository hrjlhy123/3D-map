import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {geojsonToIndices} from "../function/algorithm/earcut.js";
import {cities} from "../function/cities.js";
import {footprint} from "../function/reconstruction/app.js";
import {scheduleBuffer, clockValue, shader, createScene} from "../function/reconstruction/gpu.js";
import {makePlan, exportPlan, parsePlan, summarize} from "../function/reconstruction/plan.js";

const meta={city:"seattle",snapshot:"261228",bounds:{minLon:-123,minLat:47,maxLon:-122,maxLat:48}};
const fixtures=[{id:"2",type:"house",footprintM2:52,gpuId:1},{id:"1",type:"unknown",footprintM2:77,gpuId:2}];

test("local area proxy uses actual triangles, holes and multiple parts",()=>{
    const ring=(x,n)=>[[x,0],[x+n,0],[x+n,n],[x,n],[x,0]];
    const parts=geojsonToIndices({geometry:{type:"MultiPolygon",coordinates:[
        [ring(0,8),[[1,1],[1,3],[3,3],[3,1],[1,1]]],[ring(10,5)]
    ]}});
    assert.equal(footprint(parts,[2,3]),(8*8-2*2+5*5)*6);
    assert.equal(footprint([],[2,3]),null);
});

test("GPU schedule uses pick IDs, leaves the clock free and distinguishes blocked buildings",()=>{
    const plan=makePlan(fixtures,"modular",{},meta);
    const packed=scheduleBuffer(plan.rows);
    assert.equal(packed.byteLength,96);
    assert.deepEqual([...packed.slice(0,8)],Array(8).fill(0));
    assert.equal(packed[8],1);
    assert.equal(packed[9],plan.rows[1].end);
    assert.equal(packed[17],-2);
    assert.throws(()=>scheduleBuffer([plan.rows[1],plan.rows[1]]),/identity/);
    assert.throws(()=>scheduleBuffer([plan.rows[0]]),/identity/);
});

test("imported commissioning at full volume remains active until the end even on a fractional day",()=>{
    const job=JSON.parse(exportPlan(makePlan(fixtures.slice(0,1),"original",{},meta)));
    const row=job.rows[0];
    row.end+=.1234567;
    row.stages=[{name:"Shell",end:10,progress:1},{name:"Review",end:row.end,progress:1}];
    const p=parsePlan(JSON.stringify(job),fixtures.slice(0,1),meta);
    const packed=scheduleBuffer(p.rows);
    const before=clockValue(row.end-1e-7), end=clockValue(row.end);
    assert.equal(before[0],end[0]);
    assert.equal(end[0],packed[9]);
    assert.equal(end[1],packed[15]);
    assert(before[1]<end[1]);
    assert.equal(summarize(p,10).active,1);
    assert.equal(summarize(p,row.end).completed,1);
    row.stages[0].end=row.end-1e-7;
    assert.throws(()=>parsePlan(JSON.stringify(job),fixtures.slice(0,1),meta),/stage/);
});

test("research shaders share growth with picking and leave completed shading alone",()=>{
    const load=name=>shader(name,fs.readFileSync(new URL("../shader/"+name+".wgsl",import.meta.url),"utf8"));
    assert.match(load("vertex"),/growing\(position,out.phase\)/);
    assert.match(load("interaction"),/growing\(input.pos,phaseOf\(input.id\)\)/);
    assert.match(load("fragment"),/!selected && !hovered && input.phase < 1/);
    assert.throws(()=>shader("vertex","other shader"),/Incompatible/);
    assert.equal(shader("shadow","unchanged"),"unchanged");
});

test("seek writes only the clock and a fixed schedule yields identical bytes on rewind",()=>{
    const writes=[];
    globalThis.GPUBufferUsage={STORAGE:128,COPY_DST:8};
    globalThis.GPUShaderStage={VERTEX:1};
    try {
        const scene=createScene({createBuffer:()=>({}),queue:{writeBuffer:(_buf,offset,data)=>writes.push([offset,data.slice()])}},{draws:0});
        scene.install(scheduleBuffer(makePlan(fixtures,"original",{},meta).rows));
        for (const t of [2.4,0,900,2.4]) scene.seek(t);
        assert.deepEqual(writes.map(([,data])=>data.byteLength),[96,8,8,8,8]);
        assert.deepEqual(writes[1],writes.at(-1));
    } finally {
        delete globalThis.GPUBufferUsage;
        delete globalThis.GPUShaderStage;
    }
});

test("all seven local street extracts match the study version and contain no schedule rows",()=>{
    for (const city of Object.keys(cities)) {
        const local=JSON.parse(fs.readFileSync(new URL("../function/reconstruction/roads/"+city+".json",import.meta.url)));
        assert.equal(local.snapshot,meta.snapshot);
        assert.equal(local.city,city);
        assert.match(local.attribution,/OpenStreetMap/);
        assert.equal(local.rows,undefined);
        assert(local.lines.length && local.lines.every(l=>l.length>=5 && l.length%2 && l.every(Number.isInteger)));
    }
});
