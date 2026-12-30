# 城市地上建筑重建计划接口 v1

本接口只处理已有研究区域内的地上建筑。第 1–6 档显示原轮廓。第 7 档和 All 使用原 ID 和足迹数据排程，显示逐栋简化体量。输入记录通过 OSM ID 对应当前地图，不能替换地理位置或模型。试验只演示施工安排。建筑功能、外形与结构能否按原貌复建需要外部证据。

[双建筑 JSON](../tools/reconstruction-examples/seattle.json) 与 [等价 CSV](../tools/reconstruction-examples/seattle.csv) 使用 Seattle 研究快照 `261228`、边长 2,520 m 的窗口。两栋的 ID 和已有用途来自本地数据。消防站和第二栋未知用途建筑的施工方法、数量、价格、工期均为人为示例，不能作为研究结果、实际工程参数或工程建议。第 90 天应有两栋施工中。第 255 天两栋完成，示例总价 1,600,000 USD。其余建筑保持待补充，完成率分母仍为选区全部建筑。

## 文件与标识

建议先选择城市和[矩形研究窗口](reconstruction.md)，在测试界面选择 A 或 B，导出 JSON，用其区域、版本、建筑 ID 制作新计划。两方分别导出，文件格式保持 v1。文件导入 A 后，其资源元数据仅供展示，B 可单独使用演示参数。算法可以提交部分建筑。共同的 OSM ID 只能出现一次，禁止将不同研究区域、不同快照、未知 ID 或多个情景混在同一文件中。临时 GPU ID 由本次加载分配，不能用于跨会话关联。导入后按建筑 ID 字符串排序并重新绑定当前 GPU ID。

JSON 使用 UTF-8，顶层对象字段如下。字段名区分大小写。

| 字段 | 类型与意义 |
| --- | --- |
| schema | 固定 `city-reconstruction/v1` |
| city | 当前城市 ID，沿用 [cities.js](../function/cities.js) |
| snapshot | 六位日期字符串，当前七城为 `261228` |
| bounds | 对象，`minLon,minLat,maxLon,maxLat` 均为 WGS84 度数，与当前研究请求各边差值不超过 1e-8 度 |
| epoch | `YYYY-MM-DD`，UTC 第 0 日。自动演示计划第 0 日显示初始轮廓，第 1 日开始施工。导入文件允许第 0 日开工。比较时使用相同起点，示例为 2027-01-01 |
| currency | 固定 `USD`，各项金额同币种同基准。价格基期、汇率及折现处理由数据提供方记入来源 |
| method | 整个情景的方法 ID。混合情景填 `hybrid` |
| demo | 必填布尔值。所有演示及模拟参数保持 true。false 仅为导入者声明，软件不授予工程真实性认证 |
| source | 必填，来源、假设及算法版本说明 |
| resources、rates | 可选，JSON 可附带演示资源上限和方法系数。导入器不据此重新求解，也不验证外部计划符合资源限制 |
| rows | 非空数组，一条记录对应一栋建筑 |

### 逐栋记录

| 字段 | 含义 |
| --- | --- |
| id、type | 建筑 ID 字符串、用途字符串。未知用途写 `unknown`，不要从名称猜用途 |
| method | 单一情景与整体 method 一致。混合情景的可执行建筑必须指定前五种中的一种 |
| status | `feasible` 可执行、`infeasible` 不可行、`unknown` 待核实。演示的可执行性仅在模拟条件下成立 |
| reason、source | 原因及数据来源。source 必填，未排程的建筑必须注明原因 |
| start、end | 相对于 epoch 的天数，可含小数。开始含、结束不含，0 ≤ start < end ≤ 2,500,000 |
| stages | 可执行记录列出 1–3 个阶段，形如 `[{"name":"Assembly","end":90,"progress":0.65},{"name":"Finish","end":120,"progress":1}]`。end 同样从 epoch 算起，严格递增且转换成 GPU 的 32 位浮点天数后仍可区分。progress 为累计体量比例 0–1，不能下降，最后到 1 且 end 等于建筑完工日。提前达到完整体量的建筑仍以完工日为准 |
| cost | 该栋总成本，USD |
| materials | 对象，`concrete`、`steel`、`other` 分别为混凝土、钢材、其他材料总吨数，三项必填 |
| skilled、helpers、equipment | 整个施工区间同时占用的专业工人数、辅助工人数、设备台数，均为非负整数 |
| skilledHours、helperHours | 分别为两类总人时。不得超过人 × 占用天数 × 24 |
| factoryM2 | 产线占用量，按该建筑需要的预制生产总面积 m² 计 |

可执行记录的数值必须已知、有限且非负。缺测不能写成零。数据不全时把 status 设为 unknown，start、end、成本、材料和全部资源字段填 null，stages 填空数组。不可行记录也使用这个格式。未列出的建筑自动标为 unknown，未排程建筑不计入总价、工期与资源需求。duration 为已排程建筑中最晚的结束日。无可执行建筑时 duration 为 0，不能据此解释为全部重建完成。数据源需另外校验工法适用性、原貌约束与施工可执行性。

