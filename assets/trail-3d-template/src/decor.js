import * as THREE from 'three';
import {
  DATA, SITE, HX, HZ, BASE_Y, groundY, sampleEle, rawSlope, smoothstep, clamp, lerp, fbm, gauss, mulberry32, RIVER, RIVER_LEVEL, inRiverZone,
  distToTrack, distToPolyline, streamAccAt, STREAM_POINTS, canvasTexture, makeSoftDotTexture,
  TAU, PACE_COLORS,
} from './world.js';

const BY_ID = Object.fromEntries(DATA.media.map((m) => [m.id, m]));
const TR = DATA.track;
const START = { x: TR.x[0], z: TR.z[0] };
const SEASON = ['autumn', 'spring', 'summer', 'winter'].includes(SITE.season) ? SITE.season : 'autumn';
const LANDMARKS = (SITE.landmarks || []).map((l) => ({ ...l, m: BY_ID[l.media] })).filter((l) => l.m);
const lmKind = (kind) => LANDMARKS.filter((l) => l.kind === kind);
const inWater = (x, z, margin = 16) => !!RIVER && inRiverZone(x, z) && sampleEle(x, z) < RIVER_LEVEL + margin;
const AREA_SCALE = clamp(((2 * HX) * (2 * HZ)) / (6.236 * 8.625), 0.35, 2.2);
const ELE_MIN = DATA.dem.elev.reduce((m, v) => Math.min(m, v), Infinity);
const ELE_TOP = DATA.dem.elev.reduce((m, v) => Math.max(m, v), -Infinity);
const startFrame = () => { const dx = TR.x[Math.min(6, TR.x.length - 1)] - TR.x[0], dz = TR.z[Math.min(6, TR.z.length - 1)] - TR.z[0]; const l = Math.hypot(dx, dz) || 1; return { tx: dx / l, tz: dz / l, px: -dz / l, pz: dx / l }; };
const villageCenter = () => { const f = startFrame(); return { x: START.x + f.tx * 0.34 + f.px * 0.5, z: START.z + f.tz * 0.34 + f.pz * 0.5 }; };
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_CYL = (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 8); g.translate(0, 0.5, 0); return g; })();
const matCache = new Map();
function mat(color, rough = 0.82, metal = 0.0, extra = {}) {
  const key = `${color}|${rough}|${metal}|${JSON.stringify(extra)}`;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra }));
  return matCache.get(key);
}
function eMat(color, emissive, intensity = 0.8) {
  return new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: intensity, roughness: 0.6 });
}
function box(parent, w, h, d, color, x, y, z, o = {}) {
  const m = new THREE.Mesh(UNIT_BOX, o.emat || mat(color, o.rough ?? 0.84, o.metal ?? 0, o.extra || {}));
  m.scale.set(w, h, d); m.position.set(x, y, z);
  if (o.rx) m.rotation.x = o.rx; if (o.ry) m.rotation.y = o.ry; if (o.rz) m.rotation.z = o.rz;
  m.castShadow = o.cast !== false; m.receiveShadow = true; parent.add(m); return m;
}
function cyl(parent, rTop, rBot, h, color, x, y, z, o = {}) {
  const m = new THREE.Mesh(UNIT_CYL, mat(color, o.rough ?? 0.7, o.metal ?? 0.0));
  m.scale.set(rTop, h, rTop); m.position.set(x, y, z); // UNIT_CYL has radius 1 -> rBot unused visually
  m.castShadow = o.cast !== false; m.receiveShadow = true; parent.add(m); return m;
}
function d2(x, z, p) { return (x - p.x) ** 2 + (z - p.z) ** 2; }
function lerpAngle(a, b, t) { let d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI; return a + d * t; }

function gableRoofGeometry() {
  // unit gable: ridge along X at y=1, eaves at y=0, z=±0.5, x=±0.5
  const v = [
    -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0, -0.5, 1, 0, // front slope
    -0.5, 0, -0.5, -0.5, 1, 0, 0.5, 1, 0, 0.5, 0, -0.5, // back slope
    -0.5, 0, 0.5, -0.5, 1, 0, -0.5, 0, -0.5, // left gable
    0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 1, 0, // right gable
  ];
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 11, 12, 13];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
const ROOF_GEO = gableRoofGeometry();

function makeHouse(w, d, wallH, roofH, wallColor, roofColor, rnd) {
  const g = new THREE.Group();
  const found = box(g, w * 0.96, 0.085, d * 0.96, '#827c72', 0, -0.018, 0, { rough: 0.95 });
  box(g, w, wallH, d, wallColor, 0, 0.025 + wallH / 2, 0);
  const roof = new THREE.Mesh(ROOF_GEO, mat(roofColor, 0.78));
  roof.scale.set(w + 0.035, roofH, d + 0.05); roof.position.y = 0.025 + wallH; roof.castShadow = true; roof.receiveShadow = true; g.add(roof);
  // ridge + eave trim
  box(g, w + 0.045, 0.011, 0.014, '#2e2b29', 0, 0.025 + wallH + roofH + 0.002, 0);
  // door and warm windows on the front (+z)
  const fz = d / 2 + 0.004;
  box(g, 0.034, 0.062, 0.008, '#3c2b20', -w * 0.18, 0.025 + 0.031, fz);
  for (const sx of [0.18, 0.36]) {
    box(g, 0.032, 0.03, 0.008, '#f5c56f', sx * w * (sx > 0.3 ? 0.85 : 1.4), 0.025 + wallH * 0.58, fz, { emat: eMat('#f2c069', '#ffb84a', 0.7) });
  }
  // side window
  box(g, 0.008, 0.03, 0.035, '#f5c56f', w / 2 + 0.004, 0.025 + wallH * 0.58, 0, { emat: eMat('#f2c069', '#ffb84a', 0.7) });
  // chimney on some
  if (rnd() > 0.4) box(g, 0.022, 0.055, 0.022, '#6d5b52', w * 0.24, 0.025 + wallH + roofH * 0.55, -d * 0.16);
  return g;
}

