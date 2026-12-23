# 适配指南：数据、site.json 与常见坑

## 0. 默认挂载素材源与日期范围

- 照片库：本机 SMB 挂载，默认 `/Volumes/iphone18`（可用 `collect_media.py --photos-root` 覆盖）。日期目录有两种：顶层 `YYYY-MM-DD/` 与 `YYYY/MM/`（月目录里的文件按 mtime 判断日期）；Live Photo 生成同名 `.HEIC` + `.MOV`，后者是 Live Photo 片段，`collect_media.py` 默认跳过。
- 视频库：本机 SMB 挂载，默认 `/Volumes/photo/DJIMimo`（可用 `--videos-root` 覆盖），目录名 `YYYYMMDD+地名`（如 `20251102南山徙步/`），含 `DJI_*.MP4` 与 `.LRF` 代理（`.LRF` 忽略）；`100MEDIA`、`PANORAMA` 无日期目录默认跳过。
- 取素材：`python3 "$SK/scripts/collect_media.py" --from 2025-10-04 --to 2025-10-04 --dest /tmp/qishutang-media`。默认用符号链接（快）；要拷贝加 `--copy`；`--dry-run` 先看清单。暂存目录会生成 `media_sources.json` 记录每个文件的原始路径/日期/文件夹。
- 同一天素材可能多于一次徒步（例如 2025-10-04 有 28 张照片、无 DJI 视频；漆树堂只用了其中 11 张）：读缩略图时结合 GPX 起止时间、画面与用户要求筛选；不要把无关照片硬塞进地图。`bootstrap` 之后如果不想要的已进项目，可在 `titles.json` 标注或删掉对应媒体并重建 `walk.json`。
- **元数据读取**：SMB 挂载文件上 `mdls` 常返回空 GPS 与 1970 占位日期，因此 `build_walk.py` 对图片优先调用 macOS ImageIO 小程序 `scripts/exif_reader.swift`（首次自动用 `swiftc` 编译到 `~/.cache/hiking3d-bin/exif_reader`，实测可读挂载 HEIC 的 GPS、DateTimeOriginal、OffsetTime），`mdls`/Pillow 仅作回退并过滤 2000 年以前的无效时间；DJI 视频用 `ffprobe` 的 `creation_time`（UTC）作拍摄时间、无 GPS 时按时间匹配。若在无 Swift 的环境运行，需安装 exiftool 或改用本地拷贝素材。

## 1. 数据流与文件

```
GPX ─┐
     ├─ fetch_dem.py ──→ data/dem_raw.json（真实高程网格）
     │
素材目录 ─ convert_media.py ─→ public/media/*.jpg|mp4 + thumbs/ + data/media_manifest.json
     │
     └─ build_walk.py ─→ data/walk.json   （给程序读：轨迹、DEM、水系、步速、停留、媒体）
                          data/site.json    （给人改：文案、地标、角色配色、季节）
                          data/titles.json  （给人改：src 文件名 → 标题）
```

- **重建顺序**：改 `titles.json` → 重跑 `build_walk.py`；只改 `site.json` → 无需重建，刷新页面即可；换 GPX/素材 → 重新 `bootstrap_project.py` 到新目录。
- **媒体 id**：`p1…pN` 是匹配并按拍摄时刻排序后的编号，不是文件名顺序。用 `data/walk.json` 的 `media[].id / src / title / km / local` 对照照片。
- **媒体匹配优先级**（`build_walk.py`）：
  1. 有 GPS → 取轨迹最近点；若同时有拍摄时间且落在行程时段内，`photoT` 用真实拍摄时刻（决定回放何时弹出明信片），否则用最近点时刻。
  2. 只有拍摄时间 → 在轨迹时间轴上取前后两点；**若前后间隔 > 60 秒视为原地停留**，位置固定在前一点，不线性插值（漆树堂第 4 张 `IMG_9416.JPG` 就靠这条落在 3.42 km 的休息点）。
  3. 两者都无（或时间远离行程）→ 按文件名顺序在路线上均匀分布，`match: "order"`，界面标注“依时间定位/顺序定位”由模板处理（时间匹配显示“依时间定位”）。
- **元数据来源**：照片优先 `mdls`（macOS Spotlight）：纬度、经度、海拔、创建时间（UTC）；其次 Pillow EXIF。视频优先 `mdls`，再 `ffprobe`（`creation_time`、`com.apple.quicktime.location.ISO6709`）。无时区的 QuickTime 时间按 `--tz` 解释。若某张照片在 `mdls` 里没有 GPS（例如从聊天软件保存的图），`build_walk.py` 会按时间/顺序回退——这是预期行为，要在 README 里写明。
- **轨迹起点时间**：`summary.startSecLocal` 由时区计算，回放时钟 `clockAt()` 与“结束时间”都据此生成；换时区用 `--tz`。

