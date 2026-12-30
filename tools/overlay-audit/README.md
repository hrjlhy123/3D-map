# WebGPU 地图与 HTML 建筑标签同步预实验

在 3D GIS 项目根目录运行。仅用本地 Seattle 数据、原有经典渲染器及临时浏览器。数据和代码都不需要上传。不要把 results 或浏览器缓存发布为静态文件。

## 对现有控件的检查

[首页](../../index.html) 的 `#buildingLabel` 和 `#buildingDetails` 位于 `#buildingCard`。经典地图 [setSelection](../../function/map.js) 和 [Mystery 选择逻辑](../../function/mystery/map.js) 更新建筑身份及内容。[样式](../../css/style.css) 通过 left、bottom 固定卡片，缩放按钮也固定在面板内。现有 HTML 控件没有逐帧的建筑世界坐标投影。建筑拾取与高亮在 GPU 管线中完成。

临时页面只加两个屋顶信息按钮，点击调用原有 setSelection，复用选中高亮、建筑信息卡和 building-selection 事件。这里的 A 是标签原型的同步基线，线上没有这个标签功能。无需启动 AI、向其他站点发请求或改动原有地图设置。

## 复现

需要现有项目依赖、Node.js 22.15 以上、支持 WebGPU 的桌面 Chrome，以及 `data_hex_tiles/cities/seattle` 下的 261228 版 summary.json 和 r7 瓦片。测试在 Windows、Node 24.22.3 上验证。从项目根目录运行 PowerShell。

```powershell
$env:NODE_OPTIONS = '--preserve-symlinks --preserve-symlinks-main'
$env:BROWSER_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node --test test/*.test.js
node tools/overlay-audit/run.mjs
```

默认使用 Chrome 自带沙箱。当前受限主机上默认启动未生成调试端口，本次运行在一次性配置目录和回环站点使用了项目已有的 GIS 测试浏览器选项。对应环境变量为 `GIS_PILOT_CHROME=benchmark`。该选项关闭临时浏览器沙箱并启用开发用 WebGPU 选项，仅适合隔离的可信本地夹具。具体参数记录在 raw.json 的 launchArgs，不会更改用户的浏览器设置。不同启动参数应分开分析。

[运行器](run.mjs) 在 127.0.0.1 上用随机端口启动原 GIS WebSocket 服务和受限的静态服务。每次创建独立的 `tools/overlay-audit/results/overlay-*`。浏览器串行执行两档运动 × 五种方案，每组的 timing、geometry、inputs 各载入一个新文档。每个文档重新加载固定场景。只统计地图 ready 后的操作，载入时间不进入标签指标。不同文档时间原点相互独立。

[注入脚本](plugin.mjs) 仅对内存里的 map.js 响应插入钩子，源码定位不唯一时停止。正常入口没有策略开关、实验模块导入或额外记录。生产入口不经过该测试服务器。CareerTimeline 的 tools/overlay-audit、tools/timeline-delivery.js、tools/timeline-report.mjs、tools/timeline-trajectory.mjs 和 docs/timeline-measurement.md 只作参考，运行时不依赖该项目。

## 方案和配对

- A `sync` 在 WebGPU 提交返回后的场景发布回调中完成标签、可见性、点击区域、焦点、选中态及装饰写入。
- B `delay-1`、`delay-2`、`delay-3` 先计算当前投影，保存数值快照，等待指定次数的后续 requestAnimationFrame 再按序写入。停止运动后继续排空。
- C `priority` 同步交付控件。配色和选中光圈延后，至多保留一个待执行的装饰回调，读取最近版本。旧版本、失效回调、过期布局无法覆盖新控件。隐藏文档或设备丢失会使本轮失效。
- [配置](config.js) 固定 Seattle 900 m 方形请求、OSM 4712941 与 233322269、种子 271828、桌面 1440 × 900、DPR 1、手动 Balanced，关闭阴影、模糊和动态天空。种子控制平移方向，应用原有建筑高度仍由 OSM 信息确定。逐组检查建筑 ID 与高度的散列、屋顶、GPU、初始画布、逐步设备分辨率、模型目标、计划点和轨迹。原始记录保存版本、设备和源文件摘要。固定次序为同步、优先、延迟一至三次。本预实验没有随机化顺序或多次重复。
- [位置参考](reference.js) 从实际上传的建筑顶面三角形出发，独立按列主序逐顶点执行世界、视图和投影变换、透视除法及 CSS 视口换算，取屏幕包围框中心。原型使用 gl-matrix 投影去重后的屋顶顶点。参考计算不读取 HTML 标签坐标、按钮投影、命中结果或点击结果。这里比较同一份场景矩阵下的错位，不验证底图地理精度或屏幕物理显示时刻。