### CSV 对应关系

使用 UTF-8、逗号分隔、每行一条记录。严格保留以下列名及顺序。

```csv
schema,city,snapshot,epoch,currency,demo,scenario,planSource,bounds,id,type,method,status,reason,source,start,end,stages,cost,skilled,helpers,equipment,skilledHours,helperHours,factoryM2,concrete,steel,other
```

前九列每行重复，必须完全一致。scenario 和 planSource 是顶层 method 和 source。demo 用小写 true 或 false。bounds、stages 写为紧凑 JSON，materials 展开至最后三列。缺测数值留空。字段内逗号和双引号按 CSV 规则加双引号并把内部双引号写两遍。禁止多行文本和以公式符号开头的文字。CSV 只保存排程和来源，附加的资源配置和系数请用 JSON 保留。导入时会拒绝版本、坐标窗口、来源、阶段、数值或 ID 不合法的文件。

## 六种工艺与演示资源

[plan-model.js](../function/reconstruction/plan-model.js) 列明可配置的模拟系数和条件。这些条件专供界面分支测试，没有来自工程实测的适用性结论。除硬性排除项外，未提供的结构与场地条件仅在演示中作可用假设。

| ID | 名称 | 演示选择规则 |
| --- | --- | --- |
| original | Original Construction | 原始工艺未知，使用统一基准代理 |
| standard | Standardized On-site | 采用标准化现场施工代理，保护属性需要核实 |
| prefab | Prefabricated Components | 仅测试预设用途，要求可吊装及工厂供应 |
| modular | Modular Construction | 只演示预设住宅类，受面积、高度、可吊装及工厂供应限制 |
| printing | 3D Printing-assisted | 只演示预设小型建筑及打印辅助工序 |
| hybrid | Hybrid Optimization | 过滤不适用候选后逐栋选择。支持接入外部算法，目前只是确定性启发式 |

输入资源为 budget（USD/月）、skilled（人）、helpers（人）、equipment（台）、materials（吨/月）、factory（m²/月）。一个容量月按 30 日折算，界面日期按 UTC 日历显示。月度资源的供给按日均匀分摊，不跨月储存。省略参数使用 DEFAULTS，零是明确不给资源。预算为供给速率，不能解释为项目总投资上限。

示例以 footprintM2 为工作量代理。仅在存在来源高度 heightM 时，才把面积乘以至少一层的 round(heightM / 3.2)。3.2 m 也是演示假设。渲染生成的高度不参与估算。面积缺失时保持未知。原始用途不明时，预制、模块化、打印辅助三种专门技术均待核实。可在内存建筑记录上额外提供 allowedMethods、excludedMethods、heritage、craneAccess、year、structure 等条件，显式方法排除优先。

每种系数表按代理平方米给出 usd、skilledHours、helperHours、machineDays、concrete、steel、other 和 factory，另有每栋 setup 天。单栋工期取准备时间加专业、辅助、设备、材料、预制产能、预算所需天数中的最大值并向上取整。人员每人每日按 8 小时模拟。混合示例使用工期、单位成本及瓶颈资源占用率组成的示范评分，具体算式在 candidate 中。选择阶段未做全局搜索，不产生 Pareto 最优性声明。

派工按 ID 字符串升序，资源不足时推进到最早释放日。所有作业均在完整施工区间持有人员和设备，费用、材料、人时与产线量按时间线性累计，不能据此推断特定阶段的真实付款曲线。图形体量使用单独的阶段插值。摘要分母含所有建筑，工艺分布只计入可执行建筑，用途分布覆盖全部。

## 算法适配与验证

[plan.js](../function/reconstruction/plan.js) 提供无界面依赖的纯函数。下面是本地调用示例，调用端须提供当前建筑数组 buildings 和包含 city、snapshot、bounds 的 meta。

```js
import {makePlan, parsePlan, exportPlan, summarize, progressAt} from "./function/reconstruction/plan.js";

const plan = makePlan(buildings, "hybrid", {equipment: 800}, meta, {
    rates: {standard: {setup: 14}},
    selector(building, choices, resources) {
        return choices.reduce((a,b) => a.days <= b.days ? a : b).method;
    }
});
const csv = exportPlan(plan, "csv");
const restored = parsePlan(csv, buildings, meta);
const at90 = summarize(restored, 90);
const firstGrowth = progressAt(restored.rows[0], 90);
```

selector 仅在本地代码里显式注册，从合法候选中返回方法 ID，文件不含可执行代码。外部多目标求解器可以完全绕过演示派工，直接输出版本化文件。导入时重算摘要，忽略外部总价和工期声明。复用计划时请保持其记录只读，修改参数后创建新计划。summarize 按开工和完工事件建立索引，支持前后任意跳转。返回累计费用 spent、累计材料 materials、当前人员 skilled 和 helpers、当前设备 equipment、当前产线占用 factory、累计工时 skilledHours 和 helperHours、累计台日 equipmentDays 以及状态与分类计数。

从项目根运行 `node --test test/reconstruction-plan.test.js` 可复核资源约束、示例、导入导出、阶段跳转和统计一致性。
