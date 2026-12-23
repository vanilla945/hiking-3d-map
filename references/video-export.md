# 导出 MP4 成片（微信分享用）

成片不是“另外做一套动画”，而是**驱动已经验证过的 3D 页面真实运行并逐帧录屏**：无头 Chrome 走 GPU（ANGLE Metal，本机 Apple M5 Pro 实测 1080p 60fps），CDP `Page.startScreencast` 抓 JPEG 帧与时间戳，ffmpeg 按 CFR 30fps 合成，再混入纯合成的原创环境配乐。全程约 3–4 分钟。

## 前置条件

- 页面开发服务器正在运行（默认 `http://127.0.0.1:5173`）。
- macOS 装有 Google Chrome（`/Applications/Google Chrome.app`）、`ffmpeg`、Node 18+、Python 3 + numpy。
- 项目已 `npm install`（模板的 devDependencies 已包含 `puppeteer-core`，用于驱动 Chrome）。

## 复用实例脚本

`references/example-film/` 是漆树堂成片的可运行脚本：

| 文件 | 作用 | 换路线时要改什么 |
| --- | --- | --- |
| `film.mjs` | 注入片头/章节/片尾浮层；按分镜驱动页面；CDP 录屏；写 `/tmp/qs_frames/list.txt` | 章节文案、等待的媒体 id（`waitCard('p4')` 等）、地标类型、总时长相关时间点 |
| `make_ambient.py` | 纯合成 68.8 秒环境配乐（Am9–Fmaj7–Cmaj9–G6 慢和弦 + 风声 + 五声音阶钟音） | 修改 `DUR` 与和弦/钟音时间点；保持原创、无版权素材 |
| `build_film.sh` | 依次：录屏 → 配乐 → 1080p H.264 母版 → 720p 微信轻量版 | 输出文件名、滤镜参数 |

复制到新项目后执行：

```bash
mkdir -p <project>/scripts/record
cp "$SK/references/example-film/"* <project>/scripts/record/
chmod +x <project>/scripts/record/build_film.sh
# 先运行 npm run dev，再：
bash <project>/scripts/record/build_film.sh
```

> `film.mjs` 里 `CHROME` 路径、`URL`（可用 `FILM_URL` 覆盖，默认 5173）按实际环境改；如果新路线不是 11 张照片而是 N 张，把 `waitCard('p4')`/`waitCard('p8')`/`waitCard('p10')`/`waitCard('p11')` 换成新顺序里的对应媒体 id（先跑 `data/walk.json` 看 `media[].id` 与 `title`）。

## 分镜模板（约 60–75 秒）

| 时间/触发 | 画面 | 页面动作（在 `film.mjs` 中） |
| --- | --- | --- |
| 0.0–5.0 s | 开场：沙盘从略旋转/拉近缓缓落到总览，中央大标题 + 副标题淡入再淡出 | 预先把相机绕 Y 旋转 +0.32 rad、放大 1.13 倍；`titleShow()` → `animCamTo(base, 6.4s)` → 4.35 s `titleHide()` |
| 5.0–12.5 s | 章节 01 启程：总览下 1× 回放，前 1–2 张明信片由细线牵出并依次替换 | `setTime(第一张照片前约 100 秒); togglePlay();` |
| 12.5–~23 s | 章节 02 林间：切跟随视角；第 3 张（观景台）与第 4 张（长停留时坐下/举相机 + 自拍明信片） | `setView('follow')`；`await waitCard('p4')` 后再等 1.3 s |
| ~23–34 s | 章节 03 山顶：跳到登顶前，切“山顶”视角；登顶前 2–3 张 + 登顶照片依次弹出（旗帜/红柱/石碑特写） | `setTime(p8前约 60s); setView('summit'); togglePlay()`；`waitCard('p8')` 后多停 2.5 s |
| ~34–44 s | 章节 04 溪谷：栈台/牛群/岩石；连续两张明信片；最后切回总览接最后一张 | `setTime(p9前约 40s); setView('valley')` → `waitCard('p10')` → `setTime(最后一张前约 15s); setView('overview')` → `waitCard('p' + N)` |
| ~44–52 s | 章节 05 步速分段：打开步速模式，镜头缓慢推近，四色路线 + 徽标 + 面板；点击最长停留飞到坐姿特写 | `setPaceMode(true)`；`window.__film.camToBaseRot(0.80, -0.10, 7s)`；**先 `cancelCam()`** 再 `document.querySelector('.stop-item').click()` |
| ~52–58 s | 章节 06 山行瞬间：跟随行走 2–3 s，再跳到无照片的长停留看坐下 | `setTime(一处行走中段); 点“跟随”; 播放 ~2.7s` → `setTime(长停留); 重点“跟随”`；等 3.4 s |
| ~58–68 s | 片尾：切回总览，结束标题卡（标题 + 里程/用时/爬升/最高 + 日期地点），淡出到黑 | `点“总览”` → 1.45 s `endShow()` → 4 s `endHide()+blackShow()` → 1.8 s 结束 |

