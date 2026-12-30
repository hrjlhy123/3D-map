import { AREAS } from "./area.js";

// This panel belongs to the reconstruction document only. Map controls stay in #map.
const icon = (path, size = 17) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const play = icon("M6 4 20 12 6 20Z"), pause = icon("M8 5v14M16 5v14");
const count = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const short = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 3 });
const month = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
const number = v => Number.isFinite(v) ? count.format(v) : "—";
const compact = v => Math.abs(v) >= 10000 ? short.format(v) : number(v);
const money = v => Number.isFinite(v) ? "$" + compact(v) : "—";
function percent(a, b) {
    if (!b) return "—";
    const value = 100*a/b;
    if (a > 0 && value < .1) return "<0.1%";
    if (a < b && value > 99.9) return ">99.9%";
    return number(value)+"%";
}
const at = (epoch, day) => month.format(new Date(Date.parse(epoch) + Math.floor(day) * 86400000));
const chartKeys = ["completed", "spent", "crew"];
const labels = { completed: "Completed buildings", spent: "Cumulative spend", crew: "Total crew",
    skilled: "Skilled workers", helpers: "Helpers", equipment: "Equipment" };
const limits = [
    ["Budget", "budget", "USD/mo"], ["Materials", "materials", "t/mo"], ["Skilled workers", "skilled", ""],
    ["Helpers", "helpers", ""], ["Equipment", "equipment", "units"], ["Factory", "factory", "m²/mo"],
];
const titleCase = text => text.charAt(0).toUpperCase() + text.slice(1).replaceAll("_", " ");
const keyId = key => "rs" + titleCase(key);

