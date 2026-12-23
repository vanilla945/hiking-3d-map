import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  DATA, SITE, CFG, HX, HZ, groundY, clamp, lerp, easeInOutCubic, clockAt, formatDuration, sampleTrack,
  PACE_COLORS, PACE_NAMES, N_TRACK, GOLD, TAU, RIVER, RIVER_LEVEL, inRiverZone,
} from './world.js';
import { buildTerrain, buildBase, buildSkyAndLights, buildWater, buildRiver } from './terrain.js';
import { buildDecor } from './decor.js';
import { buildRoute } from './route.js';
import { Hiker } from './character.js';
import { PostcardUI, bindHoverVideos } from './postcard.js';

const TR = DATA.track;
const BY_ID = Object.fromEntries(DATA.media.map((m) => [m.id, m]));
const START = { x: TR.x[0], z: TR.z[0] };
const $ = (id) => document.getElementById(id);
const SUM = DATA.summary;

// ------------------------------------------------------------------ site texts & stats (everything editable lives in data/site.json)
(function initSiteUI() {
  const title = SITE.title || `${SUM.name || '山野'} · 山野徒步`;
  document.title = `${title} — 3D 徒步旅行地图`;
  const setTxt = (id, txt) => { const el = $(id); if (el) el.textContent = txt; };
  setTxt('siteKicker', SITE.kicker || `TRAIL DIARY · ${String(SUM.date).slice(0, 4)}`);
  const titleEl = $('siteTitle');
  if (titleEl) {
    const esc = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
    titleEl.innerHTML = title.split('·').map((part) => esc(part.trim())).join('<span>·</span>');
  }
  setTxt('siteSubtitle', SITE.subtitle || `${SITE.place ? SITE.place + ' · ' : ''}${SUM.date} · ${SUM.distKm.toFixed(2)} km`);
  setTxt('hintLine', SITE.hintLine || '拖拽旋转 · 滚轮缩放 · 点击光点看照片');
  const tm = Math.round(SUM.duration / 60), hh = Math.floor(tm / 60), mm = tm % 60;
  if ($('statDist')) $('statDist').innerHTML = `${SUM.distKm.toFixed(2)}<small>km</small>`;
  if ($('statTime')) $('statTime').innerHTML = `${hh}<small>h</small>${String(mm).padStart(2, '0')}<small>m</small>`;
  if ($('statClimb')) $('statClimb').innerHTML = `+${Math.round(SUM.gain)}<small>m</small>`;
  if ($('statMax')) $('statMax').innerHTML = `${Math.round(SUM.eleMax)}<small>m</small>`;
  setTxt('clockTotal', SUM.endLocal || '');
  setTxt('loaderTitle', title);
  setTxt('ldSub', SITE.loadingText || '正在铺开山脊、溪谷与沿途记忆…');
})();

// ------------------------------------------------------------------ state
const S = {
  playing: false, playTime: 0, playSpeed: 1, totalPlay: 1, realT: 0,
  paceMode: false, view: 'overview',
  follow: false, followEngaged: false, followLast: new THREE.Vector3(),
  activeId: null, hoverId: null, nearId: null,
  manualVisited: new Set(), visited: new Set(),
  camFlight: null, curStep: null, curStepIdx: 0, lastHoldIdx: -1,
  scrubbing: false, galleryMoved: false, time: 0,
};