function fitFont(ctx, text, font, maxW) {
  const m = font.match(/(\d+(?:\.\d+)?)px/); if (!m) return font;
  let size = parseFloat(m[1]); let f = font;
  ctx.font = f; while (ctx.measureText(text).width > maxW && size > 12) { size -= 2; f = font.replace(m[1] + 'px', size + 'px'); ctx.font = f; }
  return f;
}
function textPlane(text, { width = 512, height = 160, font = '700 96px "Songti SC","STSong",serif', fill = '#f3cf86', bg = null, stroke = null, vertical = false, sub = null } = {}) {
  const tex = canvasTexture(width, height, (ctx, w, h) => {
    if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = fill;
    if (vertical) {
      const chars = [...text]; const step = h * 0.82 / Math.max(1, chars.length);
      const m = font.match(/(\d+(?:\.\d+)?)px/); const base = m ? parseFloat(m[1]) : 80;
      const size = Math.max(18, Math.min(base, step * 0.9, w * 0.82));
      ctx.font = font.replace(m[1] + 'px', size + 'px');
      chars.forEach((ch, i) => ctx.fillText(ch, w / 2, h * 0.09 + step * (i + 0.5)));
    } else {
      ctx.font = fitFont(ctx, text, font, width * 0.88); ctx.fillText(text, w / 2, sub ? h * 0.42 : h * 0.52);
      if (sub) { ctx.font = '500 30px "Avenir Next","PingFang SC",sans-serif'; ctx.globalAlpha = 0.85; ctx.fillText(sub, w / 2, h * 0.82); }
    }
  });
  const m = new THREE.MeshBasicMaterial({ map: tex, transparent: !bg, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  return new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
}

// ---------------- village + gate ----------------
function buildVillage(group) {
  const rnd = mulberry32(88);
  // village sits on the west flank of the trailhead, clear of the follow-camera line behind the start
  const fr = startFrame(); const ftx = fr.tx, ftz = fr.tz, fpx = fr.px, fpz = fr.pz;
  const offs = [[0.0, 0.8], [0.08, 0.56], [0.16, 0.72], [0.28, 0.56], [0.28, 0.88], [0.36, 0.72], [0.76, 0.2], [0.8, 0.4], [0.96, 0.48]];
  const walls = ['#e9dfce', '#dccdb6', '#d3c5ae', '#c8b79d'];
  const roofs = ['#494542', '#56463b', '#3f4347', '#5e4b3b'];
  let built = 0;
  offs.forEach(([u, w], i) => {
    const x = START.x + ftx * u + fpx * w, z = START.z + ftz * u + fpz * w;
    if (distToTrack(x, z) < 0.12) return; // keep the whole trail corridor free for follow views
    const y = groundY(x, z);
    const hw = 0.12 + rnd() * 0.05, hd = 0.095 + rnd() * 0.04, wh = 0.06 + rnd() * 0.03, rh = 0.05 + rnd() * 0.022;
    const h = makeHouse(hw, hd, wh, rh, walls[i % walls.length], roofs[i % roofs.length], rnd);
    h.position.set(x, y, z); h.rotation.y = Math.atan2(ftx, ftz) + (i % 2 ? 0.28 : -0.12) + (rnd() - 0.5) * 0.35;
    group.add(h); built++;
  });
  console.info('[village] houses built:', built);
  // trailhead gate straddling the path
  const tx = ftx, tz = ftz; const cx = START.x + tx * 0.06, cz = START.z + tz * 0.06;
  const gate = new THREE.Group(); gate.position.set(cx, groundY(cx, cz), cz); gate.rotation.y = Math.atan2(tx, tz);
  for (const s of [-1, 1]) {
    box(gate, 0.028, 0.215, 0.028, '#5a3b26', s * 0.082, 0.105, 0, { rough: 0.8 });
    box(gate, 0.04, 0.018, 0.04, '#8b8378', s * 0.082, 0.009, 0);
  }
  box(gate, 0.23, 0.03, 0.032, '#4d3321', 0, 0.212, 0);
  box(gate, 0.265, 0.018, 0.064, '#3f403f', 0, 0.238, 0, { rough: 0.7 });
  const gateText = String(SITE.gateText || SITE.place || SITE.title || '山野').trim();
  const pl = textPlane(gateText, { width: 640, height: 160, font: '700 104px "Songti SC","STSong",serif', fill: '#f5d38d', bg: '#3d2a1c' });
  pl.scale.set(0.185, 0.058, 1); pl.position.set(0, 0.212, 0.018); gate.add(pl);
  const pl2 = pl.clone(); pl2.position.z = -0.018; pl2.rotation.y = Math.PI; gate.add(pl2);
  group.add(gate);
}

// ---------------- summit deck / stele / column / flags ----------------
function buildSummit(group, lm) {
  const p = lm.m; const DX = lm.dx ?? 0.145, DZ = lm.dz ?? 0.075; const cx = p.px + DX, cz = p.pz + DZ; const gy = groundY(cx, cz);
  const g = new THREE.Group(); g.position.set(cx, gy, cz); g.rotation.y = lm.rot ?? 0.2;
  // plank deck
  for (let i = 0; i < 8; i++) {
    box(g, 0.036, 0.013, 0.235, i % 2 ? '#9b774c' : '#8b6a42', -0.14 + i * 0.04, 0.012 + (i % 2 ? 0.001 : 0), 0, { rough: 0.85 });
  }
  // rail along south edge
  for (let i = 0; i < 5; i++) box(g, 0.012, 0.062, 0.012, '#5e442a', -0.15 + i * 0.075, 0.036, 0.112);
  box(g, 0.32, 0.011, 0.013, '#6f5234', 0, 0.068, 0.112);
  box(g, 0.32, 0.008, 0.01, '#5e442a', 0, 0.042, 0.112);
  // stele boulder with inscription
  const rockMat = mat('#a9a497', 0.92, 0, { flatShading: true });
  const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), rockMat);
  rock.scale.set(0.078, 0.055, 0.052); rock.position.set(-0.07, 0.052, -0.01); rock.rotation.set(0.1, 0.3, 0.05); rock.castShadow = true; g.add(rock);
  const baseRock = new THREE.Mesh(new THREE.DodecahedronGeometry(1, 0), mat('#8a877c', 0.95, 0, { flatShading: true }));
  baseRock.scale.set(0.085, 0.02, 0.06); baseRock.position.set(-0.07, 0.018, -0.01); baseRock.receiveShadow = true; g.add(baseRock);
  const steleTxt = lm.stele ?? '登顶纪念';
  if (steleTxt) {
    const steleText = textPlane(steleTxt, { width: 640, height: 256, font: '700 112px "Kaiti SC","STKaiti","Songti SC",serif', fill: '#e8bd4e' });
    steleText.scale.set(0.13, 0.06, 1); steleText.position.set(-0.07, 0.062, 0.092); steleText.rotation.x = -0.12; g.add(steleText);
  }
  // optional celebration column
  const colTxt = lm.column ?? '';
  if (colTxt) {
    const sign = new THREE.Group(); sign.position.set(0.105, 0.02, -0.03); g.add(sign);
    box(sign, 0.048, 0.205, 0.042, '#c22c25', 0, 0.1025, 0, { rough: 0.6 });
    box(sign, 0.056, 0.012, 0.05, '#8f1d18', 0, 0.21, 0);
    box(sign, 0.016, 0.016, 0.016, '#e8bd4e', 0, 0.224, 0, { metal: 0.6, rough: 0.35 });
    const colPlane = textPlane(colTxt, { width: 160, height: 512, font: '700 82px "PingFang SC","Hiragino Sans GB",sans-serif', fill: '#fff3df', vertical: true });
    colPlane.scale.set(0.046, 0.178, 1); colPlane.position.set(0, 0.105, 0.0222); sign.add(colPlane);
    if (lm.columnTop) {
      const cqTxt = textPlane(lm.columnTop, { width: 256, height: 96, font: '700 62px "Songti SC",serif', fill: '#f3cf63' });
      cqTxt.scale.set(0.046, 0.026, 1); cqTxt.position.set(0, 0.02, 0.0222); sign.add(cqTxt);
    }
  }
  // optional flag poles (lm.flags: 'cn' for Chinese national flag, 'plain' for a plain vermilion pennant, 'none' to skip)
  const flagMode = lm.flags ?? 'none';
  const flags = [];
  if (flagMode !== 'none') {
    const flagTex = canvasTexture(128, 84, (ctx, w, h) => {
      ctx.fillStyle = '#d6231d'; ctx.fillRect(0, 0, w, h);
      if (flagMode === 'cn') {
        ctx.fillStyle = '#ffd94a';
        const star = (x, y, r, rot = 0) => { ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = rot + i * Math.PI / 5 - Math.PI / 2; const rr = i % 2 ? r * 0.42 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } ctx.closePath(); ctx.fill(); };
        star(24, 26, 15); star(46, 12, 5, 0.4); star(54, 24, 5, 0.2); star(53, 38, 5, 0.1); star(44, 48, 5, 0.3);
      } else {
        ctx.fillStyle = 'rgba(255,220,150,0.8)'; ctx.fillRect(20, 34, 74, 5);
      }
    });
    [[-0.155, -0.09, 0.2], [0.06, 0.115, 0.17]].forEach(([fx, fz, fh], k) => {
      cyl(g, 0.0045, 0.004, fh, '#c9c7c0', fx, 0.012, fz, { metal: 0.5, rough: 0.4 });
      const geo = new THREE.PlaneGeometry(0.09, 0.058, 10, 2); geo.translate(0.047, 0, 0);
      const flag = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide, roughness: 0.8, emissive: 0x4a0d0a, emissiveIntensity: 0.25 }));
      flag.position.set(fx + 0.004, 0.012 + fh - 0.034, fz); flag.castShadow = true; g.add(flag);
      flags.push({ mesh: flag, base: geo.attributes.position.array.slice(), seed: k * 2.1 + 0.4 });
    });
  }
  group.add(g);
  return { flags, center: { x: cx, z: cz, y: gy } };
}

