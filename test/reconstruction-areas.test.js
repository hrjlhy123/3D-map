import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import {cities,metersPerDegree,studyBounds} from "../function/cities.js";
import {AREAS,studyArea,addRoad,boundary} from "../function/reconstruction/area.js";
import {inventoryOf,buildRun,planFile} from "../function/reconstruction/run.js";
import {packProxy} from "../function/reconstruction/region-stream.js";
import {regionMesh} from "../function/reconstruction/region.js";
import {shader,clipArea,createScene,scheduleBuffer} from "../function/reconstruction/gpu.js";
import {makePlan,summarize,exportPlan,parsePlan,METHODS,DEFAULTS} from "../function/reconstruction/plan.js";

const meta={city:"seattle",snapshot:"261228",bounds:studyArea(cities.seattle,"2520").bounds};
const list=[
    {id:"22",gpuId:1,type:"unknown",footprintM2:90},
    {id:"109",gpuId:3,type:"residential",footprintM2:140},
    {id:"30",gpuId:2,type:"house",footprintM2:300},
];
const inventory=inventoryOf(list);

test("seven nested rectangles and All match every regional source and the v1 import windows",()=>{
    assert.equal(AREAS.length,8);
    assert.equal(AREAS.at(-1).id,"all");
    for (const [id,city] of Object.entries(cities)) {
        let w=0,h=0;
        const [mx,my]=metersPerDegree(city.center[1]);
        for (const area of AREAS) {
            const b=studyArea(city,area.id).bounds;
            const width=(b.maxLon-b.minLon)*mx, height=(b.maxLat-b.minLat)*my;
            assert(width>w && height>h);
            assert(Math.abs(width-area.width)<1e-6 && Math.abs(height-area.height)<1e-6);
            w=width;h=height;
        }
        assert.deepEqual(studyArea(city,"study").bounds,studyBounds(city));
        const all=studyArea(city,"all");
        assert.equal(w.toFixed(0),"30000");
        assert.equal(h.toFixed(0),"30000");
        const file=new URL("../data_hex_tiles/cities/"+id+"/summary.json",import.meta.url);
        if (fs.existsSync(file)) {
            const source=JSON.parse(fs.readFileSync(file));
            assert.deepEqual(all.bounds,source.bounds);
            assert.equal(regionMesh(id,all).limit,source.features);
        }
    }
    assert.throws(()=>studyArea(cities.seattle,"elsewhere"));
    const example=JSON.parse(fs.readFileSync(new URL("../tools/reconstruction-examples/seattle.json",import.meta.url)));
    assert.deepEqual(meta.bounds,example.bounds);
});

test("roads stop at the rectangle and clipping also applies to picking",()=>{
    const rect={width:80,height:40}, lines=[];
    addRoad(lines,rect,-60,5,60,5,2);
    addRoad(lines,rect,0,-50,0,50,1);
    addRoad(lines,rect,-60,-30,-41,-30,2);
    addRoad(lines,rect,15,10,15,10,2);
    assert.deepEqual(lines,[-40,5,40,5,2,0,-20,0,20,1]);
    boundary(lines,rect);
    assert.equal(lines.length,30);
    for (const name of ["fragment","interaction"]) {
        const code=fs.readFileSync(new URL("../shader/"+name+".wgsl",import.meta.url),"utf8");
        assert.match(clipArea(name,shader(name,code),rect),/vec2f\(40,20\).*discard/);
    }
});

test("regional encoding retains full OSM ID, area of holes and parts, type and pick IDs",()=>{
    const ring=(n,x)=>[[x,0],[x+n,0],[x+n,n],[x,n],[x,0]];
    const bytes=new ArrayBuffer(64), out=new DataView(bytes), types=new Map();
    for (const [i,id] of ["9000100200","103"].entries()) {
        packProxy(out,i*32,{properties:{osm_id:id,type:"house",__cLon:1,__cLat:2},
            geometry:{type:"MultiPolygon",coordinates:[[[...ring(8,0)],ring(3,1)],[ring(2,12)]]}},
            [0,0],[2,3],types);
    }
    const items=inventoryOf(null,{bytes,types:[...types.keys()]});
    assert.equal(items.length,2);
    assert.deepEqual(items.get(1),{id:"9000100200",type:"house",gpuId:1,footprintM2:(64-9+4)*6});
    assert.equal(items.get(0).gpuId,2);
    assert.equal(out.getFloat32(0,true),2);
    out.setFloat64(48,9000100200,true);
    assert.throws(()=>inventoryOf(null,{bytes,types:[...types.keys()]}),/Duplicate/);
});

test("compact scheduling matches reference rows, stage buffers, event statistics and rewinds",()=>{
    for (const {id:method} of METHODS) {
        const resources={...DEFAULTS,skilled:12,equipment:1};
        const expected=makePlan(list,method,resources,meta);
        const run=buildRun(inventory,meta,{method,resources});
        assert.equal(run.plan.duration,expected.duration);
        assert.deepEqual(run.schedule,scheduleBuffer(expected.rows));
        for (const row of expected.rows) assert.deepEqual(run.find(row.id),row);
        assert.equal(run.find("missing"),undefined);
        for (const day of [0,1,20.5,expected.duration,2]) {
            assert.deepEqual(run.at(day),summarize(expected,day));
        }
    }
});

