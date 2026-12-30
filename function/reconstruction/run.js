import { demoPlanner, makeIndex, summarizeIndex, exportPlan } from "./plan.js?v=2";
import { decodePlan } from "./plan-codec.js?v=2";
import { checkedBuildings } from "./plan-model.js";
import { packJob } from "./gpu.js?v=2";

// Keep only compact inventory records, one dispatch order and the start day
// per building. Never retain a JS object graph of millions of generated rows.
export function inventoryOf(buildings,region) {
    if (!region) {
        const sorted=checkedBuildings(buildings);
        return {length:sorted.length, get:i=>sorted[i]};
    }
    const {bytes,types}=region;
    const length=bytes.byteLength/32, view=new DataView(bytes);
    if (!length || !Number.isInteger(length)) throw Error("Invalid regional inventory");
    const ids=Array.from({length},(_,i)=>String(view.getFloat64(i*32+16,true)));
    const order=Uint32Array.from({length},(_,i)=>i);
    order.sort((a,b)=>ids[a]<ids[b] ? -1 : ids[a]>ids[b] ? 1 : 0);
    for (let i=1;i<length;i++) {
        if (ids[order[i]]===ids[order[i-1]]) throw Error("Duplicate regional ID");
    }
    return {length,get(index) {
        const i=order[index], offset=i*32;
        return {id:ids[i],gpuId:i+1,type:types[view.getUint16(offset+14,true)],footprintM2:view.getFloat64(offset+24,true)};
    }};
}

export function buildRun(inventory,meta,{method,resources,text}) {
    const {length,get}=inventory;
    const index=makeIndex(), starts=new Int32Array(length), reasons=Object.create(null);
    const schedule=new Float32Array((length+1)*8);
    let read, header, cost=0, duration=0;
    function add(row,i) {
        packJob(schedule,row);
        index.add(row);
        if (row.status==="feasible") {
            // Only the sign is used for imported rows. Their dates remain f64.
            starts[i]=Math.floor(row.start);
            cost+=row.cost;
            duration=Math.max(duration,row.end);
        } else {
            starts[i]=-1;
            reasons[row.reason]=(reasons[row.reason] ?? 0)+1;
        }
    }
    if (text!==undefined) {
        ({header}=decodePlan(text,inventory,meta,(visit,missing)=>{
            const supplied=new Map();
            for (let i=0;i<length;i++) {
                const b=get(i), row=visit(b);
                if (row) supplied.set(i,row);
                add(row ?? missing(b),i);
            }
            read=i=>supplied.get(i) ?? missing(get(i));
        }));
    } else {
        const demo=demoPlanner(method,resources,meta);
        header=demo.header;
        for (let i=0;i<length;i++) add(demo.schedule(get(i)),i);
        read=i=>demo.schedule(get(i),starts[i]);
    }
    const plan={...header,duration,cost};
    const events=index.finish(length);
    const at=day=>summarizeIndex(plan,events,day);
    function find(id) {
        let lo=0,hi=length;
        while (lo<hi) {
            const i=(lo+hi)>>>1, current=get(i).id;
            if (current===id) return read(i);
            if (current<id) lo=i+1;
            else hi=i;
        }
    }
    return {plan,starts,schedule,reasons,find,read,at};
}

// Encode in bounded chunks to avoid V8's maximum string size on city exports.
export function planFile(run,format) {
    const json=format==="json", parts=[], chunk=4096;
    const {plan,starts,read}=run;
    if (json) parts.push(exportPlan({...plan,rows:[]},"json").slice(0,-2));
    for (let i=0;i<starts.length;i+=chunk) {
        const rows=Array.from({length:Math.min(chunk,starts.length-i)},(_,j)=>read(i+j));
        if (json) {
            const data=JSON.stringify(rows,(key,v)=>key==="gpuId" ? undefined : v);
            parts.push(new Blob([(i ? "," : "")+data.slice(1,-1)]));
        } else {
            const data=exportPlan({...plan,rows},format);
            parts.push(new Blob([i ? data.slice(data.indexOf("\r\n")+2) : data]));
        }
    }
    if (json) parts.push("]}");
    return new Blob(parts,{type:json ? "application/json" : "text/csv;charset=utf-8"});
}
