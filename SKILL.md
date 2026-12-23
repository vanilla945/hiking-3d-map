---
name: hiking-3d-map
description: 把徒步/骑行/旅行轨迹（GPX 等）与实拍照片、视频、穿搭照做成可交互的 3D 旅行地图（Three.js 地形沙盘、浅色描边路线、路线回放、照片/视频记忆光点与明信片、3D 像素小人、步速分段统计、底部折叠画廊），并可选导出微信分享用的 MP4 成片。只要用户给出徒步轨迹 GPX 文件及附件图片/视频，或提到“3D 徒步地图 / 3D 旅行地图 / 轨迹回放 / 把 GPX 做成地图 / 步速分段 / 照片定位到路线 / 3D 像素小人 / 把路线做成视频”，就立即使用本技能，即使没有明说“做地图”或“skill”。
---

# 徒步轨迹 → 3D 交互旅行地图

一套已被验证的完整流水线：**GPX + 图片/视频 → 真实地形 3D 沙盘 → 记忆光点/明信片/回放/步速分段/像素角色 →（可选）MP4 成片**。执行时不要从零重写应用：模板在 `assets/trail-3d-template/`，数据管线在 `scripts/`，所有站点文案与地标都在 `data/site.json` 里配置。

技能根目录记为 `$SK = ~/.claude/skills/hiking-3d-map`。

## 输入约定

- **必需**：一个轨迹文件（首选 `.gpx`，含 `<trkpt>` 的经纬度、海拔、时间）；素材（照片/视频，HEIC/JPG/PNG/MP4/MOV 等均可，可为空）。
- **默认素材源**（本机通过 SMB 挂载的照片库与视频库，按日期命名目录；挂载点不同时用 `--photos-root` / `--videos-root` 指定）：
  - 照片库默认 `/Volumes/iphone18`：`YYYY-MM-DD/` 或 `YYYY/MM/` 目录（如 `2025/10/IMG_9410.HEIC`）；Live Photo 是同名 `.HEIC + .MOV` 成对，`.MOV` 不是独立视频。
  - 视频库默认 `/Volumes/photo/DJIMimo`：`YYYYMMDD+地名/` 目录（如 `20251102南山徒步/DJI_0117.MP4`）；同名 `.LRF` 是代理文件，忽略。
- **按日期范围取素材**：用户通常指定日期范围（如 2025-10-04 ~ 2025-10-06）。先运行 `python3 "$SK/scripts/collect_media.py" --from YYYY-MM-DD --to YYYY-MM-DD --dest /tmp/<name>-media`（默认链接上述照片库与视频库，自动跳过 Live Photo 伴生 `.MOV` 与 `.LRF`，并写 `media_sources.json`），再把 `/tmp/<name>-media` 作为 `--media` 传给 bootstrap。日期范围可能比本次徒步多出其他照片（例如 2025-10-04 会收集到 28 张），读缩略图时结合轨迹时间与画面取舍，不要把无关照片硬塞进地图；若用户另外给了明确素材目录，以用户指定为准。
- **可选**：地点/标题、时区（默认 UTC+8）、季节、穿搭参考照（通常就是素材中的一张人物/裤装自拍）、是否导出视频。
- 如果缺 GPX 或缺日期范围/素材路径，先问清楚；其余细节自行从数据与照片中判断，不要反复追问。用户给了素材就直接开工。

## 标准流程（按顺序执行）

### 1. 一键引导项目

```bash
python3 "$SK/scripts/bootstrap_project.py" \
  --gpx "/path/to/track.gpx" --media "/path/to/photos_videos" \
  --out "/path/to/<place>-3d" --skip-install   # 然后 cd 到项目里 npm install
```

脚本会自动：复制数据驱动模板 → 读取 HEIC/视频元数据并转换出 `public/media/` 与缩略图 → 从 AWS Terrain Tiles（Terrarium）下载真实 DEM 并采样 → 解析轨迹、汇流提取溪流、计算步速分段/最长停留 → 按 GPS / 拍摄时间 / 顺序回退匹配每个媒体 → 写出 `data/walk.json`、`data/site.json`、`data/titles.json`、`data/media_manifest.json`。
脚本首次运行会自动在 `~/.cache/hiking3d-venv` 建 venv 并安装 `pillow numpy`（需要网络）。

