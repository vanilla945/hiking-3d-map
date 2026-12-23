import * as THREE from 'three';
import {
  DATA, SITE, CFG, HX, HZ, BASE_Y, groundY, worldY, sampleEle, rawSlope, smoothstep, clamp, lerp, RIVER, RIVER_LEVEL, WATER_Y, inRiverZone,
  fbm, valueNoise, gauss, distToTrack, streamAccAt, canvasTexture, makeSoftDotTexture,
} from './world.js';

const BY_ID = Object.fromEntries(DATA.media.map((m) => [m.id, m]));
const START = { x: DATA.track.x[0], z: DATA.track.z[0] };
const ELE_MIN = DATA.dem.elev.reduce((m, v) => Math.min(m, v), Infinity);
const ELE_MAX = DATA.dem.elev.reduce((m, v) => Math.max(m, v), -Infinity);

// Ground-material zones are derived from the journey's landmarks: cows/meadow keep forest open,
// limestone/summit expose pale rock, vista clearings soften the canopy, and so on.
const KIND_ZONES = {
  cows: [{ r: 0.40, meadow: 0.82, rock: 0.0 }],
  meadow: [{ r: 0.36, meadow: 0.78, rock: 0.0 }],
  limestone: [{ r: 0.25, meadow: 0.55, rock: 0.55 }],
  rock: [{ r: 0.25, meadow: 0.12, rock: 0.5 }],
  vista: [{ r: 0.22, meadow: 0.35, rock: 0.08 }],
  summit: [{ r: 0.24, meadow: 0.40, rock: 0.42 }],
  bench: [{ r: 0.17, meadow: 0.28, rock: 0.0 }],
};
const zoneList = [{ x: START.x, z: START.z, r: 0.28, meadow: 0.42, rock: 0.0 }];
for (const lm of (SITE.landmarks || [])) {
  const m = BY_ID[lm.media]; if (!m) continue;
  for (const z of (KIND_ZONES[lm.kind] || [])) zoneList.push({ x: m.px, z: m.pz, ...z, r: z.r * (lm.zoneScale || 1) });
}
for (const z of (SITE.zones || [])) {
  const m = z.media ? BY_ID[z.media] : null;
  if (m) zoneList.push({ x: m.px, z: m.pz, r: z.r ?? 0.25, meadow: z.meadow ?? 0, rock: z.rock ?? 0 });
  else if (typeof z.x === 'number' && typeof z.z === 'number') zoneList.push({ r: 0.25, meadow: 0, rock: 0, ...z });
}
export const LANDMARK_ZONES = zoneList;

const col = (hex) => new THREE.Color(hex);
const SEASON = ['autumn', 'spring', 'summer', 'winter'].includes(SITE.season) ? SITE.season : 'autumn';
const SURFACE = {
  autumn: { forestA: '#3e522c', forestB: '#665538', moss: '#4d6134', forestDeep: '#2d3f25', meadowA: '#899943', meadowB: '#c0aa5a' },
  spring: { forestA: '#40592f', forestB: '#6b5b3d', moss: '#53673b', forestDeep: '#2f4329', meadowA: '#95a54e', meadowB: '#cbb76c' },
  summer: { forestA: '#37512c', forestB: '#5e5238', moss: '#456035', forestDeep: '#283c24', meadowA: '#7e9643', meadowB: '#b5a658' },
  winter: { forestA: '#4a4d36', forestB: '#6d6047', moss: '#565a40', forestDeep: '#34372b', meadowA: '#9b9460', meadowB: '#c4b17b' },
}[SEASON];
const PAL = {
  ...Object.fromEntries(Object.entries(SURFACE).map(([k, v]) => [k, col(v)])),
  rockA: col('#87847b'), rockB: col('#c6c0b1'), rockC: col('#656764'),
  gravelA: col('#938f81'), gravelB: col('#beb6a1'),
  trail: col('#9a7650'),
};
const fmtDurShort = (sec) => { const tm = Math.round(sec / 60); return `${Math.floor(tm / 60)}H${String(tm % 60).padStart(2, '0')}M`; };
function mixC(out, a, b, t) { out.r = lerp(a.r, b.r, t); out.g = lerp(a.g, b.g, t); out.b = lerp(a.b, b.b, t); return out; }

