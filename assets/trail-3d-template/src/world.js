import * as THREE from 'three';
import raw from '../data/walk.json';
import site from '../data/site.json';

export const DATA = raw;
export const SITE = site;
export const CFG = { ...raw.config, vex: raw.config.vex || 1.6 };
export const HX = (raw.dem.lonMax - raw.dem.lonMin) * CFG.kx / 2;
export const HZ = (raw.dem.latMax - raw.dem.latMin) * CFG.kz / 2;
const ELE_MIN = raw.dem.elev.reduce((m, v) => Math.min(m, v), Infinity);
/** Rim height of the diorama: sits a little below the lowest real elevation, scaled with the terrain's vertical exaggeration. */
export const EDGE_RIM = clamp(ELE_MIN * CFG.vex / 1000 - 0.65, 0.02, 1.1);
export const EDGE_W = Math.min(1.35, Math.min(HX, HZ) * 0.62);
export const BASE_Y = EDGE_RIM - 0.43;
// Optional large river / reservoir from site.json (e.g. the Yangtze below a cliff):
// { "level": 175, "maskZMin": 0.0, "bankBlend": 26, "label": "长江", "labelX": 1.9, "labelZ": 1.02 }
export const RIVER = SITE.river || null;
export const RIVER_LEVEL = RIVER ? Number(RIVER.level) : null;
export const RIVER_MASK_Z = RIVER && typeof RIVER.maskZMin === 'number' ? RIVER.maskZMin : null;
export const WATER_Y = RIVER ? RIVER_LEVEL * CFG.vex / 1000 : null;
export function inRiverZone(x, z) { return !!RIVER && (RIVER_MASK_Z === null || z >= RIVER_MASK_Z); }
export const PACE_COLORS = ['#ef6257', '#f2b24c', '#49c7a3', '#6aa7ff'];
export const PACE_NAMES = raw.paceNames;
export const PACE_HEX = PACE_COLORS.map((c) => new THREE.Color(c));
export const PACE_DARK = ['#7a2a26', '#7d5a22', '#1c5a4a', '#2a4a7a'];
export const GOLD = '#f6c66f';
export const TAU = Math.PI * 2;

const { nx, nz, elev } = raw.dem;