// ------------------------------------------------------------------ renderer / scene
const canvas = $('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', alpha: false, stencil: false });
} catch (err) {
  $('ldSub').textContent = '当前浏览器无法启动 WebGL，请更换浏览器后重试。';
  throw err;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(38, window.innerWidth / window.innerHeight, 0.05, 140);
// Nudge the projection up a little so the diorama / hiker sit clear of the floating playback dock and gallery.
function applyViewOffset() { camera.setViewOffset(window.innerWidth, window.innerHeight, 0, Math.round(window.innerHeight * 0.06), window.innerWidth, window.innerHeight); }
applyViewOffset();
// Reference framing was tuned for a 6.2 × 8.6 km diorama; scale distances with the larger half-extent (and with
// terrain height, so very high mountain blocks still fit under the floating controls) so any track frames cleanly.
const ELE_TOP_FOR_VIEW = DATA.dem.elev.reduce((m, v) => Math.max(m, v), -Infinity);
// Apparent width seen from the NW overview camera: 0.83·halfWidthX + 0.56·halfDepthZ (reference diorama ≈ 5.0).
// This keeps wide east-west maps (e.g. ridge traverses) from being zoomed out too far while still fitting tall ones.
const PROJ_HALF = HX * 0.83 + HZ * 0.56;
const HEIGHT_FACTOR = Math.sqrt(Math.max(1, (ELE_TOP_FOR_VIEW * CFG.vex / 1000) / 3.6));
const SC = Math.max(PROJ_HALF, 5.0 * HEIGHT_FACTOR) / 5.0;
const OV_POS = (SITE.overview && Array.isArray(SITE.overview.pos)) ? SITE.overview.pos : [-7.3, 9.9, -10.9];
const OV_TGT = (SITE.overview && Array.isArray(SITE.overview.target)) ? SITE.overview.target : [0.0, 0.0, 0.08];
const OVERVIEW = { pos: new THREE.Vector3(OV_POS[0] * SC, OV_POS[1] * SC, OV_POS[2] * SC), target: new THREE.Vector3(OV_TGT[0] * SC, OV_TGT[1] * SC, OV_TGT[2] * SC) };
function maxDist() { return (window.innerWidth / window.innerHeight < 1.45 ? 54 : 19) * SC; }
function overviewPos() {
  const aspect = window.innerWidth / window.innerHeight;
  const k = aspect < 1.55 ? clamp(1.6 / aspect, 1, 2.05) : 1;
  return OVERVIEW.pos.clone().sub(OVERVIEW.target).multiplyScalar(k).add(OVERVIEW.target);
}
camera.position.copy(overviewPos());

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.copy(OVERVIEW.target);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 0.55 * Math.min(1, SC); controls.maxDistance = maxDist();
controls.minPolarAngle = 0.12; controls.maxPolarAngle = 1.5;
controls.rotateSpeed = 0.62; controls.zoomSpeed = 0.9; controls.panSpeed = 0.8;
controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
controls.update();

// ------------------------------------------------------------------ build world
const sky = buildSkyAndLights(scene, renderer);
const terrain = buildTerrain(scene);
const base = buildBase(scene);
const water = buildWater(scene);
const river = buildRiver(scene);
const decor = buildDecor(scene);
const route = buildRoute(scene);
const hiker = new Hiker();
hiker.heading = sampleTrack(1).dirAngle;
scene.add(hiker.outer);

console.info(`[trail-3d] trees=${decor.stats.treeCount}, palms=${decor.stats.palmCount}, streams=${DATA.streams.length}, media=${DATA.media.length}`);

// ------------------------------------------------------------------ views & camera flight
const SITE_LM = (SITE.landmarks || []).map((l) => ({ ...l, m: BY_ID[l.media] })).filter((l) => l.m);
const lmKind = (kind) => SITE_LM.filter((l) => l.kind === kind);
const VIEWS = { overview: OVERVIEW };
(function buildViews() {
  // summit: configured summit landmark, otherwise the track's highest point
  const sm = lmKind('summit')[0];
  if (sm) {
    const cx = sm.m.px + (sm.dx ?? 0.145), cz = sm.m.pz + (sm.dz ?? 0.075);
    VIEWS.summit = { pos: closeUpPos(cx - 0.025, cz - 0.005, 0.54, 0.8, 0.64), target: new THREE.Vector3(cx - 0.025, groundY(cx, cz) + 0.15, cz - 0.005), clear: { x: cx, z: cz, r: 0.56 } };
  } else {
    let bi = 0; for (let i = 0; i < N_TRACK; i++) if (TR.ele[i] > TR.ele[bi]) bi = i;
    const x = TR.x[bi], z = TR.z[bi];
    VIEWS.summit = { pos: closeUpPos(x, z, 0.54, 0.8, 0.64), target: new THREE.Vector3(x, groundY(x, z) + 0.14, z), clear: { x, z, r: 0.5 } };
  }
  // valley: configured bench/vista landmark, otherwise the track's lowest point
  const bm = lmKind('bench')[0] || lmKind('vista')[0];
  if (bm) {
    const cx = bm.m.px + (bm.dx ?? 0.075), cz = bm.m.pz + (bm.dz ?? 0.015);
    VIEWS.valley = { pos: closeUpPos(cx - 0.045, cz + 0.005, -0.44, 0.86, 0.64), target: new THREE.Vector3(cx - 0.045, groundY(cx, cz) + 0.13, cz + 0.005), clear: { x: cx, z: cz, r: 0.56 } };
  } else {
    let bi = 0; for (let i = 0; i < N_TRACK; i++) if (TR.ele[i] < TR.ele[bi]) bi = i;
    const x = TR.x[bi], z = TR.z[bi];
    VIEWS.valley = { pos: closeUpPos(x, z, -0.44, 0.86, 0.64), target: new THREE.Vector3(x, groundY(x, z) + 0.13, z), clear: { x, z, r: 0.5 } };
  }
})();
function villageAnchor() {
  const i = Math.min(6, N_TRACK - 1); const dx = TR.x[i] - TR.x[0], dz = TR.z[i] - TR.z[0]; const l = Math.hypot(dx, dz) || 1;
  return { x: START.x + (dx / l) * 0.34 + (-dz / l) * 0.50, z: START.z + (dz / l) * 0.34 + (dx / l) * 0.50 };
}

function flyCamera(pos, target, dur = 1.2, onDone = null) {
  S.camFlight = {
    p0: camera.position.clone(), p1: pos.clone(), t0: controls.target.clone(), t1: target.clone(),
    start: performance.now(), dur: dur * 1000, onDone,
  };
}
controls.addEventListener('start', () => {
  if (S.camFlight) { const cb = S.camFlight.onDone; S.camFlight = null; if (cb) cb(); }
});

function markView(name) {
  document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
}

function engageFollowNow(tk) {
  const target = new THREE.Vector3(tk.x, tk.y + 0.09, tk.z);
  S.followEngaged = true; S.followLast.copy(target);
}

function closeUpPos(tx, tz, dx, dy, dz, minLift = 0.5) {
  const px = tx + dx, pz = tz + dz;
  const y = Math.max(groundY(tx, tz) + dy, groundY(px, pz) + minLift);
  return new THREE.Vector3(px, y, pz);
}

function setView(name) {
  if (name === 'follow') {
    decor.setTreeClearing(null);
    S.view = 'follow'; S.follow = true; S.followEngaged = false; markView('follow');
    const tk = sampleTrack(S.realT);
    const target = new THREE.Vector3(tk.x, tk.y + 0.09, tk.z);
    const back = new THREE.Vector3(-tk.dirX, 0, -tk.dirZ); if (back.lengthSq() < 1e-4) back.set(0, 0, 1); back.normalize();
    const pos = target.clone().addScaledVector(back, 0.96).add(new THREE.Vector3(0, 0.80, 0));
    controls.minDistance = 0.35; controls.maxDistance = 12; S._lastClearT = -1;
    flyCamera(pos, target, 1.0, () => engageFollowNow(sampleTrack(S.realT)));
    return;
  }
  S.follow = false; S.followEngaged = false; S.view = name; markView(name);
  controls.minDistance = 0.6; controls.maxDistance = maxDist();
  const vc = VIEWS[name]?.clear;
  if (vc) decor.setTreeClearing(vc.x, vc.z, vc.r || 0.55);
  else decor.setTreeClearing(null);
  const v = VIEWS[name] || OVERVIEW;
  const pos = name === 'overview' || !VIEWS[name] ? overviewPos() : v.pos;
  flyCamera(pos, v.target, 1.35);
}

function freeView() {
  S.follow = false; S.followEngaged = false; S.view = 'free'; markView(null);
  controls.minDistance = 0.6; controls.maxDistance = maxDist();
}

function flyToMedia(m, cb) {
  const gy = groundY(m.px, m.pz);
  const target = new THREE.Vector3(m.px, gy + 0.1, m.pz);
  const pos = closeUpPos(m.px, m.pz, 0.5, 0.86, 0.72);
  freeView(); decor.setTreeClearing(m.px, m.pz, 0.46);
  flyCamera(pos, target, 1.05, cb);
}

// ------------------------------------------------------------------ schedule (real time <-> playback time)
const HOLD_SEC = 1.25;
const steps = [];
let totalPlay = 0;
(function buildSchedule() {
  for (let i = 1; i < N_TRACK; i++) {
    const t0 = TR.t[i - 1], t1 = TR.t[i], dt = Math.max(0, t1 - t0);
    const isLong = dt >= 120;
    const durMove = isLong ? 1.55 + Math.min(Math.max(0, dt - 120), 900) / 1100 : clamp(dt * 0.0032, 0.011, 0.065);
    const inside = DATA.media.filter((m) => m.photoT > t0 + 1e-6 && m.photoT <= t1 + 1e-6).sort((a, b) => a.photoT - b.photoT);
    let prevT = t0, prevPlay = totalPlay; const span = Math.max(1e-6, t1 - t0);
    for (const m of inside) {
      const frac = clamp((m.photoT - prevT) / span);
      const segDur = durMove * frac;
      if (m.photoT - prevT > 1e-4 && segDur > 1e-5) {
        steps.push({ type: 'move', t0: prevT, t1: m.photoT, play0: prevPlay, play1: prevPlay + segDur, i });
        prevPlay += segDur;
      }
      steps.push({ type: 'hold', t: m.photoT, play0: prevPlay, play1: prevPlay + HOLD_SEC, mediaId: m.id, i });
      prevPlay += HOLD_SEC; prevT = m.photoT;
    }
    if (t1 - prevT > 1e-4) {
      const frac = clamp((t1 - prevT) / span);
      const segDur = Math.max(1e-5, durMove * frac);
      steps.push({ type: 'move', t0: prevT, t1, play0: prevPlay, play1: prevPlay + segDur, i });
      prevPlay += segDur;
    }
    totalPlay = prevPlay;
  }
  S.totalPlay = totalPlay;
})();
console.info(`[trail-3d] playback compressed to ${totalPlay.toFixed(1)}s, steps=${steps.length}`);

function mapPlay(P) {
  if (P <= 0) return { realT: 0, step: steps[0], idx: 0 };
  if (P >= S.totalPlay) return { realT: TR.t[N_TRACK - 1], step: steps[steps.length - 1], idx: steps.length - 1 };
  let lo = 0, hi = steps.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (steps[mid].play1 < P) lo = mid + 1; else hi = mid; }
  const s = steps[lo]; const f = clamp((P - s.play0) / Math.max(1e-9, s.play1 - s.play0));
  return { realT: s.type === 'move' ? lerp(s.t0, s.t1, f) : s.t, step: s, idx: lo };
}
function realTimeToPlay(realT) {
  for (const s of steps) {
    if (s.type === 'move' && realT >= s.t0 && realT <= s.t1) return s.play0 + (realT - s.t0) / Math.max(1e-9, s.t1 - s.t0) * (s.play1 - s.play0);
    if (s.type === 'hold' && realT <= s.t) return s.play1;
  }
  return S.totalPlay;
}