### 2. 读图，再写“内容层”（不可跳过）

这一步决定成品是否“像这次徒步”，而不是通用模板。**逐张查看** `public/media/thumbs/` 里的缩略图（视频可再抽 1–2 帧），然后：

1. **`data/titles.json`**：按 `src` 文件名给每张照片/视频起 4–8 字的简洁标题（如“林间土径”“金色朝阳”）。标题会直接出现在明信片、画廊、灯箱里，竖版照片标题务必短（≤5 个汉字），否则会被截断。
2. **`data/site.json`**（字段详解见 `references/adaptation-guide.md`）：
   - `title / kicker / place / subtitle / date / gateText / startLabel / plaqueTitle / plaqueSub`：品牌文案；
   - `landmarks`：把照片里认得出的地点对应到媒体 id（`p1…pN` 按时间排序，用 `data/walk.json` 的 `media` 或 `data/media_manifest.json` 核对），`kind` 可选 `summit | vista | bench | cows | limestone | meadow | rock`；`summit` 可配 `stele/column/columnTop/flags('cn'|'plain'|'none')`，每个地标可配 `label`；
   - `character`：从**穿搭参考照**取色覆盖默认配色（裤、外套、背包、鞋、发色、肤色）；
   - `season` 与 `accentRatio`：按季节选配色（autumn/spring/summer/winter）；
   - `zones / rockClusters / palms`：额外地面区域与石堆、棕榈点缀（可选）。
3. 改了 `titles.json` 后重新运行一次 `build_walk.py`（同参数，保持 `--gpx/--project`），它会把标题写进 `walk.json` 且**保留**你已写的 `site.json` 字段。仅改 `site.json` 不需要重建。
4. 确认 `npm run build` 通过（`npm install` 先执行）。

`references/example-site-qishutang.json` 与 `example-titles-qishutang.json` 是一份完整实例，可对照。

### 3. 浏览器实测（交付前必须做）

```bash
npm run dev   # http://127.0.0.1:5173
```

先跑技能自带的自动冒烟（项目目录内执行；它用项目里的 `puppeteer-core` + 本机 Chrome 无头 GPU，输出截图与 `smoke-report.json`，任何一项失败都会非零退出）：

```bash
node "$SK/scripts/smoke_test.mjs" --url http://127.0.0.1:5173 --out /tmp/hiking3d-smoke
```

它会检查：占位文案是否已替换、步速面板是否免滚动、最长停留特写是否坐下、四个视角、明信片是否在视口内且高于 dock 且单窗口、视频悬停/离开/灯箱（有视频时）、390×844 布局、控制台零错误。再用 Read 查看 `/tmp/hiking3d-smoke/*.jpg`（桌面总览 / 步速 / 特写 / 山顶 / 溪谷 / 跟随 / 明信片 / 手机）判断画面质量，并人工补查：

- 控制台**零报错**；加载遮罩消失；标题/统计/画廊文案来自 `site.json`，不是占位符。
- 总览（1440×900、1024×768、390×844 三种视口）：沙盘完整落在悬浮控件之间，底部不被 dock/画廊遮住过多；总览机位会随宽高比与地形高度自动拉远。
- 回放：点播放后第一张明信片由细线牵出，只存在一个明信片窗口；长停留时角色坐下，停留在拍摄时刻会举相机。
- 光点：未到访低亮；悬停或进入 ±90 秒窗口有呼吸光晕；点击弹出明信片，卡片始终在视口内且不被底栏遮挡。
- 视角：跟随/山顶/溪谷都能看到角色或地标，不被树冠/屋顶挡住（模板已内置“视线走廊清树”和近景林窗）。
- 步速分段：四档颜色与统计正确；右侧面板无需滚动即可看到 4 档 + 5 段停留（1440×900）；点击停留能飞到特写。
- 视频（若素材含视频）：悬停静音循环、离开暂停、点击打开带 controls 的灯箱；没有视频时如实告诉用户“目录内没有视频”，不要假称有。
- 顺手写一份项目 `README.md`：运行方式、数据来源、每张媒体的定位方式（GPS/时间/顺序）、素材里是否有视频、哪些地标是示意重建。