function buildVistaDeck(group, lm) {
  const p = lm.m; const cx = p.px + (lm.dx ?? -0.105), cz = p.pz + (lm.dz ?? 0.015); const gy = groundY(cx, cz);
  const g = new THREE.Group(); g.position.set(cx, gy, cz); g.rotation.y = lm.rot ?? -0.35;
  for (let i = 0; i < 6; i++) box(g, 0.032, 0.012, 0.165, i % 2 ? '#98754b' : '#87663f', -0.085 + i * 0.034, 0.014, 0, { rough: 0.86 });
  for (let i = 0; i < 4; i++) box(g, 0.011, 0.06, 0.011, '#5c4329', -0.095 + i * 0.064, 0.036, 0.074);
  box(g, 0.215, 0.011, 0.012, '#6d5033', 0.002, 0.067, 0.074);
  box(g, 0.215, 0.008, 0.01, '#5b4128', 0.002, 0.04, 0.074);
  box(g, 0.09, 0.01, 0.032, '#9a774e', -0.045, 0.045, -0.04);
  box(g, 0.012, 0.032, 0.03, '#5c4329', -0.082, 0.028, -0.04); box(g, 0.012, 0.032, 0.03, '#5c4329', -0.008, 0.028, -0.04);
  group.add(g);
}

function buildBench(group, lm) {
  const p = lm.m; const cx = p.px + (lm.dx ?? 0.075), cz = p.pz + (lm.dz ?? 0.015); const gy = groundY(cx, cz);
  const g = new THREE.Group(); g.position.set(cx, gy, cz); g.rotation.y = lm.rot ?? 0.55;
  for (let i = 0; i < 6; i++) box(g, 0.032, 0.012, 0.15, i % 2 ? '#a17d50' : '#8d6c43', -0.085 + i * 0.034, 0.015, 0, { rough: 0.86 });
  for (let i = 0; i < 4; i++) box(g, 0.011, 0.075, 0.011, '#61462b', -0.09 + i * 0.06, 0.045, 0.068);
  box(g, 0.2, 0.012, 0.013, '#715336', 0, 0.081, 0.068);
  box(g, 0.2, 0.009, 0.01, '#5e4329', 0, 0.052, 0.068);
  const bx = -0.01, bz = -0.03;
  box(g, 0.115, 0.011, 0.036, '#b08a5a', bx, 0.062, bz);
  box(g, 0.012, 0.045, 0.032, '#63482c', bx - 0.046, 0.036, bz); box(g, 0.012, 0.045, 0.032, '#63482c', bx + 0.046, 0.036, bz);
  box(g, 0.115, 0.036, 0.011, '#a88253', bx, 0.095, bz - 0.018, { rx: -0.16 });
  box(g, 0.01, 0.055, 0.01, '#63482c', bx - 0.045, 0.075, bz - 0.014, { rx: -0.16 }); box(g, 0.01, 0.055, 0.01, '#63482c', bx + 0.045, 0.075, bz - 0.014, { rx: -0.16 });
  box(g, 0.012, 0.012, 0.042, '#7a5b3a', bx - 0.054, 0.078, bz); box(g, 0.012, 0.012, 0.042, '#7a5b3a', bx + 0.054, 0.078, bz);
  group.add(g);
}

