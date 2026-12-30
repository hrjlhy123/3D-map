import fs from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {withFixture} from "./reconstruction-browser.mjs";

fs.mkdirSync("tools/reconstruction-results",{recursive:true});
const dir=fs.mkdtempSync("tools/reconstruction-results/areas-");
const report={date:new Date().toISOString(), viewport:[1440,900], checks:[],shots:[],dir};
console.log(dir);
const note=(check,value=true)=>{
    report.checks.push({check,value});
    console.log(check, JSON.stringify(value).slice(0,280));
};
await withFixture(async ({send,evaluate,origin,click,requests,browser,args,errors})=>{
    Object.assign(report,{browser,args,errors});
    const shot=async name=>{
        await wait(350);
        const {data}=await send("Page.captureScreenshot",{format:"png"});
        fs.writeFileSync(dir+"/"+name+".png",Buffer.from(data,"base64"));
        report.shots.push(name);
    };
    const inside=code=>evaluate(`(()=>{
        const w=document.querySelector('iframe[data-reconstruction]')?.contentWindow;
        const d=w?.document, s=w?.cityReconstruction?.state;
        const $=id=>d?.getElementById("rs"+id);
        const change=(id,v,event="change")=>{const el=$(id); el.value=v; el.dispatchEvent(new w.Event(event,{bubbles:true}));};
        return (${code});
    })()`);
    async function until(expr,read=inside) {
        for (let i=0;i<2100;i++) {
            if (errors.length) throw Error(errors[0]);
            const x=await read(expr);
            if (x) return x;
            const issue=await inside('d?.getElementById("mapStatus")?.dataset.state==="failed" || $("Status")?.classList.contains("rs-error") ? d?.getElementById("mapStatus")?.innerText+" "+$("Status")?.textContent : ""');
            if (issue) throw Error(issue);
            await wait(100);
        }
        throw Error("Timeout: "+expr);
    }
    const ready=(city,extent)=>until(`s?.city==="${city}" && s?.extent==="${extent}" && s.current && !$("Method").disabled`);
    const seek=async value=>{
        await inside(`change("Time",${value},"input")`);
        await until("!s.playing && s.current.day===s.day");
    };
    const pick=async(id,v)=>{
        await inside(`change("${id}","${v}")`);
    };
    const press=id=>inside(`$("${id}").click()`);
    const summary=()=>inside(`({city:s.city,extent:s.extent,view:s.view,day:s.day,total:s.current.stats.total,
        duration:s.info.duration,completed:s.current.stats.completed,completedB:s.current.comparison?.completed,
        durationB:s.info.comparison?.duration,uploads:s.stats.uploads,uploadsB:s.stats.uploadsB,basemap:s.basemap})`);
    const resize=async(width,height)=>{
        await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
        await wait(300);
    };
    const crop=async()=>{
        await wait(175);
        const {x,y,width,height}=await inside('d.getElementById("building").getBoundingClientRect().toJSON()');
        const clip={x:x+width*.31,y:y+height*.2,width:width*.38,height:height*.6,scale:1};
        const {data}=await send("Page.captureScreenshot",{format:"png",clip});
        return createHash("sha256").update(data).digest("hex");
    };
    async function area(city,id) {
        const start=performance.now();
        await pick("Extent",id);
        await ready(city,id);
        const summaryAtStart=await summary();
        note("Area loaded",{...summaryAtStart,elapsedMs:Math.round(performance.now()-start)});
        return summaryAtStart;
    }
    async function match(method) {
        await pick("Compare",method);
        await until(`s.info.comparison?.method==="${method}" && s.current.comparison && !$("Apply").disabled && s.current.day===s.day`);
    }
    try {
        await send("Page.navigate",{url:origin});
        await until("document.getElementById('mapStatus')?.dataset.state==='ready'",evaluate);
        assert.equal(requests.filter(x=>x.includes("reconstruction")).length,0);
        await evaluate("document.getElementById('graphicsButton').click();document.getElementById('researchMode').click()");
        await ready("seattle","2520");
        const ids=await inside('[...$("Extent").options].map(o=>o.value)');
        assert.deepEqual(ids,["900","1800","2520","4800","7200","study","18000","all"]);
        note("Window choices",ids);
        await seek(75);
        await match("standard");
        assert.equal((await summary()).view,"difference");
        const images=[await crop()];
        await shot("comparison");
        for (const id of ["ViewA","ViewB","ViewDiff"]) {
            await press(id);
            images.push(await crop());
        }
        assert.equal(new Set(images).size,3);
        assert.equal(images[0],images[3]);
        const before=await summary();
        await press("Basemap");
        const off=await crop();
        assert.notEqual(off,images[0]);
        assert.deepEqual(await summary(),{...before,basemap:false});
        await shot("no-roads");
        await press("Play");
        await until("s.playing && s.day>77");
        await press("Basemap");
        await until("s.basemap && s.playing && s.day>84");
        await press("Play");
        await until("!s.playing");
        note("A, B, difference, difference again, roads off · crop SHA-256",[...images,off]);
        await match("original");
        await seek(75);
        assert(await inside("s.current.stats.completed===s.current.comparison.completed"));
        await pick("BudgetB","25000000");
        await press("Apply");
        await until("s.info.comparison.resources.budget===25000000 && s.current.comparison?.completed<s.current.stats.completed");
        const constrained=await summary();
        assert.equal(constrained.day,75);
        assert(constrained.durationB>constrained.duration && constrained.uploads===before.uploads);
        note("Independent B budget",constrained);
        await shot("a-leads");
        await press("Copy");
        await pick("Skilled","180");
        await pick("EquipmentB","400");
        await press("Apply");
        await until("s.info.resources.skilled===180 && s.info.comparison.resources.equipment===400 && s.current.day===0");
        assert.equal(await inside("s.info.comparison.resources.skilled"),12000);
        assert.equal(await inside("s.info.resources.equipment"),1600);
        await seek(140);
        note("Independent A labor and B equipment",await summary());
        await resize(390,844);
        await shot("mobile");
        assert(await inside("d.documentElement.scrollWidth<=w.innerWidth+1"));
        await resize(1440,900);
        const example=fs.readFileSync("tools/reconstruction-examples/seattle.json","utf8");
        await inside(`(()=>{
            const data=new w.DataTransfer();
            data.items.add(new w.File([${JSON.stringify(example)}],"jobs.json"));
            $("Import").files=data.files;
            $("Import").dispatchEvent(new w.Event("change"));return true;
        })()`);
        await until('s.info.method==="imported" && s.current.stats.eligible===2 && s.info.comparison');
        assert(await inside('$("Budget").disabled && !$("BudgetB").disabled'));
        await seek(90);
        await pick("FactoryB","500");
        await press("Apply");
        await until("s.info.comparison.resources.factory===500 && s.current.stats.active===2 && s.day===90");
        note("Imported A stays locked while B remains editable",await summary());
        await press("Basemap");
        for (const id of ids.filter(id=>id!=="2520")) {
            const result=await area("seattle",id);
            assert.equal(result.basemap,false);
            assert(result.total>0);
            if(id==="all")assert.equal(result.total,366581);
        }
        await press("Basemap");
        await match("standard");
        await seek("s.info.duration*.35");
        await shot("seattle-all");
        const rect=await inside('d.getElementById("building").getBoundingClientRect().toJSON()');
        for(let i=0;i<32 && !await inside('$("Building").textContent');i++) {
            await click({x:rect.x+rect.width*.47+(i%8)*5,y:rect.y+rect.height*.39+Math.floor(i/8)*6});
            await wait(120);
        }
        const selected=await inside('$("Building").textContent');
        assert(selected.includes("A · ") && selected.includes("B · "));
        note("Regional selection",selected);
        for (const city of ["detroit","phoenix","new-york","boston","barcelona"]) {
            const start=performance.now();
            await pick("City",city);
            await ready(city,"all");
            const expected=JSON.parse(fs.readFileSync("data_hex_tiles/cities/"+city+"/summary.json")).features;
            const end=await summary();
            assert.equal(end.total,expected);
            await seek("s.horizon");
            assert(await inside("s.current.stats.completed===s.current.stats.eligible"));
            note("All inventory",{...end,elapsedMs:Math.round(performance.now()-start)});
        }
        const start=performance.now();
        await pick("City","tokyo");
        await ready("tokyo","all");
        assert.equal((await summary()).total,2116422);
        note("Tokyo All",{...await summary(),elapsedMs:Math.round(performance.now()-start)});
        const startB=performance.now();
        await match("standard");
        note("Tokyo B compute and install ms",Math.round(performance.now()-startB));
        await seek("s.info.duration*.4");
        await shot("tokyo-all");
        const point=await summary();
        const frames=await inside(`new Promise(resolve=>{
            change("Speed","365");
            $("Play").click();
            const frames=[];
            const sample=now=>{
                const {day,stats}=w.cityReconstruction.state;
                frames.push([now,day,stats.draws,stats.clockWrites,stats.uploads,stats.uploadsB]);
                if (frames.length<=100) return w.requestAnimationFrame(sample);
                $("Play").click();
                resolve(frames);
            };
            w.requestAnimationFrame(sample);
        })`);
        report.frames=frames;
        const ms=frames.slice(11).map(([t],i)=>t-frames[10+i][0]).sort((a,b)=>a-b);
        note("Tokyo All paired animation",{medianMs:ms[44],p95Ms:ms[85],draws:frames[100][2]-frames[10][2]});
        assert.equal(frames[10][4],frames[100][4]);
        assert.equal(frames[10][5],frames[100][5]);
        await seek("s.horizon");
        const finish=await summary();
        assert(finish.completed===finish.total && finish.completedB===finish.total);
        note("Final",finish);
        await seek(point.day);
        assert.deepEqual(await summary(),point);
        await press("Exit");
        await until("!document.querySelector('iframe[data-reconstruction]')",evaluate);
        assert.deepEqual(errors,[]);
        report.passed=true;
    } catch(error) {
        report.error=String(error);
        await shot("error");
        console.log(errors.slice(0,2));
        throw error;
    } finally {
        fs.writeFileSync(dir+"/results.json",JSON.stringify(report,null,2));
    }
});
