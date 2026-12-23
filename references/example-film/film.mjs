/**
 * Director / recorder: drives the live 3D page in headless Chrome (GPU via ANGLE Metal)
 * and captures the screen with CDP Page.startScreencast as JPEG frames + timestamps.
 * State-aware waits keep the cut locked to the journey (even if a frame is slow).
 *
 * Usage: node scripts/record/film.mjs   (dev server must run on :5173)
 * Frames land in /tmp/qs_frames (list.txt for ffmpeg concat).
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const URL = process.env.FILM_URL || 'http://127.0.0.1:5173';
const FRAMES = '/tmp/qs_frames';
const W = 1920, H = 1080;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    `--window-size=${W},${H}`, '--hide-scrollbars', '--mute-audio', '--ignore-gpu-blocklist',
    '--enable-gpu', '--use-angle=metal', '--force-device-scale-factor=1', '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows',
  ],
  defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('pageerror', (e) => console.error('[pageerror]', String(e)));
page.on('console', (m) => { if (m.type() === 'error') console.error('[console.error]', m.text()); });

await page.goto(URL, { waitUntil: 'load' });
await page.waitForFunction(() => window.__app && document.getElementById('loader').classList.contains('done'), { timeout: 30000 });
await sleep(800);

// ---------- page-side film kit (overlay + camera helpers) ----------
await page.evaluate(() => {
  const a = window.__app;
  if (a.S.playing) a.togglePlay();
  a.closePostcard(); a.setPaceMode(false);
  document.documentElement.style.setProperty('--gallery-h', document.getElementById('gallery').offsetHeight + 'px');

  const st = document.createElement('style');
  st.textContent = `
    #filmOverlay { position: fixed; inset: 0; z-index: 90; pointer-events: none; font-family: var(--sans); }
    #filmOverlay .film-open { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; opacity: 0; transition: opacity .9s ease; text-align: center; background: radial-gradient(ellipse at 50% 48%, rgba(5,9,13,.68) 0%, rgba(5,9,13,.30) 46%, rgba(5,9,13,0) 74%); }
    #filmOverlay .film-open.show { opacity: 1; }
    #filmOverlay .fo-kicker, #filmOverlay .fe-kicker { font-size: 13px; letter-spacing: .36em; color: var(--gold); font-weight: 650; text-indent: .36em; }
    #filmOverlay .film-open h1, #filmOverlay .film-end h1 { font-family: var(--serif); font-size: 86px; letter-spacing: .16em; text-indent: .16em; margin: 0; color: #fbf3e2; text-shadow: 0 8px 44px rgba(0,0,0,.8), 0 2px 6px rgba(0,0,0,.6); font-weight: 700; line-height: 1.1; }
    #filmOverlay .film-open p { font-size: 18px; letter-spacing: .3em; text-indent: .3em; color: rgba(247,239,223,.9); margin: 2px 0 0; text-shadow: 0 2px 14px rgba(0,0,0,.7); }
    #filmOverlay .film-chapter { position: absolute; left: 34px; top: 152px; display: flex; gap: 12px; align-items: flex-start; opacity: 0; transform: translateX(-12px); transition: opacity .55s ease, transform .55s ease; padding: 10px 22px 11px 14px; border-left: 2px solid var(--gold); background: linear-gradient(90deg, rgba(9,14,19,.68), rgba(9,14,19,.34) 72%, rgba(9,14,19,0)); border-radius: 0 10px 10px 0; }
    #filmOverlay .film-chapter.show { opacity: 1; transform: none; }
    #filmOverlay .fc-idx { font-size: 12px; letter-spacing: .2em; color: var(--gold); font-weight: 700; padding-top: 6px; white-space: nowrap; }
    #filmOverlay .fc-body b { display: block; font-family: var(--serif); font-size: 27px; letter-spacing: .1em; color: #fbf3e3; font-weight: 700; line-height: 1.25; text-shadow: 0 2px 12px rgba(0,0,0,.6); }
    #filmOverlay .fc-body em { display: block; font-style: normal; font-size: 13px; letter-spacing: .08em; color: rgba(247,239,223,.76); margin-top: 3px; }
    #filmOverlay .film-end { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 16px; opacity: 0; transition: opacity 1s ease; background: radial-gradient(ellipse at 50% 50%, rgba(5,9,13,.46) 0%, rgba(5,9,13,.86) 100%); text-align: center; }
    #filmOverlay .film-end.show { opacity: 1; }
    #filmOverlay .film-end h1 { font-size: 80px; }
    #filmOverlay .fe-stats { font-size: 17px; letter-spacing: .2em; text-indent: .2em; color: rgba(247,239,223,.92); margin: 6px 0 0; font-variant-numeric: tabular-nums; }
    #filmOverlay .fe-date { font-size: 13px; letter-spacing: .28em; text-indent: .28em; color: rgba(247,239,223,.62); margin: 0; }
    #filmOverlay .film-black { position: absolute; inset: 0; background: #05080b; opacity: 0; transition: opacity 1s ease; }
    #filmOverlay .film-black.show { opacity: 1; }
    body.filming .g-hint { display: none; }
  `;
  document.head.appendChild(st);

  const el = document.createElement('div'); el.id = 'filmOverlay';
  el.innerHTML = `
    <div class="film-open">
      <div class="fo-kicker">TRAIL DIARY · 2025 AUTUMN</div>
      <h1>漆树堂 · 秋日山行</h1>
      <p>重庆 · 2025.10.04 · 18.73 km 山野环线</p>
    </div>
    <div class="film-chapter"><span class="fc-idx"></span><div class="fc-body"><b class="fc-title"></b><em class="fc-sub"></em></div></div>
    <div class="film-end">
      <div class="fe-kicker">TRAIL DIARY · 2025 AUTUMN</div>
      <h1>漆树堂 · 秋日山行</h1>
      <p class="fe-stats">18.73 km &nbsp;·&nbsp; 9h04m &nbsp;·&nbsp; +2302 m &nbsp;·&nbsp; 2087 m</p>
      <p class="fe-date">2025.10.04 &nbsp;·&nbsp; 重庆</p>
    </div>
    <div class="film-black"></div>`;
  document.body.appendChild(el);
  document.body.classList.add('filming');
  const gc = document.getElementById('galleryCount'); if (gc) gc.textContent = '11 张记忆 · 2025.10.04';

  const $ = (s) => el.querySelector(s);
  const ease = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
  const F = {
    el, raf: 0, base: null,
    open: $('.film-open'), chapterEl: $('.film-chapter'), end: $('.film-end'), black: $('.film-black'),
    cancelCam() { this.camAnim = false; if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; },
    prepOpening() {
      this.cancelCam();
      const a = window.__app;
      const t = a.controls.target.clone(), p = a.camera.position.clone();
      this.base = { p: p.clone(), t: t.clone() };
      const off = p.clone().sub(t).applyAxisAngle(new a.THREE.Vector3(0, 1, 0), 0.32).multiplyScalar(1.13);
      a.camera.position.copy(t.clone().add(off)); a.controls.target.copy(t); a.controls.update();
    },
    animCamTo(p1, t1, dur) {
      this.cancelCam();
      const a = window.__app; const p0 = a.camera.position.clone(), t0 = a.controls.target.clone(); const start = performance.now();
      this.camAnim = true;
      const step = () => {
        if (!this.camAnim) return;
        const k = Math.min(1, (performance.now() - start) / (dur * 1000)); const e = ease(k);
        a.camera.position.lerpVectors(p0, p1, e); a.controls.target.lerpVectors(t0, t1, e);
        if (k < 1) this.raf = requestAnimationFrame(step); else { this.camAnim = false; this.raf = 0; }
      };
      this.raf = requestAnimationFrame(step);
    },
    camToBaseRot(scale, angle, dur) {
      const a = window.__app; const t = this.base.t.clone(); const p = this.base.p.clone();
      const off = p.clone().sub(t).multiplyScalar(scale).applyAxisAngle(new a.THREE.Vector3(0, 1, 0), angle);
      this.animCamTo(t.clone().add(off), t.clone(), dur);
    },
    titleShow() { this.open.classList.add('show'); },
    titleHide() { this.open.classList.remove('show'); },
    chapter(idx, title, sub) {
      $('.fc-idx').textContent = idx; $('.fc-title').textContent = title; $('.fc-sub').textContent = sub; this.chapterEl.classList.add('show');
    },
    chapterHide() { this.chapterEl.classList.remove('show'); },
    endShow() { this.end.classList.add('show'); },
    endHide() { this.end.classList.remove('show'); },
    blackShow() { this.black.classList.add('show'); },
  };
  F.prepOpening();
  window.__film = F;
});

// ---------- screencast capture ----------
const client = await page.createCDPSession();
const frames = []; let capturing = true;
client.on('Page.screencastFrame', (ev) => {
  if (!capturing) return;
  try {
    const file = path.join(FRAMES, `f_${String(frames.length).padStart(6, '0')}.jpg`);
    fs.writeFileSync(file, Buffer.from(ev.data, 'base64'));
    frames.push({ t: ev.metadata.timestamp, file });
  } catch (e) { console.error('frame write failed', e); }
  client.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => {});
});
await client.send('Page.enable');
await client.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await sleep(350);
const recStart = Date.now() / 1000;
const T0 = Date.now();
const at = async (sec) => { const ms = T0 + sec * 1000 - Date.now(); if (ms > 0) await sleep(ms); };
const ev = (fn, ...args) => page.evaluate(fn, ...args);
const mark = (name) => console.log(`[${((Date.now() - T0) / 1000).toFixed(1)}s] ${name} (frames=${frames.length})`);
async function waitCard(id, timeout = 20000) {
  try {
    await page.waitForFunction((mid) => {
      const a = window.__app; return a.S.activeId === mid && document.getElementById('postcard').classList.contains('show');
    }, { timeout, polling: 90 }, id);
    return true;
  } catch (e) { console.warn('!! waitCard timeout for', id); return false; }
}

// ---------- director's cut ----------
// Scene 1 — opening title over the diorama
await at(0.15);
await ev(() => { const f = window.__film; f.titleShow(); f.animCamTo(f.base.p, f.base.t, 6.4); });
mark('opening title');
await at(4.35); await ev(() => window.__film.titleHide());
await at(5.0);
await ev(() => window.__film.chapter('01', '启程', '从漆树堂牌枋出发，9 小时山野环线'));
mark('chapter 01');
await at(5.35);
await ev(() => { const a = window.__app; a.setTime(1050); if (!a.S.playing) a.togglePlay(); });
mark('playback 1x from first photo');

// Scene 2 — follow the hiker through the forest trail, p3 + p4 (rest + camera)
await at(12.45);
await ev(() => { const a = window.__app; a.setView('follow'); window.__film.chapterHide(); });
mark('switch to follow');
await at(13.05);
await ev(() => window.__film.chapter('02', '林间土径', '云下观景台 · 林下小憩 · 路边举相机'));
const gotP4 = await waitCard('p4', 22000);
mark('p4 rest card shown=' + gotP4);
await sleep(1350); // let the resting + camera pose and postcard land

// Scene 3 — summit: p6, p7, p8
await ev(() => { const a = window.__app; window.__film.cancelCam(); window.__film.chapterHide(); a.setTime(19685); a.setView('summit'); if (!a.S.playing) a.togglePlay(); });
mark('jump + summit view');
await sleep(560);
await ev(() => window.__film.chapter('03', '金色朝阳', '石阶尽头的国旗与 2087 m 山顶'));
const gotP8 = await waitCard('p8', 20000);
mark('p8 summit card shown=' + gotP8);
await sleep(2700);
await ev(() => { const a = window.__app; window.__film.chapterHide(); a.setTime(26900); a.setView('valley'); if (!a.S.playing) a.togglePlay(); });
mark('jump + valley view');

// Scene 4 — valley bench, cows, limestone
await sleep(580);
await ev(() => window.__film.chapter('04', '溪谷与松坡', '溪边木栈台 · 松坡牛群 · 石灰岩与松林'));
const gotP10 = await waitCard('p10', 16000);
mark('p10 cows card shown=' + gotP10);
await sleep(2200);
await ev(() => { const a = window.__app; window.__film.chapterHide(); a.setTime(29885); a.setView('overview'); if (!a.S.playing) a.togglePlay(); });
mark('jump + overview for p11');
const gotP11 = await waitCard('p11', 10000);
mark('p11 limestone card shown=' + gotP11);
await sleep(1750);
await ev(() => { const a = window.__app; if (a.S.playing) a.togglePlay(); a.closePostcard(); });
await sleep(380);

// Scene 5 — pace analysis
await ev(() => { const a = window.__app; a.setPaceMode(true); window.__film.chapterHide(); });
mark('pace mode on');
await sleep(360);
await ev(() => {
  window.__film.chapter('05', '步速分段', '停留 3h00m（33.0%）· 最长停留 21.5 分钟');
  window.__film.camToBaseRot(0.80, -0.10, 7.0);
});
await sleep(3600);
await ev(() => { window.__film.cancelCam(); document.querySelector('.stop-item').click(); });
mark('jump to longest stop (close-up)');
await sleep(4500);

// Scene 6 — character moments: walking follow, then resting
await ev(() => {
  const a = window.__app; window.__film.cancelCam(); window.__film.chapterHide();
  a.setPaceMode(false); a.setTime(7700); document.querySelector('#viewSeg button[data-view="follow"]').click();
});
mark('char walk follow');
await sleep(650);
await ev(() => window.__film.chapter('06', '山行瞬间', '摆臂 · 眨眼 · 举相机 · 坐下小憩'));
await sleep(470);
await ev(() => { const a = window.__app; if (!a.S.playing) a.togglePlay(); });
await sleep(2800);
await ev(() => { const a = window.__app; a.setTime(12950); document.querySelector('#viewSeg button[data-view="follow"]').click(); });
mark('char sit follow');
await sleep(3400);

// Scene 7 — outro overview, end card, fade
await ev(() => {
  const a = window.__app; if (a.S.playing) a.togglePlay(); a.closePostcard();
  window.__film.chapterHide(); window.__film.cancelCam(); a.setPaceMode(false);
  document.querySelector('#viewSeg button[data-view="overview"]').click();
});
mark('outro overview');
await sleep(1450);
await ev(() => window.__film.endShow());
await sleep(4000);
await ev(() => { window.__film.endHide(); window.__film.blackShow(); });
mark('fade to black');
await sleep(1800);
capturing = false;
await client.send('Page.stopScreencast').catch(() => {});
await sleep(150);
await browser.close();

// ---------- keep frames captured during the cut & write ffmpeg concat list ----------
const kept = frames.filter((f) => f.t >= recStart - 0.04);
const durTotal = (kept[kept.length - 1]?.t - kept[0]?.t) || 0;
console.log(`captured ${frames.length} frames, kept ${kept.length}, video span ${durTotal.toFixed(2)}s, avg ${(kept.length / Math.max(0.001, durTotal)).toFixed(1)} fps`);
const lines = [];
for (let i = 0; i < kept.length; i++) {
  const d = i < kept.length - 1 ? Math.max(0.004, kept[i + 1].t - kept[i].t) : 0.6;
  lines.push(`file '${kept[i].file}'`, `duration ${d.toFixed(4)}`);
}
fs.writeFileSync(path.join(FRAMES, 'list.txt'), lines.join('\n') + '\n');
const meta = { frames: kept.length, span: durTotal, fps: kept.length / Math.max(0.001, durTotal), first: kept[0]?.t, last: kept[kept.length - 1]?.t };
fs.writeFileSync(path.join(FRAMES, 'meta.json'), JSON.stringify(meta, null, 2));
console.log('wrote', path.join(FRAMES, 'list.txt'), JSON.stringify(meta));
