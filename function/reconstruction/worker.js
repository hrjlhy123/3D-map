import { makePlan, parsePlan, exportPlan, summarize } from "./plan.js";
import { scheduleBuffer } from "./gpu.js";

let buildings, meta, plan, comparison, byId;
function describe(p, horizon) {
    const {method,duration,cost,epoch,demo,source,resources} = p;
    const reasons = Object.create(null);
    for (const row of p.rows) {
        if (row.status !== "feasible") reasons[row.reason] = (reasons[row.reason] ?? 0)+1;
    }
    const days = new Set([duration]);
    for (let i=0;i<=96;i++) days.add(horizon*i/96);
    const series = [...days].sort((a,b)=>a-b).map(day=>{
        const {completed,spent,skilled,helpers,equipment} = summarize(p,day);
        return {day,completed,spent,skilled,helpers,equipment};
    });
    return {method:p.imported ? "imported" : method,duration,cost,epoch,demo,source,resources,reasons,series};
}

self.onmessage = ({data:m}) => {
    try {
        if (m.type === "init") {
            buildings = m.buildings;
            meta = m.meta;
        }
        if (m.type === "stats") {
            return postMessage({type:"stats",token:m.token,day:m.day,stats:summarize(plan,m.day),
                comparison:comparison ? summarize(comparison,m.day) : null});
        }
        if (m.type === "select") {
            return postMessage({type:"row",row:byId.get(m.id)});
        }
        if (m.type === "export") {
            const blob = new Blob([exportPlan(plan,m.format)],{
                type:m.format==="json" ? "application/json" : "text/csv;charset=utf-8"});
            return postMessage({type:"file",blob,format:m.format});
        }
        // Only replace the active schedule once every part of its replacement is valid.
        const next = m.type === "compare" ? plan : m.type === "import" ?
            parsePlan(m.text,buildings,meta) : makePlan(buildings,m.method,m.resources,meta);
        const second = m.compare ? makePlan(buildings,m.compare,m.fixedB ? undefined : next.resources,meta) : null;
        const horizon = Math.max(next.duration,second?.duration ?? 0);
        const info = describe(next,horizon);
        info.fixedB = Boolean(second && m.fixedB);
        info.comparison = second ? describe(second,horizon) : null;
        // Each planner returns the same city inventory sorted by OSM id.
        if (second) info.differentScope = next.rows.some((row,i) =>
            (row.status === "feasible") !== (second.rows[i].status === "feasible"));
        const schedule = plan === next ? null : scheduleBuffer(next.rows);
        if (schedule) byId = new Map(next.rows.map(row => [row.id,row]));
        plan = next;
        comparison = second;
        postMessage({type:"plan",info,schedule,horizon,reset:m.type !== "compare"}, schedule ? [schedule.buffer] : []);
    } catch (error) {
        postMessage({type:"error",message:error.message});
    }
};