test("independent limits reschedule either side and preserve eligibility and costs for the other",()=>{
    const plan=resources=>buildRun(inventory,meta,{method:"original",resources});
    const a=plan(DEFAULTS), baseline=a.schedule.slice();
    for (const resources of [{skilled:1},{helpers:1},{materials:10},{equipment:1},{budget:10000}]) {
        const b=plan(resources);
        assert(b.plan.duration>a.plan.duration);
        assert.equal(a.plan.cost,b.plan.cost);
        assert.deepEqual(a.schedule,baseline);
    }
    const b=buildRun(inventory,meta,{method:"prefab",resources:{factory:0}});
    assert.equal(b.at(0).eligible,0);
    assert(b.starts.every(day=>day===-1));
});

test("sparse and multi-chunk exports remain valid JSON and CSV after GPU transfer",async()=>{
    const rows=Array.from({length:4100},(_,i)=>({id:String(10000+i),type:"house",gpuId:i+1,footprintM2:73}));
    const source=makePlan(rows.slice(0,1),"original",{},meta);
    source.rows[0].end+=.25;
    source.rows[0].stages.at(-1).end+=.25;
    const run=buildRun(inventoryOf(rows),meta,{text:exportPlan(source)});
    structuredClone(run.schedule,{transfer:[run.schedule.buffer]});
    for (const format of ["json","csv"]) {
        const out=await planFile(run,format).text();
        const parsed=parsePlan(out,rows,meta);
        assert.equal(parsed.rows.length,rows.length);
        assert.equal(parsed.duration,source.rows[0].end);
        assert.equal(parsed.rows[1].status,"unknown");
        assert.deepEqual(summarize(parsed,10),run.at(10));
    }
});

test("A/B uploads are independent and the basemap toggle only changes the draw range",()=>{
    const writes=[],draws=[];
    globalThis.GPUBufferUsage={STORAGE:128,COPY_DST:8,VERTEX:32};
    globalThis.GPUShaderStage={VERTEX:1};
    try {
        const scene=createScene({createBuffer:opts=>opts,queue:{writeBuffer:(b,o,v)=>writes.push([b.label,o,v.byteLength])}},{draws:0});
        const data=buildRun(inventory,meta,{method:"original"}).schedule;
        scene.install(data);
        scene.install(data,"B");
        scene.view("difference");
        scene.seek(31.25);
        assert.deepEqual(writes,[["Construction stages A",0,128],["Construction stages B",0,128],
            ["Construction stages A",8,4],["Construction stages A",0,8]]);
        const pass={setPipeline(){},setBindGroup(){},setVertexBuffer(){},draw:(v,n)=>draws.push(n)};
        scene.setLines(new Float32Array(40),4);
        for (const visible of [true,false,true]) {
            scene.basemap(visible);
            scene.drawLines(pass);
        }
        assert.deepEqual(draws,[8,4,8]);
        assert.equal(writes.length,5);
    } finally {
        delete globalThis.GPUBufferUsage;
        delete globalThis.GPUShaderStage;
    }
});

test("unbuilt visibility persists across plan uploads and only owned perimeter segments follow the schedule",()=>{
    globalThis.GPUBufferUsage={STORAGE:128,COPY_DST:8,VERTEX:32};
    globalThis.GPUShaderStage={VERTEX:1};
    const writes=[];
    try {
        const scene=createScene({
            createBuffer:opts=>opts,
            queue:{writeBuffer:(b,offset,values)=>writes.push({target:b.label,offset,values:values.slice()})},
        },{draws:0});
        const segments=[0,0,1,0,-.85, 1,0,2,1,-.85];
        boundary(segments,{width:10,height:10});
        segments.push(-1,0,1,0,3.2, -5,0,5,0,10);
        const outlineCount=6;
        scene.setLines(segments,outlineCount,[2,3]);
        const lines=writes[0].values;
        assert.deepEqual([...new Uint32Array(lines.buffer,segments.length*4)],[2,3,0,0,0,0,0,0]);

        scene.unbuilt(false);
        scene.seek(3.5);
        scene.view("difference");
        const plan=buildRun(inventory,meta,{method:"original"}).schedule;
        scene.install(plan,"B");
        scene.install(plan);
        scene.unbuilt(true);
        const flags=writes.filter(w=>w.offset===12);
        assert.deepEqual(flags.map(w=>[w.target,...w.values]),[
            ["Construction stages A",1],["Construction stages A",1],["Construction stages A",0],
        ]);
        assert.equal(writes.filter(w=>!w.target).length,1);
        assert.equal(plan[3],0);
    } finally {
        delete globalThis.GPUBufferUsage;
        delete globalThis.GPUShaderStage;
    }
});
