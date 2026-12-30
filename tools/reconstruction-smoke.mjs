import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
import {setTimeout as wait} from "node:timers/promises";
import {withFixture} from "./reconstruction-browser.mjs";

fs.mkdirSync("tools/reconstruction-results",{recursive:true});
const dir=fs.mkdtempSync("tools/reconstruction-results/simulation-");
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
        for (let i=0;i<800;i++) {
            if (errors.length) throw Error(errors[0]);
            const x=await read(expr);
            if (x) return x;
            await wait(100);
        }
        throw Error("Timeout: "+expr);
    }
    const ready=(city,extent)=>until(`s?.city==="${city}" && s?.extent==="${extent}" && s.current && !$("Method").disabled`);
    try {
        await send("Page.navigate",{url:origin});
        await until("document.getElementById('mapStatus')?.dataset.state==='ready'",evaluate);
        const parentState="({zoom:window.zoom,selected:window.selectedBuilding?.osmId,city:document.querySelector('.city-select').value,ready:document.getElementById('mapStatus').dataset.state})";
        await evaluate("document.getElementById('zoomIn').click()");
        await until("window.zoom<1400",evaluate);
        for(let i=0;i<12 && !await evaluate("!!window.selectedBuilding");i++) {
            await click({x:570+i*7,y:440});
            await wait(160);
        }
        const normalState=await evaluate(parentState);
        assert(normalState.selected);
        const normal=requests.filter(url=>url.includes("reconstruction"));
        assert.equal(normal.length,0);
        note("Default reconstruction requests",normal);
        await evaluate("document.getElementById('graphicsButton').click()");
        await shot("entry");
        await evaluate("document.getElementById('researchMode').click()");
        await ready("seattle","2520");
        note("Seattle",await inside("s.stats"));
        report.adapter=await evaluate("navigator.gpu.requestAdapter().then(a=>a.info.description)");
        report.devicePixelRatio=await evaluate("devicePixelRatio");
        const summary=()=>inside(`({city:s.city,extent:s.extent,method:s.info.method,duration:s.info.duration,
            total:s.current.stats.total,eligible:s.current.stats.eligible,unknown:s.current.stats.unknown,
            infeasible:s.current.stats.infeasible,cost:s.info.cost,day:s.day,spent:s.current.stats.spent,
            completed:s.current.stats.completed,active:s.current.stats.active,uploads:s.stats.uploads})`);
        const setDay=async day=>{
            await inside(`change("Time",${day},"input")`);
            await until("!s.playing && s.current.day===s.day");
        };
        const upload=async (format,text)=>{
            const old=await inside("s.stats.uploads");
            const data=text??fs.readFileSync("tools/reconstruction-examples/seattle."+format,"utf8");
            await inside(`(()=>{const dt=new w.DataTransfer();dt.items.add(new w.File([${JSON.stringify(data)}],"input.${format}"));
                $("Import").files=dt.files; $("Import").dispatchEvent(new w.Event("change"));return true;})()`);
            if (text) await until('$("Status").classList.contains("rs-error")');
            else await until(`s.info.method==="imported" && s.stats.uploads>${old} && s.current.day===0`);
        };
        const switchMethod=async method=>{
            await inside(`change("Method","${method}")`);
            await until(`s.info.method==="${method}" && s.day===0 && s.current.day===0 && !$("Method").disabled`);
            const p=await summary();
            assert.equal(p.total,p.eligible+p.unknown+p.infeasible);
            assert.equal(p.active+p.completed+p.spent,0);
            note("Method",p);
        };
        const baseline=await summary();
        assert.equal(baseline.active+baseline.completed,0);
        assert.equal(baseline.total,6051);
        await shot("start");
        await setDay(75);
        const marker=await inside("s.current");
        assert(marker.stats.active && marker.stats.completed);
        await shot("active");
        await setDay(baseline.duration);
        const finished=await summary();
        assert.equal(finished.completed,finished.eligible);
        assert.equal(finished.spent,finished.cost);
        assert.equal(finished.active,0);
        note("Finished",finished);
        await shot("complete");
        await inside('change("Day","75.25")');
        await until("s.current.day===75.25 && s.day===75.25");
        note("Exact elapsed day",await inside("s.day"));
        await inside('change("Day","75")');
        await until("s.current.day===75 && s.day===75");
        assert.deepEqual(await inside("s.current"),marker);
        note("Rewind at day 75",await summary());
        await inside('$("Reset").click()');
        await until("s.current.day===0");
        await inside('change("Speed","90")');
        await inside('$("Play").click()');
        await until("s.day>12 && s.current.playing");
        await inside('$("Play").click()');
        await until("!s.playing && !s.current.playing");
        const paused=await inside("s.day");
        await wait(180);
        assert.equal(await inside("s.day"),paused);
        note("Playback paused at 90 d/s",paused);
        // Click an actual footprint on the child map using browser input.
        const rect=await inside('d.getElementById("building").getBoundingClientRect().toJSON()');
        let picked;
        for (let i=0;i<24&&!picked;i++) {
            await click({x:rect.x+rect.width*.34+(i%8)*9,y:rect.y+rect.height*.46+Math.floor(i/8)*9});
            await wait(140);
            picked=await inside('$("Building").textContent');
        }
        assert(picked);
        note("Map selection",picked);
        await inside('d.getElementById("clearBuilding").click()');
        for (const method of ["standard","prefab","modular","printing","hybrid","original"]) await switchMethod(method);
        await setDay(75);
        await inside('change("Compare","prefab")');
        await until("s.info.comparison?.method==='prefab' && s.current.comparison && s.current.day===75");
        assert(await inside('s.info.differentScope && $("Notice").innerText.includes("different buildings")'));
        note("Differing scheduled populations flagged");
        await inside('change("Compare","standard")');
        await until("s.info.comparison?.method==='standard' && s.current.comparison && s.current.day===75");
        const pair=await inside("s.current");
        assert.deepEqual(marker.stats,pair.stats);
        assert.equal(pair.stats.total,pair.comparison.total);
        note("Matched elapsed day",pair);
        await shot("compare");
        await inside('$("Details").click()');
        assert(await inside('$("Breakdown").innerText.includes("Concrete")'));
        await shot("details");
        await inside('$("CloseDetails").click()');
        await inside('change("Compare","original")');
        await until("s.info.comparison?.method==='original' && !$('FixedB').disabled");
        await inside('$("FixedB").click()');
        await until("s.info.fixedB && !$('Apply').disabled");
        await inside('change("Budget","25000000")');
        await inside('$("Apply").click()');
        await until("s.info.resources.budget===25000000 && s.day===0 && s.current.day===0");
        assert(await inside("s.info.duration>s.info.comparison.duration && s.info.comparison.resources.budget===500000000 && s.speed===90"));
        note("Recalculated at $25M/month, B at defaults",await summary());
        await setDay(100);
        await shot("limits");
        await inside('change("Compare","")');
        await until("!s.info.comparison && !$('OpenFile').disabled");
        for (const format of ["json","csv"]) {
            await upload(format);
            await setDay(90);
            const p=await summary();
            assert.equal(p.eligible,2);
            assert.equal(p.active,2);
            assert.equal(p.cost,1600000);
            assert.equal(p.duration,255);
            note("Imported "+format,p);
            await setDay(255);
            const end=await summary();
            assert.equal(end.spent,end.cost);
            assert.equal(end.completed,2);
            assert.equal(end.unknown,end.total-2);
        }
        const before=await summary();
        await upload("json",'{"schema":"bad"}');
        assert.deepEqual(before,await summary());
        note("Invalid plan rejected with prior schedule intact",await inside('$("Status").textContent'));
        await inside('change("Extent","900")');
        await ready("seattle","900");
        note("Small area",await summary());
        await send("Browser.setDownloadBehavior",{behavior:"allow",downloadPath:path.resolve(dir)});
        const small=await summary();
        for (const format of ["json","csv"]) {
            const name="seattle-900-261228-original-demo."+format;
            await inside(format==="json" ? '$("Json").click()' : '$("Csv").click()');
            for(let i=0;i<80&&!fs.existsSync(dir+"/"+name);i++) await wait(80);
            const file=fs.readFileSync(dir+"/"+name);
            assert(file.length>small.total*150);
            note("Exported "+name,{bytes:file.length,sha256:createHash("sha256").update(file).digest("hex")});
        }
        await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false});
        await wait(450);
        const mobile=await inside(`({width:d.documentElement.scrollWidth, bodyWidth:d.body.scrollWidth, viewport:w.innerWidth,
            map:d.getElementById("map").getBoundingClientRect().toJSON(),time:$("Time").getBoundingClientRect().toJSON()})`);
        note("Narrow layout",mobile);
        await shot("narrow");
        assert(mobile.time.top>=mobile.map.bottom && mobile.map.width>300 && mobile.bodyWidth<=mobile.viewport+1);
        await send("Emulation.setDeviceMetricsOverride",{width:1440,height:900,deviceScaleFactor:1,mobile:false});
        for (const id of ["detroit","phoenix","new-york","boston","barcelona","tokyo"]) {
            await inside(`change("City","${id}")`);
            await ready(id,"900");
            await setDay("s.info.duration");
            const end=await summary();
            assert(end.total>0 && end.eligible===end.completed && end.cost===end.spent && end.active===0);
            assert(await inside("s.stats.roadSegments>0"));
            note("City",end);
        }
        await inside('change("Extent","study")');
        await ready("tokyo","study");
        assert(await inside("s.stats.inventory>100000"));
        note("Tokyo study",await summary());
        report.texture=await inside('[d.getElementById("building").width,d.getElementById("building").height]');
        await setDay("s.info.duration*.35");
        await shot("tokyo");
        const samples=await inside(`new Promise(resolve=>{
            change("Speed","90");
            $("Play").click();
            const frames=[];
            let warm=15;
            const sample=now=>{
                if (warm--<=0) frames.push({ms:now,day:snapshot().day,...snapshot().stats});
                if (frames.length<=90) return w.requestAnimationFrame(sample);
                $("Play").click();
                resolve(frames);
            };
            function snapshot(){return w.cityReconstruction.state;}
            w.requestAnimationFrame(sample);
        })`);
        const intervals=samples.slice(1).map((r,i)=>r.ms-samples[i].ms).sort((a,b)=>a-b);
        const q=p=>{ const k=(intervals.length-1)*p, i=Math.floor(k); return intervals[i]+(k-i)*(intervals[i+1]-intervals[i]); };
        const last=samples.at(-1);
        const perf={p50Ms:q(.5),p95Ms:q(.95),elapsedMs:last.ms-samples[0].ms,intervals:intervals.length,
            draws:last.draws-samples[0].draws,dayWrites:last.clockWrites-samples[0].clockWrites,planUploads:last.uploads-samples[0].uploads};
        report.frames=samples;
        note("Tokyo playback rAF and submitted render passes",perf);
        assert(perf.draws>0 && perf.dayWrites>0 && perf.planUploads===0);
        await setDay("s.horizon");
        const end=await summary();
        assert.equal(end.completed,end.total);
        assert.equal(end.spent,end.cost);
        note("Tokyo final",end);
        await inside('$("Play").click()');
        await until("s.playing && s.day>0 && s.day<1000");
        assert(await inside('(()=>{const simulation=w.cityReconstruction; $("Exit").click(); return simulation.state.disposed;})()'));
        await wait(400);
        assert.equal(await evaluate('document.querySelector("iframe[data-reconstruction]")===null'),true);
        assert.deepEqual(await evaluate(parentState),normalState);
        note("Parent state restored after exit",normalState);
        await evaluate("document.getElementById('resetBtn').click()");
        await until("window.zoom===1400",evaluate);
        await evaluate("document.getElementById('chatBtn').click()");
        await until("document.getElementById('chat').classList.contains('open')",evaluate);
        await evaluate("document.getElementById('chatBtn').click()");
        note("Normal camera reset and AI drawer");
        const mark=requests.length;
        await send("Page.navigate",{url:origin+"/index.html?renderer=mystery&city=detroit"});
        await until("location.search.includes('mystery') && document.getElementById('mapStatus')?.dataset.state==='ready'",evaluate);
        assert.equal(requests.slice(mark).filter(url=>url.includes("reconstruction")).length,0);
        await evaluate("document.getElementById('graphicsButton').click()");
        await evaluate("document.getElementById('researchMode').click()");
        await ready("detroit","2520");
        await inside('$("Exit").click()');
        await wait(350);
        assert(await evaluate("!document.querySelector('iframe[data-reconstruction]') && document.getElementById('map').dataset.renderer==='mystery' && document.getElementById('mapStatus').dataset.state==='ready'"));
        note("Mystery entry, exit, and no reconstruction requests before activation");
        await evaluate("document.getElementById('graphicsButton').click()");
        await evaluate("document.getElementById('researchMode').click()");
        await until("!!s");
        await inside('$("Exit").click()');
        await wait(400);
        assert.equal(await evaluate("!!document.querySelector('iframe[data-reconstruction]')"),false);
        note("Close during loading");
        assert.deepEqual(errors,[]);
        report.passed=true;

    } catch(e) {
        report.error=String(e);
        await shot("error");
        console.log(errors.slice(0,3),await inside("[d?.getElementById('mapStatusText')?.textContent,$('Status')?.textContent,s?.stats]"));
        throw e;
    } finally {
        fs.writeFileSync(dir+"/results.json",JSON.stringify(report,null,2));
    }
});
