# 重建模拟验收记录

[使用说明](reconstruction.md) · [施工计划接口](reconstruction-plan.md) · [建筑字段核查](reconstruction-inventory.md)

本次验证软件交互、数据流及兼容性。下表数字用于确认测试路径真实运行，模型的全部造价、产能、工期和工艺适用性均为模拟假设。未做正式算法评估、论文推断、真实工程预算或商业服务测试。

## 版本保护

开发前以本地 b1ee981 工作区为准，含当时未提交文件。[研究代码及历史数据快照](../data/research-snapshots/b1ee981-pre-reconstruction/research-source.tar)和[哈希清单](../data/research-snapshots/b1ee981-pre-reconstruction/manifest.json)存放在项目本地 data 目录。原始 GIS 大型建筑文件留在原位，清单保留其哈希。恢复检查请解压到独立目录，避免覆盖现工作区。

[开发后核查](../tools/reconstruction-results/simulation-hDdCOE/preservation.json)逐一核对原有 453 个文件及 1,311 个研究数据文件。原有文件中仅 index.html、css/style.css、function/map-entry.js、function/map.js 改变，数据文件差异 0 个。原有 19 个 overlay-audit 文件未改。历史 overlay-oJXhZA/raw.json 的 SHA-256 为 `3e4444b99856ce92d6874c3d91b98fcdb5dfd2cafd99af4898c7219485eee39b`。未向 CareerTimeline、OneSketch 或论文写入。同步复测后仅继续调整按需加载的独立模块、工具、测试及说明，复测清单中的文件与最终状态一致。

## 自动化回归

- 开发前原 86 项通过。开发完成后[单独复跑原 86 项](../tools/reconstruction-results/simulation-hDdCOE/original-regression.txt)全部通过。
- [完整测试日志](../tools/reconstruction-results/simulation-hDdCOE/regression.txt)为 99 项通过，失败 0，跳过 0。新增[计划及校验 7 项](../test/reconstruction-plan.test.js)和[面积、GPU 阶段、拾取、时间及道路 6 项](../test/reconstruction-map.test.js)。
- 本站为静态 ES 模块应用，原 package.json 没有 build 脚本。未增加依赖项和构建流程。浏览器测试通过临时本地服务使用实际页面和地图模块，仅在响应中将回环 WebSocket 端口改为此次进程的临时端口。

## 独立重建界面

[实测 JSON](../tools/reconstruction-results/simulation-hDdCOE/results.json)包含本轮 36 条检查记录、浏览器参数、视口、设备与逐帧样本。[测试脚本](../tools/reconstruction-smoke.mjs)使用[独立本地浏览器环境](../tools/reconstruction-browser.mjs)，没有调用同步实验的浏览器插件。Chrome 159.0.8154.113，NVIDIA GeForce RTX 3080 Laptop GPU，1440 × 900 CSS px，DPR 1。范围切换以当前城市锚点为中心。结果只对应本机、此次样区、数据与浏览器组合。

| 实际操作 | 结果与截图 |
| --- | --- |
| [打开设置](../tools/reconstruction-results/simulation-hDdCOE/entry.png) | 默认页未请求重建模块，Manual、Auto、Mystery 均保留。由普通页和 Mystery 分别进入、退出 |
| [初始轮廓](../tools/reconstruction-results/simulation-hDdCOE/start.png) | Seattle 2.52 km 正方形，6,051 栋。第 0 天施工、完成、累计支出均为 0 |
| [第 75 天](../tools/reconstruction-results/simulation-hDdCOE/active.png) | 完成 2,138 栋，施工中 1,474 栋。播放、暂停、重置、90 天/秒、跳到完工、输入 75.25、回到 75 均验证。回到 75 的完整统计与首次相同。实际鼠标输入选中建筑，卡片显示对应工法、工期和费用 |
| [完工](../tools/reconstruction-results/simulation-hDdCOE/complete.png) | 演示基准第 653 天完成 6,051 栋，施工中 0，累计支出等于计划成本。测试逐一切换六种方案。模块化示例可排 515 栋、未知 5,479 栋、不可行 57 栋，合计 6,051 |
| [同日比较](../tools/reconstruction-results/simulation-hDdCOE/compare.png) · [明细](../tools/reconstruction-results/simulation-hDdCOE/details.png) | 在第 75 天加上标准化施工对照，A 的读数保持一致。与预制方案比较会警告排程集合不同。明细含材料、工法、类型、人员和设备 |
| [预算变化](../tools/reconstruction-results/simulation-hDdCOE/limits.png) | B 保持默认每月 5 亿美元，A 改成每月 2,500 万美元。相同基准演示计划从 653 天变为 2,449 天，播放速度仍为 90 天/秒。单元测试另验证六项供给限制 |
| 导入与导出 | 在 2.52 km 窗口导入两栋示例，JSON、CSV 第 90 天均施工 2 栋，第 255 天均完成 2 栋，6,049 栋待补。错误版本被拒绝，保留先前统计。900 m 窗口实际导出 [JSON](../tools/reconstruction-results/simulation-hDdCOE/seattle-900-261228-original-demo.json) 与 [CSV](../tools/reconstruction-results/simulation-hDdCOE/seattle-900-261228-original-demo.csv)，回读的 854 行及第 0、1、75.25、390 天统计一致 |
| 七城及[窄屏布局](../tools/reconstruction-results/simulation-hDdCOE/narrow.png) | 900 m 窗口的 ID 数分别为 Seattle 854、Detroit 285、Phoenix 192、New York 710、Boston 562、Barcelona 1,138、Tokyo 1,384。390 × 844 窄视口下地图与时间轴没有重叠 |
| 退出清理 | 在播放中和载入中分别退出。普通页保留选中建筑 228722903 及相机距离约 1,117.92 m。复核地图复位、AI 抽屉开合和 Mystery 返回状态，未调用 AI 服务。浏览器没有捕获到异常或错误日志 |