## 2. `data/site.json` 字段

| 字段 | 说明 |
| --- | --- |
| `title` | 主标题，用 ` · ` 分隔的两段会自动把中间点染成金色（如 `漆树堂 · 秋日山行`） |
| `kicker` | 标题上方小字，如 `TRAIL DIARY · 2025 AUTUMN` |
| `place` / `date` / `subtitle` | 地点、日期、第三行副标题 |
| `season` | `autumn / spring / summer / winter`，控制地表与树冠/灌木/草/飘叶配色 |
| `accentRatio` | 季节性点缀树比例；留 `null` 用季节默认（秋 0.16、春 0.12、夏 0.04、冬 0.13） |
| `gateText` | 起点牌枋上的字（2–5 字最佳，过宽会自动缩放字体） |
| `startLabel` / `startLabelH` | 起点地图标签文字与高度（世界单位，默认 0.25） |
| `plaqueTitle` / `plaqueSub` | 底座铭牌；留 `null` 用标题与“日期 · 里程 · 用时” |
| `loadingText` / `hintLine` | 加载遮罩副标题、标题卡下方操作提示 |
| `character` | 覆盖角色配色（键见下表） |
| `landmarks` | 地标数组，见下 |
| `river` | （可选）大江/水库：`{ "level": 175, "maskZMin": 0.0, "bankBlend": 26, "label": "长江", "labelX": 2.82, "labelZ": 1.1, "labelH": 0.2, "boats":[{...}] }`。`level` 为常水位（米），所有低洼河道 `< level` 自动刻成河床并铺江面、岸线变砾石滩、水域清树石；`maskZMin` 可只保留世界 z≥该值的江段（避开另一条河/支流低地）；不给 `labelX/labelZ` 时标签落在水域质心。`boats` 可省略（默认两艘在给定位置附近缓行）。 |
| `overview` | （可选）覆盖总览机位 `{ "pos":[x,y,z], "target":[x,y,z] }`，数值以 `SC` 为单位（模板默认 `[-7.3,9.9,-10.9]` / `[0,0,0.08]`）。想让大江/地标在总览更显眼时设置。 |
| `zones` | 额外地面材质区 `[{ "media":"p5", "r":0.22, "meadow":0.1, "rock":0.32 }]`（权重 0–1） |
| `rockClusters` | 额外石堆 `[{ "media":"p5", "count":26, "spread":0.35 }]` |
| `palms` | 额外棕榈 `[{ "media":"p9", "count":4, "rad":0.24 }]`（默认已在 bench/cows/vista/limestone 附近生成） |

角色配色键：`pants, pantsShade, cuff, pocket, jacket, jacketLight, jacketDark, zip, skin, skinShade, blush, hair, hairHi, boot, sole, lace, pack, packLight, packPocket, packPanel, strap, bottle`。只需写要改的键，其余沿用默认。

### 地标（landmarks）

```json
{ "kind": "summit", "media": "p8", "dx": 0.145, "dz": 0.075,
  "stele": "金色朝阳", "column": "为祖国庆生", "columnTop": "重庆", "flags": "cn",
  "label": "金色朝阳 · 2087 m", "main": true, "labelH": 0.27 }
```

| kind | 生成物 | 默认偏移 (dx,dz) | 备注 |
| --- | --- | --- | --- |
| `summit` | 木平台 + 石碑 + 可选红柱 + 可选国旗 | (0.145, 0.075) | `stele` 默认“登顶纪念”；`column` 为空不建红柱；`flags`: `cn` 五星红旗 / `plain` 素色旗 / `none` 不建旗（默认 none）；`rot` 可调朝向 |
| `vista` | 观景木台 + 护栏 + 长椅 | (-0.105, 0.015) | 自动给“山顶/溪谷”视角提供候选 |
| `bench` | 溪边木栈台 + 靠背长椅 | (0.075, 0.015) | 同上，优先作为“溪谷”视角目标 |
| `cows` | 8–9 头会摆头摆尾的牛 | (0, 0) | 自动生成草甸区、松林带、棕榈 |
| `limestone` | 石灰岩柱阵 + 脚石 | (0.10, 0.05) | 自动叠加岩石材质区、松树与石堆 |
| `meadow` / `rock` | 无实体，只影响地表权重与植被 | (0, 0) | 补足照片里的草坡/裸岩区域 |

- `dx, dz` 以该媒体在路线上的世界坐标为原点（单位 km 的沙盘坐标），正值 x=东、z=南；默认值已按漆树堂实测微调，换路线时如地标压到步道，调 `dx/dz/rot` 或 `zoneScale`。
- `label` 是地图标签；`main:true` 在总览就显示，其余在镜头拉近（相机距离 < 7.2）才显示。`labelH` 默认 summit .27、vista/bench .16、cows .18、limestone .2。
- 每个地标都会在树冠层清出小空地与近景林窗（半径 .15–.22），避免地标被树埋。
- **没有配置任何 landmarks 也能跑**：总览只有村落、牌枋、步道、溪流与照片光点；“山顶”视角自动取轨迹最高点，“溪谷”取最低点——但成品会缺少照片里的故事，建议根据读图结果补 2–5 个。