function layout() {
    return `
    <header class="rs-heading">
        <div class="rs-heading-text">
            <div class="rs-mark">${icon("M3 20V9l6-3v14M9 20V4l6-2v18M15 8l6 3v9M2 20h20M6 11v1m0 3v1m6-9v1m0 3v1m0 3v1m6-3v2", 26)}</div>
            <div><div class="rs-eyebrow">Research mode <span class="rs-source" id="rsSource">Simulated data</span></div>
            <h1>City Reconstruction Simulation</h1></div>
        </div>
        <div class="rs-location">
            <label>City / region<select class="city-select" id="rsCity"></select></label>
            <label>Study area<select id="rsExtent">
                ${AREAS.map(({id,label},i)=>`<option value="${id}">${id==="all" ? label : (i+1)+" · "+label}</option>`).join("")}
            </select></label>
        </div>
        <button id="rsExit">${icon("M10 4H4v16h6M9 12h12m-5-5 5 5-5 5")} Exit</button>
    </header>
    <aside class="rs-settings">
        <section class="rs-card rs-scenarios">
            <label><span><b class="rs-a">A</b> Construction method</span><select id="rsMethod"></select></label>
            <label><span><b class="rs-b">B</b> Compare with</span><select id="rsCompare"><option value="">No comparison</option></select></label>
            <p id="rsNotice">Simulated costs and feasibility. Original construction is a proxy.</p>
        </section>
        <form class="rs-card" id="rsResources">
            <div class="rs-head"><h2 id="rsLimitTitle">Resource limits</h2>
                <button type="button" class="rs-link" id="rsCopy" hidden>Copy A → B</button>
            </div>
            <fieldset>
                <legend hidden>Monthly supplies and available teams</legend>
                <span class="rs-col-head">Capacity</span>
                ${["","B"].map(side=>`<div class="rs-col-head" ${side ? "data-b hidden" : ""}>
                    <b class="rs-${side ? "b":"a"}">${side||"A"}</b>
                    <button type="button" class="rs-link" id="rs${side ? "FixedB":"Defaults"}" aria-label="Restore ${side||"A"} defaults">Reset</button>
                </div>`).join("")}
                ${limits.map(([label,key,unit])=>`<span class="rs-row-name">${label}<small>${unit}</small></span>
                    ${["","B"].map(side=>`<input id="${keyId(key)+side}" name="${key+side}" aria-label="${side||"A"} · ${label} ${unit}"
                        ${side ? "data-b hidden" : ""} type="number" min="0" required step="${unit && key!=="equipment" ? "any" : "1"}">`).join("")}`).join("")}
            </fieldset>
            <button type="submit" id="rsApply">${icon("M4 9a8.5 8.5 0 0 1 14-3l2 2M20 3v5h-5M20 15a8.5 8.5 0 0 1-14 3l-2-2M4 21v-5h5")} <span id="rsCalculation">Recalculate plan</span></button>
        </form>
        <section class="rs-card rs-demand">
            <div class="rs-head"><h2>Resource use <small id="rsUseKey" hidden>A / B</small></h2><button id="rsDetails" class="rs-link" aria-haspopup="dialog">Details ${icon("M6 18 18 6M7 6h11v11",14)}</button></div>
            <dl>${["Skilled workers","Helpers","Equipment units","Materials to date"].map((label,i) =>
                `<div><dt>${label}</dt><dd><span id="rsUse${i}">—</span><span class="rs-use-b" id="rsUseB${i}"></span></dd></div>`).join("")}</dl>
            <p id="rsEligibility"></p>
        </section>
        <div class="rs-files">
            <input type="file" accept=".json,.csv,application/json,text/csv" hidden id="rsImport">
            <button id="rsOpenFile">${icon("M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6")} Import plan</button>
            <select id="rsExportSide" aria-label="Plan to export" hidden><option>A</option><option>B</option></select>
            <button id="rsJson" aria-label="Export JSON" title="Export plan as JSON">JSON ↓</button>
            <button id="rsCsv" aria-label="Export CSV" title="Export plan as CSV">CSV ↓</button>
        </div>
    </aside>
    <div class="rs-workspace">
        <section class="rs-card rs-metrics">
            ${[["Completion","rsCompleted","rsTotal"],["In progress","rsActive"],["Spent","rsSpent"],["Plan cost","rsCost"],["Duration","rsDuration","rsFinish"]].map(([label,id,subtitle]) => `
            <div><h2>${label}</h2><strong id="${id}">—</strong>
            ${subtitle ? `<span id="${subtitle}"></span>` : ""}
            <span class="rs-reference" id="${id}B" hidden></span></div>`).join("")}
        </section>
        <div id="rsMapSlot">
            <div id="rsMapTools" hidden>
                <div id="rsLayers" role="group" aria-label="Map layers">
                    <button id="rsBasemap" aria-pressed="true" title="Show or hide the road basemap">
                        ${icon("m3 8 9-5 9 5-9 5-9-5Zm0 4 9 5 9-5M3 16l9 5 9-5")} Basemap
                        <span class="rs-switch"></span>
                    </button>
                    <button id="rsUnbuilt" aria-pressed="true" title="Show or hide footprints of buildings that have not started, including unscheduled buildings">
                        ${icon("M3 8V4h4m4 0h2m4 0h3v4m0 4v1m0 4v3h-4m-4 0h-2m-4 0H3v-3m0-4v-1")} Unbuilt
                        <span class="rs-switch"></span>
                    </button>
                </div>
                <div id="rsViews" role="group" aria-label="Map display" hidden>
                    <button id="rsViewA" title="Show plan A">A</button>
                    <button id="rsViewDiff" title="Compare progress on each building">A vs B</button>
                    <button id="rsViewB" title="Show plan B">B</button>
                </div>
            </div>
        </div>
        <section class="rs-card rs-timeline">
            <div class="rs-caption">
                <div class="rs-legend" id="rsDiffLegend" hidden>
                    <span>A ahead</span><span>B ahead</span><span>Equal</span><span>One plan only</span><span data-unbuilt>Unavailable</span>
                </div>
                <div class="rs-legend" id="rsStageLegend">
                    <span data-unbuilt>Planned</span><span>Building</span><span>Complete</span><span data-unbuilt title="Unknown or infeasible">Unavailable</span>
                </div>
                <span role="status" id="rsStatus">Loading study area…</span>
            </div>
            <div class="rs-playback">
                <button id="rsPlay" class="rs-primary" aria-pressed="false">${play} Play</button>
                <button id="rsReset" aria-label="Reset timeline" title="Reset timeline">${icon("M3 10a9 9 0 1 1 2 8M3 4v6h6")}</button>
                <div class="rs-calendar"><strong id="rsDate">—</strong><label>Day <input id="rsDay" aria-label="Jump to elapsed day" title="Enter an elapsed day" type="number" min="0" step="any" value="0"></label></div>
                <input type="range" id="rsTime" min="0" max="1" step="any" value="0" aria-label="Simulation day">
                <select aria-label="Playback speed in days per second" id="rsSpeed">
                    ${[1,7,30,90,365,3650].map(d => `<option value="${d}">${number(d)} d/s</option>`).join("")}
                </select>
            </div>
        </section>
        <div class="rs-charts">
            ${chartKeys.map((key, i) => `<section class="rs-card rs-chart">
                <div class="rs-head">${i === 2 ? `<select id="rsDemandChart" aria-label="Resource chart">
                ${["crew","skilled","helpers","equipment"].map(v=>`<option value="${v}">${labels[v]}</option>`).join("")}</select>` : `<h2>${labels[key]}</h2>`}
                <span id="rsRead${i}"></span></div>
                <div class="rs-plot"><canvas id="rsPlot${i}" role="img" aria-label="${labels[key]} over time"></canvas><i hidden></i></div>
            </section>`).join("")}
        </div>
    </div>
    <dialog id="rsBreakdown" aria-labelledby="rsDetailsTitle">
        <header class="rs-head">
            <h2 id="rsDetailsTitle">Plan details</h2>
            <button id="rsCloseDetails" aria-label="Close details">${icon("M6 6l12 12M18 6 6 18")}</button>
        </header>
        <div class="rs-body"><p id="rsNotes"></p>
            <table><thead><tr><th id="rsDetailsDay"></th><th id="rsHeadingA"></th><th id="rsHeadingB"></th></tr></thead>
                <tbody></tbody>
            </table>
        </div>
    </dialog>`;
}

