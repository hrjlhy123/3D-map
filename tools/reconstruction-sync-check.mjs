// Offline only. Never launches the site or writes in either overlay run directory.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { isDeepStrictEqual as equal } from "node:util";
import { counts, quantile } from "./overlay-audit/report.mjs";

const original = "overlay-oJXhZA";
const root = path.resolve("tools/overlay-audit/results");
const pick = (obj, keys) => keys.map(k => obj[k]);
const shape = ["i", "command", "stage", "pan", "zoom", "angle", "motion", "width", "height", "viewport", "texture"];
const points = ["target", "index", "x", "y", "scale", "covered", "fraction", "width", "height", "step"];
const mouse = ["target", "x", "y", "scale", "covered", "motion", "plan"];
const intervals = ["intervalMs", "versionGap", "stateLagMs", "submitToWriteMs", "enqueueToWriteMs",
    "renderCpuMs", "htmlWriteMs", "decorationMs", "projectionMs", "gpuPassMs"];

function stats(rows, field) {
    const values = rows.map(r => r[field]).filter(Number.isFinite);
    return { n: values.length, median: quantile(values, .5), p95: quantile(values) };
}

function metrics(run) {
    const timing = run.timing.filter(s => !s.warmup && s.measured);
    const exposed = run.samples.filter(s => !s.covered);
    const moving = exposed.filter(s => run.steps[s.step].command);
    const clicks = filter => {
        const rows = run.clicks.filter(filter);
        return { ...counts(rows), responseMs: stats(rows, "responseMs"), versionsToDown: stats(rows,"versionsToDown"),
            downDistancePx: stats(rows.map(row => row.down ?? {}), "distance") };
    };
    return {
        query: {
            uncovered: counts(exposed),
            motion: counts(moving),
            rest: counts(exposed.filter(s => !run.steps[s.step].command)),
            motionCentre: counts(moving.filter(s => s.fraction === 0)),
            motionEdge: counts(moving.filter(s => s.fraction !== 0)),
            covered: counts(run.samples.filter(s => s.covered)),
        },
        input: {
            rest: clicks(c => !c.motion && !c.covered),
            covered: clicks(c => c.covered),
            moving: clicks(c => c.stage === "click-moving"),
            late: clicks(c => c.stage === "click-late"),
        },
        timing: Object.fromEntries(intervals.map(key => [key, stats(timing, key)])),
    };
}

function changes(a, b, keys) {
    return a.flatMap((r, i) => {
        const diffs = Object.fromEntries(keys.filter(k => !equal(r[k], b[i]?.[k])).map(k => [k, [r[k], b[i]?.[k]]]));
        return Object.keys(diffs).length ? [{ i, diffs }] : [];
    });
}