// ---------------- cows ----------------
function makeCow(coat, patch, rnd) {
  const g = new THREE.Group();
  const white = '#e7dcc8';
  box(g, 0.046, 0.046, 0.088, coat, 0, 0.078, 0);
  box(g, 0.048, 0.03, 0.04, patch, 0.001, 0.086, -0.018);
  if (rnd() > 0.45) box(g, 0.048, 0.024, 0.026, white, -0.001, 0.072, 0.024);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(g, 0.013, 0.058, 0.013, coat, sx * 0.016, 0.029, sz * 0.03);
  // udder / belly hint
  box(g, 0.03, 0.012, 0.032, '#d9b4a0', 0, 0.053, -0.012);
  const head = new THREE.Group(); head.position.set(0, 0.09, 0.043); g.add(head);
  box(head, 0.03, 0.032, 0.038, coat, 0, 0.012, 0.024);
  box(head, 0.022, 0.016, 0.018, '#d8b6a4', 0, -0.004, 0.046);
  box(head, 0.012, 0.01, 0.02, coat, -0.022, 0.022, 0.014, { rz: 0.4 });
  box(head, 0.012, 0.01, 0.02, coat, 0.022, 0.022, 0.014, { rz: -0.4 });
  box(head, 0.006, 0.016, 0.006, '#efe4c9', -0.011, 0.034, 0.018, { rz: 0.2 });
  box(head, 0.006, 0.016, 0.006, '#efe4c9', 0.011, 0.034, 0.018, { rz: -0.2 });
  box(head, 0.004, 0.004, 0.004, '#2a211c', -0.016, 0.016, 0.036); box(head, 0.004, 0.004, 0.004, '#2a211c', 0.016, 0.016, 0.036);
  const tail = new THREE.Group(); tail.position.set(0, 0.095, -0.043); g.add(tail);
  box(tail, 0.006, 0.052, 0.006, coat, 0, -0.026, 0);
  box(tail, 0.01, 0.012, 0.01, '#2e2723', 0, -0.056, 0);
  g.userData = { head, tail, seed: rnd() * 10 };
  return g;
}
function buildCows(group, lm) {
  const p = lm.m; const rnd = mulberry32(lm.seed ?? 431);
  const offs = [[-0.14, -0.03], [-0.06, -0.15], [0.08, -0.12], [0.16, 0.02], [0.06, 0.10], [-0.09, 0.09], [0.0, -0.02], [0.22, -0.06], [-0.2, 0.05]];
  const coats = [['#9a5a32', '#5f3720'], ['#d8c7a8', '#8a5a38'], ['#7b4a2c', '#e2d4b8'], ['#b57a44', '#6d4224'], ['#e3d8c2', '#5b463a']];
  const cows = [];
  const bx = p.px + (lm.dx ?? 0), bz = p.pz + (lm.dz ?? 0);
  offs.forEach(([dx, dz], i) => {
    const x = bx + dx, z = bz + dz; if (distToTrack(x, z) < 0.055) return;
    const [coat, patch] = coats[i % coats.length];
    const c = makeCow(coat, patch, rnd);
    c.position.set(x, groundY(x, z), z); c.rotation.y = rnd() * TAU; c.scale.setScalar(0.78 + rnd() * 0.14);
    group.add(c); cows.push(c);
  });
  return cows;
}

// ---------------- limestone pillars ----------------
function buildLimestone(group, lm) {
  const p = lm.m; const rnd = mulberry32(lm.seed ?? 933);
  const bx = p.px + (lm.dx ?? 0.10), bz = p.pz + (lm.dz ?? 0.05);
  const g = new THREE.Group();
  const offs = [[-0.015, -0.05], [0.03, -0.005], [-0.005, 0.035], [-0.065, 0.065], [0.065, -0.085], [0.105, -0.03], [0.045, 0.06], [-0.04, 0.105], [-0.12, 0.075], [0.145, 0.035], [0.01, -0.1]];
  const rockMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, flatShading: true });
  const geo = new THREE.DodecahedronGeometry(1, 0);
  offs.forEach(([dx, dz], i) => {
    const x = bx + dx, z = bz + dz; if (distToTrack(x, z) < 0.035) return;
    const w = 0.03 + rnd() * 0.024, h = 0.07 + rnd() * 0.085;
    const m = new THREE.Mesh(geo, rockMat.clone());
    m.material.color.set(['#b4ae9f', '#9e998d', '#c2bbab', '#8d897f'][i % 4]);
    m.scale.set(w, h, w * (0.72 + rnd() * 0.35)); m.position.set(x, groundY(x, z) + h * 0.34, z);
    m.rotation.set((rnd() - 0.5) * 0.14, rnd() * TAU, (rnd() - 0.5) * 0.14); m.castShadow = true; m.receiveShadow = true; g.add(m);
    for (let k = 0; k < 2; k++) {
      const fx = x + (rnd() - 0.5) * w * 2.2, fz = z + (rnd() - 0.5) * w * 2.2, sz = 0.014 + rnd() * 0.02;
      const f = new THREE.Mesh(geo, rockMat); f.scale.set(sz, sz * 0.7, sz); f.position.set(fx, groundY(fx, fz) + sz * 0.3, fz); f.rotation.y = rnd() * 6; f.castShadow = true; g.add(f);
    }
  });
  group.add(g);
}

// ---------------- stone steps ----------------
function buildSteps(group) {
  const ranges = [[5.62, 6.55], [8.12, 8.96]];
  const arr = [];
  const dist = TR.dist, N = dist.length;
  function sampleAt(d) {
    let lo = 0, hi = N - 1;
    while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (dist[mid] <= d) lo = mid; else hi = mid; }
    const f = clamp((d - dist[lo]) / Math.max(1e-6, dist[hi] - dist[lo]));
    return { x: lerp(TR.x[lo], TR.x[hi], f), z: lerp(TR.z[lo], TR.z[hi], f), dx: TR.x[hi] - TR.x[lo], dz: TR.z[hi] - TR.z[lo] };
  }
  for (const [a, b] of ranges) for (let d = a; d <= b; d += 0.021) arr.push(sampleAt(d));
  const mesh = new THREE.InstancedMesh(UNIT_BOX, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93 }), arr.length);
  const dummy = new THREE.Object3D(); const c = new THREE.Color();
  arr.forEach((s, i) => {
    dummy.position.set(s.x, groundY(s.x, s.z) + 0.014, s.z);
    dummy.rotation.set(0, Math.atan2(s.dx, s.dz), 0);
    dummy.scale.set(0.05, 0.014, 0.026); dummy.updateMatrix(); mesh.setMatrixAt(i, dummy.matrix);
    c.set(i % 3 === 0 ? '#b8b1a2' : i % 3 === 1 ? '#a49f93' : '#c3bcad'); mesh.setColorAt(i, c);
  });
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'steps';
  group.add(mesh);
}

// ---------------- vegetation & rocks ----------------
function fanGeometry() {
  const seg = 8; const pos = [0, 0, 0]; const idx = [];
  for (let i = 0; i <= seg; i++) { const a = lerp(-0.8, 0.8, i / seg); pos.push(Math.sin(a) * 0.95, -0.14 * Math.cos(a) * Math.abs(a) * 1.6, Math.cos(a)); }
  for (let i = 1; i <= seg; i++) idx.push(0, i, i + 1);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}

function buildInstanced(geo, material, items, cast = true, receive = false) {
  const mesh = new THREE.InstancedMesh(geo, material, items.length);
  const dummy = new THREE.Object3D();
  items.forEach((it, i) => {
    dummy.position.set(it.p[0], it.p[1], it.p[2]);
    dummy.rotation.set(it.r ? it.r[0] : 0, it.r ? it.r[1] : 0, it.r ? it.r[2] : 0, it.ro || 'XYZ');
    dummy.scale.set(it.s[0], it.s[1], it.s[2]); dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix); if (it.c) mesh.setColorAt(i, it.c);
  });
  mesh.instanceMatrix.needsUpdate = true; if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = cast; mesh.receiveShadow = receive; mesh.frustumCulled = false;
  return mesh;
}


