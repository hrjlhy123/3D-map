# 七城建筑流实验记录

本目录位于 project/research，与上级 research 中锁定 f540af7 的 Seattle 论文包分开。以 b1ee981 为开发基线，沿用项目已有七城 261228 数据，来源为 Geofabrik 提取的 © OpenStreetMap contributors 数据。原实验的 215,537 条记录、路径采样和重复区组与本轮不同。这里的结果单独解释，不能与旧实验直接合并。

## 在现有地图使用

默认地图、默认 Seattle 数据、Mystery 和 64/512/60 ms 策略保留。普通地图示例

```text
/?city=detroit&dataset=study&res=8&index=envelope&exact=1&first=64&batch=256&flushMs=60&upload=append&log=json
```

- city 可取 seattle、detroit、phoenix、new-york、boston、barcelona、tokyo。Seattle 默认走原瓦片，dataset=study 选七城同版本数据。renderer=mystery 切到街景。
- res 取 7 或 8。index 取 center、overlap、envelope、grid、grid-envelope 或 strtree。显式 index 统一用部件外接框过滤。旧 coverage=classic 保留带 0.003° 扩边的中心筛选及整瓦片返回。默认 study 使用 overlap。exact=1 再做闭合矩形与多边形精确相交。8 级及方格由原始 7 级文件行号建立逻辑索引，按实际成员包络筛选，首次建索引需读全城。缓存只保留最近一种索引。逻辑候选量和物理扫描量分开记录。
- side=2520 将普通地图请求限定为中心 2520 m 方形。order=stream 固定服务端顺序以避免不同批量改变前端局部排序和裁剪分组。未指定时仍用原来的中心优先排序。Mystery 使用自己的 1260 m 半宽和限额。
- first、batch 取 1–2048，flushMs 取 1–10000。达到阈值、时间到或文件读完均会发送。upload 取 scatter、append、rewrite，分别按部件写、按上传切片拼接新增部分、重写当前前缀。Mystery 保持原有映射网格上传。
- log=json 或 log=csv 在 Performance 面板完成后显示导出按钮。CSV 的嵌套字段用 JSON 编码。每次请求有独立 ID。日志在帧完成以后汇总，开启日志仍会增加测量开销。未完成的街景请求若触及上限，limit 标明 22000 buildings 或 96 MiB，缺少完整服务端结果时保持空值。

## 实验与记录

| 结果 | 原始依据 |
|---|---|
| [空间汇总](spatial-summary.csv) · [漏检图](spatial-misses.svg) | [图表数据](spatial-chart-data.csv) 每行指向 spatial/城市.json.gz 的查询和策略。每个窗口有 expected、invalid、bboxIds、failed 与各策略的 actual、missed、extra、exact。exact 是实际集合与参考集合的交集。 |
| [真实服务器回放](spatial-replay.json) | Phoenix west 与 Tokyo center-small 的 8 级相交和成员包络结果，含实际 ID、批量和请求参数。 |
| [传输与上传汇总](streams.csv) · [完成时间图](stream-times.svg) | [图表数据](chart-data.csv) 用 source 和 requestId 对应 matched/ 的 126 条普通地图记录。full/ 中的 7 条 Mystery 记录分开统计。full/ 的普通地图记录保留为初次试验，未固定上传顺序，绘制范围有差异，排除出同场景比较。warmup 文件为预热。 |
| [同内容渲染器](renderers.csv) · [阶段计数](stages.csv) | open/ 下七份原始记录，每份为同一批几何、相机、深度和裁剪范围的 WebGPU 与 Three.js WebGL2 建筑 ID 离屏通道，含 12 次交替计时与两组像素可见 ID。 |
| [源数据](sources.csv) | 30 km 方形窗口中有建筑中心的 1 km 网格占比，仅用于描述空间分布。实际地面建筑覆盖率缺少独立真值，记为 NA。 |
| [产品对照 B](products.md) · [任务清单](products-tasks.csv) | 仅核查官方资料，未调用商业 API 或批量请求公共瓦片。 |
| [文件校验](manifest.json) | 打包时的源码和结果 SHA-256。各城市空间压缩文件内另含每个输入瓦片的尺寸、行数和 SHA-256。 |

