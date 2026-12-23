# 实例教程：制作“三峡龙脊 · 红叶行”3D 徒步旅行地图

这份文档记录用 `hiking-3d-map` 技能把 **一条 GPX + 一天的实拍素材** 做成可交互 3D 地图并导出微信成片的完整过程。文中的素材、坐标与成片不在本仓库里，你按同样步骤换成自己的 GPX 和素材即可复现。

## 0. 概览

| 项 | 内容 |
| --- | --- |
| 轨迹 | 重庆巫山“三峡龙脊”单程穿越，GPX 1838 个轨迹点，10:17–15:22（UTC+8） |
| 路线统计 | 10.15 km · 5 小时 06 分 · 爬升 +1249 m / 下降 −1650 m · 海拔 258–1235 m |
| 素材 | 当天挂载目录共 82 个文件 → 精选 17 张照片 + 5 段视频（4 段 DJI + 1 段手机云海） |
| 地形 | AWS Terrarium z13 共 6 块瓦片，采样网格 72×56，海拔 58–1159 m，垂直夸张 2.25 倍 |
| 季节 | 深秋红叶（`autumn`，红叶点缀比例 0.24） |
| 交付 | 本地交互网页（Vite 构建）+ 720p 微信成片 65.8 秒 / 约 10 MB |

触发提示词可以很短（技能会补全流程）：

```text
用 /path/to/2026-11-27 10 16 47.gpx，时间 2026-11-27，按 hiking-3d-map 技能做 3D 交互徒步地图。
```

更细的要求可套用 [`references/prompt-template.md`](../references/prompt-template.md) 的完整版主提示词。本次只额外要求了“只导出微信成片（720p），不导出 1080p 母版”。

## 1. 收集素材

```bash
python3 "$SK/scripts/collect_media.py" --from 2026-11-27 --to 2026-11-27 --dest /tmp/wushan-all
```

- 照片来自照片库 `2026/11/`（当天 72 个照片文件），视频来自视频库 `20261127巫山/`（6 段 DJI）以及同目录的手机 MOV。
- `collect_media.py` 自动跳过 Live Photo 伴生 `.MOV` 与 DJI `.LRF` 代理；暂存目录用符号链接，并写出 `media_sources.json` 清单。
- 项目里另存 `data/media_sources_all_day.json` 记录当天全部 82 个来源，便于回溯“精选了哪些、舍弃了哪些”。

**两个坑与处理：**

1. **SMB 挂载卷上 `mdls` 读不到 GPS/日期**（返回空或 1970）。改用 macOS ImageIO（[`scripts/exif_reader.swift`](../scripts/exif_reader.swift) 编译到 `~/.cache/hiking3d-bin/exif_reader`）读原始 EXIF；视频优先用 `ffprobe` 的 `creation_time`。
2. **竖拍 JPG 带 `orientation=6`**：文件实际存成 1920×1080 横置，`sips` 处理不转正。`convert_media.py` 对非 HEIC 图片改用 Pillow `ImageOps.exif_transpose` 转正并缩到 1600 px，HEIC 仍走 `sips`，输出 640 px 缩略图。
3. 有 1 张 JPG（`IMG_20261127_142416.JPG`）没有 EXIF，用文件名里的时间 `14:24:16` 回退。

## 2. 一键引导

```bash
python3 "$SK/scripts/bootstrap_project.py" \
  --gpx "/path/to/2026-11-27 10 16 47.gpx" --media /tmp/wushan-all \
  --out /path/to/wushan-longji-3d --skip-install
cd /path/to/wushan-longji-3d && npm install
```

脚本依次完成：复制 `assets/trail-3d-template/` → 转换媒体到 `public/media/` → `fetch_dem.py` 下载并采样 DEM → `build_walk.py` 解析 GPX、D8 汇流提取 14 条溪流、按 0.5 / 2.0 / 3.5 km/h 阈值分四档步速、合并停留、按 GPS/时间匹配媒体 → 写出 `data/walk.json`、`data/site.json`、`data/titles.json`、`data/media_manifest.json`。

生成后先定精选范围：

- 围绕徒步时段（10:17–15:22）挑选云海、红叶、峰林、亭子、栈道、“三峡龙脊”石牌与江畔塔影；
- 避开人物正脸，删去重复构图；
- 删去行程结束后 16:58 的《暮色群峰》——它没有 GPS，按时间匹配时会被落到起点附近，排在 p1 造成错位；
- 4 段 DJI 视频从 50–140 MB 压到 720p H.264（4–13 MB/段），保留完整时长；手机云海 MOV 转成 mp4。

## 3. 读图，写内容层

**逐张看缩略图**（视频抽 1–2 帧），然后写两份 JSON。

### 3.1 `data/titles.json`