// ------------------------------------------------------------------ postcard / UI wiring
const postcard = new PostcardUI({
  onClose: () => closePostcard(),
  onOpenLightbox: () => {},
});

function closePostcard() {
  S.activeId = null; postcard.hide(); syncGalleryActive();
}
function getCardBounds() {
  const vw = window.innerWidth, vh = window.innerHeight;
  const galleryH = $('gallery').offsetHeight;
  const top = vw <= 1180 ? 144 : 78;
  const reserve = 86;
  let bottom = vh - galleryH - reserve;
  if (bottom - top < 250) bottom = vh - galleryH - 12;
  return { left: 14, top, right: vw - 14, bottom: Math.max(top + 190, bottom) };
}
function syncGalleryActive() {
  document.querySelectorAll('.g-item').forEach((el) => el.classList.toggle('active', el.dataset.id === S.activeId));
  if (S.activeId) {
    const el = document.querySelector(`.g-item[data-id="${S.activeId}"]`);
    if (el && !S.scrubbing) el.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }
}
function pausePlayback() {
  if (!S.playing) return;
  S.playing = false; syncPlayBtn();
}
function syncPlayBtn() {
  const b = $('playBtn'); b.classList.toggle('playing', S.playing); b.setAttribute('aria-label', S.playing ? '暂停回放' : '开始回放');
}

