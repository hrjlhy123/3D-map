# 地图产品对照 B

本次只核查官方资料。五个平台均未执行自动化请求或计时。各城市的可见模式、可交互时间、平移响应、缩放响应和画面稳定性均为 NA。NA 表示缺少相应授权、覆盖证据或观测，数值不能解释为 0。

| 产品 | 接口、建筑表现与坐标 | 比较和发表边界 |
|---|---|---|
| Google Maps | Maps JavaScript API 的矢量地图支持倾斜、旋转和建筑表现，摄影测量 3D 另有区域清单。以经纬度定位，具体城市与模式需逐项核验。 [矢量地图](https://developers.google.com/maps/documentation/javascript/vector-map) · [3D 覆盖](https://developers.google.com/maps/documentation/javascript/3d/coverage) | 平台条款限制抓取、缓存和外部使用地图内容。未获得此研究的性能对比与公开发表授权，结果为 NA。[条款 3.2.3](https://cloud.google.com/maps-platform/terms) |
| Apple Maps | MapKit、MapKit JS 和 Apple Maps Server API 各有不同能力。原生 MKMapView 有建筑显示选项，以经纬度定位，建筑可见性取决于区域和比例尺。[建筑选项](https://developer.apple.com/documentation/mapkit/mkmapview/showsbuildings) · [MapKit JS](https://developer.apple.com/maps/mapkitjs/) | 许可协议附件 6 第 2.2–2.5 节限制提取、保存、发布和为改进其他地图服务而比较地图数据。本项目没有相应授权，结果为 NA。[许可协议](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/) |
| 高德地图 | JS API 2.0 提供地图和图层接口。中国大陆使用 GCJ-02；七城是否有同等建筑显示能力需逐城确认。 [图层](https://lbs.amap.com/api/javascript-api-v2/guide/map/map-layer) · [坐标](https://lbs.amap.com/api/javascript-api-v2/guide/transform/convertfrom) | 个人研究学习使用也有认证、协议和服务范围条件。未确认允许本项目保存、对比和发表性能结果，NA。[协议](https://lbs.amap.com/pages/terms/) |
| 百度地图 | JSAPI GL 支持地图视角和三维显示。大陆使用 BD-09，境外依据服务的坐标说明核实，不能直接沿用大陆坐标转换。 [展示地图](https://lbsyun.baidu.com/docs/jsapi/jspopularGL/guide/show) · [坐标](https://lbsyun.baidu.com/docs/jsapi/jsapi4/guide/concept/coord) | 使用权限依服务和授权协议而定，未确认本项目可保存或发表比较结果。七城建筑图层及指标均为 NA。[协议](https://lbsyun.baidu.com/docs/pcsa/law/open/law) |
| OpenStreetMap | 全球开放地理数据以 WGS84 经纬度组织，标准网页地图为二维，建筑轮廓与高度标签的覆盖随地点变化。数据可经合法提取包用于本地实验。[版权](https://www.openstreetmap.org/copyright) · [建筑标签](https://wiki.openstreetmap.org/wiki/Key:building) | ODbL 要求署名，公开分发衍生数据库须核对共享条件。公开瓦片服务禁止批量下载和预取。本次未在公共服务上做性能测量。[瓦片政策](https://operations.osmfoundation.org/policies/tiles/) |

## 手工观察程序

1. 先核实具体产品、账户、版本、地区及允许保存和发表的内容。授权不明确的指标保持 NA。产品网页和 SDK 的许可分别核对。无付费 API 或密钥申请。北京、上海没有纳入本轮。
2. 使用 products-tasks.csv 的 WGS84 中心和边界，同一设备、显示器、浏览器版本、DPR 1、固定网络和 1620 × 1000 视窗，先以正北、俯角 0° 对齐地面范围，再在有许可且支持时重复俯角 45°。以实际范围对齐，记录产品实际缩放值和显示模式。若不能匹配则写 NA。禁止将不同数据覆盖或 LOD 折算为相同工作量。
3. 若允许，分别使用新浏览器配置与同一配置再次访问来标记浏览器冷、热条件。服务端缓存未知。只手动操作一次平移约四分之一屏宽、缩放一级、回到原视窗。记录手动开始至首次可平移的时间、动作至首个可见响应、停止输入至画面稳定的时间和可见跳变。设备计时精度、遮挡、网络变化另记。禁止自动操作、抓取、批量下载、提取几何和记录未经许可的画面。未获许可时停止在资料核查。
4. 产品 B 的观察只描述可见体验。逐栋完整率需要授权的同定义建筑数据库。实验 A 使用本项目已有的本地 OSM 建筑及相同几何，见 renderers.csv。