// seasonal foliage palettes: [season].broad = base canopy, .accent = seasonal highlight trees, .shrub = understory
const SEASON_PAL = {
  autumn: {
    broad: ['#2e5933', '#386536', '#44703a', '#3b6a47', '#507a3c', '#2a5030', '#4a7742'],
    accent: ['#c6452b', '#d5642b', '#dd8a35', '#b53a30', '#e0a03f', '#cf5a33', '#e4b24c', '#c24e2d'],
    shrub: ['#3e5a2f', '#4f6a33', '#69763a', '#8a7a3d', '#a3602f', '#b98238', '#556b38'],
    grass: ['#7d8b40', '#97a04c', '#b0a556', '#6d7d3a', '#c2aa5c', '#5f7638'],
    drift: ['#e29a3f', '#d56b32', '#e7bd5b', '#c94a2e', '#f0d08a'],
  },
  spring: {
    broad: ['#356236', '#41703b', '#4e7d40', '#487a4a', '#5c8946', '#2f5832', '#558549'],
    accent: ['#f0a6b8', '#f6c3cf', '#f7dfe4', '#e78ea6', '#f3b7a0', '#f7e9ef', '#f4c2c9'],
    shrub: ['#3e5c30', '#4f6e36', '#69803e', '#8c8a45', '#e79bb0', '#f2c3d0', '#5c7a3d'],
    grass: ['#869a4a', '#a4b25c', '#c2b96b', '#769048', '#d9c67a', '#6c8a44'],
    drift: ['#f3b6c4', '#f7d6dd', '#a7c26a', '#f0c9a0', '#e8a1b5'],
  },
  summer: {
    broad: ['#2c5a33', '#36683a', '#42743d', '#3c6d48', '#4d7d42', '#28502f', '#3a6c3c'],
    accent: ['#8fa544', '#d8c469', '#b4b752', '#6f9440', '#e0cf7b'],
    shrub: ['#36552c', '#456730', '#587638', '#76823c', '#9a8c40', '#4f7036', '#6a8a3e'],
    grass: ['#6f8b3e', '#8a9e48', '#a5a552', '#5f7d38', '#b7ad5a', '#587736'],
    drift: ['#a9c45a', '#e2d27a', '#7eaa52', '#f0e4a0', '#c7d47a'],
  },
  winter: {
    broad: ['#2f4d33', '#3a5a3a', '#456545', '#375640', '#4d6b4a', '#2b452f', '#42604a'],
    accent: ['#b98946', '#c79a55', '#a56b3a', '#d0ab6a', '#9c6f42', '#c4a05c'],
    shrub: ['#3d4b34', '#4d573a', '#62643f', '#7a6a44', '#9c7a4a', '#5a5e3d'],
    grass: ['#948f5d', '#a9a06a', '#c0af7c', '#87845a', '#cbb98a', '#77785a'],
    drift: ['#e3d2a8', '#cdbb95', '#b6a78a', '#f0e6cf', '#a99b82'],
  },
};
const PALETTE = SEASON_PAL[SEASON];
const DEFAULT_ACCENT = { autumn: 0.16, spring: 0.12, summer: 0.04, winter: 0.13 }[SEASON];