export function terrainWeights(x, z, slope, ele) {
  const n1 = fbm(x * 1.55 + 4.1, z * 1.55 - 2.3, 4);
  const n2 = fbm(x * 4.6 + 8.2, z * 4.6 + 1.5, 3);
  const n3 = valueNoise(x * 13 + 3, z * 13 + 9);
  let meadow = smoothstep(0.55, 0.73, fbm(x * 0.95 + 31, z * 0.95 - 17, 3) * 0.66 + n2 * 0.34) * (1 - smoothstep(0.72, 1.15, slope));
  let rock = smoothstep(1.02, 1.55, slope);
  rock = Math.max(rock, smoothstep(ELE_MAX - 165, ELE_MAX + 25, ele) * (0.5 + 0.4 * n2));
  rock = Math.max(rock, smoothstep(0.72, 0.86, n2) * smoothstep(0.75, 1.1, slope) * 0.78);
  for (const zn of LANDMARK_ZONES) {
    const g = gauss(x, z, zn.x, zn.z, zn.r);
    meadow = Math.max(meadow, zn.meadow * g);
    rock = Math.max(rock, zn.rock * g);
    if (zn.rock > 0.3) meadow *= 1 - 0.75 * g;
  }
  meadow *= 1 - smoothstep(0.75, 1.2, slope);
  const sa = streamAccAt(x, z);
  let gravel = (1 - smoothstep(0.035, 0.09, sa.dist)) * (0.62 + 0.38 * n3);
  if (sa.dist > 0.16) gravel = 0;
  if (RIVER && inRiverZone(x, z)) {
    const bank = 1 - smoothstep(RIVER_LEVEL + 8, RIVER_LEVEL + 72, ele);
    gravel = Math.max(gravel, bank * 0.9);
    meadow *= 1 - bank * 0.78;
  }
  const trail = 1 - smoothstep(0.012, 0.03, distToTrack(x, z));
  rock = clamp(rock, 0, 0.95); gravel = clamp(gravel, 0, 0.9); meadow = clamp(meadow, 0, 0.92); const tr = clamp(trail, 0, 0.9);
  let sum = rock + gravel + meadow + tr;
  if (sum > 0.94) { const k = 0.94 / sum; rock *= k; gravel *= k; meadow *= k; }
  return { meadow, rock, gravel, trail: tr, n1, n2, n3 };
}

function vertexColor(x, z, ele, w) {
  const c = new THREE.Color();
  // forest floor: moss ↔ leaf litter
  mixC(c, PAL.forestA, PAL.forestB, smoothstep(0.34, 0.72, w.n2));
  mixC(c, c, PAL.moss, smoothstep(0.42, 0.75, w.n1) * 0.65);
  mixC(c, c, PAL.forestDeep, smoothstep(0.55, 0.85, 1 - w.n2) * 0.28);
  // meadow
  const mc = new THREE.Color(); mixC(mc, PAL.meadowA, PAL.meadowB, smoothstep(0.38, 0.76, w.n1 * 0.55 + w.n2 * 0.45));
  mixC(c, c, mc, w.meadow);
  // limestone
  const rc = new THREE.Color();
  mixC(rc, PAL.rockA, PAL.rockB, clamp(0.22 + 0.55 * w.n2 + 0.3 * (ele - (ELE_MIN + (ELE_MAX - ELE_MIN) * 0.72)) / Math.max(1, (ELE_MAX - ELE_MIN) * 0.24), 0, 1));
  mixC(rc, rc, PAL.rockC, smoothstep(0.56, 0.78, w.n3) * 0.55);
  mixC(c, c, rc, w.rock);
  // stream gravel
  const gc = new THREE.Color(); mixC(gc, PAL.gravelA, PAL.gravelB, w.n3);
  mixC(c, c, gc, w.gravel * 0.9);
  // trail dirt
  mixC(c, c, PAL.trail, w.trail * 0.85);
  // concavity AO
  const avg = (sampleEle(x + 0.04, z) + sampleEle(x - 0.04, z) + sampleEle(x, z + 0.04) + sampleEle(x, z - 0.04)) / 4;
  const conc = clamp((avg - ele) / 45, -0.25, 0.45);
  const ao = 1 - conc * 0.38 - 0.05 * (w.n2 - 0.5);
  // warm west-facing light
  const gx = rawSlope(x, z).gx;
  const warm = gx > 0 ? clamp(gx * 0.3, 0, 0.14) : 0;
  c.r = clamp(c.r * ao * (1 + warm * 0.9), 0, 1.4);
  c.g = clamp(c.g * ao * (1 + warm * 0.35), 0, 1.4);
  c.b = clamp(c.b * ao * (1 - warm * 0.25), 0, 1.4);
  return c;
}