## 3. 读图与定文案的经验

- **标题**：4–8 字，写画面里具体的东西（“岩壁石阶”“溪边木栈台”“松坡牛群”）。竖版卡片宽度只有约 236px，标题 ≤5 个汉字、总字数不超过 6，避免被省略号截断。
- **穿搭取色**：先在缩略图上找人物/裤装/背包，记下大色块：浅色裤 `#ebe2cf`、深蓝外套 `#273548`、橙红包 `#ee5f31`、黑靴 `#25262b`、深发 `#241d1e`、肤色 `#f1c39b`。不要写低饱和阴影色，否则角色在暗场景里糊成一团。若素材没有穿搭照，在交付说明中明确“按默认山系配色”。
- **季节**：按日期月份给默认；再看照片校准——满眼翠绿但有零星黄叶可把 `accentRatio` 降到 0.08；春花明显用 `spring`；雪景用 `winter`。
- **牌枋/石碑文字**：只写照片里看得到的字；不要给普通山头硬加“为祖国庆生”这类专属元素，`flags` 按实际出现选择，没有就 `none`。

## 4. 常见坑与修法

| 现象 | 原因 / 修法 |
| --- | --- |
| 无 GPS 照片被放到下一个点附近 | 时间插值必须在 >60 s 的长停留间隙停在原地（`build_walk.py` 已处理；自己改脚本时不要退回线性插值） |
| 竖版明信片标题被截成 `金色朝阳 · …` | 标题太长；竖版标题控制在 ≤5 个汉字 |
| 跟随机位被树冠或屋顶挡住 | 模板在跟随时沿“相机→角色”线段清出 0.14 宽的林窗（`decor.setTreeCorridor`），机位抬高到 0.96 后 / 0.80 上；若新增建筑务必离步道 ≥0.15，村庄点位要校验 `distToTrack ≥ 0.12` 且不落在起点镜头后方 |
| 总览被裁切 / 山顶标签被视角栏压住 | 模板按 `HZ、HX*1.382、地形高度` 计算 `SC` 自动拉远；手动改地形夸张或画幅后要回归 1440×900、1024×768、390×844 |
| 步速面板第 5 条被截断 | 1440×900 下应 `scrollHeight ≤ clientHeight`；或适当收紧 `.pace-panel` 的 padding/字号（当前已调好，新增文案要复查） |
| 录屏里明信片/特写没出现、时机漂移 | 不要用固定 sleep 卡剧情；用状态等待（`activeId === 'pN' && #postcard.show`）。页面自身飞行动画与录屏脚本的镜头动画会互相抢相机——触发 `jumpToStop` 前先 `window.__film.cancelCam()` |
| 录制视频开头时间不准 / 卡顿 | CDP `Page.startScreencast` 的帧可能有 0.1–0.4 s 间隔；按每帧 `metadata.timestamp` 写 concat 时长并 `-fps_mode cfr -r 30`；无头 Chrome 加 `--enable-gpu --use-angle=metal`（本机 Apple GPU 实测 1080p 60fps） |
| 视频没有 hover（触屏） | 模板中视频明信片点击即开灯箱播放全长；悬停播放主要在桌面/鼠标环境生效，移动端按点击灯箱处理即可 |
| 素材里没有视频 | 如实写“0 段视频（目录内暂未发现视频）”，不要伪造视频；模板的视频路径可用 ffmpeg 生成 4 秒测试短片 + `postcard.show(fake)` 验证 |
| 照片正脸公开风险 | 发布前提醒用户；GitHub Pages 需公开仓库，国内朋友圈更推荐本地/私有托管或只发 MP4 |
| `mdls` 返回 `(null)` | 文件可能没被 Spotlight 索引或来自聊天软件；`--media` 用原始文件，必要时手动补 Pillow/EXIF 或改 `titles.json`/`site.json` |

## 5. 想改模板源码时

- 视觉/材质：`src/terrain.js`（季节色板 `SURFACE`、材质权重、底座铭牌）、`src/decor.js`（`SEASON_PAL`、地标构建函数）。
- 交互/布局：`index.html`、`src/style.css`、`src/main.js`（视角、时间表、HUD、步速面板）。
- 角色：`src/character.js`（比例、COL、动作阈值；分钟数 ≥120 s 判定坐下）。
- 光点/明信片：`src/route.js`、`src/postcard.js`。
- 改完必须 `npm run build`，并重新跑浏览器冒烟（总览、跟随、步速、明信片、视频若有）。