const _v = new THREE.Vector3();
function projectToScreen(v3) {
  _v.copy(v3).project(camera);
  const z = _v.z;
  return { x: (_v.x * 0.5 + 0.5) * window.innerWidth, y: (-_v.y * 0.5 + 0.5) * window.innerHeight, visible: z > -1 && z < 1, ndcX: _v.x, ndcY: _v.y };
}

function activateMedia(id, { fromPlayback = false, instant = false } = {}) {
  const m = BY_ID[id]; if (!m) return;
  if (!fromPlayback) pausePlayback();
  S.manualVisited.add(id);
  S.activeId = id;
  route.triggerBurst(id, S.time);
  const mk = route.markers.find((x) => x.id === id);
  let anchor = projectToScreen(mk.world);
  if (!anchor.visible || anchor.x < -40 || anchor.x > window.innerWidth + 40 || anchor.y < -40 || anchor.y > window.innerHeight + 40) {
    anchor = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.44 };
  }
  postcard.show(m, { x: anchor.x, y: anchor.y - 6 }, getCardBounds(), { instant });
  syncGalleryActive();
}

function handleUserMedia(id) {
  const m = BY_ID[id]; if (!m) return;
  pausePlayback();
  const mk = route.markers.find((x) => x.id === id);
  const p = projectToScreen(mk.world);
  const vw = window.innerWidth, vh = window.innerHeight;
  const onScreen = p.visible && p.x > vw * 0.1 && p.x < vw * 0.9 && p.y > 100 && p.y < vh - 160;
  if (onScreen) {
    activateMedia(id);
  } else {
    flyToMedia(m, () => activateMedia(id));
  }
}

// ------------------------------------------------------------------ pace panel & timeline DOM
(function buildPaceUI() {
  const descriptions = ['< 0.5 km/h · 长休与短歇', '0.5 – 2.0 km/h · 缓步赏景', '2.0 – 3.5 km/h · 稳定行进', '≥ 3.5 km/h · 轻快赶路'];
  const bar = $('paceBar'), rows = $('paceRows');
  DATA.paceStats.forEach((p, i) => {
    const b = document.createElement('i'); b.style.width = p.pct + '%'; b.style.background = PACE_COLORS[i]; bar.appendChild(b);
    const r = document.createElement('div'); r.className = 'pace-row';
    const tm = Math.round(p.dur / 60), h = Math.floor(tm / 60), m = tm % 60;
    r.innerHTML = `<span class="dot" style="background:${PACE_COLORS[i]};color:${PACE_COLORS[i]}"></span>
      <span class="nm">${p.name}<small>${descriptions[i]}</small></span>
      <span class="val">${h}h ${String(m).padStart(2, '0')}m<small>${p.pct.toFixed(1)}%</small></span>
      <span class="track"><i style="width:${p.pct}%;background:${PACE_COLORS[i]}"></i></span>`;
    rows.appendChild(r);
  });
  const list = $('stopList');
  DATA.longStops.forEach((s, i) => {
    const btn = document.createElement('button'); btn.className = 'stop-item'; btn.dataset.stop = i;
    btn.innerHTML = `<span class="rk">${i + 1}</span>
      <span class="info"><span class="ttl">${s.label}<em>${clockAt(s.startT)} – ${clockAt(s.endT)}</em></span>
      <span class="meta">${s.km.toFixed(2)} km · 海拔 ${s.ele} m · 第 ${(s.km / SUM.distKm * 100).toFixed(0)}% 程</span></span>
      <span class="dur">${(s.dur / 60).toFixed(1)} 分</span>`;
    btn.addEventListener('click', () => jumpToStop(i));
    list.appendChild(btn);
  });
})();

