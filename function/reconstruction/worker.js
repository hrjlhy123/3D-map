import { DEFAULTS } from "./plan.js?v=2";
import { buildRun, inventoryOf, planFile } from "./run.js?v=2";

let inventory, meta, a, b;
function matches(run,method,resources) {
    return run && !run.plan.imported && run.plan.method===method && Object.entries(resources)
        .every(([key,value])=>value===run.plan.resources[key]);
}
function describe({plan,reasons,at}, horizon) {
    const {method,duration,cost,epoch,demo,source,resources} = plan;
    const days = new Set([duration]);
    for (let i=0;i<=96;i++) days.add(horizon*i/96);
    const series = [...days].sort((a,b)=>a-b).map(day=>{
        const {completed,spent,skilled,helpers,equipment} = at(day);
        return {day,completed,spent,skilled,helpers,equipment};
    });
    return {method:plan.imported ? "imported" : method,duration,cost,epoch,demo,source,resources,reasons,series};
}

self.onmessage = ({data:m}) => {
    try {
        if (m.type === "init") {
            inventory=inventoryOf(m.buildings,m.region);
            meta=m.meta;
        }
        if (m.type === "stats") {
            return postMessage({type:"stats",token:m.token,day:m.day,stats:a.at(m.day),
                comparison:b ? b.at(m.day) : null});
        }
        if (m.type === "select") {
            return postMessage({type:"row",row:a.find(m.id),other:b?.find(m.id)});
        }
        if (m.type === "export") {
            const run=m.side==="B" ? b : a;
            return postMessage({type:"file",blob:planFile(run,m.format),format:m.format,side:m.side});
        }
        // Replace a pair atomically. An unchanged side retains its GPU buffer
        // and event index, including an imported A when only B is edited.
        const keepA=m.type==="configure" && (m.method==="imported" || matches(a,m.method,m.resources));
        const next=keepA ? a : buildRun(inventory,meta,m);
        let second=b;
        if (m.type==="configure") {
            if (!m.compare) second=null;
            else if (!matches(b,m.compare,m.resourcesB)) {
                second=buildRun(inventory,meta,{method:m.compare,resources:m.resourcesB});
            }
        }
        const horizon=Math.max(next.plan.duration,second?.plan.duration ?? 0);
        const info=describe(next,horizon);
        info.fixedB=Boolean(second && matches(second,second.plan.method,DEFAULTS));
        info.comparison=second ? describe(second,horizon) : null;
        if (second) info.differentScope=next.starts.some((v,i)=>(v<0)!==(second.starts[i]<0));
        const schedule=next===a ? null : next.schedule;
        const scheduleB=second===b ? null : second?.schedule;
        a=next;
        b=second;
        postMessage({type:"plan",info,schedule,scheduleB,horizon,reset:!keepA},
            [schedule,scheduleB].filter(Boolean).map(v=>v.buffer));
    } catch (error) {
        postMessage({type:"error",message:error.message});
    }
};
