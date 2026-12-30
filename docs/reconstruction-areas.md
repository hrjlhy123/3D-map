# 矩形样区、底图和 A/B 方案验收

本轮以 `08efbed` 为起点，使用现有七城主数据集 `261228`。所有施工日期、工艺、成本及资源数值仅用于交互验证。使用入口、八种范围、着色规则和资源单位见[操作说明](reconstruction.md)。测试独立在本机执行，未部署。

## 验收记录

- 修改前 99 项通过。新增[7 项矩形、排程、导出及 GPU 检查](../test/reconstruction-areas.test.js)，[回归日志](../tools/reconstruction-results/areas-t36e8U/regression.txt)记录 106 项通过、0 项跳过。新测试曾发现模块 URL 不同导致缓存的事件索引无法共享。现由每份运行计划直接持有自己的事件索引。
- [Chrome 基础流程](../tools/reconstruction-results/simulation-uTaORF/results.json)包含 36 条记录，覆盖六种工艺、七城切换、双格式导入导出、无效输入恢复、拾取、重复进入退出、AI 面板和 Mystery。默认地图与 Mystery 在进入前的重建请求均为零。退出后原页面的相机、城市和选中建筑恢复。导出样例见 [JSON](../tools/reconstruction-results/simulation-uTaORF/seattle-900-261228-original-demo.json) 和 [CSV](../tools/reconstruction-results/simulation-uTaORF/seattle-900-261228-original-demo.csv)。
- [范围与 A/B 专项记录](../tools/reconstruction-results/areas-t36e8U/results.json)包含 22 条记录。Chrome 159.0.8154.113，桌面视口 1440 × 900，窄屏 390 × 844，DPR 1。两次浏览器运行均无控制台错误。原始记录保留启动参数。测试脚本为[基础流程](../tools/reconstruction-smoke.mjs)和[范围与对比流程](../tools/reconstruction-areas.mjs)。
- 观察了同一天同一地图区域的像素截图摘要。A、B、A vs B 三幅图不同，切回 A vs B 可复现原始图。关闭底图后图像改变，计划上传次数、天数与统计不变。播放时再次打开底图，播放继续。切换范围沿用可见性选择。

## 方案与资源

Seattle 第 3 档共 6,051 栋。两方都选 Original Construction，起始资源相同时第 75 天完工数一致。把 B 的月预算从 5 亿降至 2,500 万美元后，A 仍为 2,138 栋完工，B 为 295 栋。总工期分别为 653 天和 2,449 天。A 计划上传次数仍为 1。再把 A 复制给 B，分别将 A 专业人员改为 180 人、B 设备改为 400 台。第 140 天两方完工数分别为 166 和 1,026。两次都按同一天比较。

导入 Seattle 示例后，A 的资源锁定。再次调整 B 的产能，A 在第 90 天仍有两栋施工。测试覆盖了大区域建筑拾取，选中同一 ID 可查看两方工艺、阶段、工期及金额。

[蓝色 A 领先](../tools/reconstruction-results/areas-t36e8U/a-leads.png) · [青绿色 B 领先](../tools/reconstruction-results/areas-t36e8U/comparison.png) · [隐藏底图](../tools/reconstruction-results/areas-t36e8U/no-roads.png) · [窄屏](../tools/reconstruction-results/areas-t36e8U/mobile.png)

## 范围与规模

Seattle 的 7 档从小到大依次加载 854、2,522、6,051、10,553、17,013、23,531、104,963 栋。All 使用主样区原始记录总数，七城合计 4,462,366 栋。各城单独加载。

| 城市 | All 建筑数 |
| --- | ---: |
| [Seattle](../tools/reconstruction-results/areas-t36e8U/seattle-all.png) | 366,581 |
| Detroit | 359,157 |
| Phoenix | 373,691 |
| New York | 624,170 |
| Boston | 448,471 |
| Barcelona | 173,874 |
| [Tokyo](../tools/reconstruction-results/areas-t36e8U/tokyo-all.png) | 2,116,422 |

Tokyo All 从切换城市至 A 可用约 29.7 秒，选择 B 至对比可用约 7.3 秒。首次测试中也观察到 A 就绪耗时约 42.3 秒。该时长受读取、传输、排序、排程及浏览器状态等影响。大范围仅使用可拾取的简化体量，中心区外未补充道路。两方案均到达预计结束日后各有 2,116,422 栋完成，跳回原日的摘要与此前一致。

东京双计划播放样本保存在专项记录的 frames，字段顺序为回调时刻（ms）、模拟日、累计绘制次数、时钟写入次数、A 上传次数、B 上传次数。跳过前 10 个间隔后，90 个间隔共记录 90 次场景绘制，间隔中位数约 16.7 ms，P95 约 16.8 ms，两份阶段表上传次数均未增加。这里只测浏览器回调时间和已提交的绘制次数，不能推断每帧 GPU 完成时间、屏幕呈现时间或其他设备表现。

## 原同步预实验

采用未修改的 10 组预实验，单独运行。见[与原基线的比较](../tools/reconstruction-results/overlay-ufyPca/comparison.md)、[与上一版 overlay-xpNiOn 的比较](../tools/reconstruction-results/overlay-ufyPca/previous-comparison.json)和[请求清单](../tools/reconstruction-results/overlay-ufyPca/requests.json)。本地原始 [JSON](../tools/overlay-audit/results/overlay-ufyPca/raw.json)、[逐次 CSV](../tools/overlay-audit/results/overlay-ufyPca/trials.csv) 与[时序 CSV](../tools/overlay-audit/results/overlay-ufyPca/timing.csv) 仍在原工具忽略的 results 目录，未覆盖历史记录。

- 场景、相机、输入计划、版本、设备和按钮设置逐组匹配。对比两套历史记录均为 7,920 次程序命中检查无逐点差异，90 次自动输入无分类或版本差异。自动事件不能代表真人点击率。试验服务未收到重建模块请求。
- A/Sync 与 C/Priority 的版本差和状态滞后中位数仍为 0。B/Delay 的版本差中位数仍为 1、2、3。合并 120 个预热后计时间隔，上一版与本次的中位数均为 16.7 ms，P95 分别约为 17.505 和 17.200 ms。
- 单组仍有波动。seattle-90-sync 的帧间隔 P95 从上一版约 16.845 增至 18.150 ms。第 6 与第 7 步分别为 19.8 和 13.6 ms，合计 33.4 ms。第 6 步记录的渲染 CPU 与 HTML 写入各为 0.2 ms，版本差为零。该样本的 GPU 时间缺失。现有记录未显示持续变慢，无法仅凭这两个间隔确定调度波动的原因。保留全部样本。