键是挂载原文件名（**扩展名大写**，与 `media_manifest.json` 的 `filename` 一致；若 manifest 的 `src` 指向挂载原路径，键就必须用原文件名，否则标题会退回“记忆 01”）。22 条标题 + `_stopLabels`：

| # | 标题 | 时间 | 类型 | 定位 | # | 标题 | 时间 | 类型 | 定位 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| p1 | 松间栈道 | 10:47 | 照片 | GPS | p12 | 飞檐亭影 | 12:38 | 照片 | GPS |
| p2 | 云下山城 | 10:52 | 照片 | GPS | p13 | 龙脊栈道 | 13:16 | DJI 视频 | 时间 |
| p3 | 云海流动 | 11:06 | 手机视频 | GPS | p14 | 行走龙脊 | 13:16 | DJI 视频 | 时间 |
| p4 | 云海初现 | 11:08 | 照片 | GPS | p15 | 红叶满山 | 13:18 | DJI 视频 | 时间 |
| p5 | 云中孤峰 | 11:11 | 照片 | GPS | p16 | 龙脊之巅 | 13:27 | 照片 | GPS |
| p6 | 金叶映崖 | 11:13 | 照片 | GPS | p17 | 三峡龙脊 | 13:28 | 照片 | GPS |
| p7 | 大江回湾 | 11:35 | 照片 | GPS | p18 | 大江行船 | 14:16 | DJI 视频 | 时间 |
| p8 | 云端红叶 | 12:01 | 照片 | GPS | p19 | 红叶与杖 | 14:24 | 照片 | 文件名时间 |
| p9 | 峡江云影 | 12:06 | 照片 | GPS | p20 | 江畔塔影 | 14:43 | 照片 | GPS |
| p10 | 红叶映脊 | 12:16 | 照片 | GPS | p21 | 江城红叶 | 14:49 | 照片 | GPS |
| p11 | 龙脊全貌 | 12:36 | 照片 | GPS | p22 | 下山石阶 | 15:13 | 照片 | GPS |

`_stopLabels` 给最长 5 段停留起名（按时间顺序对应）：

```json
"_stopLabels": ["山脊午餐", "云海小憩", "下山歇脚", "龙脊观景", "午餐续歇"]
```

对应停留：山脊午餐 7.7 分（12:47–12:55，5.07 km，930 m）、云海小憩 6.0 分、下山歇脚 5.0 分、龙脊观景 4.1 分、午餐续歇 3.2 分。步速统计：停留 1h10m / 22.9%、慢走 1h26m / 28.2%、步行 1h38m / 32.1%、快走 0h51m / 16.8%。

改完 `titles.json` 要**重跑一次 `build_walk.py`**，它会把标题写进 `walk.json`，同时保留已写的 `site.json` 字段。

### 3.2 `data/site.json`

只写数据，不改模板源码。本次关键配置：

```json
{
  "title": "三峡龙脊 · 红叶行",
  "kicker": "TRAIL DIARY · 2026 AUTUMN",
  "place": "重庆巫山",
  "subtitle": "重庆巫山 · 2026.11.27 · 龙脊穿越 10.15 km",
  "gateText": "三峡龙脊",
  "startLabel": "三峡龙脊 · 起点",
  "season": "autumn",
  "accentRatio": 0.24
}
```

- **地标**（依据照片示意重建，3–6 个足够）：山顶 `summit`（p7，石碑“三峡龙脊”，无立柱无旗，标签“三峡龙脊 · 1235 m”）、观景台 `vista`（p4，云海观景台）、栈台 `bench`（p21，江畔歇脚台，作为“溪谷”视角目标）、石峰 `limestone`（p9，龙脊石峰）。
- **角色配色**：按当天素材里的裤装自拍取色——米白工装裤 `#e3d6bd`、深蓝外套 `#2c3e50`、橙色背包 `#d95a35`、深色鞋 `#26272c`。
- **长江江面**（见下一节原因）：

```json
"river": {
  "level": 175, "maskZMin": 0.0, "bankBlend": 26,
  "label": "长江", "labelX": 2.82, "labelZ": 1.1, "labelH": 0.2,
  "boats": [
    { "x": 2.65, "z": 1.08, "dirX": 0.97, "dirZ": 0.18, "span": 0.34, "speed": 0.014, "hull": "#2f5866", "cabin": "#e4dccb" },
    { "x": 1.75, "z": 1.0,  "dirX": 0.96, "dirZ": 0.2,  "span": 0.26, "speed": 0.010, "hull": "#8c3a2c", "cabin": "#efe6d3" }
  ]
},
"overview": { "pos": [-8.509, 7.703, -5.553], "target": [0.0, 0.493, 0.18] }
```

## 4. 实测、反馈与修改

```bash
npm run dev    # http://127.0.0.1:5173
node "$SK/scripts/smoke_test.mjs" --url http://127.0.0.1:5173 --out /tmp/hiking3d-smoke
```