(function buildTimeline() {
  const totalReal = TR.t[N_TRACK - 1];
  // merged pace gradient
  const chunks = []; let acc = 0, curClass = TR.pace[1], chunkStart = 0;
  for (let i = 1; i < N_TRACK; i++) {
    const dt = TR.t[i] - TR.t[i - 1]; const c = TR.pace[i];
    if (c !== curClass) { chunks.push([curClass, chunkStart, acc]); curClass = c; chunkStart = acc; }
    acc += dt;
  }
  chunks.push([curClass, chunkStart, acc]);
  const stops = chunks.map(([c, a, b]) => `${PACE_COLORS[c]} ${(a / totalReal * 100).toFixed(2)}% ${(b / totalReal * 100).toFixed(2)}%`);
  $('timelineTrack').style.background = `linear-gradient(to right, ${stops.join(', ')})`;
  // photo ticks
  const ticks = $('timelineTicks');
  DATA.media.forEach((m) => {
    const t = document.createElement('i'); t.style.left = (m.photoT / totalReal * 100).toFixed(2) + '%'; t.title = m.title; ticks.appendChild(t);
  });
  // top-5 stop bands
  const sb = $('timelineStops');
  DATA.longStops.forEach((s) => {
    const el = document.createElement('i'); el.style.left = (s.startT / totalReal * 100).toFixed(2) + '%'; el.style.width = (s.dur / totalReal * 100).toFixed(2) + '%'; sb.appendChild(el);
  });
  $('timeline').addEventListener('input', (e) => {
    pausePlayback();
    S.scrubbing = true;
    const P = (Number(e.target.value) / 1000) * S.totalPlay;
    S.playTime = P;
    if (S.activeId) closePostcard();
    const mp = mapPlay(P); S.lastHoldIdx = -1;
  });
  $('timeline').addEventListener('change', () => { S.scrubbing = false; });
  $('timeline').addEventListener('pointerdown', () => { pausePlayback(); });
})();

// ------------------------------------------------------------------ gallery
(function buildGallery() {
  const track = $('galleryTrack');
  DATA.media.forEach((m) => {
    const btn = document.createElement('button'); btn.className = 'g-item'; btn.dataset.id = m.id; btn.type = 'button';
    btn.setAttribute('aria-label', `${m.title}，${m.local}`);
    let mediaEl;
    if (m.type === 'video') {
      mediaEl = document.createElement('video'); mediaEl.src = m.full; mediaEl.poster = m.thumb || ''; mediaEl.muted = true; mediaEl.loop = true; mediaEl.playsInline = true; mediaEl.preload = 'metadata';
    } else {
      mediaEl = document.createElement('img'); mediaEl.src = m.thumb; mediaEl.alt = m.title; mediaEl.loading = 'lazy'; mediaEl.draggable = false;
    }
    const cap = m.type === 'video' ? `<span>${m.localTime} · 视频</span>` : (m.match === 'time' ? `<span class="g-infer" title="照片无 GPS，按拍摄时间定位">${m.localTime} · 依时间定位</span>` : `<span>${m.localTime}</span>`);
    btn.innerHTML = `<span class="g-shade"></span><span class="g-no">${String(m.n).padStart(2, '0')}</span><span class="g-kind">${m.type === 'video' ? '▶' : '◉'}</span><span class="g-cap"><b>${m.title}</b>${cap}</span>`;
    btn.prepend(mediaEl);
    btn.addEventListener('click', () => { if (S.galleryMoved) return; handleUserMedia(m.id); });
    track.appendChild(btn);
  });
  const nPhoto = DATA.media.filter((m) => m.type === 'image').length, nVideo = DATA.media.length - nPhoto;
  $('galleryCount').textContent = `${nPhoto} 张照片 · ${nVideo} 段视频${nVideo === 0 ? '（目录内暂未发现视频）' : ''}`;
  bindHoverVideos(track);

  // pointer drag to scroll
  const vp = $('galleryViewport'); let down = false, startX = 0, startL = 0, moved = false;
  vp.addEventListener('pointerdown', (e) => { down = true; moved = false; startX = e.clientX; startL = vp.scrollLeft; S.galleryMoved = false; });
  vp.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - startX;
    if (Math.abs(dx) > 6) { moved = true; S.galleryMoved = true; vp.classList.add('dragging'); vp.scrollLeft = startL - dx; }
  });
  const end = () => { down = false; vp.classList.remove('dragging'); if (moved) setTimeout(() => { S.galleryMoved = false; }, 40); };
  vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end); vp.addEventListener('pointerleave', () => { if (down) end(); });
  vp.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { vp.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

  const gallery = $('gallery'), toggle = $('galleryToggle');
  toggle.addEventListener('click', () => {
    const collapsed = gallery.classList.toggle('collapsed');
    toggle.setAttribute('aria-expanded', String(!collapsed));
  });
  const setVar = () => document.documentElement.style.setProperty('--gallery-h', gallery.offsetHeight + 'px');
  if ('ResizeObserver' in window) new ResizeObserver(setVar).observe(gallery);
  setVar();
})();

