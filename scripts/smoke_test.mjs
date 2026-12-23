/**
 * Generic smoke test for a hiking-3d-map project. Run from the project directory after `npm run dev`:
 *   node "$SK/scripts/smoke_test.mjs" --url http://127.0.0.1:5173 --out /tmp/hiking3d-smoke
 * Uses the project's local puppeteer-core (devDependency of the template) + system Chrome (headless, ANGLE Metal).
 * Writes screenshots + smoke-report.json and exits non-zero if any check fails.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const URL = arg('url', 'http://127.0.0.1:5173');
const OUT = arg('out', '/tmp/hiking3d-smoke');
const CHROME = arg('chrome', process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
const require = createRequire(path.join(process.cwd(), 'package.json'));
const puppeteer = require('puppeteer-core');
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const report = { url: URL, checks: [], errors: [], info: {} };
const check = (name, pass, detail) => { report.checks.push({ name, pass: !!pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`); };

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ['--window-size=1440,900', '--hide-scrollbars', '--mute-audio', '--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--force-device-scale-factor=1', '--autoplay-policy=no-user-gesture-required'],
  defaultViewport: { width: 1440, height: 900, deviceScaleFactor: 1 },
});
const watch = (page, tag) => { page.on('pageerror', (e) => report.errors.push(`[${tag}] ${e}`)); page.on('console', (m) => { if (m.type() === 'error') report.errors.push(`[${tag}] ${m.text()}`); }); };
const load = async (page) => { await page.goto(URL, { waitUntil: 'load' }); await page.waitForFunction(() => window.__app && document.getElementById('loader').classList.contains('done'), { timeout: 30000 }); await sleep(700); };

// ---------------- desktop ----------------
const page = await browser.newPage(); watch(page, 'desktop'); await load(page);
report.info.base = await page.evaluate(() => {
  const a = window.__app; const ids = ['statDist', 'statTime', 'statClimb', 'statMax'];
  return { title: document.title, h1: document.getElementById('siteTitle')?.textContent, subtitle: document.getElementById('siteSubtitle')?.textContent,
    stats: ids.map((id) => document.getElementById(id)?.textContent), media: a.DATA.media.length, videos: a.DATA.media.filter((m) => m.type === 'video').length,
    stops: a.DATA.longStops.length, labels: [...document.querySelectorAll('.map-label')].map((e) => e.textContent),
    gallery: document.getElementById('galleryCount')?.textContent, webgl: (() => { const gl = a.renderer.getContext(); const ext = gl.getExtension('WEBGL_debug_renderer_info'); return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'n/a'; })() };
});
check('no placeholder copy', report.info.base.stats.every((s) => s && s !== '—') && !!report.info.base.h1, report.info.base.stats);
await page.screenshot({ path: path.join(OUT, 'desktop-overview.jpg'), type: 'jpeg', quality: 85 });

// pace mode
await page.evaluate(() => document.getElementById('paceToggle').click()); await sleep(500);
const pace = await page.evaluate(() => { const p = document.getElementById('pacePanel'); return { open: p.classList.contains('open'), fit: p.scrollHeight <= p.clientHeight + 1, rows: document.querySelectorAll('.pace-row').length, stops: document.querySelectorAll('.stop-item').length, badges: [...document.querySelectorAll('.stop-badge')].filter((b) => !b.classList.contains('hide')).length }; });
check('pace panel fits (4 rows + top stops, no scroll)', pace.open && pace.fit && pace.rows === 4 && pace.stops === Math.min(5, report.info.base.stops), pace);
check('pace badges visible on map', pace.badges === Math.min(5, report.info.base.stops), pace.badges);
await page.screenshot({ path: path.join(OUT, 'desktop-pace.jpg'), type: 'jpeg', quality: 85 });
if (report.info.base.stops > 0) {
  await page.evaluate(() => document.querySelector('.stop-item').click()); await sleep(1900);
  const stop = await page.evaluate(() => { const a = window.__app; const s = a.DATA.longStops[0]; const c = a.hiker.outer.position; return { realT: +a.S.realT.toFixed(0), inStop: a.S.realT >= s.startT && a.S.realT <= s.endT, sitting: a.hiker.cur.upperY < -1.2, camNear: a.camera.position.distanceTo(a.controls.target) < 3.2, pace: a.S.paceMode }; });
  check('jump to longest stop → close-up, hiker seated', stop.inStop && stop.sitting && stop.camNear && stop.pace, stop);
  await page.screenshot({ path: path.join(OUT, 'desktop-stop.jpg'), type: 'jpeg', quality: 85 });
  await page.evaluate(() => document.getElementById('paceToggle').click()); await sleep(200);
}
// views
for (const v of ['summit', 'valley', 'follow', 'overview']) {
  await page.evaluate((v) => document.querySelector(`#viewSeg button[data-view="${v}"]`).click(), v); await sleep(1650);
  const st = await page.evaluate(() => ({ view: window.__app.S.view, engaged: window.__app.S.followEngaged }));
  check(`view: ${v}`, st.view === v && (v !== 'follow' || st.engaged), st);
  if (['summit', 'valley', 'follow'].includes(v)) await page.screenshot({ path: path.join(OUT, `desktop-${v}.jpg`), type: 'jpeg', quality: 85 });
}
// postcards (image / video)
if (report.info.base.media > 0) {
  await page.evaluate(() => window.__app.closePostcard());
  const first = await page.evaluate(() => window.__app.DATA.media[0].id);
  await page.evaluate((id) => window.__app.handleUserMedia(id), first);
  await page.waitForFunction((id) => window.__app.S.activeId === id && document.getElementById('postcard').classList.contains('show'), { timeout: 7000 }, first);
  await sleep(200);
  const card = await page.evaluate(() => { const pc = document.getElementById('postcard'); const r = pc.getBoundingClientRect(); const dock = document.getElementById('dock').getBoundingClientRect(); return { active: window.__app.S.activeId, show: pc.classList.contains('show'), title: document.getElementById('pcTitle').textContent, inView: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, aboveDock: r.bottom <= dock.top + 2, single: document.querySelectorAll('.postcard').length === 1 }; });
  check('postcard in view, above dock, single window', card.show && card.inView && card.aboveDock && card.single && card.active === first, card);
  await page.screenshot({ path: path.join(OUT, 'desktop-postcard.jpg'), type: 'jpeg', quality: 85 });
  await page.evaluate(() => window.__app.closePostcard()); await sleep(350);

  const vid = await page.evaluate(() => { const m = window.__app.DATA.media.find((x) => x.type === 'video'); return m ? m.id : null; });
  if (vid) {
    await page.evaluate((id) => document.querySelector(`.g-item[data-id="${id}"]`).click(), vid);
    await page.waitForFunction((id) => window.__app.S.activeId === id && document.getElementById('postcard').classList.contains('show'), { timeout: 9000 }, vid);
    const v1 = await page.evaluate(() => { const v = document.querySelector('#pcMedia video'); return { has: !!v, muted: v?.muted, loop: v?.loop, paused: v?.paused, controls: v?.controls }; });
    await page.evaluate(() => document.getElementById('pcMedia').dispatchEvent(new MouseEvent('mouseenter', { bubbles: false }))); await sleep(800);
    const v2 = await page.evaluate(() => { const v = document.querySelector('#pcMedia video'); return { playing: v && !v.paused, t: v ? +v.currentTime.toFixed(2) : 0, muted: v?.muted }; });
    await page.evaluate(() => document.getElementById('pcMedia').dispatchEvent(new MouseEvent('mouseleave', { bubbles: false }))); await sleep(150);
    const v3 = await page.evaluate(() => { const v = document.querySelector('#pcMedia video'); return { paused: v?.paused }; });
    await page.evaluate(() => document.getElementById('pcMedia').click()); await sleep(250);
    const v4 = await page.evaluate(() => { const v = document.querySelector('#lbStage video'); return { open: document.getElementById('lightbox').classList.contains('open'), has: !!v, controls: v?.controls }; });
    check('video: card muted/loop, hover plays, leave pauses, lightbox controls', v1.has && v1.muted && v1.loop && v1.paused && !v1.controls && v2.playing && v2.t > 0 && v2.muted && v3.paused && v4.open && v4.has && v4.controls, { v1, v2, v3, v4 });
    await page.evaluate(() => { window.__app.postcard.closeLightbox(); window.__app.closePostcard(); });
  }
}
await page.close();

// ---------------- mobile (390×844) ----------------
const m = await browser.newPage(); watch(m, 'mobile'); await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await load(m);
const mob = await m.evaluate(() => { const t = document.querySelector('.title-card').getBoundingClientRect(); const v = document.querySelector('.viewbar').getBoundingClientRect(); const d = document.getElementById('dock').getBoundingClientRect(); const g = document.getElementById('gallery').getBoundingClientRect(); const a = window.__app; return { overlapTV: t.bottom > v.top + 1, inViewDock: d.left >= 0 && d.right <= innerWidth && d.bottom <= g.top + 1, camDist: +a.camera.position.distanceTo(a.controls.target).toFixed(1), scrollW: document.documentElement.scrollWidth <= innerWidth + 1 }; });
check('mobile layout: title/viewbar clear, dock above gallery, no horizontal scroll', !mob.overlapTV && mob.inViewDock && mob.scrollW, mob);
await m.screenshot({ path: path.join(OUT, 'mobile-overview.jpg'), type: 'jpeg', quality: 85 });
await m.close();

await browser.close();
check('console / page errors = 0', report.errors.length === 0, report.errors.slice(0, 5));
const failed = report.checks.filter((c) => !c.pass);
report.passed = failed.length === 0;
fs.writeFileSync(path.join(OUT, 'smoke-report.json'), JSON.stringify(report, null, 1));
console.log(`\n${report.passed ? 'ALL CHECKS PASSED' : 'FAILED: ' + failed.map((f) => f.name).join('; ')}  →  ${OUT}`);
process.exit(report.passed ? 0 : 1);