### 东京远景

[东京截图](../tools/reconstruction-results/simulation-hDdCOE/tokyo.png)对应现有 9.53 × 5.36 km 研究窗口，146,589 栋，画布纹理 1,621 × 624。进度跳到演示总天数的 35%，以每秒 90 个模拟日播放。预热 15 次回调后，连续 91 个回调产生 90 个间隔，约 1.50 秒。帧间隔 P50 为 **16.7 ms**，P95 为 **16.8 ms**。期间记录 90 次地图颜色绘制调用、90 次日期写入、0 次重新上传排程表。最终完成数与窗口内总数相等，最终支出与该示例计划相等。

记录位于 results.json 的 frames。分位数按相邻回调时间差排序并线性插值。绘制次数来自场景颜色通道计数器。这里量到的是浏览器回调间隔，没有测屏幕呈现完成或单帧 GPU 执行时间。短预实验不能代表其他设备或持续运行表现。采样期间没有并行运行同步实验。

## 既有 WebGPU–HTML 同步复核

使用原 runner、配置、两个屋顶按钮、独立参考、判定规则和统计方式。仅用 [HTTP 观察器](../tools/reconstruction-monitor.mjs)统计请求，退出后写入独立目录。[对照脚本](../tools/reconstruction-sync-check.mjs)按原报告的分位数和命中函数逐条配对。

- [开发前原始记录](../tools/overlay-audit/results/overlay-oJXhZA/raw.json)与[本轮新记录](../tools/overlay-audit/results/overlay-xpNiOn/raw.json)匹配。Seattle 261228，900 m，854 栋，目标 4712941、233322269，种子 271828，1440 × 900，DPR 1，44 × 32 CSS px 按钮的 0.7、1、1.3 倍。五个策略各测试 12 与 90 两种轨迹参数。浏览器、设备、逐步姿态与尺寸均经核对。
- [十组对照表](../tools/reconstruction-results/overlay-xpNiOn/comparison.md) · [机器可读差异](../tools/reconstruction-results/overlay-xpNiOn/comparison.json) · [HTTP 记录](../tools/reconstruction-results/overlay-xpNiOn/requests.json)。十组全部通过，30 次加载中重建相关请求为 0。共 7,920 条程序命中查询与 90 次浏览器自动输入，指定比较字段的逐点差异为 0。原来故意延迟引起的误点、落空仍存在。自动输入不代表真人点击。
- A/Sync、C/Priority 的版本差与状态滞后中位数均为 0。B/Delay-1、2、3 的版本差为 1、2、3。十组合计 120 个预热后计时版本，两次的帧间隔 P50 均为 16.700 ms，P95 均为 17.505 ms。各组状态滞后、HTML 写入、CPU、可用 GPU 计时与异常记录分别保留。没有将东京重建样本并入。

### 保留的异常

12 像素参数的 Priority 组，帧间隔 P95 从 16.90 ms 到 20.47 ms。检查原始时序，第 11 个有效样本写入两个原有 HTML 控件耗时约 6.0 ms，随后的回调间隔 24.1 ms。该步版本差、位置及命中结果未变化。此路径未载入重建模块。仅针对这一组，使用相同原始 timing 流程额外做[两次短复查](../tools/reconstruction-timing-check.mjs)，[第一次](../tools/reconstruction-results/priority-check-vFOFth/timing-1.json)和[第二次](../tools/reconstruction-results/priority-check-vFOFth/timing-2.json)的 P95 分别为 17.245 与 17.135 ms，HTML 写入最大值约为 0.1 与 0.5 ms。原异常未复现，尚无证据将它归因于持续性能退化，无法仅凭现有记录确定浏览器内部原因。两次复查没有替代原十组结果。

早期自动化在缩放后点击了普通页空地，[失败记录](../tools/reconstruction-results/simulation-CIQJL5/results.json)和[截图](../tools/reconstruction-results/simulation-CIQJL5/error.png)已保留。更正了重建兼容性测试里的普通地图选楼坐标，未修改任何屋顶按钮实验的目标或输入点。早期[交互检查](../tools/reconstruction-results/simulation-2ltNdg/results.json)中发现第 0 天已有开工记录，已将生成计划的首个开工日调整为第 1 天。导入计划的日期仍由文件指定。中间开发验证记录保存在 simulation-36o632 和 simulation-ugfQfr，最终验收只取 simulation-hDdCOE。
