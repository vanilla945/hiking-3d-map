import * as THREE from 'three';
import {
  DATA, groundY, clamp, lerp, easeOutCubic, makeGlowTexture, makeHaloTexture, makeSparkTexture,
  PACE_COLORS, PACE_HEX, GOLD, TAU,
} from './world.js';

const TR = DATA.track;
const N = TR.t.length;

function buildRibbonGeometry(width, yOff, colorForPoint) {
  const positions = new Float32Array(N * 2 * 3);
  const colors = colorForPoint ? new Float32Array(N * 2 * 3) : null;
  const indices = new Uint32Array((N - 1) * 6);
  for (let i = 0; i < N; i++) {
    const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
    let tx = TR.x[b] - TR.x[a], tz = TR.z[b] - TR.z[a]; const l = Math.hypot(tx, tz) || 1; tx /= l; tz /= l;
    const px = -tz, pz = tx;
    for (let s = 0; s < 2; s++) {
      const sign = s === 0 ? 1 : -1;
      const x = TR.x[i] + px * width * 0.5 * sign, z = TR.z[i] + pz * width * 0.5 * sign;
      const y = groundY(x, z) + yOff;
      const k = (i * 2 + s) * 3;
      positions[k] = x; positions[k + 1] = y; positions[k + 2] = z;
      if (colors) {
        const c = colorForPoint(i);
        colors[k] = c.r; colors[k + 1] = c.g; colors[k + 2] = c.b;
      }
    }
    if (i < N - 1) {
      const q = i * 6, k0 = i * 2;
      indices[q] = k0; indices[q + 1] = k0 + 1; indices[q + 2] = k0 + 2;
      indices[q + 3] = k0 + 2; indices[q + 4] = k0 + 1; indices[q + 5] = k0 + 3;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (colors) geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  return geo;
}

export function buildRoute(scene) {
  const group = new THREE.Group(); group.name = 'route';
  scene.add(group);

  // soft dark seat under the trail, light outline, colored core
  const seatMat = new THREE.MeshBasicMaterial({ color: 0x3d2b1c, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const outlineGeo = buildRibbonGeometry(0.052, 0.024);
  const outlineMat = new THREE.MeshBasicMaterial({ color: 0xfff1d4, side: THREE.DoubleSide, toneMapped: false });
  const outline = new THREE.Mesh(outlineGeo, outlineMat); outline.renderOrder = 3;
  const seatGeo = buildRibbonGeometry(0.074, 0.018);
  const seat = new THREE.Mesh(seatGeo, seatMat); seat.renderOrder = 2.5;

  // normal warm-amber core
  const normalGeo = buildRibbonGeometry(0.027, 0.031);
  const normalMat = new THREE.MeshBasicMaterial({ color: 0xffb14c, side: THREE.DoubleSide, toneMapped: false });
  const coreNormal = new THREE.Mesh(normalGeo, normalMat); coreNormal.renderOrder = 4;

  // pace-colored core (per segment)
  const paceGeo = buildRibbonGeometry(0.029, 0.032, (i) => PACE_HEX[TR.pace[Math.min(i + 1, N - 1)]]);
  const paceMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
  const corePace = new THREE.Mesh(paceGeo, paceMat); corePace.renderOrder = 4; corePace.visible = false;

  group.add(seat, outline, coreNormal, corePace);

  // ----- memory markers -----
  const haloTex = makeHaloTexture(), sparkTex = makeSparkTexture(), glowTex = makeGlowTexture();
  const markers = [];
  const hitMeshes = [];
  const hitGeo = new THREE.SphereGeometry(0.075, 10, 8);
  const hitMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
  DATA.media.forEach((m, idx) => {
    const gy = groundY(m.px, m.pz);
    const y = gy + 0.085 + (idx % 3) * 0.008;
    const g = new THREE.Group(); g.position.set(m.px, y, m.pz);
    // stem
    const stemGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, -0.08, 0), new THREE.Vector3(0, 0.0, 0)]);
    const stemMat = new THREE.LineBasicMaterial({ color: 0xffd485, transparent: true, opacity: 0.35, depthWrite: false });
    const stem = new THREE.Line(stemGeo, stemMat); g.add(stem);
    // ground ring
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffca70, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.02, 0.027, 28), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.y = -0.08 + 0.012; ring.renderOrder = 5; g.add(ring);
    // halo
    const haloMat = new THREE.SpriteMaterial({ map: haloTex, color: 0xffc267, transparent: true, opacity: 0.25, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const halo = new THREE.Sprite(haloMat); halo.scale.setScalar(0.09); halo.renderOrder = 6; g.add(halo);
    // core
    const coreMat = new THREE.SpriteMaterial({ map: sparkTex, color: 0xfff1cf, transparent: true, opacity: 0.6, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const core = new THREE.Sprite(coreMat); core.scale.setScalar(0.042); core.renderOrder = 7; g.add(core);
    // activation burst
    const burstMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xffd487, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, toneMapped: false });
    const burst = new THREE.Sprite(burstMat); burst.scale.setScalar(0.1); burst.renderOrder = 8; g.add(burst);
    // click target
    const hit = new THREE.Mesh(hitGeo, hitMat); hit.userData.mediaId = m.id; g.add(hit); hitMeshes.push(hit);
    group.add(g);
    markers.push({ id: m.id, media: m, group: g, halo, core, ring, burst, stem, haloMat, coreMat, ringMat, burstMat, stemMat, world: new THREE.Vector3(m.px, y, m.pz), phase: idx * 1.37, bornAt: -10, screen: { x: 0, y: 0, visible: false } });
  });

  // ----- long-stop beacons (visible in pace mode) -----
  const stopAnchors = [];
  const stopGroup = new THREE.Group(); stopGroup.visible = false; group.add(stopGroup);
  DATA.longStops.forEach((s, i) => {
    const gy = groundY(s.x, s.z);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xff7a66, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.05, 0.068, 36), ringMat);
    ring.rotation.x = -Math.PI / 2; ring.position.set(s.x, gy + 0.04, s.z); ring.renderOrder = 5; stopGroup.add(ring);
    const ring2Mat = ringMat.clone(); ring2Mat.color.set(0xffd27a); ring2Mat.opacity = 0.5;
    const ring2 = new THREE.Mesh(new THREE.RingGeometry(0.085, 0.093, 36), ring2Mat);
    ring2.rotation.x = -Math.PI / 2; ring2.position.set(s.x, gy + 0.04, s.z); ring2.renderOrder = 5; stopGroup.add(ring2);
    const beamGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(s.x, gy + 0.03, s.z), new THREE.Vector3(s.x, gy + 0.34, s.z)]);
    const beam = new THREE.Line(beamGeo, new THREE.LineBasicMaterial({ color: 0xffb27a, transparent: true, opacity: 0.45, depthWrite: false })); stopGroup.add(beam);
    const anchor = new THREE.Vector3(s.x, gy + 0.2, s.z);
    stopAnchors.push({ stop: s, rank: i + 1, ring, ring2, ringMat, ring2Mat, anchor, screen: { x: 0, y: 0, visible: false } });
  });

  function triggerBurst(id, time) { const mk = markers.find((m) => m.id === id); if (mk) mk.bornAt = time; }

  return {
    group, markers, hitMeshes, stopAnchors, stopGroup, outlineMat,
    setPaceMode(on) { coreNormal.visible = !on; corePace.visible = on; stopGroup.visible = on; },
    triggerBurst,
    update(time, opts) {
      // opts: activeId, hoverId, visited(Set), nearId, paceMode
      for (const mk of markers) {
        const active = opts.activeId === mk.id;
        const hover = opts.hoverId === mk.id;
        const visited = opts.visited.has(mk.id);
        const near = opts.nearId === mk.id;
        const breathe = 0.5 + 0.5 * Math.sin(time * 3.3 + mk.phase);
        let haloOp, haloS, coreS, coreOp, ringOp, ringS, stemOp;
        if (active) {
          haloOp = 0.82 + 0.12 * breathe; haloS = 0.20 + 0.035 * breathe; coreS = 0.066 + 0.006 * breathe; coreOp = 1; ringOp = 0.85; ringS = 1.45 + 0.15 * breathe; stemOp = 0.7;
        } else if (hover || near) {
          haloOp = 0.42 + 0.36 * breathe; haloS = 0.125 + 0.05 * breathe; coreS = 0.052 + 0.012 * breathe; coreOp = 1; ringOp = 0.45 + 0.35 * breathe; ringS = 1.05 + 0.28 * breathe; stemOp = 0.5;
        } else if (visited) {
          haloOp = 0.36 + 0.06 * breathe; haloS = 0.105 + 0.01 * breathe; coreS = 0.05; coreOp = 0.95; ringOp = 0.26; ringS = 0.95; stemOp = 0.4;
        } else {
          haloOp = 0.14 + 0.035 * breathe; haloS = 0.075 + 0.005 * breathe; coreS = 0.036; coreOp = 0.5; ringOp = 0.1; ringS = 0.8; stemOp = 0.2;
        }
        mk.haloMat.opacity = haloOp; mk.halo.scale.setScalar(haloS);
        mk.coreMat.opacity = coreOp; mk.core.scale.setScalar(coreS);
        mk.ringMat.opacity = ringOp; mk.ring.scale.setScalar(ringS);
        mk.core.position.y = Math.sin(time * 1.6 + mk.phase) * 0.006;
        mk.halo.position.y = mk.core.position.y * 0.5;
        mk.stemMat.opacity = stemOp;
        const age = time - mk.bornAt;
        if (age >= 0 && age < 0.75) {
          const p = age / 0.75; const e = easeOutCubic(p);
          mk.burstMat.opacity = (1 - p) * 0.95;
          mk.burst.scale.setScalar(0.1 + e * 0.55);
        } else mk.burstMat.opacity = 0;
      }
      if (opts.paceMode) {
        for (let i = 0; i < stopAnchors.length; i++) {
          const sa = stopAnchors[i]; const b = 0.5 + 0.5 * Math.sin(time * 2.6 + i * 1.1);
          sa.ring.scale.setScalar(1.0 + 0.16 * b); sa.ringMat.opacity = 0.62 + 0.3 * b;
          sa.ring2.scale.setScalar(1.0 + 0.36 * ((time * 0.45 + i * 0.23) % 1)); sa.ring2Mat.opacity = 0.55 * (1 - ((time * 0.45 + i * 0.23) % 1)) + 0.08;
        }
      }
    },
  };
}