## 三轮记录

1. **timing** 只执行平移，6 步出、6 步回，先预热 12 步，再记录 12 步。计时轮不执行标签几何查询。每次输入在前一版发布后排队。渲染 CPU 时间从渲染调用前到 GPU 提交返回，包括编码和驱动调用。GPU 的 timestamp-query 在每个 12 步段末尝试采样一次，最多一份异步读回在途。计时覆盖建筑主渲染 pass，该配置关闭合成模糊。GPU 不支持或没有读回时留空。队列完成通知另行记录。
2. **geometry** 初始静止、10 步正向、10 步逆向、静止恢复。正向依次平移 4 步、缩放 2 步、旋转 2 步、窗口缩放 2 步。逆向原路返回。delta 12 和 90 表示在初始距离的目标平移量，单位 CSS px/步，透视下每栋实际位移不同。缩放每步增加 12 或 90 m 相机距离，旋转每步 7.5° 或 15°，内嵌 GIS 文档视口每步缩小 16 × 10 或 80 × 50 CSS px。真实改变同源 iframe 视口和地图交换链尺寸，外层浏览器窗口保持固定。按步保留 pan、zoom、angle、width、height、texture，command 是带方向的档位。对每个模型中心及两侧 ±40% 屋顶包围框宽度取点，旋转段取高度。每个点测试 44 × 32 CSS px 按钮的 70%、100%、130%，分别查询无遮挡与全屏 HTML 遮挡。遮挡是独立负对照，不代表建筑之间的深度遮挡。布局查询会影响耗时。
3. **inputs** 每档尺寸各一次遮挡和无遮挡静止点击，再各一次运动点击。独立的 7 步正向、7 步逆向平移，固定在第 6 步的模型中心制定点击计划。Chrome DevTools Protocol 发鼠标按下和释放，不修正坐标、不重试。按下时如已停止记作 click-late。hit 是按下时的按钮，actual 只取该次标签实际激活的建筑，selectedBuilding 是稍后的应用状态，可能保留旧选择或发生画布拾取，不能替代 actual。响应时间为按下事件时间戳至标签激活的脚本读时。自动输入不代表真人。

## 数据与复核

| 文件 | 内容 |
| --- | --- |
| raw.json | runs 下的 config、passes、steps、samples、clicks、events、timing 和 errors。每个文档事件上限 8192，溢出或校验失败使本轮失效 |
| trials.csv | 所有有效逐点查询与自动输入，按 pass、task、covered 分开。运动输入的 down 字段保存按下时的模型及偏差 |
| summary.csv | 沿用参考项目策略、布局、偏航角、delta、按钮尺寸、阶段、位置和遮挡分组，保留全部分母 |
| by-motion.csv | 上述分组再区分 pan、zoom、rotate、resize 和 rest |
| timing.csv | 预热后的逐版本计时，毫秒。未交付、未测、无单独装饰或未采样字段为空 |
| devices.csv | 每个文档的浏览器、适配器、场景、分辨率、时间原点和图形配置 |

在同一文件内用 id、pass、version 关联事件。versionGap 是已发布场景版本减现有 HTML 版本，stateLagMs 是这两个来源版本的提交时差。writeAt 为同版 HTML 写完的观测时刻，enqueueToWriteMs 和 submitToWriteMs 分别从命令排队和场景提交算起。intervalMs 为相邻活跃渲染回调的开始间隔。queueDoneObservedAt 是脚本收到完成通知的时刻，不代表屏幕扫描结束。dx、dy 为 HTML 中心减模型参考中心，向右向下为正，distance 为欧氏距离，均为 CSS px。

程序查询用 elementFromPoint 所属建筑，自动点击用实际激活建筑。同目标记 hit，其他建筑记 wrong，无建筑记 miss。分母含全部尝试。中位数及 P95 忽略非有限值，按排序后 (n−1)q 线性插值。自动输入的汇总位置误差留空，按下瞬间的偏差保留在 down 中。原始 JSON 中缺测用 null 或省略字段。

只重建 CSV 时运行下列命令，将路径换成需要的 raw.json。命令会更新同目录的五个 CSV，保留原始 JSON。

```powershell
node tools/overlay-audit/report.mjs tools/overlay-audit/results/overlay-oJXhZA/raw.json
```

本次 [预实验结果](results/overlay-oJXhZA/pilot.md) 与原始记录保存在本机。正式论文、发布配置和原有研究数据未变动。
