import * as THREE from 'three';
import { SITE, makeGlowTexture, clamp, lerp, TAU } from './world.js';

const U = 0.024; // world units (km) per voxel unit -> about 0.195 km in the diorama
const UNIT = new THREE.BoxGeometry(1, 1, 1);
const LENS_GEO = new THREE.CylinderGeometry(1, 1, 1, 14);

const COL = {
  pants: '#ebe2cf', pantsShade: '#ddd3bd', cuff: '#f6f0e2', pocket: '#d2c7b0',
  jacket: '#273548', jacketLight: '#33455e', jacketDark: '#1a2433', zip: '#cdbb96',
  skin: '#f1c39b', skinShade: '#dfa980', blush: '#f09d86',
  hair: '#241d1e', hairHi: '#382c2c',
  boot: '#25262b', sole: '#4a4b51', lace: '#9a9ba2',
  pack: '#ee5f31', packLight: '#fa8048', packPocket: '#343a43', packPanel: '#7f8a93', strap: '#252a32',
  bottle: '#3f929e', cam: '#25272c', camLight: '#3c4048', lens: '#121316', glass: '#6aa5c4',
};
// outfit colors from the user's reference photo (data/site.json -> character)
for (const [k, v] of Object.entries(SITE.character || {})) { if (v && k in COL) COL[k] = v; }

export class Hiker {
  constructor() {
    this.outer = new THREE.Group(); this.outer.scale.setScalar(U); this.outer.name = 'hiker';
    this.rig = new THREE.Group(); this.outer.add(this.rig);
    this.legsRoot = new THREE.Group(); this.rig.add(this.legsRoot);
    this.upper = new THREE.Group(); this.rig.add(this.upper);
    this.mats = new Map();
    this.meshes = [];

    this._buildLegs();
    this._buildUpper();
    this._buildHead();
    this._buildArms();
    this._buildPack();
    this._buildCamera();

    this.flashTex = makeGlowTexture();
    this.flashMat = new THREE.SpriteMaterial({ map: this.flashTex, color: 0xfff3d6, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false });
    this.flashSprite = new THREE.Sprite(this.flashMat); this.flashSprite.scale.setScalar(0.5); this.flashSprite.position.set(0, 6.25, 1.72); this.flashSprite.renderOrder = 20; this.upper.add(this.flashSprite);

    this.phase = 0;
    this.blinkTimer = 2.2; this.blinkLeft = 0;
    this.wasCamera = false; this.flashAt = -10;
    this.heading = 0;
    this.cur = { upperY: 0, hipLx: 0, hipRx: 0, hipLz: 0, hipRz: 0, kneeL: 0, kneeR: 0, shLx: 0, shRx: 0, shLz: 0, shRz: 0, elL: 0, elR: 0, headX: 0, headY: 0, headZ: 0, rigX: 0 };
    this.packPos = new THREE.Vector3(0, 5.16, -1.0); this.packRot = new THREE.Vector3(0, 0, 0);
  }