export function buildTerrain(scene) {
  const SX = 176, SZ = 240;
  const geo = new THREE.BufferGeometry();
  const cols = SX + 1, rows = SZ + 1;
  const pos = new Float32Array(cols * rows * 3);
  const colr = new Float32Array(cols * rows * 3);
  const amat = new Float32Array(cols * rows * 4);
  let p = 0;
  for (let r = 0; r < rows; r++) {
    const z = -HZ + (2 * HZ) * r / SZ;
    for (let c = 0; c < cols; c++) {
      const x = -HX + (2 * HX) * c / SX;
      const ele = sampleEle(x, z);
      const y = worldY(x, z, ele);
      const slope = rawSlope(x, z).slope; // classify by the real DEM slope, not the diorama edge taper
      const w = terrainWeights(x, z, slope, ele);
      const cc = vertexColor(x, z, ele, w);
      pos[p * 3] = x; pos[p * 3 + 1] = y; pos[p * 3 + 2] = z;
      colr[p * 3] = cc.r; colr[p * 3 + 1] = cc.g; colr[p * 3 + 2] = cc.b;
      amat[p * 4] = w.meadow; amat[p * 4 + 1] = w.rock; amat[p * 4 + 2] = w.gravel; amat[p * 4 + 3] = w.trail;
      p++;
    }
  }
  const idx = new Uint32Array(SX * SZ * 6);
  let q = 0;
  for (let r = 0; r < SZ; r++) for (let c = 0; c < SX; c++) {
    const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
    idx[q++] = a; idx[q++] = d; idx[q++] = b; idx[q++] = b; idx[q++] = d; idx[q++] = e;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  geo.setAttribute('aMat', new THREE.BufferAttribute(amat, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0.0 });
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute vec4 aMat;\nvarying vec4 vMat;\nvarying vec3 vWPos;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvMat = aMat;\nvWPos = position;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec4 vMat;
varying vec3 vWPos;
float thash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float tn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); float a = thash(i), b = thash(i + vec2(1.0, 0.0)), c = thash(i + vec2(0.0, 1.0)), d = thash(i + vec2(1.0, 1.0)); return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }
float tf(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 3; i++) { s += a * tn(p); p = p * 2.03 + vec2(11.7, 5.3); a *= 0.5; } return s; }
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 p = vWPos.xz;
  float wM = vMat.x, wR = vMat.y, wG = vMat.z, wT = vMat.w;
  float wF = clamp(1.0 - wM - wR - wG - wT, 0.0, 1.0);
  // forest floor: leaf-litter mottling + fine speckle
  float nf = tf(p * 15.0);
  float fine = thash(floor(p * 145.0));
  float leaf = tn(p * 44.0);
  float dF = 0.80 + nf * 0.30 + (fine - 0.5) * 0.22 + smoothstep(0.72, 0.9, leaf) * 0.10;
  // meadow: grass-blade streaks
  float g1 = tn(p * vec2(72.0, 30.0));
  float g2 = tf(p * 10.0);
  float dM = 0.80 + 0.28 * g1 + 0.18 * g2;
  // limestone: sedimentary strata + vertical cracks
  float strata = 0.5 + 0.5 * sin(vWPos.y * 52.0 + tf(p * 5.0) * 9.0);
  float cr = tn(p * vec2(38.0, 14.0));
  float crack = smoothstep(0.70, 0.88, tn(p * 74.0));
  float dR = 0.80 + 0.25 * strata + 0.14 * cr - 0.14 * crack;
  // stream gravel: pebbles
  vec2 cell = floor(p * 92.0);
  float peb = thash(cell);
  float dG = 0.74 + 0.42 * peb + 0.10 * tn(p * 31.0);
  // packed trail dirt
  float dT = 0.84 + 0.20 * tn(p * vec2(78.0, 26.0)) + 0.10 * thash(floor(p * 160.0));
  float d = dF * wF + dM * wM + dR * wR + dG * wG + dT * wT;
  diffuseColor.rgb *= d;
  // warm autumn leaf flecks on the forest floor
  float fleck = smoothstep(0.80, 0.93, tn(p * 96.0));
  diffuseColor.rgb += vec3(0.11, 0.055, 0.012) * fleck * wF;
}
`);
  };
  mat.customProgramCacheKey = () => 'qishutang-terrain-detail-v2';
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'terrain';
  scene.add(mesh);
  return mesh;
}

// ---------- diorama skirt + plinth ----------
function strataColor(y, topY, wobble) {
  const depth = topY - y; // 0 at top edge, larger down
  const n = 0.5 + 0.5 * Math.sin((y * 9.5) + wobble * 5.0 + Math.sin(y * 23.0 + wobble * 9.0) * 0.4);
  const c = new THREE.Color();
  if (depth < 0.05) c.set('#3d3024');
  else if (depth < 0.1 + wobble * 0.02) c.set('#7a5a3c');
  else {
    const t = smoothstep(0.1, 0.75, -y) * 0.55 + n * 0.45;
    c.set('#7c776c').lerp(new THREE.Color('#b0a996'), clamp(t));
    if (t < 0.28) c.lerp(new THREE.Color('#565552'), 0.6);
    if (y < 0.2) c.lerp(new THREE.Color('#4a4d50'), smoothstep(0.2, 0.06, y));
  }
  c.multiplyScalar(0.9 + 0.16 * valueNoise(wobble * 31.0, y * 24.0));
  return c;
}

export function buildBase(scene) {
  const group = new THREE.Group();
  const N = 96;
  const positions = [], colors = [], indices = [];
  let v = 0;
  const edges = [
    { fx: (t) => -HX + 2 * HX * t, fz: () => HZ, nx: 0, nz: 1 },   // front (+z)
    { fx: (t) => HX - 2 * HX * t, fz: () => -HZ, nx: 0, nz: -1 },  // back (-z)
    { fx: () => HX, fz: (t) => HZ - 2 * HZ * t, nx: 1, nz: 0 },    // right (+x)
    { fx: () => -HX, fz: (t) => -HZ + 2 * HZ * t, nx: -1, nz: 0 }, // left (-x)
  ];
  for (let e = 0; e < edges.length; e++) {
    const ed = edges[e];
    for (let i = 0; i <= N; i++) {
      const t = i / N; const x = ed.fx(t), z = ed.fz(t); const top = groundY(x, z);
      const cTop = strataColor(top, top, x * 0.7 + z * 0.4);
      const cBot = strataColor(BASE_Y, top, x * 0.7 + z * 0.4);
      positions.push(x, top, z, x, BASE_Y, z);
      colors.push(cTop.r, cTop.g, cTop.b, cBot.r, cBot.g, cBot.b);
    }
    for (let i = 0; i < N; i++) {
      const a = v + i * 2, b = a + 1, c = a + 2, d = a + 3;
      if (ed.nx + ed.nz > 0) { indices.push(a, b, c, c, b, d); } else { indices.push(a, c, b, c, d, b); }
    }
    v += (N + 1) * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const skirt = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0.02, side: THREE.DoubleSide }));
  skirt.receiveShadow = true; skirt.name = 'skirt';
  group.add(skirt);

  // walnut plinth with brass inlay
  const wood = new THREE.MeshStandardMaterial({ color: 0x3a2b20, roughness: 0.5, metalness: 0.16 });
  const brass = new THREE.MeshStandardMaterial({ color: 0xc99c58, roughness: 0.3, metalness: 0.85 });
  const PW = 2 * HX + 0.14, PD = 2 * HZ + 0.14, PH = 0.25, yC = BASE_Y - PH / 2;
  const plinth = new THREE.Mesh(new THREE.BoxGeometry(PW, PH, PD), wood);
  plinth.position.set(0, yC, 0); plinth.castShadow = true; plinth.receiveShadow = true;
  group.add(plinth);
  const trimY = [BASE_Y - 0.012, BASE_Y - PH + 0.012];
  for (const y of trimY) {
    const t = 0.028;
    for (const [w, d, x, z] of [[PW + 0.01, t, 0, PD / 2 + 0.005], [PW + 0.01, t, 0, -PD / 2 - 0.005], [t, PD + 0.01, PW / 2 + 0.005, 0], [t, PD + 0.01, -PW / 2 - 0.005, 0]]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, t, d), brass);
      m.position.set(x, y, z); group.add(m);
    }
  }
  // front plaque with engraved title
  const plaqueTex = canvasTexture(1024, 192, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#3a2a1d'); g.addColorStop(1, '#241911');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(214,171,102,0.85)'; ctx.lineWidth = 5; ctx.strokeRect(12, 12, w - 24, h - 24);
    ctx.fillStyle = '#e7c07a'; ctx.textBaseline = 'middle';
    const titleTxt = SITE.plaqueTitle || SITE.title || '山野徒步';
    const subTxt = SITE.plaqueSub || `${DATA.summary.date}  ·  ${DATA.summary.distKm.toFixed(2)} KM  ·  ${fmtDurShort(DATA.summary.duration)}`;
    let fs = 74; ctx.font = `600 ${fs}px "Songti SC","STSong","Noto Serif SC",serif`;
    while (ctx.measureText(titleTxt).width > 610 && fs > 34) { fs -= 4; ctx.font = `600 ${fs}px "Songti SC","STSong","Noto Serif SC",serif`; }
    ctx.textAlign = 'left'; ctx.fillText(titleTxt, 54, h * 0.47);
    ctx.font = '500 28px "Avenir Next","PingFang SC",sans-serif';
    ctx.fillStyle = 'rgba(231,192,122,0.85)';
    ctx.textAlign = 'right'; ctx.fillText(subTxt, w - 54, h * 0.52);
  });
  const plaque = new THREE.Mesh(new THREE.PlaneGeometry(1.28, 0.24), new THREE.MeshBasicMaterial({ map: plaqueTex, toneMapped: false }));
  plaque.position.set(0, yC, -HZ - 0.072); plaque.rotation.y = Math.PI; group.add(plaque);
  // second plaque on the west face (clearly readable from the north-west overview)
  const plaqueW = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 0.195), new THREE.MeshBasicMaterial({ map: plaqueTex, toneMapped: false }));
  plaqueW.position.set(-HX - 0.073, yC, 0.3); plaqueW.rotation.y = -Math.PI / 2; group.add(plaqueW);
  // small brass corner studs
  const studGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.012, 16);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const stud = new THREE.Mesh(studGeo, brass);
    stud.rotation.x = Math.PI / 2; stud.position.set(sx * (PW / 2 - 0.06), yC, sz * (PD / 2 + 0.006)); group.add(stud);
  }
  scene.add(group);
  return group;
}

// ---------- sky, fog, lights ----------
export function buildSkyAndLights(scene, renderer) {
  const sunDir = new THREE.Vector3(-7.0, 8.2, 5.2).normalize();
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uTime: { value: 0 },
      cTop: { value: new THREE.Color('#1a3147') },
      cMid: { value: new THREE.Color('#7493a8') },
      cHorizon: { value: new THREE.Color('#f2c79b') },
      cSun: { value: new THREE.Color('#ffd9a0') },
      cVoid: { value: new THREE.Color('#0e1a22') },
      cVoid2: { value: new THREE.Color('#2b4250') },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uSunDir; uniform float uTime; uniform vec3 cTop, cMid, cHorizon, cSun, cVoid, cVoid2; varying vec3 vDir;
      float h21(vec2 p){ p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.7); return fract(p.x * p.y); }
      float n2(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }
      float fb(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4; i++) { s += a * n2(p); p = p * 2.02 + vec2(3.1, 7.7); a *= 0.5; } return s; }
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, -0.2, 1.0);
        vec3 c = mix(cHorizon, cMid, smoothstep(-0.02, 0.22, h));
        c = mix(c, cTop, smoothstep(0.18, 0.78, h));
        float sd = max(dot(d, normalize(uSunDir)), 0.0);
        c += cSun * (pow(sd, 5.0) * 0.26 + pow(sd, 40.0) * 0.42 + pow(sd, 420.0) * 1.7);
        if (d.y > 0.005) {
          vec2 cp = d.xz / (d.y + 0.24);
          float f = fb(cp * 1.15 + vec2(2.4, 0.6));
          float f2 = fb(cp * 2.9 + vec2(-uTime * 0.006, 1.2));
          float cl = smoothstep(0.50, 0.78, f * 0.72 + f2 * 0.36);
          vec3 cc = mix(vec3(0.70, 0.75, 0.82), vec3(1.0, 0.95, 0.88), smoothstep(0.35, 0.8, f));
          cc += cSun * pow(sd, 3.0) * 0.35;
          float fade = smoothstep(0.01, 0.2, d.y);
          c = mix(c, cc, cl * fade * 0.74);
        }
        // deep blue-teal studio backdrop below the horizon, so the diorama floats
        float below = smoothstep(0.07, -0.06, h);
        vec3 back = mix(cVoid, cVoid2, smoothstep(-0.85, 0.03, h));
        back += cSun * (pow(sd, 5.0) * 0.12 + pow(sd, 22.0) * 0.10);
        c = mix(c, back, below);
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(60, 40, 24), skyMat);
  sky.name = 'sky'; sky.frustumCulled = false;
  scene.add(sky);
  scene.fog = new THREE.FogExp2(0x9aa6ad, 0.011);

  const hemi = new THREE.HemisphereLight(0xc6deef, 0x7a644c, 1.28);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd6a6, 3.25);
  sun.position.copy(sunDir).multiplyScalar(11);
  sun.target.position.set(0.1, 1.2, 0.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -5.8; sun.shadow.camera.right = 5.8;
  sun.shadow.camera.top = 6.2; sun.shadow.camera.bottom = -6.2;
  sun.shadow.camera.near = 2; sun.shadow.camera.far = 26;
  sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.035; sun.shadow.radius = 3;
  scene.add(sun); scene.add(sun.target);
  const fill = new THREE.DirectionalLight(0x8fb8dd, 0.55);
  fill.position.set(5, 4, -5); scene.add(fill);
  return { sun, hemi, fill, skyMat, sunDir };
}

// ---------- water ----------
function chaikin(pts, iters = 2) {
  let a = pts.map((p) => [p[0], p[1], p[2] ?? 0]);
  for (let k = 0; k < iters; k++) {
    const b = [a[0]];
    for (let i = 0; i < a.length - 1; i++) {
      const p = a[i], q = a[i + 1];
      b.push([p[0] * 0.75 + q[0] * 0.25, p[1] * 0.75 + q[1] * 0.25, p[2] * 0.75 + q[2] * 0.25]);
      b.push([p[0] * 0.25 + q[0] * 0.75, p[1] * 0.25 + q[1] * 0.75, p[2] * 0.25 + q[2] * 0.75]);
    }
    b.push(a[a.length - 1]); a = b;
  }
  return a;
}

function makeWaterTexture() {
  return canvasTexture(256, 128, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#2e6f82'); g.addColorStop(0.5, '#3f8ea1'); g.addColorStop(1, '#2f7488');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    for (let i = 0; i < 46; i++) {
      const x = rnd() * w, y = rnd() * h, len = 20 + rnd() * 70, a = 0.06 + rnd() * 0.22;
      ctx.strokeStyle = rnd() > 0.35 ? `rgba(205,240,242,${a})` : `rgba(15,55,70,${a * 1.2})`;
      ctx.lineWidth = 1 + rnd() * 2.2; ctx.beginPath();
      ctx.moveTo(x, y); ctx.bezierCurveTo(x + len * 0.3, y - 5, x + len * 0.6, y + 5, x + len, y);
      ctx.stroke();
    }
  }, { repeat: true });
}

export function buildWater(scene) {
  const group = new THREE.Group(); group.name = 'water';
  const tex = makeWaterTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, opacity: 0.93, roughness: 0.16, metalness: 0.12,
    emissive: 0x0b3341, emissiveIntensity: 0.32, side: THREE.DoubleSide, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
  });
  const paths = [];
  DATA.streams.forEach((st, si) => {
    const pts = chaikin(st, 2);
    paths.push(pts);
    const positions = [], uvs = [], colors = [], indices = [];
    let len = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]; const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      let tx = b[0] - a[0], tz = b[1] - a[1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
      const px = -tz, pz = tx;
      if (i > 0) len += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
      const acc = Math.max(12, p[2]);
      const w = 0.011 + 0.036 * clamp(Math.log2(acc / 12) / 7.5, 0, 1) * (0.85 + 0.15 * Math.sin(i * 1.7));
      for (const s of [-1, 1]) {
        const x = p[0] + px * w * s, z = p[1] + pz * w * s;
        positions.push(x, groundY(x, z) + 0.02, z);
        uvs.push(s < 0 ? 0 : 1, len / 0.6);
        colors.push(1, 1, 1);
      }
      if (i < pts.length - 1) { const k = i * 2; indices.push(k, k + 1, k + 2, k + 2, k + 1, k + 3); }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices); geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2; mesh.name = 'stream' + si;
    group.add(mesh);
  });
  scene.add(group);

  // flow sparkles riding downstream
  const spTex = makeSoftDotTexture();
  const sparkles = [];
  const rnd = (() => { let s = 99; return () => (s = (s * 48271) % 2147483647) / 2147483647; })();
  const mainPaths = paths.slice(0, 5).filter((p) => p.length > 4);
  const sMat = new THREE.SpriteMaterial({ map: spTex, color: 0xd9f6ff, transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending });
  for (let i = 0; i < 90 && mainPaths.length; i++) {
    const path = mainPaths[i % mainPaths.length];
    const sp = new THREE.Sprite(sMat.clone());
    sp.renderOrder = 4; sp.userData = { path, u: rnd(), speed: 0.025 + rnd() * 0.04, size: 0.012 + rnd() * 0.018, seed: rnd() * 10 };
    group.add(sp); sparkles.push(sp);
  }
  function samplePath(path, u) {
    const fi = clamp(u) * (path.length - 1); const i = Math.min(path.length - 2, Math.floor(fi)); const f = fi - i;
    const x = lerp(path[i][0], path[i + 1][0], f), z = lerp(path[i][1], path[i + 1][1], f);
    return [x, groundY(x, z) + 0.035, z];
  }
  return {
    group, tex, paths,
    update(dt, time) {
      tex.offset.y -= dt * 0.16;
      for (const sp of sparkles) {
        const d = sp.userData; d.u += d.speed * dt; if (d.u > 1) d.u -= 1;
        const p = samplePath(d.path, d.u); sp.position.set(p[0], p[1], p[2]);
        const tw = 0.55 + 0.45 * Math.sin(time * 3.2 + d.seed * 5.0);
        sp.scale.setScalar(d.size * (0.8 + 0.4 * tw));
        sp.material.opacity = 0.22 + 0.5 * tw;
      }
    },
  };
}


// ---------- large river / reservoir (optional, site.json -> river) ----------
function makeRiverTexture() {
  return canvasTexture(512, 512, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#235f6c'); g.addColorStop(0.45, '#2f7b87'); g.addColorStop(0.75, '#276d7a'); g.addColorStop(1, '#1f5866');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    const rnd = (() => { let s = 913; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    for (let i = 0; i < 170; i++) {
      const x = rnd() * w, y = rnd() * h, len = 40 + rnd() * 190, a = 0.035 + rnd() * 0.13;
      ctx.strokeStyle = rnd() > 0.32 ? `rgba(214,244,242,${a})` : `rgba(12,58,72,${a * 1.3})`;
      ctx.lineWidth = 1 + rnd() * 3; ctx.beginPath();
      ctx.moveTo(x, y); ctx.bezierCurveTo(x + len * 0.3, y - 7, x + len * 0.65, y + 6, x + len, y + 2); ctx.stroke();
    }
    for (let i = 0; i < 60; i++) { // glints
      const x = rnd() * w, y = rnd() * h;
      ctx.fillStyle = `rgba(225,250,246,${0.07 + rnd() * 0.15})`;
      ctx.beginPath(); ctx.ellipse(x, y, 3 + rnd() * 9, 0.8 + rnd() * 1.4, 0, 0, Math.PI * 2); ctx.fill();
    }
  }, { repeat: true });
}

function makeBoat(color, cabinColor) {
  const g = new THREE.Group();
  const hull = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.018, 0.032), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
  hull.position.y = 0.012; g.add(hull);
  const bow = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.045, 4), new THREE.MeshStandardMaterial({ color, roughness: 0.6 }));
  bow.rotation.z = -Math.PI / 2; bow.rotation.x = Math.PI / 4; bow.position.set(0.07, 0.012, 0); g.add(bow);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.022, 0.024), new THREE.MeshStandardMaterial({ color: cabinColor, roughness: 0.55 }));
  cabin.position.set(-0.008, 0.032, 0); g.add(cabin);
  const top = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.01, 0.018), new THREE.MeshStandardMaterial({ color: '#d8d2c4', roughness: 0.6 }));
  top.position.set(-0.012, 0.047, 0); g.add(top);
  // soft wake trailing behind
  const wakeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
  const wake = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.05), wakeMat);
  wake.rotation.x = -Math.PI / 2; wake.position.set(-0.12, 0.004, 0); g.add(wake);
  g.traverse((o) => { if (o.isMesh && o !== wake) o.castShadow = true; });
  return g;
}

export function buildRiver(scene) {
  if (!RIVER) return null;
  const tex = makeRiverTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: tex, transparent: true, opacity: 0.94, roughness: 0.24, metalness: 0.12,
    emissive: 0x0a2f3b, emissiveIntensity: 0.28, side: THREE.DoubleSide, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  });
  const group = new THREE.Group(); group.name = 'river';
  const NRX = 150, NRZ = 112;
  const pos = [], uvs = [], idx = [];
  const vBase = []; // vertex index grid cache
  const key = (i, j) => i * (NRZ + 1) + j;
  const addVert = (i, j) => {
    const x = -HX + 2 * HX * i / NRX, z = -HZ + 2 * HZ * j / NRZ;
    pos.push(x, WATER_Y, z); uvs.push(x / 1.15, z / 1.15);
    return pos.length / 3 - 1;
  };
  const cache = new Map();
  const vert = (i, j) => { const k = key(i, j); if (!cache.has(k)) cache.set(k, addVert(i, j)); return cache.get(k); };
  const blend = RIVER.bankBlend ?? 26;
  for (let i = 0; i < NRX; i++) for (let j = 0; j < NRZ; j++) {
    const x0 = -HX + 2 * HX * (i + 0.5) / NRX, z0 = -HZ + 2 * HZ * (j + 0.5) / NRZ;
    if (!inRiverZone(x0, z0)) continue;
    // include the quad if any corner is at/below the bank blend threshold
    const e1 = sampleEle(x0 - HX / NRX, z0 - HZ / NRZ), e2 = sampleEle(x0 + HX / NRX, z0 - HZ / NRZ);
    const e3 = sampleEle(x0 - HX / NRX, z0 + HZ / NRZ), e4 = sampleEle(x0 + HX / NRX, z0 + HZ / NRZ);
    if (Math.min(e1, e2, e3, e4) > RIVER_LEVEL + blend) continue;
    const a = vert(i, j), b = vert(i + 1, j), c = vert(i, j + 1), d = vert(i + 1, j + 1);
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  const nrm = new Float32Array(pos.length); for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  const mesh = new THREE.Mesh(geo, mat); mesh.renderOrder = 2.2; mesh.name = 'riverSurface'; mesh.receiveShadow = false; mesh.castShadow = false;
  group.add(mesh);

  // two slow boats drifting on the reservoir
  const boatDefs = RIVER.boats || [
    { x: 1.45, z: 1.02, dirX: 0.98, dirZ: 0.17, span: 0.42, speed: 0.014, hull: '#2f5866', cabin: '#e4dccb' },
    { x: 0.05, z: 1.19, dirX: 0.95, dirZ: 0.30, span: 0.32, speed: 0.010, hull: '#8c3a2c', cabin: '#efe6d3' },
  ].filter((b) => inRiverZone(b.x, b.z) && sampleEle(b.x, b.z) < RIVER_LEVEL);
  const boats = boatDefs.map((b, k) => {
    const g = makeBoat(b.hull, b.cabin); g.scale.setScalar(1.35); g.rotation.y = -Math.atan2(b.dirZ, b.dirX) + Math.PI / 2;
    group.add(g); return { ...b, g, ph: k * 2.1 };
  });
  scene.add(group);
  return {
    group, mesh, tex,
    update(dt, time) {
      tex.offset.x += dt * 0.006; tex.offset.y -= dt * 0.012;
      for (const b of boats) {
        const t = (time * b.speed + b.ph) % 2; const s = t < 1 ? t : 2 - t; // ping-pong 0..1
        const off = (s - 0.5) * 2 * b.span;
        const x = b.x + b.dirX * off, z = b.z + b.dirZ * off;
        const onWater = inRiverZone(x, z) && sampleEle(x, z) < RIVER_LEVEL - 4;
        b.g.visible = onWater;
        b.g.position.set(x, WATER_Y + 0.004 + Math.sin(time * 1.7 + b.ph) * 0.002, z);
        b.g.rotation.y = -Math.atan2(b.dirZ, b.dirX) + Math.PI / 2;
        b.g.rotation.z = Math.sin(time * 1.3 + b.ph) * 0.02;
      }
    },
  };
}