// ------------------------------------------------------------------ map labels + stop badges
const LABEL_H = { summit: 0.27, vista: 0.16, bench: 0.16, cows: 0.18, limestone: 0.2, meadow: 0.16, rock: 0.16 };
const va = villageAnchor();
const labelDefs = [{ text: SITE.startLabel || `${SITE.place || '山野'} · 起点`, x: va.x, z: va.z, h: SITE.startLabelH ?? 0.25, main: true }];
for (const lm of SITE_LM) {
  if (lm.label === null || lm.label === false) continue;
  const txt = lm.label ?? (lm.kind === 'summit' ? `最高点 · ${Math.round(SUM.eleMax)} m` : null);
  if (!txt) continue;
  const isMain = lm.main ?? lm.kind === 'summit';
  labelDefs.push({ text: txt, x: lm.m.px + (lm.dx ?? 0), z: lm.m.pz + (lm.dz ?? 0), h: lm.labelH ?? LABEL_H[lm.kind] ?? 0.18, main: isMain, cls: isMain ? '' : 'subtle' });
}
if (RIVER && SITE.river && SITE.river.label) {
  let lx = SITE.river.labelX, lz = SITE.river.labelZ;
  if (typeof lx !== 'number' || typeof lz !== 'number') {
    let sx = 0, sz = 0, n = 0; const d = DATA.dem;
    for (let r = 0; r < d.nz; r++) {
      const z = -HZ + 2 * HZ * r / (d.nz - 1); if (!inRiverZone(0, z)) continue;
      for (let c = 0; c < d.nx; c++) if (d.elev[r * d.nx + c] < RIVER_LEVEL) { sx += -HX + 2 * HX * c / (d.nx - 1); sz += z; n++; }
    }
    if (n) { lx = sx / n; lz = sz / n; } else { lx = 0; lz = 0; }
  }
  labelDefs.push({ text: SITE.river.label, x: lx, z: lz, h: SITE.river.labelH ?? 0.2, main: true });
}
const labelEls = labelDefs.map((d) => {
  const el = document.createElement('div'); el.className = 'map-label ' + (d.cls || ''); el.textContent = d.text;
  $('mapLabels').appendChild(el);
  return { el, main: !!d.main, anchor: new THREE.Vector3(d.x, groundY(d.x, d.z) + d.h, d.z) };
});
const badgeEls = DATA.longStops.map((s, i) => {
  const el = document.createElement('button'); el.className = 'stop-badge'; el.type = 'button';
  el.innerHTML = `<b>${i + 1}</b><span class="sb-txt">${s.label} · ${(s.dur / 60).toFixed(1)} 分</span>`;
  el.title = `${s.label} · 停留 ${(s.dur / 60).toFixed(1)} 分（${clockAt(s.startT)}–${clockAt(s.endT)}）`;
  el.addEventListener('click', () => jumpToStop(i));
  $('stopBadges').appendChild(el);
  return { el, anchor: null };
});

// ------------------------------------------------------------------ pace mode, stops, playback actions
const pacePanel = $('pacePanel'), paceToggle = $('paceToggle');
function setPaceMode(on) {
  S.paceMode = !!on;
  route.setPaceMode(S.paceMode);
  paceToggle.classList.toggle('on', S.paceMode);
  paceToggle.setAttribute('aria-pressed', String(S.paceMode));
  pacePanel.classList.toggle('open', S.paceMode);
  if (!S.paceMode) badgeEls.forEach((b) => b.el.classList.add('hide'));
}
paceToggle.addEventListener('click', () => setPaceMode(!S.paceMode));
$('paceClose').addEventListener('click', () => setPaceMode(false));

function jumpToStop(i) {
  const s = DATA.longStops[i]; if (!s) return;
  pausePlayback();
  closePostcard();
  const realT = Math.min(s.startT + 3, s.endT - 3);
  S.playTime = realTimeToPlay(realT); S.lastHoldIdx = -1;
  const prev = sampleTrack(Math.max(0, s.startT - 2));
  hiker.heading = prev.dirAngle;
  const gy = groundY(s.x, s.z);
  const target = new THREE.Vector3(s.x, gy + 0.12, s.z);
  const pos = closeUpPos(s.x, s.z, 0.46, 0.96, 0.68);
  freeView(); decor.setTreeClearing(s.x, s.z, 0.46);
  flyCamera(pos, target, 1.15);
}