  _m(color, rough = 0.86, extra = {}) {
    const k = color + '|' + rough + '|' + JSON.stringify(extra);
    if (!this.mats.has(k)) this.mats.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0, ...extra }));
    return this.mats.get(k);
  }
  _box(parent, w, h, d, color, x, y, z, o = {}) {
    const m = new THREE.Mesh(UNIT, o.mat || this._m(color, o.rough ?? 0.86, o.extra || {}));
    m.scale.set(w, h, d); m.position.set(x, y, z);
    if (o.rx) m.rotation.x = o.rx; if (o.ry) m.rotation.y = o.ry; if (o.rz) m.rotation.z = o.rz;
    m.castShadow = o.shadow !== false; m.receiveShadow = false; parent.add(m); this.meshes.push(m); return m;
  }
  _cyl(parent, r, h, color, x, y, z, o = {}) {
    const m = new THREE.Mesh(LENS_GEO, o.mat || this._m(color, o.rough ?? 0.6));
    m.scale.set(r, h, r); m.position.set(x, y, z); if (o.rx) m.rotation.x = o.rx; if (o.ry) m.rotation.y = o.ry; if (o.rz) m.rotation.z = o.rz;
    m.castShadow = o.shadow !== false; parent.add(m); this.meshes.push(m); return m;
  }

  _buildLegs() {
    const mkLeg = (side) => {
      const hip = new THREE.Group(); hip.position.set(side * 0.5, 3.78, 0); this.legsRoot.add(hip);
      this._box(hip, 0.96, 1.68, 0.98, COL.pants, 0, -0.84, 0);
      this._box(hip, 0.1, 0.46, 0.5, COL.pocket, side * 0.48, -0.92, 0.02); // cargo pocket
      this._box(hip, 0.98, 0.12, 1.0, COL.pantsShade, 0, -1.62, 0);
      const knee = new THREE.Group(); knee.position.set(0, -1.68, 0); hip.add(knee);
      this._box(knee, 0.86, 1.45, 0.9, COL.pantsShade, 0, -0.72, 0);
      this._box(knee, 0.9, 0.2, 0.94, COL.cuff, 0, -1.3, 0);
      this._box(knee, 0.94, 0.3, 0.94, COL.boot, 0, -1.48, 0.02);
      this._box(knee, 0.98, 0.5, 1.18, COL.boot, 0, -1.73, 0.14);
      this._box(knee, 1.02, 0.13, 1.26, COL.sole, 0, -2.03, 0.14);
      this._box(knee, 0.66, 0.06, 0.08, COL.lace, 0, -1.66, 0.5);
      this._box(knee, 0.66, 0.06, 0.08, COL.lace, 0, -1.82, 0.6);
      return { hip, knee };
    };
    this.legL = mkLeg(-1); this.legR = mkLeg(1);
  }

  _buildUpper() {
    // pelvis + torso
    this._box(this.upper, 1.72, 0.66, 1.0, COL.pants, 0, 4.08, 0);
    this._box(this.upper, 1.96, 1.84, 1.06, COL.jacket, 0, 5.04, 0);
    this._box(this.upper, 2.0, 0.22, 1.1, COL.jacketDark, 0, 4.2, 0);
    this._box(this.upper, 0.3, 0.34, 1.08, COL.jacketDark, 0, 4.22, 0); // waist buckle
    this._box(this.upper, 0.07, 1.45, 0.05, COL.zip, 0, 5.08, 0.535);
    this._box(this.upper, 0.62, 0.36, 0.045, COL.jacketLight, 0.48, 5.36, 0.54);
    this._box(this.upper, 0.5, 0.06, 0.055, COL.jacketLight, 0.48, 5.56, 0.55);
    // pack straps on the chest
    for (const s of [-1, 1]) {
      this._box(this.upper, 0.2, 1.55, 0.07, COL.strap, s * 0.6, 5.36, 0.56);
      this._box(this.upper, 0.26, 0.16, 0.09, COL.strap, s * 0.6, 5.92, 0.57);
      this._box(this.upper, 0.12, 0.12, 0.085, COL.pack, s * 0.6, 5.1, 0.585);
    }
    this._box(this.upper, 1.05, 0.09, 0.06, COL.strap, 0, 5.52, 0.585);
    // collar and neck
    this._box(this.upper, 1.22, 0.24, 0.84, COL.jacketLight, 0, 5.98, 0);
    this._box(this.upper, 0.62, 0.22, 0.56, COL.cuff, 0, 6.04, 0.2);
    this._box(this.upper, 0.55, 0.36, 0.55, COL.skinShade, 0, 6.12, 0);
  }

  _buildHead() {
    const g = new THREE.Group(); g.position.set(0, 6.16, 0); this.upper.add(g); this.head = g;
    // head cube
    this._box(g, 1.78, 1.62, 1.62, COL.skin, 0, 0.86, 0);
    this._box(g, 0.16, 0.34, 0.28, COL.skinShade, -0.95, 0.84, 0.0);
    this._box(g, 0.16, 0.34, 0.28, COL.skinShade, 0.95, 0.84, 0.0);
    // hair
    this._box(g, 1.94, 0.52, 1.82, COL.hair, 0, 1.68, -0.04);
    this._box(g, 1.9, 1.32, 0.42, COL.hair, 0, 1.04, -0.72);
    this._box(g, 0.2, 0.82, 1.32, COL.hair, -0.9, 1.32, -0.2);
    this._box(g, 0.2, 0.82, 1.32, COL.hair, 0.9, 1.32, -0.2);
    // tousled fringe
    this._box(g, 0.64, 0.36, 0.16, COL.hair, -0.54, 1.49, 0.79, { rz: -0.06 });
    this._box(g, 0.5, 0.27, 0.16, COL.hairHi, 0.05, 1.52, 0.8);
    this._box(g, 0.52, 0.4, 0.16, COL.hair, 0.6, 1.47, 0.79, { rz: 0.07 });
    this._box(g, 0.22, 0.2, 0.15, COL.hairHi, -0.12, 1.36, 0.82);
    this._box(g, 0.16, 0.32, 0.16, COL.hair, 0.1, 2.04, 0.08, { rz: 0.35 });
    // eyebrows
    this._box(g, 0.36, 0.08, 0.05, COL.hair, -0.4, 1.23, 0.825, { rz: 0.05 });
    this._box(g, 0.36, 0.08, 0.05, COL.hair, 0.4, 1.23, 0.825, { rz: -0.05 });
    // eyes (groups scale on blink)
    this.eyes = [];
    const mkEye = (sx) => {
      const e = new THREE.Group(); e.position.set(sx * 0.4, 0.93, 0.82); g.add(e);
      this._box(e, 0.35, 0.35, 0.05, '#fbf7ee', 0, 0, 0, { shadow: false, rough: 0.5 });
      this._box(e, 0.21, 0.27, 0.06, '#2b1d18', sx * -0.015, -0.01, 0.02, { shadow: false, rough: 0.4 });
      this._box(e, 0.075, 0.085, 0.07, '#ffffff', sx * -0.015 + 0.055, 0.06, 0.03, { shadow: false, rough: 0.3 });
      this._box(e, 0.04, 0.04, 0.07, '#ffffff', sx * -0.015 - 0.045, -0.055, 0.03, { shadow: false, rough: 0.3 });
      this.eyes.push(e);
    };
    mkEye(-1); mkEye(1);
    // nose, cheeks
    this._box(g, 0.16, 0.17, 0.13, COL.skinShade, 0, 0.66, 0.87, { shadow: false });
    this.blush = [-1, 1].map((sx) => this._box(g, 0.25, 0.11, 0.04, COL.blush, sx * 0.64, 0.56, 0.822, { shadow: false, rough: 0.9, extra: { transparent: true, opacity: 0.55 } }));
    // mouth: closed smile + open smile
    this.mouthClosed = new THREE.Group(); g.add(this.mouthClosed);
    this._box(this.mouthClosed, 0.34, 0.075, 0.05, '#9a4b44', 0, 0.39, 0.825, { shadow: false });
    this._box(this.mouthClosed, 0.075, 0.06, 0.05, '#9a4b44', -0.195, 0.435, 0.825, { shadow: false });
    this._box(this.mouthClosed, 0.075, 0.06, 0.05, '#9a4b44', 0.195, 0.435, 0.825, { shadow: false });
    this.mouthOpen = new THREE.Group(); this.mouthOpen.visible = false; g.add(this.mouthOpen);
    this._box(this.mouthOpen, 0.29, 0.17, 0.05, '#6d2b26', 0, 0.385, 0.826, { shadow: false });
    this._box(this.mouthOpen, 0.17, 0.055, 0.055, '#d97a70', 0, 0.33, 0.83, { shadow: false });
  }

  _buildArms() {
    const mkArm = (side) => {
      const sh = new THREE.Group(); sh.position.set(side * 1.22, 5.62, 0); this.upper.add(sh);
      this._box(sh, 0.7, 0.42, 0.74, COL.jacketLight, 0, -0.08, 0);
      this._box(sh, 0.62, 1.35, 0.68, COL.jacket, 0, -0.66, 0);
      this._box(sh, 0.66, 0.16, 0.72, COL.jacketLight, 0, -1.26, 0);
      const el = new THREE.Group(); el.position.set(0, -1.3, 0); sh.add(el);
      this._box(el, 0.56, 1.1, 0.62, COL.jacketLight, 0, -0.52, 0);
      this._box(el, 0.6, 0.17, 0.66, COL.cuff, 0, -1.03, 0);
      this._box(el, 0.5, 0.4, 0.54, COL.skin, 0, -1.32, 0);
      return { sh, el };
    };
    this.armL = mkArm(-1); this.armR = mkArm(1);
  }

  _buildPack() {
    const p = new THREE.Group(); this.pack = p; this.rig.add(p);
    this._box(p, 1.72, 1.95, 0.95, COL.pack, 0, 0, 0);
    this._box(p, 1.8, 0.52, 1.03, COL.packLight, 0, 0.79, 0.01);
    this._box(p, 1.78, 0.14, 1.0, COL.jacketDark, 0, 0.42, 0.0);
    this._box(p, 1.02, 0.74, 0.24, COL.packPanel, 0, -0.28, -0.5);
    this._box(p, 0.78, 0.42, 0.2, COL.packPocket, 0, -0.37, -0.61);
    this._box(p, 0.56, 0.1, 0.05, COL.packLight, 0, -0.08, -0.72);
    this._box(p, 0.28, 0.16, 0.05, COL.packLight, 0, -0.28, -0.72);
    for (const s of [-1, 1]) {
      this._box(p, 0.18, 1.85, 0.06, COL.strap, s * 0.72, 0.02, -0.49);
      this._box(p, 0.26, 0.36, 0.42, COL.pack, s * 0.94, -0.52, 0.05); // side pockets
      this._box(p, 0.12, 0.14, 0.3, COL.strap, s * 1.03, -0.52, 0.05);
    }
    // bottle in side pocket
    this._cyl(p, 0.15, 0.52, COL.bottle, 0.98, -0.2, 0.34, { rough: 0.4 });
    this._cyl(p, 0.11, 0.14, COL.camLight, 0.98, 0.13, 0.34, { rough: 0.4 });
    p.position.set(0, 5.16, -1.0);
  }

  _buildCamera() {
    const c = new THREE.Group(); c.position.set(0, 6.28, 1.52); this.cameraProp = c; this.upper.add(c);
    this._box(c, 0.95, 0.62, 0.38, COL.cam, 0, 0, 0);
    this._box(c, 0.9, 0.12, 0.36, COL.camLight, 0, 0.32, 0);
    this._box(c, 0.6, 0.08, 0.3, COL.camLight, 0.05, 0.4, 0.0);
    this._cyl(c, 0.2, 0.26, COL.lens, 0.06, 0.0, 0.3, { rx: Math.PI / 2, rough: 0.4 });
    this._cyl(c, 0.135, 0.04, COL.glass, 0.06, 0.0, 0.44, { rx: Math.PI / 2, rough: 0.2, extra: { emissive: 0x2a5f7e, emissiveIntensity: 0.9 } });
    this._box(c, 0.18, 0.11, 0.06, '#f2e6c8', -0.3, 0.27, 0.2);
    this._box(c, 0.26, 0.13, 0.2, COL.camLight, -0.34, 0.46, -0.02);
    c.visible = false;
  }

  flash() { this.flashAt = this._lastTime ?? 0; }

  /** st: { mode:'walk'|'idle'|'sit', camera:boolean, speed:km/h, heading:rad } */
  update(dt, time, st) {
    this._lastTime = time;
    // smooth facing
    if (st.heading !== undefined && st.heading !== null) {
      let d = ((st.heading - this.heading + Math.PI) % TAU + TAU) % TAU - Math.PI;
      this.heading += d * (1 - Math.exp(-dt * 7));
    }
    this.outer.rotation.y = this.heading;

    // blink
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0 && this.blinkLeft <= 0) { this.blinkLeft = 0.16; this.blinkTimer = 2.0 + Math.random() * 2.8; }
    let eyeScale = 1;
    if (this.blinkLeft > 0) { this.blinkLeft -= dt; const p = clamp(1 - Math.abs(this.blinkLeft / 0.16 - 0.5) * 2); eyeScale = 1 - 0.93 * Math.sin(p * Math.PI * 0.5); }
    for (const e of this.eyes) e.scale.y = Math.max(0.07, eyeScale);

    const camera = !!st.camera, sit = st.mode === 'sit', walking = st.mode === 'walk' && !camera;
    if (camera && !this.wasCamera) this.flashAt = time;
    this.wasCamera = camera;

    const T = { upperY: 0, hipLx: 0, hipRx: 0, hipLz: 0, hipRz: 0, kneeL: 0, kneeR: 0, shLx: 0, shRx: 0, shLz: 0, shRz: 0, elL: 0, elR: 0, headX: 0, headY: 0, headZ: 0, rigX: 0 };
    let packTarget = { p: [0, 5.12, -1.02], r: [0, 0, 0] };

    if (sit) {
      T.upperY = -2.48; T.hipLx = -1.72; T.hipRx = -1.72; T.hipLz = -0.2; T.hipRz = 0.2; T.kneeL = 2.12; T.kneeR = 2.12;
      T.shLx = -0.62; T.shRx = -0.62; T.shLz = 0.14; T.shRz = -0.14; T.elL = -0.78; T.elR = -0.78;
      T.headX = -0.05 + Math.sin(time * 0.8) * 0.03; T.headY = Math.sin(time * 0.42) * 0.16; T.headZ = Math.sin(time * 0.6) * 0.04; T.rigX = -0.02;
      packTarget = { p: [1.42, 0.52, -0.42], r: [0.08, 0.55, 0.1] };
    } else if (walking) {
      const cadence = 1.5 + Math.min(1.2, (st.speed || 2.5) * 0.06);
      this.phase += dt * TAU * cadence;
      const s = Math.sin(this.phase), c = Math.cos(this.phase);
      T.hipLx = -s * 0.62; T.hipRx = s * 0.62;
      T.kneeL = Math.max(0, Math.sin(this.phase - 0.9)) * 0.95 + 0.06;
      T.kneeR = Math.max(0, Math.sin(this.phase + Math.PI - 0.9)) * 0.95 + 0.06;
      T.shLx = s * 0.55; T.shRx = -s * 0.55; T.shLz = -0.09; T.shRz = 0.09;
      T.elL = -0.28 - Math.max(0, -s) * 0.25; T.elR = -0.28 - Math.max(0, s) * 0.25;
      T.upperY = Math.abs(c) * 0.11 - 0.055; T.rigX = 0.075;
      T.headX = -0.035 + Math.abs(c) * 0.02; T.headY = Math.sin(this.phase * 0.5) * 0.05; T.headZ = s * 0.025;
      packTarget = { p: [0, 5.12 + T.upperY * 1.15, -1.02], r: [0.03 + Math.abs(c) * 0.035, 0, s * 0.035] };
    } else {
      T.upperY = 0.025 + Math.sin(time * 1.8) * 0.025;
      T.shLx = 0.04 + Math.sin(time * 1.8) * 0.03; T.shRx = 0.04 + Math.sin(time * 1.8 + 0.4) * 0.03;
      T.shLz = -0.08; T.shRz = 0.08; T.elL = -0.16; T.elR = -0.16;
      T.headY = Math.sin(time * 0.55) * 0.12; T.headX = Math.sin(time * 0.8) * 0.02;
      T.hipLz = -0.035; T.hipRz = 0.035;
      packTarget = { p: [0, 5.12 + T.upperY, -1.02], r: [0.01, 0, 0] };
    }
    if (camera) {
      T.shLx = -1.92; T.shRx = -1.92; T.shLz = 0.24; T.shRz = -0.24; T.elL = -1.08; T.elR = -1.08;
      T.headX = -0.07; T.headZ = 0.06; T.headY = Math.sin(time * 0.7) * 0.05;
      T.rigX = 0;
      if (!sit) T.upperY = 0.02 + Math.sin(time * 2.0) * 0.012;
    }

    const k = 1 - Math.exp(-dt * (camera ? 14 : 11));
    for (const key of Object.keys(T)) this.cur[key] = lerp(this.cur[key], T[key], k);
    const c = this.cur;
    this.upper.position.y = c.upperY;
    this.rig.rotation.x = c.rigX;
    this.legL.hip.rotation.x = c.hipLx; this.legR.hip.rotation.x = c.hipRx;
    this.legL.hip.rotation.z = c.hipLz; this.legR.hip.rotation.z = c.hipRz;
    this.legL.knee.rotation.x = c.kneeL; this.legR.knee.rotation.x = c.kneeR;
    this.armL.sh.rotation.x = c.shLx; this.armR.sh.rotation.x = c.shRx;
    this.armL.sh.rotation.z = c.shLz; this.armR.sh.rotation.z = c.shRz; // note: left arm needs opposite sign for outward
    this.armL.el.rotation.x = c.elL; this.armR.el.rotation.x = c.elR;
    this.head.rotation.x = c.headX; this.head.rotation.y = c.headY; this.head.rotation.z = c.headZ;

    // camera & expressions
    this.cameraProp.visible = camera;
    this.mouthOpen.visible = camera;
    this.mouthClosed.visible = !camera;
    for (const b of this.blush) b.material.opacity = camera ? 0.8 : 0.55;
    // flash
    const fa = time - this.flashAt;
    if (fa >= 0 && fa < 0.38) { const p = fa / 0.38; this.flashMat.opacity = (1 - p) * 0.95; this.flashSprite.scale.setScalar(0.35 + p * 0.9); }
    else this.flashMat.opacity = 0;

    // backpack (placed on the ground beside the hiker while resting)
    const pk = 1 - Math.exp(-dt * 7);
    this.packPos.x = lerp(this.packPos.x, packTarget.p[0], pk); this.packPos.y = lerp(this.packPos.y, packTarget.p[1], pk); this.packPos.z = lerp(this.packPos.z, packTarget.p[2], pk);
    this.packRot.x = lerp(this.packRot.x, packTarget.r[0], pk); this.packRot.y = lerp(this.packRot.y, packTarget.r[1], pk); this.packRot.z = lerp(this.packRot.z, packTarget.r[2], pk);
    this.pack.position.copy(this.packPos); this.pack.rotation.set(this.packRot.x, this.packRot.y, this.packRot.z);
  }
}