function metric(row,key) {
    return key === "crew" ? row.skilled + row.helpers : row[key];
}

function plot(canvas,key,info,horizon,methodLabel) {
    const mark = canvas.nextElementSibling;
    const plans = [info,info.comparison].filter(Boolean);
    const series = plans.map((plan, i) => ({
        label: (i ? "B · " : "A · ") + methodLabel(plan.method),
        data: plan.series.map(row => ({x:row.day,y:metric(row,key)})),
        borderColor: i ? "#078479" : "#286cae",
        borderDash: i ? [5,3] : [], fill: !i, borderWidth: 2,
        backgroundColor: "#4588c91c", pointRadius: 0, pointHitRadius: 5,
    }));
    canvas.setAttribute("aria-label", labels[key] + " over time in days");
    return new Chart(canvas, {
        type: "line", data: { datasets: series },
        options: {
            maintainAspectRatio:false, animation:false, parsing:false, responsive:true,
            plugins: {
                legend: {display:false},
                tooltip: { callbacks: {
                    title: data => "Day " + number(data[0].parsed.x),
                    label: item => item.dataset.label + " · " + (key==="spent" ? "$" : "") + number(item.parsed.y),
                } },
            },
            interaction: { mode:"nearest", axis:"x", intersect:false },
            scales: {
                x: { type:"linear", min:0, max:horizon, border:{display:false}, grid:{display:false},
                    ticks: { callback:v=>compact(v)+"d", font:{size:10}, color:"#55728d", maxTicksLimit:4, maxRotation:0 } },
                y: { beginAtZero:true, border:{display:false}, grid:{color:"#dce7f0",drawTicks:false},
                    ticks: { precision:0, callback:v=>(key==="spent"?"$":"")+short.format(v),
                        font:{size:10}, color:"#55728d", maxTicksLimit:4, padding:5 } },
            },
        },
        plugins: [{ id:"playhead", afterLayout({chartArea:a}) {
            Object.assign(mark.style, {left:a.left+"px", width:a.width+"px",top:a.top+"px",height:a.height+"px"});
            mark.hidden=false;
        } }],
    });
}
export function createPanel({map,city,cities,extent="2520",area,basemap,unbuilt=true,methods,defaults,actions}) {
    const root = document.createElement("main");
    root.id = "reconstructionPanel";
    root.innerHTML = layout(); // All plan and upload values are assigned as text after this.
    const nodes = Object.fromEntries([...root.querySelectorAll("[id]")].map(n => [n.id,n]));
    const $ = id => nodes["rs"+id];
    const write = (id, value) => {
        if ($(id).textContent !== String(value)) $(id).textContent = value;
    };
    document.body.classList.add("rs-active","dashboard-ready");
    document.body.append(root);
    $("MapSlot").append(map);
    const mapStats = map.querySelector(".map-stats");
    if (mapStats) mapStats.open = false;
    for (const [key, region] of Object.entries(cities)) $("City").add(new Option(region.name,key));
    $("City").value=city;
    $("Extent").value=String(extent);
    $("Speed").value="30";
    function updateLayers() {
        $("Basemap").setAttribute("aria-pressed",String(basemap));
        $("Unbuilt").setAttribute("aria-pressed",String(unbuilt));
        for (const item of root.querySelectorAll("[data-unbuilt]")) item.hidden=!unbuilt;
    }
    updateLayers();
    if (area.regional) {
        map.querySelector(".attribution").prepend("Regional proxies · Roads in central area · ");
    }
    for (const {id,label} of methods) {
        $("Method").add(new Option(label,id));
        $("Compare").add(new Option(label,id));
    }
    const imported = new Option("Imported plan","imported");
    imported.hidden=imported.disabled=true;
    $("Method").add(imported);
    const methodLabel = id => methods.find(m=>m.id===id)?.label || "Imported plan";
    let info, last, playing = false, horizon = 0, mode="A";
    const charts = [];
    const keys = chartKeys.slice();
    function assignResources(resources,side="") {
        for (const [ ,key] of limits) nodes[keyId(key)+side].value=resources?.[key] ?? defaults[key];
    }
    assignResources(defaults);
    assignResources(defaults,"B");

    function enable(available) {
        for (const id of ["Compare","OpenFile","Json","Csv","Details"]) $(id).disabled=!available;
        for (const id of ["Play","Reset","Time","Day","Speed"]) $(id).disabled=!available || !horizon;
        const frozen = !available || info?.method==="imported";
        const paired = available && Boolean(info?.comparison);
        $("Method").disabled=!available;
        $("Defaults").disabled=frozen;
        $("Apply").disabled=frozen && !paired;
        $("FixedB").disabled=$("Copy").disabled=!paired;
        $("Copy").hidden=!paired || (frozen && !info.resources);
        $("ExportSide").disabled=!paired;
        for (const [,key] of limits) {
            nodes[keyId(key)].disabled=frozen;
            nodes[keyId(key)+"B"].disabled=!paired;
        }
        for (const button of $("Views").children) button.disabled=!paired;
    }
    function playback(on) {
        const button=$("Play");
        if (playing!==on) {
            playing=on;
            button.innerHTML=on ? pause+" Pause" : play+" Play";
            button.setAttribute("aria-pressed",String(on));
        }
    }
    function redraw(i) {
        charts[i]?.destroy();
        charts[i]=plot($("Plot"+i),keys[i],info,Math.max(1,horizon),methodLabel);
    }
    function status(text,isError=false) {
        $("Status").classList.toggle("rs-error",isError);
        write("Status",text);
    }
    function loading(message) {
        playback(false);
        status(message);
        enable(false);
    }
    function error(message) {
        status(message,true);
        if (info) {
            $("Compare").value=info.comparison?.method??"";
            $("Method").value=info.method;
        }
        enable(Boolean(info));
        $("OpenFile").disabled=false;
    }
    function ready(data) {
        info=data;
        last=null;
        const importedPlan=data.method==="imported";
        imported.hidden=!importedPlan;
        $("Method").value=data.method;
        $("Compare").value=data.comparison?.method ?? "";
        const paired=Boolean(data.comparison);
        $("MapTools").hidden=false;
        $("Views").hidden=$("ExportSide").hidden=$("UseKey").hidden=!paired;
        if (!paired) $("ExportSide").value="A";
        $("Resources").classList.toggle("rs-pair",paired);
        $("Resources").querySelectorAll("[data-b]").forEach(el=>el.hidden=!paired);
        if (paired) assignResources(data.comparison.resources,"B");
        horizon=Math.max(data.duration, data.comparison?.duration ?? 0);
        $("Time").max=horizon||1;
        $("Day").max=horizon;
        assignResources(data.resources);
        write("LimitTitle",importedPlan ? "Limits · A locked" : "Resource limits");
        write("Calculation",importedPlan && paired ? "Recalculate B" : paired ? "Recalculate plans" : "Recalculate plan");
        if (importedPlan && !data.resources) for (const [,key] of limits) {
            nodes[keyId(key)].value="";
            nodes[keyId(key)].placeholder="—";
        }
        write("Source",data.demo ? "Simulated data" : "Imported plan");
        const note=importedPlan ? "Imported schedule. Select a method to edit demo limits." :
            data.method==="hybrid" ? "Illustrative selection rules. Costs and feasibility are simulated." :
            "Simulated feasibility. Original methods and structures are unverified.";
        write("Notice",data.differentScope ?
            "A and B schedule different buildings. Check coverage before comparing costs." : note);
        $("Duration").title="Duration of scheduled work";
        for (const id of ["Cost","Spent"]) $(id).title="USD · Scheduled buildings only";
        write("Cost",money(data.cost));
        write("Duration",data.duration ? number(data.duration)+" d" : "—");
        write("Finish",data.duration ? "Ends "+at(data.epoch,data.duration) : "No schedule");
        for (const marker of root.querySelectorAll(".rs-reference")) marker.hidden=!data.comparison;
        view(mode);
        keys.forEach((_,i) => redraw(i));
        enable(true);
    }

    function view(value) {
        mode=value;
        for (const [id,option] of [["A","A"],["B","B"],["Diff","difference"]]) {
            $("View"+id).setAttribute("aria-pressed",String(value===option));
        }
        $("DiffLegend").hidden=value!=="difference";
        $("StageLegend").hidden=value==="difference";
        status(value==="difference" ? "Height follows the leading plan" :
            info?.comparison ? value+" on map · Same elapsed day" : "Costs and duration cover scheduled work");
    }
    function details() {
        if (!last || !$("Breakdown").open) return;
        const {day,stats,comparison}=last;
        write("DetailsDay","Day "+number(day));
        write("HeadingA","A · "+methodLabel(info.method));
        $("HeadingB").hidden=!comparison;
        if (comparison) write("HeadingB","B · "+methodLabel(info.comparison.method));
        write("Notes",[info.source, "Dates and costs cover scheduled work in this study area.",
            comparison && "B uses simulated values at the same elapsed time."].filter(Boolean).join(" "));
        const body=$("Breakdown").querySelector("tbody");
        const rows=document.createDocumentFragment();
        function row(label, value) {
            const line=document.createElement("tr");
            const th=document.createElement("th");
            th.textContent=label;
            line.append(th);
            if (!value) {
                th.colSpan=comparison ? 3 : 2;
                line.className="rs-section";
            } else {
                function cell(text) {
                    const td=document.createElement("td");
                    td.textContent=text;
                    line.append(td);
                }
                cell(value(stats,info));
                if (comparison) cell(value(comparison,info.comparison));
            }
            rows.append(line);
        }
        row("Study area");
        row("Total buildings",s=>number(s.total));
        row("Scheduled",s=>number(s.eligible));
        row("Completed",s=>number(s.completed));
        row("Share of all buildings",s=>percent(s.completed,s.total));
        row("In progress",s=>number(s.active));
        row("Unknown",s=>number(s.unknown));
        row("Infeasible",s=>number(s.infeasible));
        row("Duration in days",(_,p)=>number(p.duration));
        row("Estimated cost (USD)",(_,p)=>number(p.cost));
        row("Spent to date (USD)",s=>number(s.spent));
        row("Resource limits");
        for (const [label,key,unit] of limits) row(label+(unit ? " ("+unit+")" : ""),(_,p)=>number(p.resources?.[key]));
        row("Resources");
        for (const [name,key] of [["Skilled workers","skilled"],["Helpers","helpers"],["Equipment units","equipment"],
            ["Factory (m²/month)","factory"],["Skilled hours to date","skilledHours"],["Helper hours to date","helperHours"],
            ["Machine-days to date","equipmentDays"]]) {
            if (key in stats) row(name,s=>number(s[key]));
        }
        function grouped(title, a, b, get, label=titleCase) {
            const names=[...new Set([...Object.keys(a??{}), ...Object.keys(b??{})])];
            if (!names.length) return;
            row(title);
            for (const name of names.sort((x,y)=>(a?.[y]??0)-(a?.[x]??0))) {
                row(label(name), (s,p)=>number(get(s,p)?.[name]??0));
            }
        }
        grouped("Materials to date (t)",stats.materials,comparison?.materials,s=>s.materials);
        grouped("Building types",stats.types,comparison?.types,s=>s.types);
        grouped("Scheduled construction methods",stats.methods,comparison?.methods,s=>s.methods,methodLabel);
        grouped("Reasons for exclusion",info.reasons,info.comparison?.reasons,(_,p)=>p.reasons,reason=>reason);
        body.replaceChildren(rows);
    }
    let nextDetailUpdate = 0;
    const playheads = [$("Time"), ...root.querySelectorAll(".rs-plot i")];
    function update({day,playing:on,stats,comparison}) {
        if (!info || !stats) return;
        last={day,stats,comparison};
        playback(Boolean(on));
        $("Time").value=day;
        $("Time").setAttribute("aria-valuetext","Day "+number(day)+" of "+number(horizon));
        const ratio=horizon ? Math.min(1,day/horizon) : 0;
        for (const handle of playheads) handle.style.setProperty("--rs-pos",ratio*100+"%");
        write("Date",at(info.epoch,day));
        if (document.activeElement!==$("Day")) $("Day").value=Number(day.toFixed(3));
        write("Completed",percent(stats.completed,stats.total));
        write("Total",number(stats.completed)+" / "+number(stats.total));
        write("Active",number(stats.active));
        write("Spent",money(stats.spent));
        const exclusions=s=>number(s.unknown)+" unknown · "+number(s.infeasible)+" infeasible";
        write("Eligibility",comparison ? "A · "+exclusions(stats)+"\nB · "+exclusions(comparison) : exclusions(stats));
        const use=s=>[number(s.skilled),number(s.helpers),number(s.equipment),
            compact(Object.values(s.materials).reduce((a,b)=>a+b,0))+" t"];
        const bUse=comparison && use(comparison);
        use(stats).forEach((value,i)=>{
            write("Use"+i,value);
            write("UseB"+i,bUse ? " / "+bUse[i] : "");
        });
        if (comparison && info.comparison) {
            write("CompletedB","B · "+percent(comparison.completed,comparison.total));
            write("ActiveB","B · "+number(comparison.active));
            write("SpentB","B · "+money(comparison.spent));
            write("CostB","B · "+money(info.comparison.cost));
            write("DurationB","B · "+number(info.comparison.duration)+" d");
        }
        keys.forEach((key,i)=>{
            const fmt=key==="spent"?money:compact;
            const a=fmt(metric(stats,key)), b=comparison ? " / "+fmt(metric(comparison,key)) : "";
            write("Read"+i,a+b);
        });
        if ($("Breakdown").open && (!playing || performance.now()>=nextDetailUpdate)) {
            nextDetailUpdate=performance.now()+250;
            details();
        }
    }

    const bind = (id,event,fn) => $(id).addEventListener(event,fn);
    const resources=side=>Object.fromEntries(limits.map(([,key])=>[key,nodes[keyId(key)+side].valueAsNumber]));
    const recalculate=()=>{
        const compare=$("Compare").value;
        if (!compare) for (const [,key] of limits) nodes[keyId(key)+"B"].disabled=true;
        if (!$("Resources").reportValidity()) {
            $("Method").value=info.method;
            $("Compare").value=info.comparison?.method ?? "";
            enable(true);
            return;
        }
        const a=nodes.rsBudget.disabled ? info.resources ?? defaults : resources("");
        if (compare && !info.comparison) assignResources(a,"B");
        actions.configure({method:$("Method").value,resources:a,compare,resourcesB:resources("B")});
    };
    bind("Method","change",recalculate);
    bind("Compare","change",recalculate);
    bind("Resources","submit",e=>{e.preventDefault();recalculate();});
    bind("Defaults","click",()=>assignResources(defaults));
    bind("FixedB","click",()=>assignResources(defaults,"B"));
    bind("Copy","click",()=>assignResources(resources(""),"B"));
    bind("Basemap","click",()=>{
        basemap=!basemap;
        updateLayers();
        actions.basemap(basemap);
    });
    bind("Unbuilt","click",()=>{
        unbuilt=!unbuilt;
        updateLayers();
        actions.unbuilt(unbuilt);
    });
    for (const [id,value] of [["A","A"],["B","B"],["Diff","difference"]]) {
        bind("View"+id,"click",()=>actions.view(value));
    }
    bind("City","change",()=>actions.city($("City").value));
    bind("Extent","change",()=>actions.extent($("Extent").value));
    bind("Speed","change",()=>actions.speed(Number($("Speed").value)));
    bind("Play","click",()=>actions.play(!playing));
    bind("Time","input",()=>actions.seek($("Time").valueAsNumber));
    bind("Day","focus",()=>{
        if (playing) actions.play(false);
        $("Day").select();
    });
    bind("Day","keydown",event=>{
        if (event.key==="Enter") $("Day").blur();
    });
    bind("Day","change",()=>{
        const value=$("Day").valueAsNumber;
        if (Number.isFinite(value)) {
            $("Day").value=Math.max(0,Math.min(horizon,value));
            actions.seek($("Day").valueAsNumber);
        } else $("Day").value=last.day;
    });
    bind("Reset","click",()=>actions.reset());
    bind("Exit","click",()=>actions.exit());
    bind("OpenFile","click",()=>$("Import").click());
    bind("Import","change",()=>{
        const file=$("Import").files[0];
        $("Import").value="";
        if (file) actions.importFile(file);
    });
    bind("Json","click",()=>actions.download("json",$("ExportSide").value));
    bind("Csv","click",()=>actions.download("csv",$("ExportSide").value));
    bind("Details","click",()=>{ $("Breakdown").showModal(); details(); });
    bind("CloseDetails","click",()=>$("Breakdown").close());
    bind("DemandChart","change",()=>{
        keys[2]=$("DemandChart").value;
        if (info) redraw(2);
        if (last) update(last);
    });
    enable(false);
    return { loading,error,ready,update,view,destroy() {
        charts.forEach(c=>c.destroy());
        root.remove();
        document.body.classList.remove("rs-active");
    } };
}