function resetPlayback() {
  S.playTime = 0; S.realT = 0; S.lastHoldIdx = -1; S.manualVisited.clear(); S.visited.clear();
  closePostcard(); S.scrubbing = false;
  const tk = sampleTrack(0.5); hiker.heading = tk.dirAngle;
  if (S.view === 'follow') setView('follow');
}
function togglePlay() {
  if (!S.playing) {
    if (S.playTime >= S.totalPlay - 1e-3) resetPlayback();
    S.playing = true;
  } else S.playing = false;
  syncPlayBtn();
}
$('playBtn').addEventListener('click', togglePlay);
document.querySelectorAll('#speedGroup button').forEach((b) => b.addEventListener('click', () => {
  S.playSpeed = Number(b.dataset.speed) || 1;
  document.querySelectorAll('#speedGroup button').forEach((x) => x.classList.toggle('on', x === b));
}));
document.querySelectorAll('#viewSeg button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
$('compassReset').addEventListener('click', () => setView('overview'));

// ------------------------------------------------------------------ pointer interaction on canvas
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let pd = { x: 0, y: 0, active: false };
function pickMedia(ev) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const hits = raycaster.intersectObjects(route.hitMeshes, false);
  return hits.length ? { id: hits[0].object.userData.mediaId, dist: hits[0].distance } : null;
}
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons > 0) { if (S.hoverId) { S.hoverId = null; canvas.style.cursor = ''; } return; }
  const hit = pickMedia(e);
  const id = hit ? hit.id : null;
  if (id !== S.hoverId) { S.hoverId = id; canvas.style.cursor = id ? 'pointer' : ''; }
});
canvas.addEventListener('pointerleave', () => { S.hoverId = null; canvas.style.cursor = ''; });
canvas.addEventListener('pointerdown', (e) => { pd = { x: e.clientX, y: e.clientY, active: true }; });
canvas.addEventListener('pointerup', (e) => {
  if (!pd.active) return; pd.active = false;
  if (Math.hypot(e.clientX - pd.x, e.clientY - pd.y) > 6) return;
  const hit = pickMedia(e);
  if (hit) handleUserMedia(hit.id);
  else if (S.activeId) closePostcard();
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (postcard.isLightboxOpen()) postcard.closeLightbox();
    else if (S.activeId) closePostcard();
    else if (S.paceMode) setPaceMode(false);
    return;
  }
  if (e.code === 'Space' && !postcard.isLightboxOpen() && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault(); togglePlay();
  }
});

// ------------------------------------------------------------------ per-frame UI updates
let lastMeta = '';
function updateHUD(tk, step, dt) {
  const clockStr = clockAt(S.realT);
  $('clockNow').textContent = clockStr;
  const chip = $('paceChip');
  const zone = PACE_NAMES[tk.pace] || '停留';
  chip.style.setProperty('--zone', PACE_COLORS[tk.pace] || PACE_COLORS[0]);
  chip.querySelector('em').textContent = zone;
  $('readout').textContent = `${tk.dist.toFixed(2)} km · ${Math.round(tk.ele)} m`;
  if (!S.scrubbing) $('timeline').value = String(Math.round(clamp(S.playTime / S.totalPlay) * 1000));
  // compass
  const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
  $('compassNeedle').style.transform = `rotate(${az}rad)`;
  // labels
  const camPos = camera.position;
  for (const l of labelEls) {
    const p = projectToScreen(l.anchor);
    const d = camPos.distanceTo(l.anchor);
    const off = !p.visible || p.x < 30 || p.x > window.innerWidth - 30 || p.y < 40 || p.y > window.innerHeight - 150 || p.ndcX < -0.92 || p.ndcX > 0.92 || p.ndcY < -0.82 || p.ndcY > 0.9;
    const farSubtle = !l.main && d > 7.2;
    const closeView = S.view === 'summit' || S.view === 'valley';
    const farFromTarget = closeView && l.anchor.distanceTo(controls.target) > 1.25; // keep close-up labels uncluttered
    const hide = off || farSubtle || farFromTarget || (S.view === 'follow' && d < 2.2) || d < 1.05 || (S.view === 'free' && d < 1.4);
    l.el.classList.toggle('hide', hide);
    if (!hide) l.el.style.transform = `translate(${p.x.toFixed(1)}px, ${(p.y - 4).toFixed(1)}px) translate(-50%, -100%)`;
  }
  // stop badges
  if (S.paceMode) {
    route.stopAnchors.forEach((sa, i) => {
      const b = badgeEls[i]; if (!b) return;
      const p = projectToScreen(sa.anchor);
      const off = !p.visible || p.x < 30 || p.x > window.innerWidth - 30 || p.y < 70 || p.y > window.innerHeight - 120;
      b.el.classList.toggle('hide', off);
      if (!off) b.el.style.transform = `translate(${p.x.toFixed(1)}px, ${(p.y - 12).toFixed(1)}px) translate(-50%, -100%)`;
    });
  }
}

