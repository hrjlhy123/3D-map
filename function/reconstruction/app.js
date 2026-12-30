import { metersPerDegree } from "../cities.js";
import { createScene, capacity } from "./gpu.js";
import { createPanel } from "./panel.js";
import { METHODS, DEFAULTS } from "./plan-model.js";

// Sum the same triangulated parts that are actually on the map, excluding holes.
export function footprint(parts, [mx,my]) {
    let area = 0;
    for (const {data:p,indices} of parts) {
        for (let i=0; i<indices.length; i+=3) {
            const a=indices[i]*2, b=indices[i+1]*2, c=indices[i+2]*2;
            area += Math.abs((p[b]-p[a])*(p[c+1]-p[a+1])-(p[c]-p[a])*(p[b+1]-p[a+1]));
        }
    }
    return Number.isFinite(area) && area > 0 ? area*mx*my/2 : null;
}

export async function mount({host,city,cities}) {
    const extent=host.dataset.reconstruction;
    const css=document.createElement("link");
    css.rel="stylesheet";
    css.href=new URL("./panel.css",import.meta.url);
    await new Promise((resolve,reject)=>{
        css.onload=resolve;
        css.onerror=reject;
        document.head.append(css);
    });
    document.title="City Reconstruction Simulation";
    const map=document.getElementById("map");
    for (const el of document.body.children) el.style.display="none";
    const controller=new AbortController();
    const {signal}=controller;
    const planner=new Worker(new URL("./worker.js",import.meta.url),{type:"module"});
    const scale=metersPerDegree(cities[city].center[1]);
    let inventory=[], segments=[], scene, redraw, stop, device;
    let info, horizon=0, current, day=0, speed=30, playing=false, last=0, raf=0;
    let lastReport=0, token=0, busy=false;
    const stats={inventory:0,uploads:0,clockWrites:0,draws:0,roadSegments:0,outlineSegments:0};
    const selected=document.createElement("p");
    selected.id="rsBuilding";
    document.getElementById("buildingCard").append(selected);
    function select() {
        selected.textContent="";
        if (window.selectedBuilding && info) planner.postMessage({type:"select",id:window.selectedBuilding.buildingId});
    }
    window.addEventListener("building-selection",select,{signal});
    function update(force) {
        const now=performance.now();
        if (!force && (busy || now-lastReport<80)) return;
        lastReport=now;
        busy=true;
        planner.postMessage({type:"stats",day,token:++token});
    }
    function pause() {
        cancelAnimationFrame(raf);
        playing=false;
        raf=0;
    }
    function seek(value,manual=true) {
        if (manual) pause();
        day=Math.max(0,Math.min(horizon,value));
        scene.seek(day);
        stats.clockWrites++;
        redraw();
        if (day===horizon) pause();
        update(!playing);
    }
    function tick(now) {
        if (!playing || signal.aborted) return;
        seek(day+speed*Math.max(0,now-last)/1000,false);
        last=now;
        if (playing) raf=requestAnimationFrame(tick);
    }
    function prepare(message) {
        if (signal.aborted) return;
        pause();
        token++;
        busy=false;
        panel.loading("Preparing schedule…");
        planner.postMessage(message);
    }
    const actions={
        exit:host.exitSimulation,
        city:id=>host.changeSimulation(id,extent),
        extent:next=>host.changeSimulation(city,next),
        plan:(method,resources)=>prepare({type:"plan",method,resources,compare:info?.comparison?.method,fixedB:info?.fixedB}),
        compare:(compare,fixedB)=>prepare({type:"compare",compare,fixedB}),
        speed:value=>{speed=value;},
        play(on) {
            pause();
            if (on && horizon>0) {
                if (day>=horizon) seek(0);
                playing=true;
                last=performance.now();
                raf=requestAnimationFrame(tick);
            }
            update(true);
        },
        seek,reset:()=>seek(0),
        async importFile(file) {
            pause();
            panel.loading("Reading local plan…");
            try {
                if (file.size>256*1024*1024) throw Error("Plan exceeds 256 MiB");
                prepare({type:"import",text:await file.text()});
            } catch (e) { if (!signal.aborted) panel.error(e.message); }
        },
        download:format=>planner.postMessage({type:"export",format}),
    };
    const panel=createPanel({map,city,cities,methods:METHODS,defaults:DEFAULTS,extent,actions});
    host.panelReady();
    window.addEventListener("keydown",e=>{
        if (e.key==="Escape" && !document.querySelector("dialog[open]")) actions.exit();
    },{signal});
    planner.onerror=e=>{pause(); panel.error(e.message || "Schedule worker failed");};
    planner.onmessage=({data:m})=>{
        if (signal.aborted) return;
        if (m.type==="error") {
            if (info) panel.ready(info);
            panel.error(m.message);
            if (info) update(true);
        } else if (m.type==="plan") {
            info=m.info;
            horizon=m.horizon;
            if (m.schedule) {
                scene.install(m.schedule);
                stats.uploads++;
            }
            panel.ready(info);
            seek(m.reset ? 0 : day);
            select();
        } else if (m.type==="stats" && m.token===token) {
            busy=false;
            current={day:m.day,playing,stats:m.stats,comparison:m.comparison};
            panel.update(current);
        } else if (m.type==="row" && m.row?.id===window.selectedBuilding?.buildingId && m.row) {
            const row=m.row;
            const label=METHODS.find(item=>item.id===row.method)?.label;
            selected.textContent=row.status==="feasible" ?
                label+" · Days "+row.start+"–"+row.end+" · "+row.cost.toLocaleString("en-US",{style:"currency",currency:"USD"}) :
                row.status+" · "+row.reason;
            selected.title=row.source;
        } else if (m.type==="file") {
            const link=document.createElement("a");
            link.download=[city,extent,"261228",info.method,info.demo?"demo":"imported"].join("-")+"."+m.format;
            link.href=URL.createObjectURL(m.blob);
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }
    };
    const roads=fetch(new URL("./roads/"+city+".json",import.meta.url),{signal})
        .then(r=>r.json()).then(data=>{
            if (data.snapshot!=="261228" || data.city!==city) throw Error("Road metadata mismatch");
            return data.lines;
        }).catch(error=>{
            if (!signal.aborted) {
                console.warn(error);
                map.querySelector(".attribution").prepend("Roads unavailable · ");
            }
            return [];
        });
    function dispose() {
        if (signal.aborted) return;
        controller.abort();
        pause();
        planner.terminate();
        panel.destroy();
        if (stop) stop();
        else device?.destroy();
        inventory=segments=scene=device=info=current=null;
    }
    window.addEventListener("pagehide",dispose,{once:true});
    return {
        zoom:extent==="study" ? 9350 : Number(extent)*1.52,
        initGPU(d) {
            if (signal.aborted) {
                d.destroy();
                throw new DOMException("Closed study","AbortError");
            }
            device=d;
            return scene=createScene(d,stats);
        },
        attach(draw,release) {
            if (signal.aborted) return release();
            redraw=draw;
            stop=release;
        },
        record(id,gpuId,building) {
            if (gpuId>capacity) throw Error("Too many buildings for the study buffer");
            const p=building.properties;
            inventory.push({id,gpuId,type:p.type || p.building || "unknown",
                footprintM2:footprint(building.parts,scale),heightM:null,structure:null,year:null});
        },
        outline(a,b) {
            // At regional scale the tinted roof footprint alone is clearer.
            if (extent!=="study") segments.push(a[0],a[1],b[0],b[1],-.85);
        },
        async loaded(bounds) {
            const lines=await roads;
            if (signal.aborted) return;
            stats.outlineSegments=segments.length/5;
            for (const line of lines) {
                const width=[3.2,5,8,12][line[0]];
                for (let i=3;i<line.length;i+=2) {
                    if (line[i-2]===line[i] && line[i-1]===line[i+1]) continue;
                    segments.push(line[i-2]/10,line[i-1]/10,line[i]/10,line[i+1]/10,width);
                }
            }
            stats.roadSegments=segments.length/5-stats.outlineSegments;
            scene.setLines(segments);
            segments=null;
            redraw();
            stats.inventory=inventory.length;
            prepare({type:"init",buildings:inventory,method:"original",resources:DEFAULTS,meta:{city,snapshot:"261228",bounds}});
            inventory=null;
        },
        dispose,
        get state() { return {city,extent,info,current,day,playing,horizon,speed,stats,disposed:signal.aborted}; },
    };
}
