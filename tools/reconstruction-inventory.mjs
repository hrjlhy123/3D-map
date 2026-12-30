// Offline inventory. Read the actual files rather than assuming DBF schemas
// or interpreting missing construction details as facts about real buildings.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { cities } from "../function/cities.js";

const root = process.env.TILE_ROOT || "data_hex_tiles";
const layer = "gis_osm_buildings_a_free_1/r7";
const present = x => x != null && (typeof x !== "string" || x.trim() !== "");
const count = (table, key) => { table[key] = (table[key] ?? 0) + 1; };

// Shape hygiene only. Does not test self-intersections or how closely these
// coordinates correspond to surveyed footprints.
function inspectPolygon(rings) {
    let netArea = 0;
    for (let i = 0; i < rings.length; i++) {
        const ring = rings[i];
        if (ring.length < 4) return false;
        const [x0, y0] = ring[0];
        const [xn, yn] = ring.at(-1);
        if (x0 !== xn || y0 !== yn) return false;
        let area = 0;
        for (let j = 1; j < ring.length; j++) {
            const [a,b] = ring[j-1], [x,y] = ring[j];
            if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) return false;
            area += (a-x0)*(y-y0) - (b-y0)*(x-x0);
        }
        if (!area) return false;
        netArea += (i ? -1 : 1) * Math.abs(area);
    }
    return netArea > 0;
}

function inspect(directory, baseIds) {
    const dir = path.join(root,directory,layer);
    const info = path.join(root,directory,"summary.json");
    const meta = fs.existsSync(info) ? JSON.parse(fs.readFileSync(info,"utf8")) : null;
    const rows = {
        directory: directory ? directory + "/" + layer : layer,
        snapshot:meta?.snapshot ?? null, asOf:meta?.asOf ?? null, source:meta?.source ?? null,
        declaredBounds:meta?.bounds ?? null, expectedRecords:meta?.features ?? null,
        tiles:0, bytes:0, records:0, missingIds:0, duplicateIds:0, uniqueIds:0,
        overlapWithBase:baseIds ? 0 : null, storedCellMismatch:0,
        polygon:0, multipolygon:0, withHoles:0, passedRingChecks:0,
        fields:Object.create(null), nonempty:Object.create(null), types:Object.create(null),
    };
    const ids = new Set();
    const digest = createHash("sha256");
    for (const file of fs.readdirSync(dir).filter(f=>f.endsWith(".ndjson")).sort()) {
        const buf = fs.readFileSync(path.join(dir,file));
        rows.bytes += buf.length;
        rows.tiles++;
        digest.update(file + "\0" + buf.length + "\0").update(buf);
        const cell = file.slice(0,-7);
        for (const line of buf.toString("utf8").split("\n")) {
            if (!line.trim()) continue;
            const {properties: p = {}, geometry: g} = JSON.parse(line);
            rows.records++;
            const id = String(p.osm_id ?? "").trim();
            if (!id) rows.missingIds++;
            else {
                if (ids.has(id)) rows.duplicateIds++;
                if (baseIds?.has(id)) rows.overlapWithBase++;
                ids.add(id);
            }
            if (p.__h3 !== cell) rows.storedCellMismatch++;
            for (const name of Object.keys(p)) {
                count(rows.fields,name);
                if (present(p[name])) count(rows.nonempty,name);
            }
            if (present(p.type)) count(rows.types, String(p.type).trim());
            const polygons = g?.type === "Polygon" ? [g.coordinates]
                : g?.type === "MultiPolygon" ? g.coordinates : null;
            if (polygons?.length) {
                if (g.type === "Polygon") rows.polygon++;
                else rows.multipolygon++;
                if (polygons.some(poly=>poly.length>1)) rows.withHoles++;
                if (polygons.every(inspectPolygon)) rows.passedRingChecks++;
            }
        }
    }
    rows.uniqueIds = ids.size;
    rows.sha256 = digest.digest("hex");
    if (meta && (rows.records !== meta.features || rows.tiles !== meta.tiles || rows.bytes !== meta.bytes)) {
        throw Error("Partial or mismatched dataset: " + rows.directory);
    }
    console.log(rows.directory, rows.records, rows.missingIds, rows.duplicateIds, rows.passedRingChecks, Object.keys(rows.fields));
    return {rows,ids};
}

function audit(city) {
    const base = inspect("cities/" + city);
    if (["new-york","detroit"].includes(city)) {
        const extra = inspect("neighbors/" + city,base.ids);
        if (!base.rows.asOf || extra.rows.asOf !== base.rows.asOf || base.rows.snapshot !== extra.rows.snapshot) {
            throw Error("Mixed snapshots for " + city);
        }
        return [base.rows,extra.rows];
    }
    return [base.rows];
}
const files = Object.keys(cities).flatMap(audit);
files.push(inspect("").rows);
const report = {
    schema:"gis-building-inventory/v1",
    notes:"Counts over local source rows. SHA-256 covers lexicographically sorted NDJSON filenames, NUL, decimal byte counts, NUL, then original bytes per file.",
    files,
};
fs.mkdirSync("docs",{recursive:true});
fs.writeFileSync("docs/reconstruction-inventory.json", JSON.stringify(report,null,2)+"\n");

