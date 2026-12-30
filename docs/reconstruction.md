# 城市地上建筑原貌重建模拟

在现有地图打开 **Graphics settings → Research Mode**。仅在点击时加载 **City Reconstruction Simulation**。使用七城已有的 261228 研究样区。仅讨论原位置、原轮廓和目标用途下的地上建筑复建。地面与道路仅提供定位背景。软件不模拟毁坏、道路、桥梁或地下工程。

**演示值只用于验证系统。** 当前数据没有经核实的原建造工艺、实际结构、楼面面积、高度、楼层及年代。界面中的体量、工艺适用性、费用、资源、工期及混合选择结果不能作为实测值、论文结论或工程建议。[全量数据核查](reconstruction-inventory.md)和[机器可读统计](reconstruction-inventory.json)列出来源、已知属性与数据缺口。

## 本地使用

沿用项目已有安装、浏览器和 WebGPU 环境。若本地服务已启动，直接打开原首页即可。需要单独启动时，在项目目录分别运行以下两条命令，保留两个终端。也可继续用已有的静态服务器。

```powershell
node function/tessellate_geojson.js
```

```powershell
npx http-server -a 127.0.0.1 -p 8081 -c-1
```

打开 [本地首页](http://127.0.0.1:8081/)。只使用本机回环地址。静态文件应支持 JS 模块、Worker、JSON、CSS 与 WGSL。重建无需启动 AI 后端或配置密钥。正常地图的 AI 服务仍按项目 [README](../README.md) 使用。

1. 在 Manual、Auto 或 Mystery 下进入。研究窗口沿用进入时所选城市，默认取中心 2.52 × 2.52 km。可切换到 900 × 900 m 或约 9.53 × 5.36 km。研究窗口固定，拖动相机只改变可见部分。切换城市或窗口时会释放旧场景，并用新区域的演示计划重新开始。需要保留原计划时先导出。
2. 首次建议选 Seattle 和 2.52 km。选 A 方案后使用 Play、Pause、Reset、播放速度、滑块，或点击日期下方的 Day 输入天数后按 Enter。第 0 天为生成计划的初始轮廓。灰蓝为待建，橙色为施工，蓝色为完成，灰红为未知或不可行。点击建筑可看 OSM ID 及该栋的计划或未排程原因。建筑信息中的高度仅供显示。
3. 选 B 方案即可在同一已过天数比较。地图仅渲染 A。图表蓝色实线为 A，绿色虚线为 B。横轴到较长计划结束，已结束的一方保留最终累计量，当前人员及设备归零。导入计划以文件起算日为准，B 始终为模拟方案。勾选 **Use default limits for B**，可以让 B 固定为默认配置，再调整 A 的资源。若两方可排程的建筑集合不同，界面会提示，不能把少排建筑直接解释为节约工期或成本。
4. 更改资源后点击 **Recalculate plan**。预算为 USD/月，材料为吨/月，预制为 m²/月，专业及辅助人员为人数，设备为台数。Defaults 仅恢复输入值，重新计算后生效。工艺切换和重算会更新施工计划并回到第 0 天。播放速度仅改变每秒推进的天数。
5. **Details** 展开两方的完成数、排程数、不可行与未知数、材料累计量、人员、设备、工时、建筑类型、工法分布和原因。总数为窗口内成功加载的建筑 ID 数，含未排程建筑。进度分母保持不变。成本与工期只覆盖已排程建筑。第三张图可切换劳动力及设备指标。图形为抽样趋势，读数使用当前时间的事件索引。
6. **Import plan** 在本机读取 JSON / CSV，单文件上限 256 MiB。选择 Seattle、2.52 km，分别导入[两栋示例 JSON](../tools/reconstruction-examples/seattle.json)或[同内容 CSV](../tools/reconstruction-examples/seattle.csv)。第 90 天两栋施工，第 255 天两栋完工，未提供的 ID 保持未知。格式或区域错误会保留上一个有效计划。导入后资源框锁定，切换 A 的工法回到自动演示。JSON ↓ 和 CSV ↓ 导出当前 A 的逐栋计划，JSON 还可保留演示配置和系数。
7. 点击 **Exit** 返回进入前的地图。关闭明细后也可按 Esc。父页面保留原城市、选中建筑、渲染器及相机，研究页结束 Worker、动画、连接及 GPU 设备。普通页面或同步实验页面无需打开研究窗口。

## 数据和算法

[计划接口 v1](reconstruction-plan.md)说明 JSON、CSV、阶段、单位、状态、来源、校验及未来算法接入。五个基准都使用可替换的示意系数。Hybrid Optimization 提供逐栋可行候选与选择回调。正式多目标算法可在外部生成计划文件，由本地导入器接收，无需在线求解。导入文件只含数据。保留 demo 标志，来源由文件提供者负责核实。

- [地图入口](../function/map-entry.js)和[启动模块](../function/reconstruction/launch.js)按需打开同源子页面。它使用自己的设置面板、时间轴和 GPU 设备，复用[地图](../function/map.js)的城市锚点、H3 r7 查询、WebSocket 分批传输、紧凑远景网格、相机和拾取。只取 study 数据。未给原有基准链路追加计时或求解任务。
- [场景](../function/reconstruction/app.js)按实际三角面估算足迹面积。高度、结构、年代均不从渲染值反推。[本地 Worker](../function/reconstruction/worker.js)负责计划、导入导出与统计。工艺和资源变化重新排程。切换 B 不会重新上传 A 的几何或计划。统计根据开工和完工事件累计，通过二分定位任意日期。播放时面板约每 80 ms 更新一次，手动跳转、暂停和结束时立即请求对应读数。旧响应按序号丢弃。
- [动画模块](../function/reconstruction/gpu.js)在子场景内扩展既有 WGSL。每次换计划写入按 GPU ID 排列的阶段表，每栋 32 字节。预留 160,000 个建筑位置，含时钟共约 4.88 MiB。时间变化只向排程缓冲区写 8 字节，保存模拟日及低位余量。拾取和显示使用同一高度变化。小窗口附加外轮廓线，区域远景使用压平着色足迹。完工恢复原地图远景外观。固定使用低模，省去施工期间的立面细节、投影和动态天空。
- [面板脚本](../function/reconstruction/panel.js)和[样式](../function/reconstruction/panel.css)只载入研究子页面。体量插值和人力、成本等累计量分别定义，出现已达到完整体量仍在验收的阶段时，完成数按完工日计算。
- [道路文件](../function/reconstruction/roads/)为 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · ODbL 1.0，来自七城对应的 Geofabrik 261228 主区免费 SHP，文件保留 source 与 asOf。按城市锚点转换为东西、南北局部坐标，单位分米。选取约 9.8 × 5.6 km 范围内的道路折线段，线宽按道路类别示意。未单独补齐跨州或跨国一侧的道路，未测量真实路宽。背景无网络瓦片请求。仅在需要重建缺失文件时使用[独立提取脚本](../tools/reconstruction-roads.mjs)，会通过 HTTP Range 读取开放压缩包内的道路数据。

## 验收与复现

见[本轮测试和截图](reconstruction-validation.md)。按顺序执行，避免同时运行其他 GPU 性能测试。无须在生产服务器运行下列脚本。

```powershell
node --test test/*.test.js
node tools/reconstruction-smoke.mjs
node --import ./tools/reconstruction-monitor.mjs tools/overlay-audit/run.mjs
node tools/reconstruction-sync-check.mjs "overlay-XXXXXX"
```

最后一行的占位符换成上一步打印的目录名。应用使用现有静态文件，package.json 没有单独构建命令。浏览器测试以隔离配置在 127.0.0.1 模拟本地静态服务器，仅将 GIS WebSocket 端口指到临时服务。可通过 BROWSER_PATH 指定 Chrome。受限测试主机采用项目已有的临时 Chrome benchmark 启动参数，详见结果 JSON 的 args 及同步原始记录的 launchArgs。普通浏览器日常使用保持默认安全设置。
