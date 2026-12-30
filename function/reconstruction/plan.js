import { METHODS, DEFAULTS, DEMO_SOURCE, SCHEMA, MAX_DAY, MATERIALS, validateMeta, checkedBuildings,
    buildingType, config, blocked, choose } from "./plan-model.js";
import { decodePlan, encodePlan } from "./plan-codec.js";
export { METHODS, DEFAULTS, DEMO_RATES, SCHEMA } from "./plan-model.js";

// Earliest finish first. Reserve constant capacities for the whole [start,end)
// interval. Each job enters/leaves this heap once, independent of the horizon.
function dispatcher(capacity) {
    const heap = [], limits = Object.keys(DEFAULTS).map(k => capacity[k]);
    const used = limits.map(() => 0);
    let day = 1; // Day zero is the initial footprint-only view for generated demonstrations.
    function advance() {
        const first = heap[0], last = heap.pop();
        day = first.end;
        for (let i=0;i<used.length;i++) used[i] = Math.max(0, used[i] - first.load[i]);
        if (!heap.length) { used.fill(0); return; }
        let i = 0;
        while (2*i+1 < heap.length) {
            let j = 2*i+1;
            if (j+1 < heap.length && heap[j+1].end < heap[j].end) j++;
            if (last.end <= heap[j].end) break;
            heap[i] = heap[j];
            i = j;
        }
        heap[i] = last;
    }
    return ({load,days}) => {
        while (heap.length && load.some((n,i) => used[i]+n > limits[i]*(1+1e-10))) advance();
        const end = day + days;
        if (end > MAX_DAY) throw Error("Capacity too small for the demonstration horizon");
        load.forEach((n,i) => { used[i] += n; });
        let i = heap.length;
        while (i > 0 && heap[(i-1)>>1].end > end) {
            heap[i] = heap[(i-1)>>1];
            i = (i-1)>>1;
        }
        heap[i] = {end,load};
        return {start:day,end};
    };
}

function finalize(header,rows) {
    let duration = 0, cost = 0;
    for (const row of rows) if (row.status === "feasible") {
        duration = Math.max(duration,row.end);
        cost += row.cost;
    }
    return { ...header,rows,duration,cost };
}

// Optional rates and selector are local hooks. An external optimizer may instead
// send its own absolute schedules through parsePlan, with no JS execution.
export function makePlan(buildings,method,resources,meta,{rates,selector}={}) {
    validateMeta(meta);
    if (!METHODS.some(m=>m.id===method)) throw Error("Unknown construction method");
    const settings = config(resources,rates);
    const dispatch = dispatcher(settings.capacity);
    const rows = checkedBuildings(buildings).map(b => {
        const type = buildingType(b);
        const choice = choose(b,type,method,settings,selector);
        if (choice.problem) return blocked(b,type,method,...choice.problem);
        const {start,end} = dispatch(choice);
        const {days,load,score,...values} = choice;
        return {
            id:b.id, gpuId:b.gpuId, type, ...values, start,end, status:"feasible",
            reason:"Simulated suitability only. Original method, structure and site not verified.",
            source:DEMO_SOURCE,
            stages:[
                {name:"Preparation",end:start+days*.2,progress:.1},
                {name:"Assembly",end:start+days*.8,progress:.9},
                {name:"Finishing",end,progress:1},
            ],
        };
    });
    return finalize({schema:SCHEMA,city:meta.city,snapshot:meta.snapshot,bounds:{...meta.bounds},
        epoch:"2027-01-01",method,demo:true,source:DEMO_SOURCE,currency:"USD",
        resources:settings.capacity,rates:settings.model},rows);
}

export function parsePlan(text,buildings,meta) {
    const {header,rows} = decodePlan(text,buildings,meta);
    return finalize(header,rows);
}

export function exportPlan(plan,format="json") {
    return encodePlan(plan,format);
}

export function progressAt(row,day) {
    if (row.status !== "feasible" || day <= row.start) return 0;
    if (day >= row.end) return 1;
    let start = row.start, progress = 0;
    for (const stage of row.stages) {
        if (day <= stage.end) return progress + (day-start)/(stage.end-start)*(stage.progress-progress);
        start = stage.end;
        progress = stage.progress;
    }
    return 1;
}

// Build change points lazily once. The weak key lets a discarded plan release
// its index. Coefficients are rates per elapsed day, independent of animation.
const indexes = new WeakMap();
function index(plan) {
    const types = Object.create(null), methods = Object.create(null);
    let unknown=0, infeasible=0, eligible=0;
    const events = new Map();
    const event = day => {
        let e = events.get(day);
        if (!e) events.set(day, e = {day,completed:0,active:0,skilled:0,helpers:0,equipment:0,factory:0,
            flow:new Float64Array(7),cumulative:new Float64Array(7)});
        return e;
    };
    event(0);
    for (const row of plan.rows) {
        types[row.type] = (types[row.type] ?? 0)+1;
        if (row.status==="unknown") { unknown++; continue; }
        if (row.status==="infeasible") { infeasible++; continue; }
        eligible++;
        methods[row.method] = (methods[row.method] ?? 0)+1;
        const days = row.end - row.start;
        const a = event(row.start), b = event(row.end);
        a.active++; b.active--; b.completed++;
        a.skilled += row.skilled; b.skilled -= row.skilled;
        a.helpers += row.helpers; b.helpers -= row.helpers;
        a.equipment += row.equipment; b.equipment -= row.equipment;
        a.factory += row.factoryM2*30/days; b.factory -= row.factoryM2*30/days;
        const totals = [row.cost,row.materials.concrete,row.materials.steel,row.materials.other,
            row.skilledHours,row.helperHours,row.equipment*days];
        for (let i=0; i<totals.length; i++) {
            a.flow[i] += totals[i]/days;
            b.flow[i] -= totals[i]/days;
        }
    }
    const points = [...events.values()].sort((a,b)=>a.day-b.day);
    for (let i=1; i<points.length; i++) {
        const a=points[i-1], b=points[i];
        for (const k of ["completed","active","skilled","helpers","equipment","factory"]) b[k]+=a[k];
        for (let j=0;j<b.flow.length;j++) {
            b.cumulative[j]=a.cumulative[j]+(b.day-a.day)*a.flow[j];
            b.flow[j]+=a.flow[j];
        }
    }
    const result = {points,base:{total:plan.rows.length,eligible,unknown,infeasible,types,methods}};
    indexes.set(plan,result);
    return result;
}

export function summarize(plan,day) {
    if (!Number.isFinite(day)) throw Error("Day must be finite");
    day = Math.max(0,Math.min(plan.duration,day));
    const {points,base} = indexes.get(plan) ?? index(plan);
    let lo=0, hi=points.length;
    while (hi-lo>1) {
        const mid=(hi+lo)>>1;
        if (points[mid].day<=day) lo=mid;
        else hi=mid;
    }
    const e = points[lo];
    const at = i => Math.max(0,e.cumulative[i]+(day-e.day)*e.flow[i]);
    const materials = {};
    MATERIALS.forEach((key,i) => { materials[key]=at(i+1); });
    return {...base,completed:e.completed,active:e.active,spent:day===plan.duration ? plan.cost : Math.min(at(0),plan.cost),
        materials,skilled:e.skilled,helpers:e.helpers,equipment:e.equipment,
        factory:e.active ? Math.max(0,e.factory) : 0,skilledHours:at(4),helperHours:at(5),equipmentDays:at(6)};
}