**章节文案**由脚本写入 `#filmOverlay`（不修改应用本身 UI），开场/片尾会临时把画廊标题改成“N 张记忆 · 日期”并把 `.g-hint` 隐藏（`body.filming`）。这些只是录制期装饰。

## 录屏实现要点

- **启动**：`puppeteer.launch({ headless: true, args: ['--window-size=1920,1080','--hide-scrollbars','--mute-audio','--ignore-gpu-blocklist','--enable-gpu','--use-angle=metal','--force-device-scale-factor=1'] })`，viewport 1920×1080 DPR 1。
- **抓帧**：`Page.startScreencast({format:'jpeg', quality:90, maxWidth:1920, maxHeight:1080, everyNthFrame:1})`；每帧同步写盘并 `Page.screencastFrameAck`。先空录 350 ms 让首帧稳定，记下 `recStart = Date.now()/1000`，只保留 `metadata.timestamp >= recStart - 0.04` 的帧。
- **时间轴**：不要假设画面节奏完全跟 wall clock 一致——页面 `dt` 被钳制在 0.05 s，低帧率时回放会慢半拍。所以所有照片节点用 `page.waitForFunction` 等待 `S.activeId === id && #postcard.show`；只有片头/片尾固定时长用绝对时间。
- **合成**：写 `list.txt`（`file '...jpg'` + `duration Δt`，最后一帧 0.6 s），然后：
  ```bash
  ffmpeg -f concat -safe 0 -i /tmp/qs_frames/list.txt -fps_mode cfr -r 30 \
    -c:v libx264 -preset medium -crf 18 -pix_fmt yuv420p -movflags +faststart /tmp/qs_video_only.mp4
  ```
- **配乐**：`python3 make_ambient.py /tmp/qs_ambient.wav`；混流时加 `highpass=f=50, lowshelf=g=-2.5:f=120, volume=0.86` 让手机小喇叭更清晰；AAC 192k 44.1kHz。
- **输出两版**：1080p 母版（CRF 18，约 65 MB / 70 s）与 720p 微信轻量版（CRF 24 + maxrate 3.2 Mbps，约 11 MB）。微信里轻量版可直接当视频发；母版建议按“文件”发送保留画质。
- **验证**：`ffmpeg -v error -i out.mp4 -f null -` 完整解码无错；用 `ffmpeg -i out.mp4 -ss T -frames:v 1`（`-ss` 放 `-i` 后面更准）抽 2.6 / 9 / 14 / 22 / 32 / 39 / 47 / 51 / 55 / 60 / 64 s 等关键帧逐张检查；确认片头、每张明信片、坐下、步速特写、片尾与淡出都在。

## 录制期常见问题

- **相机被两个动画同时改**：`jumpToStop()` / `setView()` 会启动应用内 `flyCamera`；如果录屏脚本自己的 `animCamTo` 还在跑就会打架。触发前调用 `window.__film.cancelCam()`（示例脚本已踩过这个坑）。
- **p4 特写只看到总览**：同上，或忘了 `waitCard` 后多等 1.3 s。
- **跟随时大树/屋顶挡住角色**：确认模板的 `setTreeCorridor` 生效且角色跟随镜头用 `back 0.96 / up 0.80`；村庄建筑距步道 ≥0.12。
- **录屏开头看似卡了几秒**：用 `ffmpeg -ss` 放 `-i` 后面重新抽帧判断，不要以前置 `-ss` 的截图为准（concat/CFR 下前置 seek 可能不准）。
- **音乐**：只可用脚本合成或用户提供的素材；不要下载版权音乐。配乐保持低音量铺底（RMS 约 −19 dBFS），不要盖过“视频是无声浏览”的预期。