function buildVegetation(group) {
  const rnd = mulberry32(20251004);
  const trees = [];
  const grid = new Map();
  const cell = 0.047;
  const vc = villageCenter();
  const LR = { summit: 0.22, limestone: 0.22, vista: 0.17, bench: 0.15, cows: 0.20, meadow: 0.20, rock: 0.18 };
  const clearings = [{ x: vc.x, z: vc.z, r: 0.52 }, { x: START.x, z: START.z, r: 0.22 }];
  for (const lm of LANDMARKS) clearings.push({ x: lm.m.px + (lm.dx ?? 0), z: lm.m.pz + (lm.dz ?? 0), r: LR[lm.kind] || 0.15 });
  DATA.media.forEach((m) => clearings.push({ x: m.px, z: m.pz, r: 0.12 }));
  DATA.longStops.forEach((st) => clearings.push({ x: st.x, z: st.z, r: 0.15 }));
  const MEADOW_SPEC = [{ kind: 'cows', r: 0.40 }, { kind: 'limestone', r: 0.24 }, { kind: 'vista', r: 0.20 }, { kind: 'summit', r: 0.20 }, { kind: 'meadow', r: 0.36 }, { kind: 'bench', r: 0.15 }];
  const meadowZones = [{ x: vc.x, z: vc.z, r: 0.22 }];
  for (const lm of LANDMARKS) for (const ms of MEADOW_SPEC) if (lm.kind === ms.kind) meadowZones.push({ x: lm.m.px + (lm.dx ?? 0), z: lm.m.pz + (lm.dz ?? 0), r: ms.r });
  const TREE_TARGET = Math.round(clamp(1720 * AREA_SCALE, 500, 2600));
  const TREE_ATTEMPTS = TREE_TARGET * 33;
  const ELE_LO = ELE_MIN, ELE_SPAN = Math.max(1, ELE_TOP - ELE_MIN);
  const ACCENT = SITE.accentRatio ?? DEFAULT_ACCENT;
  const PINE_EXTRA = { autumn: 0, spring: 0, summer: 0.03, winter: 0.1 }[SEASON];
  let attempts = 0;
  while (trees.length < TREE_TARGET && attempts < TREE_ATTEMPTS) {
    attempts++;
    const x = lerp(-HX + 0.06, HX - 0.06, rnd()), z = lerp(-HZ + 0.06, HZ - 0.06, rnd());
    const ele = sampleEle(x, z); if (ele > ELE_TOP - 40) continue;
    if (inWater(x, z, 18)) continue;
    const dTr = distToTrack(x, z); if (dTr < 0.062) continue;
    const sa = streamAccAt(x, z); if (sa.dist < 0.072) continue;
    let blocked = false; for (const c of clearings) if (d2(x, z, c) < c.r * c.r) { blocked = true; break; } if (blocked) continue;
    const slope = rawSlope(x, z).slope; if (slope > 2.0) continue;
    if (slope > 1.35 && rnd() < (slope - 1.35) / 0.75) continue; // thin out trees on sheer cliff faces
    let mz = 0; for (const m of meadowZones) mz = Math.max(mz, gauss(x, z, m.x, m.z, m.r));
    if (mz > 0.3 && rnd() < 0.82) continue;
    const cx = Math.floor(x / cell), cz = Math.floor(z / cell); const key = cx + ',' + cz;
    const cnt = grid.get(key) || 0; if (cnt >= 2) continue;
    // species
    let pineP = 0.1; let pineBoost = 0, accentBoost = 0;
    for (const l of LANDMARKS) {
      if (l.kind === 'cows') pineBoost = Math.max(pineBoost, gauss(x, z, l.m.px, l.m.pz, 0.55));
      else if (l.kind === 'limestone') pineBoost = Math.max(pineBoost, gauss(x, z, l.m.px, l.m.pz, 0.45));
      else if (l.kind === 'vista') accentBoost = Math.max(accentBoost, gauss(x, z, l.m.px, l.m.pz, 0.52));
    }
    pineP = Math.max(pineP, 0.62 * pineBoost) + (z > HZ * 0.17 ? 0.2 : 0) + (ele > ELE_LO + ELE_SPAN * 0.62 ? 0.12 : 0) + PINE_EXTRA;
    let accentP = ACCENT * (0.45 + 1.25 * smoothstep(0.50, 0.78, fbm(x * 1.15 + 40, z * 1.15 + 9, 3)) + 1.9 * accentBoost + (dTr < 0.22 ? 0.6 : 0));
    if (ele > ELE_LO + ELE_SPAN * 0.6) accentP *= 0.35;
    const r = rnd(); let species = 'broad'; if (r < pineP) species = 'pine'; else if (r < pineP + accentP) species = 'autumn';
    if (species === 'pine' && ele > ELE_TOP - 60) continue;
    const size = 0.88 + rnd() * 0.52;
    trees.push({ x, z, y: groundY(x, z), ele, species, size, dTr, seed: rnd() });
    grid.set(key, cnt + 1);
  }
  // guaranteed pine groups around the pasture and limestone garden
  const addGuaranteed = (cx, cz, count, species, radius, minR = 0.07) => {
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU, rr = radius * (0.55 + rnd() * 0.55); const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (Math.abs(x) > HX - 0.1 || Math.abs(z) > HZ - 0.1) continue;
      if (distToTrack(x, z) < 0.045 || inWater(x, z, 18)) continue;
      trees.push({ x, z, y: groundY(x, z), ele: sampleEle(x, z), species, size: 0.9 + rnd() * 0.45, dTr: 0.2, seed: rnd() });
    }
  };
  for (const l of lmKind('cows')) addGuaranteed(l.m.px + (l.dx ?? 0), l.m.pz + (l.dz ?? 0), Math.max(6, Math.round(14 * AREA_SCALE)), 'pine', 0.36);
  for (const l of lmKind('limestone')) addGuaranteed(l.m.px + (l.dx ?? 0), l.m.pz + (l.dz ?? 0), Math.max(5, Math.round(11 * AREA_SCALE)), 'pine', 0.35);
  for (const l of lmKind('vista')) addGuaranteed(l.m.px + (l.dx ?? 0), l.m.pz + (l.dz ?? 0), 8, 'autumn', 0.30);

  // ---- build instanced items ----
  const trunkItems = [], canopyItems = [], pineItems = [];
  const broadCols = PALETTE.broad, autumnCols = PALETTE.accent;
  const pineCols = ['#1f4436', '#264f3e', '#2c5a45', '#1b3d31', '#32624a'];
  const CC = (h) => new THREE.Color(h);
  const broadPal = broadCols.map(CC), autumnPal = autumnCols.map(CC), pinePal = pineCols.map(CC);
  for (const t of trees) {
    const s = t.size; const isPine = t.species === 'pine';
    const trunkH = (isPine ? 0.052 : 0.06) + t.seed * 0.028 * s;
    const tr = (0.0065 + t.seed * 0.0045) * s;
    const bark = CC(t.seed > 0.5 ? '#4c3a2b' : '#5a4532');
    trunkItems.push({ p: [t.x, t.y - 0.004, t.z], s: [tr, trunkH + 0.02, tr], c: bark });
    if (isPine) {
      const baseR = (0.054 + t.seed * 0.024) * s;
      const pc = pinePal[Math.floor(t.seed * 97) % pinePal.length];
      for (let k = 0; k < 3; k++) {
        const rr = baseR * (1 - k * 0.26), hh = 0.085 * s * (1 - k * 0.12);
        const col = pc.clone().multiplyScalar(0.88 + k * 0.09 + t.seed * 0.12);
        pineItems.push({ p: [t.x, t.y + trunkH + k * 0.043 * s, t.z], s: [rr, hh, rr], r: [0, t.seed * 6 + k * 0.7, 0], c: col });
      }
    } else {
      const r = (0.054 + t.seed * 0.025) * s;
      const pal = t.species === 'autumn' ? autumnPal : broadPal;
      const base = pal[Math.floor(t.seed * 131) % pal.length];
      const cy = t.y + trunkH + r * 0.72;
      canopyItems.push({ p: [t.x, cy, t.z], s: [r, r * 0.92, r], r: [0, t.seed * 6, 0], c: base.clone().multiplyScalar(0.92 + t.seed * 0.18) });
      for (let k = 0; k < 2; k++) {
        const a = t.seed * 12 + k * 2.4 + 0.6; const rr = r * (0.62 + 0.12 * k);
        const col2 = base.clone().offsetHSL(k === 0 ? 0.015 : -0.012, 0.02, 0.03 + 0.035 * k);
        canopyItems.push({ p: [t.x + Math.cos(a) * r * 0.55, cy - r * (0.12 + 0.16 * k), t.z + Math.sin(a) * r * 0.55], s: [rr, rr * 0.86, rr], r: [0, a, 0], c: col2 });
      }
    }
  }
  const trunkMesh = buildInstanced(new THREE.CylinderGeometry(0.72, 1, 1, 5).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 }), trunkItems, true, false);
  const canopyMesh = buildInstanced(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.86, flatShading: true }), canopyItems, true, false);
  const pineMesh = buildInstanced(new THREE.ConeGeometry(1, 1, 7).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.88, flatShading: true }), pineItems, true, false);
  group.add(trunkMesh, canopyMesh, pineMesh);
  // dynamic glade / sight corridor: hidden trees are zero-scaled in place (no re-sorting, no color re-upload)
  const dummy2 = new THREE.Object3D();
  const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);
  const treeMeshes = [trunkMesh, canopyMesh, pineMesh];
  const treeItems = [trunkItems, canopyItems, pineItems];
  treeItems.forEach((items) => {
    items.forEach((it) => {
      dummy2.position.set(it.p[0], it.p[1], it.p[2]);
      dummy2.rotation.set(it.r ? it.r[0] : 0, it.r ? it.r[1] : 0, it.r ? it.r[2] : 0, it.ro || 'XYZ');
      dummy2.scale.set(it.s[0], it.s[1], it.s[2]); dummy2.updateMatrix();
      it._base = dummy2.matrix.clone(); it._hidden = false;
    });
  });
  function segDist2(px, pz, ax, az, bx, bz) {
    const vx = bx - ax, vz = bz - az; const wx = px - ax, wz = pz - az; const L = vx * vx + vz * vz;
    const t = L > 1e-9 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / L)) : 0;
    const dx = px - (ax + vx * t), dz = pz - (az + vz * t); return dx * dx + dz * dz;
  }
  function applyClearing(ax, az, bx, bz, r) {
    const off = ax === null || ax === undefined;
    const r2 = r * r;
    for (let m = 0; m < treeMeshes.length; m++) {
      const mesh = treeMeshes[m], items = treeItems[m]; let changed = false;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const hide = off ? false : segDist2(it.p[0], it.p[2], ax, az, bx, bz) < r2;
        if (hide !== it._hidden) { it._hidden = hide; mesh.setMatrixAt(i, hide ? ZERO_M : it._base); changed = true; }
      }
      if (changed) mesh.instanceMatrix.needsUpdate = true;
    }
  }
  function setTreeClearing(cx, cz, r) { applyClearing(cx, cz, cx, cz, r); }
  function setTreeCorridor(ax, az, bx, bz, r) { applyClearing(ax, az, bx, bz, r); }

  // ---- palms ----
  const palmSpots = [];
  const palmAnchors = [];
  for (const l of lmKind('bench')) palmAnchors.push([l.m.px + (l.dx ?? 0), l.m.pz + (l.dz ?? 0), 4, 0.16]);
  for (const l of lmKind('cows')) palmAnchors.push([l.m.px, l.m.pz, 5, 0.3]);
  for (const l of lmKind('vista')) palmAnchors.push([l.m.px, l.m.pz, 3, 0.24]);
  for (const l of lmKind('limestone')) palmAnchors.push([l.m.px, l.m.pz, 3, 0.24]);
  for (const pa of (SITE.palms || [])) { const m = BY_ID[pa.media]; if (m) palmAnchors.push([m.px, m.pz, pa.count ?? 3, pa.rad ?? 0.24]); }
  for (const [cx, cz, count, rad] of palmAnchors) for (let i = 0; i < count; i++) {
    const a = rnd() * TAU, rr = 0.06 + rnd() * rad, x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
    if (Math.abs(x) > HX - 0.1 || Math.abs(z) > HZ - 0.1 || distToTrack(x, z) < 0.05 || inWater(x, z, 16)) continue;
    palmSpots.push({ x, z, y: groundY(x, z), h: 0.065 + rnd() * 0.045, seed: rnd() });
  }
  const palmTrunk = [], palmLeaf = [];
  const palmPal = ['#4f7c3c', '#5d8b45', '#6b9648', '#46703a'].map(CC);
  for (const p of palmSpots) {
    palmTrunk.push({ p: [p.x, p.y - 0.004, p.z], s: [0.0075, p.h, 0.0075], c: CC('#5b4633') });
    for (let k = 0; k < 11; k++) {
      const yaw = k * TAU / 11 + p.seed * 2; const tilt = 0.28 + ((k * 37) % 10) / 10 * 0.82 + p.seed * 0.12;
      palmLeaf.push({ p: [p.x, p.y + p.h - 0.004, p.z], s: [0.034 + p.seed * 0.016, 1, 0.068 + p.seed * 0.026], r: [tilt, yaw, 0], ro: 'YXZ', c: palmPal[k % palmPal.length].clone().multiplyScalar(0.9 + ((k * 13) % 5) * 0.05) });
    }
  }
  group.add(buildInstanced(UNIT_CYL, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }), palmTrunk, true, false));
  group.add(buildInstanced(fanGeometry(), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, flatShading: true, side: THREE.DoubleSide }), palmLeaf, true, false));

  // ---- shrubs ----
  const shrubItems = [];
  const shrubPal = PALETTE.shrub.map(CC);
  for (let i = 0; i < 760; i++) {
    const x = lerp(-HX + 0.08, HX - 0.08, rnd()), z = lerp(-HZ + 0.08, HZ - 0.08, rnd());
    if (distToTrack(x, z) < 0.045 || streamAccAt(x, z).dist < 0.045) continue;
    let blocked = false; for (const c of clearings) if (d2(x, z, c) < (c.r * 0.75) ** 2) { blocked = true; break; } if (blocked) continue;
    if (inWater(x, z, 16) || sampleEle(x, z) > 2140) continue;
    const s = 0.022 + rnd() * 0.032;
    shrubItems.push({ p: [x, groundY(x, z) + s * 0.36, z], s: [s, s * (0.6 + rnd() * 0.3), s * (0.85 + rnd() * 0.3)], r: [0, rnd() * 6, 0], c: shrubPal[Math.floor(rnd() * shrubPal.length)].clone().multiplyScalar(0.85 + rnd() * 0.3) });
  }
  group.add(buildInstanced(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), shrubItems, true, false));

  // ---- boulders ----
  const rockItems = [];
  const rockPal = ['#8f8c83', '#a6a195', '#b8b2a4', '#7a7872', '#9c978b'].map(CC);
  const addRocks = (count, filter) => {
    let made = 0, tries = 0;
    while (made < count && tries < count * 20) {
      tries++;
      let x, z;
      if (filter) { const f = filter(); x = f[0]; z = f[1]; } else { x = lerp(-HX + 0.08, HX - 0.08, rnd()); z = lerp(-HZ + 0.08, HZ - 0.08, rnd()); }
      if (Math.abs(x) > HX - 0.05 || Math.abs(z) > HZ - 0.05) continue;
      if (distToTrack(x, z) < 0.034) continue;
      let blocked = false; for (const c of clearings) if (d2(x, z, c) < (c.r * 0.7) ** 2) { blocked = true; break; } if (blocked) continue;
      if (inWater(x, z, 14)) continue;
      const s = 0.016 + rnd() * rnd() * 0.062;
      rockItems.push({ p: [x, groundY(x, z) + s * 0.32, z], s: [s * (0.8 + rnd() * 0.5), s * (0.55 + rnd() * 0.45), s * (0.8 + rnd() * 0.5)], r: [rnd() * 0.5, rnd() * 6, rnd() * 0.4], c: rockPal[Math.floor(rnd() * rockPal.length)].clone().multiplyScalar(0.86 + rnd() * 0.25) });
      made++;
    }
  };
  addRocks(Math.round(210 * AREA_SCALE));
  for (const l of lmKind('limestone')) addRocks(Math.max(14, Math.round(30 * AREA_SCALE)), () => [l.m.px + (l.dx ?? 0) + (rnd() - 0.5) * 0.55, l.m.pz + (l.dz ?? 0) + (rnd() - 0.5) * 0.55]);
  for (const l of lmKind('summit')) addRocks(Math.max(12, Math.round(24 * AREA_SCALE)), () => [l.m.px + (l.dx ?? 0) + (rnd() - 0.5) * 0.42, l.m.pz + (l.dz ?? 0) + (rnd() - 0.5) * 0.42]);
  for (const rc of (SITE.rockClusters || [])) { const m = BY_ID[rc.media]; if (m) addRocks(rc.count ?? 24, () => [m.px + (rnd() - 0.5) * (rc.spread ?? 0.35), m.pz + (rnd() - 0.5) * (rc.spread ?? 0.35)]); }
  group.add(buildInstanced(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.93, flatShading: true }), rockItems, true, true));

  // ---- grass tufts + wildflowers in meadows ----
  const grassItems = [];
  const grassPal = PALETTE.grass.map(CC);
  const meadowPts = meadowZones.map((m) => [m.x, m.z, m.r, Math.max(24, Math.round(m.r * 330))]);
  const flowerPos = [], flowerCol = [];
  for (const [cx, cz, rad, count] of meadowPts) {
    for (let i = 0; i < count; i++) {
      const a = rnd() * TAU, rr = Math.sqrt(rnd()) * rad; const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (distToTrack(x, z) < 0.028 || streamAccAt(x, z).dist < 0.03 || inWater(x, z, 14)) continue;
      const h = 0.026 + rnd() * 0.034, w = 0.011 + rnd() * 0.011;
      grassItems.push({ p: [x, groundY(x, z) - 0.002, z], s: [w, h, w], r: [(rnd() - 0.5) * 0.3, rnd() * 6, (rnd() - 0.5) * 0.3], c: grassPal[Math.floor(rnd() * grassPal.length)] });
      if (rnd() < 0.34) {
        const fx = x + (rnd() - 0.5) * 0.02, fz = z + (rnd() - 0.5) * 0.02;
        flowerPos.push(fx, groundY(fx, fz) + h + 0.012, fz); const fc = new THREE.Color(rnd() > 0.5 ? '#ffe7a3' : rnd() > 0.4 ? '#fff4da' : '#f2be5c'); flowerCol.push(fc.r, fc.g, fc.b);
      }
    }
  }
  group.add(buildInstanced(new THREE.ConeGeometry(1, 1, 4).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }), grassItems, false, false));
  const fg = new THREE.BufferGeometry();
  fg.setAttribute('position', new THREE.Float32BufferAttribute(flowerPos, 3));
  fg.setAttribute('color', new THREE.Float32BufferAttribute(flowerCol, 3));
  const flowers = new THREE.Points(fg, new THREE.PointsMaterial({ size: 0.026, map: makeSoftDotTexture(), vertexColors: true, transparent: true, opacity: 0.95, depthWrite: false, alphaTest: 0.15 }));
  flowers.frustumCulled = false; group.add(flowers);
  return { treeCount: trees.length, palmCount: palmSpots.length, setTreeClearing, setTreeCorridor };
}

