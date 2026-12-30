import { METHODS, SCHEMA, MATERIALS, MAX_DAY, validateMeta, checkedBuildings, buildingType, blocked, config } from "./plan-model.js";

const statuses = ["unknown","infeasible","feasible"];
const methods = METHODS.map(m=>m.id);
const metrics = ["cost","skilled","helpers","equipment","skilledHours","helperHours","factoryM2"];
const metaKeys = ["schema","city","snapshot","epoch","currency","demo","scenario","planSource","bounds"];
const columns = [...metaKeys,"id","type","method","status","reason","source","start","end","stages",...metrics,...MATERIALS];

function expect(ok,message) {
    if (!ok) throw Error("Invalid plan: " + message);
}
function label(v) {
    return typeof v==="string" && v.length<=1000 && !!v.trim() && !/^[\s]*[=+@-]|[\x00-\x1f]/.test(v);
}
function amount(v,limit=1e15) {
    return Number.isFinite(v) && v>=0 && v<=limit;
}
function checkRow(r,b,method) {
    const error = (ok,info) => expect(ok,info + " for " + b.id);
    error(label(r.type) && label(r.source),"type / source");
    error(methods.includes(r.method) && (method==="hybrid" || method===r.method),"method");
    error(statuses.includes(r.status),"status");
    error(!r.reason || label(r.reason),"reason");
    if (r.status!=="feasible") {
        error(label(r.reason) && r.start==null && r.end==null && Array.isArray(r.stages) && !r.stages.length &&
            metrics.every(k=>r[k]==null) && r.materials==null,"blocked rows require reason and no schedule or demand");
        return blocked(b,r.type,r.method,r.status,r.reason,r.source);
    }
    error(r.method!=="hybrid","choose a concrete method");
    error(!b.excludedMethods?.includes(r.method) && (!b.allowedMethods || b.allowedMethods.includes(r.method)),
        "method violates project restriction");
    error(amount(r.start,MAX_DAY) && amount(r.end,MAX_DAY) && r.end>r.start,"start / end");
    error(Array.isArray(r.stages) && r.stages.length>=1 && r.stages.length<=3,"stages");
    let prior=r.start,progress=0;
    for (const s of r.stages) {
        error(s && label(s.name) && amount(s.end,MAX_DAY) && s.end>prior && Math.fround(s.end)>Math.fround(prior) &&
            amount(s.progress,1) && s.progress>=progress,"stage sequence");
        prior=s.end; progress=s.progress;
    }
    error(prior===r.end && progress===1,"final stage");
    for (const k of metrics) error(amount(r[k]),k);
    for (const k of ["skilled","helpers","equipment"]) error(Number.isInteger(r[k]) && r[k]<=1e8,k);
    error(r.skilledHours<=r.skilled*(r.end-r.start)*24 && r.helperHours<=r.helpers*(r.end-r.start)*24,
        "hours exceed occupancy");
    error(r.materials && Object.keys(r.materials).length===MATERIALS.length &&
        MATERIALS.every(k=>amount(r.materials[k])),"material tonnes");
    const out = {id:b.id,gpuId:b.gpuId,type:r.type,method:r.method,status:r.status,reason:r.reason||"",
        source:r.source,start:r.start,end:r.end,stages:r.stages.map(({name,end,progress})=>({name,end,progress})),
        materials:r.materials};
    for (const k of metrics) out[k]=r[k];
    return out;
}