export function clamp(v, a = 0, b = 1) { return Math.min(b, Math.max(a, v)); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function smoothstep(a, b, x) { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); }
export function easeInOutCubic(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
export function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
export function easeOutQuad(t) { return 1 - (1 - t) * (1 - t); }

/** Bilinear DEM elevation (metres) at world x/z (km). */
export function sampleEle(x, z) {
  const u = clamp((x + HX) / (2 * HX)) * (nx - 1);
  const v = clamp((z + HZ) / (2 * HZ)) * (nz - 1);
  const c0 = Math.min(nx - 2, Math.floor(u)); const r0 = Math.min(nz - 2, Math.floor(v));
  const fc = u - c0; const fr = v - r0;
  const i = r0 * nx + c0;
  const e = elev[i] * (1 - fc) + elev[i + 1] * fc;
  const e2 = elev[i + nx] * (1 - fc) + elev[i + nx + 1] * fc;
  return e * (1 - fr) + e2 * fr;
}
/** Terrain height with diorama edge taper: real DEM relief inside, gently easing to a thin rim at the block edge. */
export function worldY(x, z, ele) {
  const base = ele * CFG.vex / 1000;
  const ed = Math.min(HX - Math.abs(x), HZ - Math.abs(z));
  const t = smoothstep(0, EDGE_W, ed);
  const rim = EDGE_RIM + 0.12 * (fbm(x * 1.15 + 7.3, z * 1.15 - 2.1, 2) - 0.5);
  let y = rim + (base - rim) * t;
  if (RIVER && inRiverZone(x, z)) {
    // Reservoir / big-river carve: everything below the water level becomes a basin under the flat water sheet;
    // banks blend smoothly so the shoreline meets the terrain naturally.
    const blend = RIVER.bankBlend ?? 26;
    const k = 1 - smoothstep(RIVER_LEVEL - 4, RIVER_LEVEL + blend, ele);
    if (k > 0) {
      const bed = WATER_Y - 0.06 - 0.11 * clamp((RIVER_LEVEL - ele) / 90, 0, 1);
      y = lerp(y, bed, k);
    }
  }
  return y;
}
export function groundY(x, z) { return worldY(x, z, sampleEle(x, z)); }
export function rawSlope(x, z, eps = 0.035) {
  const k = CFG.vex / 1000 / (2 * eps);
  const gx = (sampleEle(x + eps, z) - sampleEle(x - eps, z)) * k;
  const gz = (sampleEle(x, z + eps) - sampleEle(x, z - eps)) * k;
  return { gx, gz, slope: Math.hypot(gx, gz) };
}
export function groundNormal(x, z, eps = 0.02) {
  const hx = (groundY(x + eps, z) - groundY(x - eps, z)) / (2 * eps);
  const hz = (groundY(x, z + eps) - groundY(x, z - eps)) / (2 * eps);
  const n = new THREE.Vector3(-hx, 1, -hz); return n.normalize();
}
export function toLocal(lat, lon) {
  return { x: (lon - CFG.lon0) * CFG.kx, z: -(lat - CFG.lat0) * CFG.kz };
}
export function gauss(x, z, cx, cz, r) {
  const d2 = (x - cx) ** 2 + (z - cz) ** 2;
  return Math.exp(-d2 / (2 * r * r));
}

// deterministic RNG
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash2(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}
export function valueNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y); const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
export function fbm(x, y, oct = 4) {
  let s = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) { s += a * valueNoise(x * f + i * 13.7, y * f - i * 7.3); n += a; a *= 0.5; f *= 2.03; }
  return s / n;
}