// floating autumn leaves + dust motes
function buildDrift(group) {
  const rnd = mulberry32(777);
  const N = Math.round(clamp(170 * AREA_SCALE, 80, 300)); const pos = new Float32Array(N * 3), colr = new Float32Array(N * 3), seeds = [];
  const pal = PALETTE.drift.map((h) => new THREE.Color(h));
  for (let i = 0; i < N; i++) {
    pos[i * 3] = lerp(-HX, HX, rnd()); pos[i * 3 + 1] = 1.3 + rnd() * 2.4; pos[i * 3 + 2] = lerp(-HZ, HZ, rnd());
    const c = pal[i % pal.length]; colr[i * 3] = c.r; colr[i * 3 + 1] = c.g; colr[i * 3 + 2] = c.b;
    seeds.push({ baseX: pos[i * 3], baseZ: pos[i * 3 + 2], y: pos[i * 3 + 1], ph: rnd() * 10, sp: 0.25 + rnd() * 0.5 });
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.036, map: makeSoftDotTexture(), vertexColors: true, transparent: true, opacity: 0.62, depthWrite: false, blending: THREE.AdditiveBlending }));
  pts.frustumCulled = false; group.add(pts);
  return { update(time) {
    const arr = geo.attributes.position.array;
    for (let i = 0; i < N; i++) {
      const s = seeds[i];
      arr[i * 3] = s.baseX + Math.sin(time * s.sp * 0.5 + s.ph) * 0.5 + ((time * 0.045 * s.sp + s.ph) % 1.6) - 0.8;
      arr[i * 3 + 1] = s.y + Math.sin(time * s.sp + s.ph) * 0.16 - ((time * 0.03 * s.sp + s.ph * 0.1) % 0.5);
      arr[i * 3 + 2] = s.baseZ + Math.cos(time * s.sp * 0.4 + s.ph * 1.3) * 0.35;
    }
    geo.attributes.position.needsUpdate = true;
  } };
}