// Quoted commas and escaped quotes are supported. Free text fields are
// intentionally one line so algorithms can stream records by line.
function fields(line) {
    const values=[];
    let i=0;
    while (i<=line.length) {
        let value="";
        if (line[i]==='"') {
            i++;
            while (true) {
                const j=line.indexOf('"',i);
                expect(j>=0,"unclosed quoted column");
                value+=line.slice(i,j); i=j+1;
                if (line[i]!=='"') break;
                value+='"'; i++;
            }
            expect(i===line.length || line[i]===',',"text after closing quote");
        } else {
            const j=line.indexOf(",",i);
            const end=j===-1 ? line.length : j;
            value=line.slice(i,end);
            expect(!value.includes('"'),"quote in unquoted column");
            i=end;
        }
        values.push(value);
        i++;
    }
    return values;
}
function number(v) {
    if (v==="") return null;
    expect(/^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(v),"numeric field");
    return Number(v);
}
function fromCsv(text) {
    const lines=text.split(/\r?\n/);
    expect(lines.length>=2 && fields(lines[0]).join("\n")===columns.join("\n"),"CSV header");
    const rows=[];
    let metadata;
    for (let i=1;i<lines.length;i++) {
        const cells=fields(lines[i]);
        expect(cells.length===columns.length,"CSV column count, line " + (i+1));
        const record=Object.fromEntries(columns.map((k,j)=>[k,cells[j]]));
        if (!metadata) metadata=Object.fromEntries(metaKeys.map(k=>[k,record[k]]));
        else expect(metaKeys.every(k=>record[k]===metadata[k]),"mixed CSV scenarios");
        const row={};
        for (const k of ["id","type","method","status","reason","source"]) row[k]=record[k];
        for (const k of ["start","end",...metrics]) row[k]=number(record[k]);
        row.stages=JSON.parse(record.stages);
        row.materials=MATERIALS.every(k=>!record[k]) ? null :
            Object.fromEntries(MATERIALS.map(k=>[k,number(record[k])]));
        rows.push(row);
    }
    const {schema,city,snapshot,currency,epoch,demo,scenario,planSource,bounds}=metadata;
    expect(["true","false"].includes(demo),"demo flag");
    return {schema,city,snapshot,currency,epoch,demo:demo==="true",method:scenario,source:planSource,
        bounds:JSON.parse(bounds),rows};
}
function toCsv(values) {
    return values.map(v=>{
        if (v==null) return "";
        const text=typeof v==="object" ? JSON.stringify(v) : String(v);
        expect(!/^[\s]*[=+@-]/.test(text),"unsafe spreadsheet field");
        return /[,"\n\r]/.test(text) ? '"' + text.replaceAll('"','""') + '"' : text;
    }).join(",");
}

export function encodePlan(plan,format) {
    if (format==="json") {
        const {duration,cost,...data}=plan;
        return JSON.stringify(data,(k,v)=>k==="gpuId"?undefined:v);
    }
    expect(format==="csv","format must be json or csv");
    const prefix=toCsv([plan.schema,plan.city,plan.snapshot,plan.epoch,plan.currency,plan.demo,plan.method,
        plan.source,plan.bounds])+",";
    const lines=[columns.join(",")];
    for (const r of plan.rows) lines.push(prefix+toCsv([r.id,r.type,r.method,r.status,r.reason,r.source,
        r.start,r.end,r.stages,...metrics.map(k=>r[k]),...MATERIALS.map(k=>r.materials?.[k])]));
    return lines.join("\r\n")+"\r\n";
}

export function decodePlan(text,buildings,meta,readInventory=(visit,missing)=>checkedBuildings(buildings).map(b=>visit(b) ?? missing(b))) {
    validateMeta(meta);
    expect(typeof text==="string" && text.trim(),"empty file");
    text=text.trim();
    const obj=text.startsWith("{") ? JSON.parse(text) : fromCsv(text);
    const {schema,city,snapshot,bounds,epoch,method,demo,source,currency}=obj;
    expect(schema===SCHEMA,"schema version");
    validateMeta(obj);
    expect(city===meta.city && snapshot===meta.snapshot,"city or snapshot mismatch");
    expect(["minLon","minLat","maxLon","maxLat"].every(k=>Math.abs(bounds[k]-meta.bounds[k])<=1e-8),
        "study bounds mismatch");
    expect(methods.includes(method) && typeof demo==="boolean" && currency==="USD" && label(source),"method, demo, currency or source");
    expect(typeof epoch==="string" && /^\d{4}-\d\d-\d\d$/.test(epoch) && Number.isFinite(Date.parse(epoch)) &&
        new Date(epoch).toISOString().slice(0,10)===epoch,"epoch");
    expect(Array.isArray(obj.rows) && obj.rows.length && obj.rows.length<=buildings.length,"number of rows");
    const input=new Map();
    for (const r of obj.rows) {
        expect(r && typeof r.id==="string" && !input.has(r.id),"missing or duplicate id");
        input.set(r.id,r);
    }
    const rows=readInventory(b=>{
        const row=input.get(b.id);
        if (!row) return null;
        input.delete(b.id);
        return checkRow(row,b,method);
    }, b=>blocked(b,buildingType(b),method,"unknown","No imported record","Local study inventory"));
    expect(!input.size,"ID outside inventory " + input.keys().next().value);
    const header={schema,city,snapshot,bounds:{...meta.bounds},epoch,method,demo,source,currency,
        imported:true,missingRows:buildings.length-obj.rows.length};
    if (obj.resources || obj.rates) {
        const {capacity,model}=config(obj.resources,obj.rates);
        if (obj.resources) header.resources=capacity;
        if (obj.rates) header.rates=model;
    }
    return {header,rows};
}