// track access
const TR = raw.track;
export const N_TRACK = TR.t.length;
export function findSeg(t) {
  const T = TR.t;
  if (t <= T[0]) return { i: 1, f: 0 };
  if (t >= T[N_TRACK - 1]) return { i: N_TRACK - 1, f: 1 };
  let lo = 1, hi = N_TRACK - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (T[mid] < t) lo = mid + 1; else hi = mid; }
  const i = lo; const f = (t - T[i - 1]) / Math.max(1e-6, T[i] - T[i - 1]);
  return { i, f: clamp(f) };
}
export function sampleTrack(realT) {
  const { i, f } = findSeg(realT);
  const x = lerp(TR.x[i - 1], TR.x[i], f), z = lerp(TR.z[i - 1], TR.z[i], f);
  const dx = TR.x[i] - TR.x[i - 1], dz = TR.z[i] - TR.z[i - 1];
  const len = Math.hypot(dx, dz) || 1;
  // if this segment is a tiny jitter, keep previous heading
  let dirX = dx / len, dirZ = dz / len;
  if (len < 0.002 && i >= 2) {
    const pdx = TR.x[i - 1] - TR.x[i - 2], pdz = TR.z[i - 1] - TR.z[i - 2]; const pl = Math.hypot(pdx, pdz) || 1;
    dirX = pdx / pl; dirZ = pdz / pl;
  }
  return {
    i, f, x, z, y: groundY(x, z), dirX, dirZ,
    dirAngle: Math.atan2(dirX, dirZ),
    ele: lerp(TR.ele[i - 1], TR.ele[i], f),
    dist: lerp(TR.dist[i - 1], TR.dist[i], f),
    t: realT,
    pace: TR.pace[i], segV: TR.segV[i], segDt: TR.segDt[i],
    segM: TR.segM[i],
  };
}
export function clockAt(realT) {
  // local wall-clock time = journey start (seconds since local midnight) + elapsed real seconds
  const total = (raw.summary.startSecLocal ?? (9 * 3600 + 7 * 60 + 48)) + realT;
  const h = Math.floor(total / 3600) % 24, m = Math.floor((total % 3600) / 60), s = Math.floor(total % 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
export function formatDuration(sec) {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  if (h <= 0) return `${Math.max(1, Math.round(sec / 60))} 分钟`;
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

// coarse polylines for distance queries
export const TRACK_COARSE = [];
for (let i = 0; i < N_TRACK; i += 4) TRACK_COARSE.push([TR.x[i], TR.z[i]]);
TRACK_COARSE.push([TR.x[N_TRACK - 1], TR.z[N_TRACK - 1]]);
export const STREAM_POINTS = [];
for (const st of raw.streams) for (let i = 0; i < st.length; i += 1) STREAM_POINTS.push([st[i][0], st[i][1], st[i][2]]);
export function distToPolyline(x, z, pts) {
  let best = 1e9;
  for (let i = 0; i < pts.length; i++) {
    const dx = x - pts[i][0], dz = z - pts[i][1]; const d = dx * dx + dz * dz;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
export function distToTrack(x, z) { return distToPolyline(x, z, TRACK_COARSE); }
export function streamAccAt(x, z) {
  let best = 1e9, acc = 0;
  for (const p of STREAM_POINTS) { const d = (x - p[0]) ** 2 + (z - p[1]) ** 2; if (d < best) { best = d; acc = p[2]; } }
  return { dist: Math.sqrt(best), acc };
}

// canvas texture helper
export function canvasTexture(w, h, draw, opts = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'); draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (opts.repeat) { tex.wrapS = tex.wrapT = THREE.RepeatWrapping; }
  return tex;
}

// radial glow sprite textures
export function makeGlowTexture() {
  return canvasTexture(128, 128, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,244,210,0.95)');
    g.addColorStop(0.5, 'rgba(255,210,120,0.35)');
    g.addColorStop(1, 'rgba(255,190,90,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}
export function makeHaloTexture() {
  return canvasTexture(256, 256, (ctx, w, h) => {
    const cx = w / 2, cy = h / 2;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, w / 2);
    g.addColorStop(0, 'rgba(255,250,230,1)');
    g.addColorStop(0.12, 'rgba(255,225,150,0.9)');
    g.addColorStop(0.3, 'rgba(255,190,95,0.38)');
    g.addColorStop(0.62, 'rgba(255,160,60,0.09)');
    g.addColorStop(1, 'rgba(255,150,50,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    // soft cross flare
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 4; k++) {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(k * Math.PI / 4);
      const lg = ctx.createLinearGradient(-w * 0.48, 0, w * 0.48, 0);
      lg.addColorStop(0, 'rgba(255,210,130,0)'); lg.addColorStop(0.5, k < 2 ? 'rgba(255,236,190,0.75)' : 'rgba(255,220,150,0.45)'); lg.addColorStop(1, 'rgba(255,210,130,0)');
      ctx.fillStyle = lg; const len = k < 2 ? w * 0.46 : w * 0.28;
      ctx.beginPath(); ctx.moveTo(-len, 0); ctx.lineTo(0, k < 2 ? 6 : 3.5); ctx.lineTo(len, 0); ctx.lineTo(0, k < 2 ? -6 : -3.5); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
  });
}
export function makeSparkTexture() {
  return canvasTexture(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,230,170,0.95)');
    g.addColorStop(0.7, 'rgba(255,190,90,0.25)'); g.addColorStop(1, 'rgba(255,180,80,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}
export function makeSoftDotTexture() {
  return canvasTexture(64, 64, (ctx, w, h) => {
    const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.4, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  });
}
export function wrapText(ctx, text, maxWidth) {
  const lines = []; let line = '';
  for (const ch of text) {
    if (ctx.measureText(line + ch).width > maxWidth && line) { lines.push(line); line = ch; } else line += ch;
  }
  if (line) lines.push(line); return lines;
}