// ------------------------------------------------------------------ main loop
let lastFrameNow = performance.now();
let firstFrames = 0;
function tick(now) {
  requestAnimationFrame(tick);
  if (now === undefined) now = performance.now();
  const dt = Math.min(Math.max(0, (now - lastFrameNow) / 1000), 0.05); lastFrameNow = now;
  S.time += dt;
  const time = S.time;

  // 1. playback
  if (S.playing) {
    S.playTime += dt * S.playSpeed;
    if (S.playTime >= S.totalPlay) { S.playTime = S.totalPlay; S.playing = false; syncPlayBtn(); }
  }
  const mp = mapPlay(S.playTime);
  S.realT = mp.realT; S.curStep = mp.step; S.curStepIdx = mp.idx;
  if (S.playing && mp.step.type === 'hold' && mp.idx !== S.lastHoldIdx) {
    S.lastHoldIdx = mp.idx;
    activateMedia(mp.step.mediaId, { fromPlayback: true });
  }

  // 2. character state & pose
  const tk = sampleTrack(S.realT);
  const camMode = mp.step.type === 'hold';
  const longStay = tk.pace === 0 && tk.segDt >= 120;
  const moving = !camMode && !longStay && tk.pace > 0;
  hiker.outer.position.set(tk.x, tk.y + 0.004, tk.z);
  hiker.update(dt, time, {
    mode: longStay ? 'sit' : (moving ? 'walk' : 'idle'),
    camera: camMode, speed: tk.segV,
    heading: (tk.pace === 0 || camMode) ? undefined : tk.dirAngle,
  });

  // 3. camera flight / follow
  if (S.camFlight) {
    const f = S.camFlight; const p = clamp((performance.now() - f.start) / f.dur); const e = easeInOutCubic(p);
    camera.position.lerpVectors(f.p0, f.p1, e);
    controls.target.lerpVectors(f.t0, f.t1, e);
    if (p >= 1) { S.camFlight = null; if (f.onDone) f.onDone(); }
  } else if (S.followEngaged) {
    const target = new THREE.Vector3(tk.x, tk.y + 0.09, tk.z);
    const delta = target.clone().sub(S.followLast);
    if (delta.lengthSq() > 6) { S.followEngaged = false; engageFollowNow(tk); }
    else { camera.position.add(delta); controls.target.add(delta); S.followLast.copy(target); }
  }
  controls.update();
  // follow view: clear a sight corridor between camera and hiker so canopies/trunks never hide the character
  if (S.view === 'follow') {
    const cdist = camera.position.distanceTo(controls.target);
    if (cdist < 3.2 && time - (S._lastClearT || -1) > 0.09) {
      S._lastClearT = time;
      decor.setTreeCorridor(camera.position.x, camera.position.z, tk.x, tk.z, 0.14);
    }
  }
  // keep orbit target on the diorama
  controls.target.x = clamp(controls.target.x, -HX, HX);
  controls.target.z = clamp(controls.target.z, -HZ, HZ);
  controls.target.y = clamp(controls.target.y, -0.25 * SC, 3.8 * SC);

  // 4. visited / near marker
  S.visited.clear();
  let nearId = null, bestD = 1e9;
  for (const m of DATA.media) {
    const arrived = m.photoT <= S.realT + 0.5 || S.manualVisited.has(m.id);
    if (arrived) S.visited.add(m.id);
    const d = Math.abs(S.realT - m.photoT);
    if (d < 90 && d < bestD) { bestD = d; nearId = m.id; }
  }
  S.nearId = nearId;

  // 5. world animation + markers
  route.update(time, { activeId: S.activeId, hoverId: S.hoverId, visited: S.visited, nearId: S.nearId, paceMode: S.paceMode });
  water.update(dt, time); if (river) river.update(dt, time); decor.update(time, dt);
  sky.skyMat.uniforms.uTime.value = time;

  // 6. project anchors + HUD
  updateHUD(tk, mp.step, dt);
  // keep active postcard anchored? card stays fixed once shown.

  renderer.render(scene, camera);
  if (firstFrames < 3) {
    firstFrames++;
    if (firstFrames === 2) { $('loader').classList.add('done'); window.dispatchEvent(new Event('app-ready')); }
  }
}

// resize
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight; applyViewOffset(); camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// test / debug hooks
window.__app = {
  S, DATA, SITE, THREE, camera, controls, scene, renderer, hiker, route, postcard, water, decor, terrain, base, steps,
  setView, setPaceMode, activateMedia, handleUserMedia, jumpToStop, closePostcard, togglePlay, setTime(realT) {
    pausePlayback(); S.playTime = realTimeToPlay(realT); S.realT = realT; S.lastHoldIdx = -1; S.manualVisited.clear(); closePostcard();
    const tk = sampleTrack(realT); if (tk.pace > 0) hiker.heading = tk.dirAngle;
  },
};

resetPlayback();
syncPlayBtn();
requestAnimationFrame(tick);