export function buildDecor(scene) {
  const group = new THREE.Group(); group.name = 'decor';
  scene.add(group);
  buildVillage(group);
  const flags = []; const centers = {}; const cows = [];
  const landmarkFns = { summit: buildSummit, vista: buildVistaDeck, bench: buildBench, cows: buildCows, limestone: buildLimestone };
  for (const lm of LANDMARKS) {
    const fn = landmarkFns[lm.kind]; if (!fn) continue;
    const res = fn(group, lm);
    if (lm.kind === 'summit' && res) { flags.push(...res.flags); centers.summit = res.center; }
    if (lm.kind === 'cows' && Array.isArray(res)) cows.push(...res);
  }
  buildSteps(group);
  const veg = buildVegetation(group);
  const setTreeClearing = veg.setTreeClearing, setTreeCorridor = veg.setTreeCorridor;
  const drift = buildDrift(group);
  // warm lamp glow near the village at dusk
  const lamp = new THREE.PointLight(0xffc27a, 0.6, 1.2, 2.0); lamp.position.set(START.x - 0.3, groundY(START.x - 0.3, START.z) + 0.16, START.z + 0.1); group.add(lamp);
  return {
    group, flags, centers, stats: veg, setTreeClearing, setTreeCorridor,
    update(time, dt) {
      for (const c of cows) {
        const u = c.userData;
        u.head.rotation.x = 0.38 + Math.sin(time * 0.9 + u.seed) * 0.28 + Math.max(0, Math.sin(time * 0.23 + u.seed * 2)) * 0.25;
        u.head.rotation.y = Math.sin(time * 0.35 + u.seed * 3) * 0.25;
        u.tail.rotation.z = Math.sin(time * 2.2 + u.seed) * 0.5;
      }
      for (const f of flags) {
        const p = f.mesh.geometry.attributes.position; const b = f.base;
        for (let i = 0; i < p.count; i++) {
          const x = b[i * 3]; const k = clamp((x + 0.0) / 0.09, 0, 1);
          p.array[i * 3 + 2] = Math.sin(x * 72 - time * 5.2 + f.seed) * 0.0075 * k + Math.sin(time * 2.4 + f.seed) * 0.002 * k;
          p.array[i * 3 + 1] = b[i * 3 + 1] + Math.sin(x * 48 - time * 4.1 + f.seed) * 0.002 * k;
        }
        p.needsUpdate = true;
      }
      drift.update(time);
    },
  };
}