// Markdown is a compact view of the same scan. Keep missing fields empty in
// machine-readable data, never backfill geometry with renderer estimates.
const number = n => n.toLocaleString("en-US");
const aggregate = (list,key) => list.reduce((n,r) => n+r[key],0);
const study = files.filter(r=>r.directory.startsWith("cities/"));
const supplements = files.filter(r=>r.directory.startsWith("neighbors/"));
const countTyped = row => row.nonempty.type ?? 0;
const n = aggregate(study,"records");
const typed = study.reduce((s,r)=>s+countTyped(r),0);
const attributes = [...new Set(files.flatMap(row=>Object.keys(row.fields)))];
const names = { "neighbors/new-york":"New Jersey（纽约补充）", "neighbors/detroit":"Ontario（底特律补充）" };
const rows = files.map(r=>{
    const key = r.directory.split("/").slice(0,2).join("/");
    const title = names[key] ?? cities[r.directory.split("/")[1]]?.name ?? "Washington（原 Seattle）";
    return "| " + [title, r.snapshot ?? "未知", number(r.records), number(r.missingIds), number(r.duplicateIds),
        number(r.passedRingChecks), number(r.multipolygon), number(r.withHoles),
        number(countTyped(r)) + " (" + (100*countTyped(r)/r.records).toFixed(1) + "%)"].join(" | ") + " |";
});
const lines = [
    "# 重建输入数据核查",
    "",
    "在项目根目录运行 `node tools/reconstruction-inventory.mjs` 可重新生成此表及[完整记录](reconstruction-inventory.json)。扫描只读取本地 H3 r7 建筑 NDJSON 及来源清单，不访问网络。JSON 保留各数据集的字段名、非空条数、类型值分布、源文件地址、提取边界及瓦片内容摘要。此报告按源记录统计，多部件要素只计一次。同一实体可能对应多个 OSM 要素。",
    "",
    "## 现有数据范围",
    "",
    "七城主样区合计 " + number(n) + " 条，类型字段非空 " + number(typed) + " 条（" + (typed/n*100).toFixed(1) + "%）。[导入器](../tools/import-buildings.js) 按轮廓包络中点取城市锚点周边 30 × 30 km 内的记录，受各地区源文件覆盖范围限制。样区跨越行政边界。界面选取的查询窗口通常更小，实际可见建筑数应从该次地图请求取得。",
    "",
    "| 数据集 | 版本 | 记录 | 缺 ID | 重复 ID | 轮廓初检通过 | 多部件 | 含孔洞 | type 非空 |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows, "",
    "七城及边界补充清单中的数据时间为 " + [...new Set([...study,...supplements].map(r=>r.asOf))].join("、") +
        "。补充共 " + number(aggregate(supplements,"records")) + " 条，扫描发现与对应主样区重叠的 ID 记录 " + number(aggregate(supplements,"overlapWithBase")) +
        " 条。两组补充单列，避免混入主样区基数。原 Seattle 使用独立的 Washington 区域瓦片，此行统计整个旧目录，来源时间无法从本地清单确认。它与研究样区有空间重叠，勿直接相加。",
    "",
    "## 可识别信息与缺口",
    "",
    "本次实扫的 properties 字段全集为 " + attributes.map(k=>"`"+k+"`").join("、") + "。",
    "",
    "- **关联标识**　按字符串清除首尾空白后检查 osm_id，同目录重复次数只计首条以后的出现。建议用来源版本、城市、数据集和 osm_id 标识计划目标，导入时核对当前窗口和 ID 集合。GPU 编号及 H3 单元号不能替代该标识。单次快照内唯一不代表版本间身份不变。",
    "- **公开几何**　Polygon 与 MultiPolygon 来自公开地图。初检要求所有环至少四点、首尾闭合、经纬度有限且未越界、环面积非零、外环扣孔后面积为正。该检查不验证自交、部件重叠或测绘精度。__cLat、__cLon 和 __h3 为导入产生的定位字段。",
    "- **面积**　可从各部件足迹按当地米制坐标计算近似占地，扣除内环。此数值没有核实建筑面积、层数、总楼面面积或工程量。初检中经纬度的有向面积只用于判定退化，不能按平方米取用。",
    "- **功能**　type 是可用的类型提示，非空统计保留模糊值。code、fclass 和名称不能证明实际用途或功能兼容性。没有定论时标为未知。",
    "- **高度和年代**　所扫记录缺少独立的真实高度、层数、建成年份字段。[普通地图](../function/map.js) 的 createBuildingStyle 在缺少高度时按标识生成示意值并缩放和限幅，渲染高度不可当作实测。",
    "- **施工依据**　缺少承重结构、结构材料、历史施工工艺、进场条件、工程定额、工时、成本及设备记录。需要额外的来源和版本。工艺适配性缺证时保持未知，演示假设只用于交互验证。",
    "",
    "数据署名沿用[项目数据说明](../README.md#building-data-for-seven-cities)及 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)。",
];
fs.writeFileSync("docs/reconstruction-inventory.md",lines.join("\n")+"\n");