## 口径与限制

七城各 10 个窗口，包含统一视窗、两种中心尺度、偏移位置、边缘、范围外、稀疏与密集网格。精确参考采用原始经纬度平面、闭合边界、孔洞及多部件，以全量扫描为依据。无效环、未闭合或自交以及越界孔洞单独处理。空集合的召回率和精度为 NA。方格匹配城市中心处 H3 单元在本地米制投影的面积，四相位按半格平移。STRtree 以单栋外接框构建，候选数不能直接换算成延迟。

70 个窗口共有 413,161 次精确命中，重复窗口中的同一建筑分别计数。7 级相交、7/8 级成员包络与 STRtree 均无漏检，但有 8 次外接框误检。8 级相交漏检 2 次，误检 7 次。对照图含所有窗口，非独立抽样。

计时使用本机 Chrome、NVIDIA GeForce RTX 3080 Laptop GPU、回环 WebSocket、1620 × 1000 浏览器窗口。普通地图在统一中心方形上对六个后续批量、三种写入逐项运行，首批 64，时间阈值 60 ms。每个条件一次，按城市轮换次序，浏览器配置在同一轮内共享。未控制操作系统文件缓存和其他软件负载，不据此推断通用最优值。

firstBatchMs 到消息回调开始，firstFrameMs 到首次绘制提交后的 GPU 队列完成，completeFrameMs 到所有已接收几何处理后最终提交的队列完成。前者不等同于显示器呈现。uploadMs 在普通地图包含 CPU 挤出、打包和上传调用，Mystery 分开记录网格构建与映射上传。新增 writeBufferMs 和 prefixFrameMs 只在后续版本及 smoke 记录中可用，prefixSubmitted 记录首个达到 512 条的实际提交量。GPU 时间只记录可用的时间戳采样。时钟基准分别是浏览器请求、街景工作线程启动和服务端接收，禁止跨时钟直接相减。

上传完成、绘制范围和像素可见各自有不同分母。可见 ID 受遮挡、裁剪与分辨率影响。开放渲染器比较使用相同已处理几何，WebGPU 保留原绘制范围，Three.js 拼接成一个索引列表。计时包含提交及单像素读回同步，不能用于宣称完整产品的性能排名。七城可见 ID 一致，存在 6–234 个像素差异。原始记录中的浏览器资源分配及 JS 堆是采样值，并非物理显存总量。

## 复现

在项目根目录，使用 Node.js 24、已有依赖和七城瓦片。设 CHROME_PATH 指向本机 Chrome。实验脚本使用独立临时浏览器配置，只允许本机静态文件和 WebSocket。此 Windows 环境中 Chrome 沙箱启动失败，隔离的本地实验进程采用无沙箱启动参数。仅用于受信任的本地文件。不同环境请先验证浏览器安全配置。

```powershell
node --test test/*.test.js
node --expose-gc --max-old-space-size=4096 tools/verify-buildings.js --spatial detroit
node --expose-gc --max-old-space-size=4096 tools/verify-buildings.js --spatial
node tools/spatial-report.js
node tools/replay-spatial.js
node tools/stream-benchmark.js smoke
node tools/stream-benchmark.js indexes
node tools/stream-benchmark.js compat
node tools/stream-benchmark.js full
node tools/stream-benchmark.js matched
node tools/stream-benchmark.js open
node tools/summarize-streams.js
node tools/product-tasks.js
node tools/research-manifest.js
```

逐条运行，勿并行。先在独立工作副本执行，保留本次记录。full、matched、open 会跳过已存在的压缩记录。当前运行环境的 Node 需额外加入 --preserve-symlinks --preserve-symlinks-main。open 使用 Three.js 0.180.0，需将 [官方包](https://registry.npmjs.org/three/-/three-0.180.0.tgz) 的 package/build/three.module.js、three.core.js 和 LICENSE 解压至 node_modules/.cache/package/。原包的 SHA-512 SRI 为 sha512-o+qycAMZrh+TsE01GqWUxUIKR1AL0S8pq7zDkYOQw8GqfX8b8VoCKYUoHbhiX5j+7hr8XsuHDVU6+gkQJQKg9w==。不需要在生产环境安装 Three.js。