自动冒烟 12 项全部通过（占位文案、步速面板免滚动、最长停留特写坐下、四视角、明信片在视口内且高于 dock 且单窗口、视频悬停/离开/灯箱、390×844 手机布局、控制台零报错），再逐张查看截图。

**人工复查发现的问题**：转到南侧视角时，悬崖下只有 DEM 低洼地，看不到长江。

**处理：给模板加“大江/水库水面”能力**（数据在 `site.json → river`，所有站点通用）：

- 世界坐标：`worldY` 在水面下按 175 m 库区水位把地形压成河床；`maskZMin` 只保留南侧江段；
- 水面：`buildRiver` 生成独立江面网格（法线朝上、纹理流动），岸线 `bankBlend` 过渡为砾石滩；水域内不种树、不摆石；
- 点缀：两艘缓行小船带尾迹、江面标签“长江”；
- 取景：默认总览改用偏西机位（`site.overview`），让龙脊与崖下长江同框。

同一次制作还沉淀了这些模板改进：`_stopLabels` 自定义停留名、视频创建时间优先于文件名、GPS 缺失照片的定位、公开仓库说明等。

## 5. 导出微信成片

分镜脚本、配乐与打包脚本见 [`examples/wushan-film/`](../examples/wushan-film/)（在项目根目录执行），成片画面可先看仓库 README 顶部的截图（第 43 秒：崖下长江与“大江行船”明信片）：

```bash
bash scripts/record/build_wx_film.sh   # 录屏 → 计算时长 → 合成配乐 → ffmpeg 一次成片
```

| 章节 | 画面 |
| --- | --- |
| 开场 | 总览偏西机位，大标题“三峡龙脊 · 红叶行 / 重庆巫山 · 2026.11.27 · 10.15 km 龙脊穿越” |
| 01 启程 | p1 松间栈道、p2 云下山城、p3 云海流动（悬停播放）、p4 云海初现 |
| 02 云海 | 跟随视角 + p5 云中孤峰、p6 金叶映崖 |
| 03 龙脊之巅 | 山顶视角 + p7 大江回湾 |
| 04 龙脊与飞檐 | 总览 p11 龙脊全貌、p12 飞檐亭影；跟随视角 p13–p15 视频卡逐个悬停、p16 龙脊之巅 |
| 05 崖下长江 | 南侧自定义机位俯看江面 + p18 大江行船（悬停）、p19 红叶与杖、p21 江城红叶 |
| 06 步速分段 | 步速总览 + 右侧面板 + 点击“山脊午餐”飞到停留特写（角色坐下） |
| 片尾 | 总览 + 标题卡“10.15 km · 5h06m · +1249 m · 1235 m” |

成片规格：**1280×720 / 30fps / H.264 + AAC 44.1 kHz 立体声 / 65.8 秒 / 约 10 MB**。做法要点：

- 无头 Chrome（ANGLE Metal，实测 60 fps）用 CDP `Page.startScreencast` 逐帧录制，3937 帧，按每帧时间戳写 concat 列表，`fps=30` 定帧率；
- 用事件驱动等待画面状态（`window.__app.S.activeId === id && #postcard.show`）而不是固定 `sleep`；点击 `.stop-item` 前先 `window.__film.cancelCam()` 避免相机冲突；
- 配乐 `make_ambient.py` 纯合成（无版权素材），时长为录屏 span + 0.7 秒；
- 一次 ffmpeg 完成缩放、混音、编码、`+faststart`；
- 验收：`ffprobe` 看规格、`ffmpeg -v error -i out.mp4 -f null -` 全片解码无错、抽 20 帧拼联系表逐段看画面。

## 6. 排错清单

| 现象 | 原因与处理 |
| --- | --- |
| 标题全是“记忆 01” | `titles.json` 的键与 manifest 的原始文件名（含大写扩展名）不一致；按原文件名重写后重跑 `build_walk.py` |
| 照片没有 GPS/日期 | SMB 卷上 `mdls` 不可用，用 ImageIO `exif_reader`；视频用 `ffprobe creation_time`；再看文件名时间 |
| 竖拍照片被横置 | 非 HEIC 用 Pillow `exif_transpose`，不要只靠 `sips` |
| 行程结束后的照片跑到起点 | 无 GPS 按时间匹配到行程外时间段；从精选里删掉 |
| 视频创建时间丢失 | 转码后的 mp4 没有 `creation_time`；manifest 的 `src` 指向挂载原文件让 `ffprobe` 读原始时间 |
| 录屏抽帧对不上时间 | 把 ffmpeg 的 `-ss` 放到 `-i` 之后 |
| 步速特写镜头乱跳 | 自动相机还在运行；先 `cancelCam()` 再触发点击 |
| DEM 下载失败 | 检查代理/网络能否访问 AWS Terrain Tiles（S3） |