export function compare(before, after, http) {
    const mismatches = [];
    function check(name, expected, observed) {
        if (!equal(expected, observed)) mismatches.push(name);
    }
    check("complete pilots", true, !!before.completed && !!after.completed && before.pilot && after.pilot);
    check("ten groups", 10, after.runs.length);
    check("paired order", before.runs.map(r => r.id), after.runs.map(r => r.id));
    for (const k of ["asOf","scene","scales","strategies","browser","node","launchArgs"]) check(k,before[k],after[k]);
    const files = new Set([...Object.keys(before.sourceHashes), ...Object.keys(after.sourceHashes)]);
    const changedSources = [...files].filter(f => before.sourceHashes[f] !== after.sourceHashes[f]);
    check("measurement sources", [], changedSources.filter(f => f.startsWith("tools/overlay-audit/")));
    check("unmodified runner exit", 0, http?.code);
    for (const key of ["root","index","browser"]) check("HTTP " + key,30,http?.requests?.[key]);
    check("reconstruction requests", [], http?.requests?.reconstruction);
    const groups = [];
    for (const a of before.runs) {
        const b = after.runs.find(r => r.id === a.id);
        if (!a.valid || !b?.valid || a.errors.length || b.errors.length || !a.recovered || !b.recovered) {
            mismatches.push(a.id + ": failed or incomplete run");
            continue;
        }
        const label = a.id + " / ";
        for (const pass of ["timing","geometry","inputs"]) {
            const cfg = r => {
                const {device, ...rest} = r.passes[pass];
                return { ...rest, gpu:device.gpu, userAgent:device.userAgent, graphics:device.graphics };
            };
            check(label+pass+" configuration", cfg(a), cfg(b));
        }
        for (const [field,keys] of [
            ["timing",[...shape,"warmup","measured","disposition"]],
            ["steps",[...shape,"targets"]],
            ["samples",points],
            ["clicks",mouse],
        ]) check(label+field+" pairing", a[field].map(x=>pick(x,keys)), b[field].map(x=>pick(x,keys)));
        const discrepancy = {
            query: changes(a.samples,b.samples,["actual","outcome","surface","versionGap","dx","dy"]),
            input: changes(a.clicks,b.clicks,["stage","hit","actual","outcome","surface","versionsToDown","versionGap"]),
        };
        groups.push({ id:a.id, before:metrics(a), after:metrics(b), discrepancy });
    }
    function conditions(record) {
        const { scene, scales, strategies, asOf, node, browser, launchArgs } = record;
        const config = record.runs[0]?.passes.geometry;
        return { scene, scales, strategies, asOf, node, browser, launchArgs, sceneHash:config?.sceneHash,
            gpu:config?.device.gpu, canvas:config?.canvas, texture:config?.texture, buildings:config?.buildings,
            targets:config?.roofs.map(r => r.target) };
    }
    return { mismatches, changedSources, http, conditions:{before:conditions(before), after:conditions(after)}, groups };
}

