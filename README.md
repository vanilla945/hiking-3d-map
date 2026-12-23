# hiking-3d-map — 徒步轨迹 → 3D 交互旅行地图（Claude 技能）

把一次徒步的 **GPX 轨迹 + 照片/视频** 做成可交互的 3D 旅行地图：真实 DEM 地形沙盘、浅色描边路线与回放、记忆光点与明信片、3D 像素小人、步速分段统计、底部折叠画廊，并可选导出微信分享用的 MP4 成片。

这个仓库只放三样东西：

1. **技能本体**（[`SKILL.md`](SKILL.md) + `scripts/` + `assets/trail-3d-template/` + `references/`）
2. **提示词模板**（[`references/prompt-template.md`](references/prompt-template.md)）
3. **实例制作教程**（[`docs/case-study-wushan-longji.md`](docs/case-study-wushan-longji.md)：以“三峡龙脊 · 红叶行”为例，从一条 GPX 讲到交片）

> 仓库里**不包含**任何一次具体徒步的实例产物：没有照片、视频、GPX、生成的数据、构建出的网页或成片 MP4。`references/example-*.json` 只是纯文本的配置示例。

![三峡龙脊 · 红叶行 微信成片截图（43 秒：崖下长江与“大江行船”明信片）](docs/images/wushan-film-43s.jpg)

*成片截图：三峡龙脊 · 红叶行（720p 微信成片第 43 秒）——真实地形沙盘、浅色描边路线、崖下 175 m 库区江面与两艘缓行小船、“大江行船”视频明信片、步速时间轴与底部横向画廊同框。*

## 能做成什么样

- **真实地形**：AWS Terrain Tiles（Terrarium）真实高程，垂直夸张 + 侧光；边缘收分成沙盘块体，岩层裙边 + 胡桃木底座 + 黄铜包边；可选大江/水库水面（河床雕刻、岸滩碎石、缓行小船、江面标签）。
- **一眼可辨**：山、水（溪流 + 可选江面）、浅奶油色描边的步道、当季植被（autumn / spring / summer / winter 色板）；地表区分林地、草甸、石灰岩、溪谷砾石、步道五类材质。
- **影像地图**：照片/视频按 EXIF GPS 或拍摄时间落到路线上（都没有才按顺序）；暖金色记忆光点未抵达低亮、接近/悬停呼吸、点亮后用细线把光运到明信片；明信片以影像为主只显示标题 + 拍摄时间，靠边自动避让、单窗口；视频悬停静音循环、离开暂停、点击看全长视频。
- **3D 像素角色**：按穿搭照取色，会眨眼、摆臂走、经过拍摄点举相机、长停留坐下休息。
- **步速分段**：按速度分停留 / 慢走 / 步行 / 快走四档着色，统计累计时间，突出最长 5 段停留并可点击飞到特写。
- **导出成片**：无头 Chrome 逐帧录屏 + ffmpeg + 纯合成的原创环境配乐，可出 1080p 母版与 720p 微信轻量版。

## 目录结构

```
hiking-3d-map/
├─ SKILL.md                       技能入口：触发条件、输入约定、标准流程、设计底线
├─ references/
│  ├─ prompt-template.md          可直接复制的提示词（完整版 / 极简版 / 视频追加 / 内部读图与分镜）
│  ├─ adaptation-guide.md         写 site.json、地标/穿搭/季节、无 GPS 媒体、排错
│  ├─ design-spec.md              视觉、材质、角色动作、交互与性能预算
│  ├─ video-export.md             录屏导出 MP4 的完整做法
│  ├─ example-film/               漆树堂成片的录屏/配乐/打包脚本
│  └─ example-site-*.json         纯文本配置示例
├─ scripts/
│  ├─ collect_media.py            按日期范围从挂载的照片库/视频库收集素材
│  ├─ bootstrap_project.py        一键引导：复制模板 → 转换媒体 → 下载 DEM → 生成数据 → npm install
│  ├─ fetch_dem.py                AWS Terrarium DEM 下载与采样
│  ├─ convert_media.py            HEIC/JPG 转正缩放、视频转 720p H.264、缩略图
│  ├─ build_walk.py               GPX 解析、EXIF/视频时间、溪流汇流、步速分段、停留、媒体定位
│  ├─ exif_reader.swift           macOS ImageIO 读 EXIF（SMB 挂载卷上比 mdls 可靠）
│  └─ smoke_test.mjs              无头 Chrome 12 项自动验收 + 截图
├─ assets/trail-3d-template/      数据驱动的 Three.js 应用模板（Vite，数据全在 data/*.json）
├─ examples/wushan-film/          三峡龙脊微信成片的录屏/配乐/打包脚本（案例参考，不含素材）
└─ docs/case-study-wushan-longji.md   实例制作全过程
```

## 安装与使用

把仓库放到 Claude Code 的技能目录（目录名保持 `hiking-3d-map`）：

```bash
git clone https://github.com/vanilla945/hiking-3d-map.git ~/.claude/skills/hiking-3d-map
```

然后直接对 Claude 说（例如）：

```text
用 /path/to/track.gpx 和 2026-11-27 的照片/视频（照片在 /Volumes/iphone18，视频在 /Volumes/photo/DJIMimo），
按 hiking-3d-map 技能做一套 3D 交互徒步地图（回放、明信片、像素小人、步速分段都要），并实测通过。
```

技能要求本机具备：Python 3、Node 18+ 与 npm、ffmpeg、Google Chrome（自动冒烟与录屏用）；首次运行会在 `~/.cache/hiking3d-venv` 建虚拟环境安装 `pillow numpy pyyaml`。DEM 下载需要能访问 AWS Terrain Tiles。

没有挂载照片库时，把素材放在任意目录，把 `--media` 传给 `bootstrap_project.py` 即可；`collect_media.py` 的 `--photos-root` / `--videos-root` 可覆盖默认挂载点。

## 制作流程（五步）

1. **收集素材**：`collect_media.py --from YYYY-MM-DD --to YYYY-MM-DD`（自动跳过 Live Photo 伴生 `.MOV` 与 DJI `.LRF` 代理）。
2. **一键引导**：`bootstrap_project.py --gpx ... --media ... --out ...` 生成地形、路线、步速、媒体定位与 `data/site.json` 骨架。
3. **读图写内容层**：逐张看缩略图，写 `data/titles.json` 的标题与 `_stopLabels`，写 `data/site.json` 的标题文案、地标、角色配色、季节；需要大江水面时加 `river` / `overview`。
4. **浏览器实测**：`npm run dev` 后跑 `smoke_test.mjs`，再逐张看截图；不通过就修到通过。
5. **交付 / 成片**：给项目路径与说明；要发微信时按 `video-export.md` 录屏 + 合成配乐。

完整实例见 [`docs/case-study-wushan-longji.md`](docs/case-study-wushan-longji.md)。

## 设计底线

- **真实与诚实**：地形来自真实 DEM，路线与汇流来自 GPX；没 GPS 的照片按拍摄时间定位，长停留原地不动；不得编造 GPS、海拔或视频。
- **数据与表现分离**：文案、地标、配色进 `data/site.json`，不改死模板源码。
- **先验证再报完成**：截图与断言看得到的才算完成。
- 未经确认不要把含他人正脸的照片上传到公开仓库。

## 致谢与来源

- 提示词模版引用来源：**芋圆十三姨**。
- 地形瓦片：AWS Terrain Tiles（Terrarium，公开数据）；底图样式与全部前端代码为本项目原创。