### 4. 交付

给出项目路径、启动方式、已验证项与限制。若用户要发微信，建议 `npm run build` 后用静态托管或导出视频；不要未经确认就把含他人正脸的照片上传到公开仓库。

## 可选：导出 MP4 成片

用户要“打包成视频 / 发微信”时，按 `references/video-export.md` 操作：无头 Chrome（ANGLE Metal）CDP 逐帧录屏 → ffmpeg 合成 1080p 母版 + 720p 轻量版 → 纯合成的原创环境配乐。`references/example-film/` 是漆树堂成片的完整脚本（导演分镜、配乐、打包），按新路线改分镜与文案即可。

## 设计底线（为什么这样做）

- **真实与诚实**：地形来自真实 DEM，路线与汇流来自 GPX；没 GPS 的照片按拍摄时间定位（长停留间隙内保持在原地，不要线性插值到下一个点），两者都没有才按顺序均匀放置，并在 UI/README 标注。不得编造 GPS、海拔或视频文件。
- **一眼读懂地图**：山（垂直夸张 + 侧光）、水（蓝色流动溪流）、步道（浅奶油色描边 + 琥珀主线 / 四色步速线）、当季植被（季节色板 + 秋/春点缀树）必须同时可辨；树冠与道路之间要留廊道，别把路线和地标埋掉。
- **数据与表现分离**：文案、地标、配色进 `site.json`，不要改死模板源码；只有需要新地标类型/新交互时才动 `src/`，并保证 `npm run build` 与三种视口回归通过。
- **轻量控件**：3D 地形占满主场景，控件是玻璃拟态浮层；明信片以影像为主只留标题+时间；画廊在底部可折叠横向滚动；同一时刻只有一个明信片窗口。
- **先验证再报完成**：截图/断言看得到的才算完成，控制台报错、面板溢出、卡片出界、角色被挡都必须先修。

## 资源索引（按需读取）

| 文件 | 何时读 |
| --- | --- |
| `references/prompt-template.md` | 用户想要可复用的提示词模板；或需要按“接活提示词 / 读图命名提示词 / 分镜文案提示词”执行 |
| `references/adaptation-guide.md` | 写 `site.json`、判断地标/穿搭/季节、处理无 GPS 媒体、排查常见问题 |
| `references/design-spec.md` | 调整视觉、材质、角色动作、交互与性能预算时 |
| `references/video-export.md` | 需要导出 MP4 / 微信分享视频 |
| `references/example-film/` | 录屏分镜脚本、合成配乐与打包脚本实例 |
| `references/example-site-qishutang.json`、`example-titles-qishutang.json` | 完整站点配置与标题实例 |
| `assets/trail-3d-template/` | 数据驱动的 Three.js 应用模板（由 bootstrap 自动复制，不要手动逐文件复制） |
| `scripts/collect_media.py` | 按日期范围从本机挂载的照片库与视频库收集素材到暂存目录，跳过 Live Photo `.MOV` 与 `.LRF` |
| `scripts/bootstrap_project.py` | 一键引导；`fetch_dem.py`、`convert_media.py`、`build_walk.py` 可单独调用 |
| `scripts/smoke_test.mjs` | 交付前自动冒烟 + 截图；改动模板或 `site.json` 后都应重跑 |
| `docs/case-study-wushan-longji.md` | 完整实例教程：从 GPX 到内容层、江面改造与微信成片的全过程 |
| `examples/wushan-film/` | 三峡龙脊成片的录屏/配乐/打包脚本（按新路线改分镜文案即可复用） |