function markdown(report) {
    const number = n => Number.isFinite(n) ? n.toFixed(3) : "NA";
    const pair = (g,fn) => fn(g.before) + " → " + fn(g.after);
    const count = m => [m.hits,m.wrong,m.misses].join("/");
    const value = key => m => number(m.timing[key].median);
    const line = (g,...getters) => "| " + [g.id,...getters.map(fn=>pair(g,fn))].join(" | ") + " |";
    const req = report.http?.requests;
    const base = report.conditions.before;
    const link = id => "[`" + id + "`](../../overlay-audit/results/" + id + "/raw.json)";
    const changes = report.groups.filter(g => g.discrepancy.input.length || g.discrepancy.query.length);
    return [
        "# 重建模式开发前后的 HTML 标签同步检查", "",
        link(report.baseline.id) + " → " + link(report.current.id) + "。完整比较见 [JSON](comparison.json)，预实验回环服务收到的请求见 [HTTP 记录](requests.json)。",
        "",
        "## 配对条件",
        "",
        report.mismatches.length ? "发现不匹配，需先核查 " + report.mismatches.join("、") :
            "十组均通过配置核对。对比了原始记录中的快照、建筑 ID 与高度摘要、两栋屋顶、场景和时间轨迹、按钮尺寸、种子、画布与逐步纹理大小、计划点、GPU 与图形选项、浏览器启动参数及同步实验脚本摘要。",
        "基线使用 " + base.browser + "、" + base.gpu.description + "，场景共 " + base.buildings + " 条记录，目标为 " +
            base.targets.join("、") + "，场景摘要 `" + base.sceneHash + "`。两个版本的具体条件保存在 JSON 的 conditions 字段。",
        "开发前后摘要有变化的已记录文件为 " + (report.changedSources.join("、") || "无") + "。应用文件变动单列，测量脚本变动视为不匹配。",
        "本轮请求计数为根页面 " + (req?.root ?? "NA") + "，内嵌首页 " + (req?.index ?? "NA") +
            "，同步脚本 browser.js " + (req?.browser ?? "NA") + "，重建相关 " + (req?.reconstruction?.length ?? "NA") + "。只统计原同步预实验的服务端请求。",
        "",
        "## 命中及偏差", "",
        "左为开发前，右为开发后。程序查询取无遮挡运动步骤的两栋屋顶中心，每组 120 次。计数按命中 / 误点 / 落空排列。运动点击取实际按下时仍在运动的自动事件，迟到尝试另计。遮挡、静止、边缘和所有输入的分组统计见 JSON。",
        "",
        "| 组 | 程序查询 | 偏差 P50（CSS px） | 偏差 P95（CSS px） | 运动点击 | 迟到次数 |",
        "| --- | --- | --- | --- | --- | --- |",
        ...report.groups.map(g=>line(g,m=>count(m.query.motionCentre),m=>number(m.query.motionCentre.medianPx),
            m=>number(m.query.motionCentre.p95Px),m=>count(m.input.moving),m=>m.input.late.n)),
        "",
        "## 时序", "",
        "每组使用计时轮预热后 12 个版本。版本差以外均为毫秒。表中采用中位数，最后一列单列帧间隔 P95。JSON 同时保留各项有效样本数和线性插值 P95。不同文档的绝对时刻不相减。",
        "",
        "| 组 | 版本差 | 状态滞后 | 提交到写入 | 排队到写入 | 渲染 CPU | 帧间隔 | 帧间隔 P95 |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
        ...report.groups.map(g=>line(g,...["versionGap","stateLagMs","submitToWriteMs","enqueueToWriteMs","renderCpuMs","intervalMs"].map(value),
            m=>number(m.timing.intervalMs.p95))),
        "",
        "## 逐点差异", "",
        "逐点比较查询的命中对象、结果、层、版本差及有符号偏移。逐次比较输入的按下目标、实际激活、结果、层、阶段及版本差。变动条数如下，索引及数值见 comparison.json 的 discrepancy。",
        "",
        ...changes.map(g=>"- " + g.id + " 查询 " + g.discrepancy.query.length + "，输入 " + g.discrepancy.input.length),
        ...(changes.length ? [] : ["有效配对中未观察到上述逐点差异。"]),
        "",
        "本次只做同配置小样本复核。时长和浏览器事件可能受回调调度影响，组间差值不自动归因为新增功能。自动输入不能代表真人点击率。没有合并重建开启状态的性能样本。",
        "",
    ].join("\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const arg = process.argv[2];
    if (!arg) throw Error("Usage: node tools/reconstruction-sync-check.mjs <new overlay directory or ID>");
    const id = path.basename(path.resolve(arg));
    if (!/^overlay-[a-zA-Z0-9_-]+$/.test(id) || id === original) throw Error("Need a separate post-change run");
    const dir = path.resolve("tools/reconstruction-results",id);
    function read(id) {
        const raw = fs.readFileSync(path.join(root,id,"raw.json"));
        const data = JSON.parse(raw);
        return {data, meta:{id, sha256:createHash("sha256").update(raw).digest("hex"), started:data.started, completed:data.completed}};
    }
    const base=read(original), fresh=read(id);
    fs.mkdirSync(dir,{recursive:true});
    const file = path.join(dir,"requests.json");
    const http = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : null;
    const report = { baseline:base.meta, current:fresh.meta, ...compare(base.data,fresh.data,http) };
    if (http?.id !== id || !(Date.parse(http.started) <= Date.parse(fresh.meta.started) &&
        Date.parse(http.ended) >= Date.parse(fresh.meta.completed))) report.mismatches.push("HTTP observations not linked");
    const summary = markdown(report);
    fs.writeFileSync(path.join(dir,"comparison.json"),JSON.stringify(report,null,2)+"\n");
    fs.writeFileSync(path.join(dir,"comparison.md"),summary);
    console.log(dir, "mismatches", report.mismatches);
    for (const g of report.groups) {
        console.log(g.id,"changed queries",g.discrepancy.query.length,"changed inputs",g.discrepancy.input.length,
            "frame median ms", g.before.timing.intervalMs.median, "->",g.after.timing.intervalMs.median);
    }
    if (report.mismatches.length) process.exitCode = 1;
}
