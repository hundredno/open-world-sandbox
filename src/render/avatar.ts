// Low-poly character built from primitives, driven by an Appearance. Used by the creator
// preview, the player and (later) NPCs. Units: metres; feet at y = 0, facing +z.
import * as THREE from 'three';
import type { Appearance } from '../core/state';

export interface Avatar {
  root: THREE.Group;
  setAppearance(a: Appearance): void;
  /** speed in m/s (0 idle), crouch 0..1, dt seconds */
  animate(dt: number, speed: number, crouch: number, airborne: boolean): void;
  wave(): void;
  dispose(): void;
}

export function createAvatar(a: Appearance): Avatar {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const m = {
    skin: new THREE.MeshLambertMaterial(),
    hair: new THREE.MeshLambertMaterial(),
    top: new THREE.MeshLambertMaterial(),
    bottom: new THREE.MeshLambertMaterial(),
    shoes: new THREE.MeshLambertMaterial(),
    eye: new THREE.MeshLambertMaterial({ color: 0x1a1a1a }),
  };
  const geos: THREE.BufferGeometry[] = [];
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material) => {
    geos.push(g);
    const me = new THREE.Mesh(g, mat);
    me.castShadow = true;
    return me;
  };
  const boxG = (w: number, h: number, d: number, yOff = -h / 2) => new THREE.BoxGeometry(w, h, d).translate(0, yOff, 0);

  // skeleton-ish pivots
  const hips = new THREE.Group(); hips.position.y = 0.95; body.add(hips);
  const torso = new THREE.Group(); torso.position.y = 0.0; hips.add(torso);
  const chest = mesh(boxG(0.42, 0.55, 0.24, 0.3), m.top); torso.add(chest);
  const pelvis = mesh(boxG(0.38, 0.16, 0.22, 0.0), m.bottom); hips.add(pelvis);
  const neck = new THREE.Group(); neck.position.y = 0.6; torso.add(neck);
  const head = mesh(boxG(0.24, 0.27, 0.25, 0.15), m.skin); neck.add(head);
  const eyeL = mesh(new THREE.BoxGeometry(0.04, 0.04, 0.02), m.eye); eyeL.position.set(-0.055, 0.17, 0.125); neck.add(eyeL);
  const eyeR = eyeL.clone(); eyeR.position.x = 0.055; neck.add(eyeR);
  const hairGroup = new THREE.Group(); neck.add(hairGroup);

  const limb = (parent: THREE.Object3D, x: number, y: number, upperLen: number, lowerLen: number, w: number, upperMat: THREE.Material, lowerMat: THREE.Material, endMat: THREE.Material | null, isLeg: boolean) => {
    const upper = new THREE.Group(); upper.position.set(x, y, 0); parent.add(upper);
    upper.add(mesh(boxG(w, upperLen, w), upperMat));
    const lower = new THREE.Group(); lower.position.y = -upperLen; upper.add(lower);
    lower.add(mesh(boxG(w * 0.9, lowerLen, w * 0.9), lowerMat));
    if (endMat) {
      const end = isLeg ? mesh(new THREE.BoxGeometry(w * 1.05, 0.08, 0.26).translate(0, -lowerLen - 0.02, 0.05), endMat) : mesh(boxG(w * 0.85, 0.09, w * 0.85, -lowerLen - 0.03), endMat);
      lower.add(end);
    }
    return { upper, lower };
  };
  const armL = limb(torso, -0.27, 0.55, 0.3, 0.28, 0.11, m.top, m.skin, m.skin, false);
  const armR = limb(torso, 0.27, 0.55, 0.3, 0.28, 0.11, m.top, m.skin, m.skin, false);
  const legL = limb(hips, -0.1, -0.04, 0.44, 0.42, 0.15, m.bottom, m.bottom, m.shoes, true);
  const legR = limb(hips, 0.1, -0.04, 0.44, 0.42, 0.15, m.bottom, m.bottom, m.shoes, true);

  let phase = 0;
  let waveT = 0;

  function buildHair(style: Appearance['hairStyle']) {
    for (const c of [...hairGroup.children]) { hairGroup.remove(c); (c as THREE.Mesh).geometry.dispose(); }
    const add = (g: THREE.BufferGeometry, x = 0, y = 0, z = 0) => { const h = new THREE.Mesh(g, m.hair); h.position.set(x, y, z); h.castShadow = true; hairGroup.add(h); };
    switch (style) {
      case 'short': add(new THREE.BoxGeometry(0.26, 0.08, 0.27), 0, 0.3, 0); add(new THREE.BoxGeometry(0.26, 0.12, 0.05), 0, 0.24, -0.12); break;
      case 'long': add(new THREE.BoxGeometry(0.27, 0.08, 0.28), 0, 0.31, 0); add(new THREE.BoxGeometry(0.28, 0.36, 0.08), 0, 0.12, -0.13); add(new THREE.BoxGeometry(0.05, 0.3, 0.2), -0.13, 0.14, -0.02); add(new THREE.BoxGeometry(0.05, 0.3, 0.2), 0.13, 0.14, -0.02); break;
      case 'bun': add(new THREE.BoxGeometry(0.26, 0.08, 0.27), 0, 0.3, 0); add(new THREE.SphereGeometry(0.08, 6, 5), 0, 0.33, -0.12); break;
      case 'curly': for (let i = 0; i < 7; i++) { const ang = (i / 7) * Math.PI * 2; add(new THREE.IcosahedronGeometry(0.07, 0), Math.cos(ang) * 0.1, 0.31, Math.sin(ang) * 0.1); } add(new THREE.IcosahedronGeometry(0.09, 0), 0, 0.34, 0); break;
      case 'mohawk': add(new THREE.BoxGeometry(0.05, 0.14, 0.26), 0, 0.36, 0); break;
      case 'bald': break;
    }
  }

  function setAppearance(ap: Appearance) {
    m.skin.color.set(ap.skin);
    m.hair.color.set(ap.hairColor);
    m.top.color.set(ap.top);
    m.bottom.color.set(ap.bottom);
    m.shoes.color.set(ap.shoes);
    const bw = ap.body === 'slim' ? 0.88 : ap.body === 'broad' ? 1.16 : 1;
    chest.scale.set(bw, 1, bw * 1.05);
    pelvis.scale.set(bw * 0.98, 1, bw);
    armL.upper.position.x = -0.27 * bw; armR.upper.position.x = 0.27 * bw;
    root.scale.setScalar(ap.height);
    buildHair(ap.hairStyle);
  }
  setAppearance(a);

  return {
    root,
    setAppearance,
    animate(dt, speed, crouch, airborne) {
      const s = Math.min(speed, 8);
      phase += dt * (2.2 + s * 1.55);
      const swing = Math.min(1, s / 2.2) * (s > 4 ? 0.95 : 0.6);
      const sw = Math.sin(phase) * swing;
      legL.upper.rotation.x = sw; legR.upper.rotation.x = -sw;
      legL.lower.rotation.x = Math.max(0, -Math.sin(phase - 0.6)) * swing * 1.2 + crouch * 1.1;
      legR.lower.rotation.x = Math.max(0, Math.sin(phase - 0.6)) * swing * 1.2 + crouch * 1.1;
      armL.upper.rotation.x = -sw * 0.8; armR.upper.rotation.x = sw * 0.8;
      armL.lower.rotation.x = armR.lower.rotation.x = -0.25 - swing * 0.3;
      if (airborne) { legL.upper.rotation.x = 0.5; legR.upper.rotation.x = -0.2; armL.upper.rotation.x = armR.upper.rotation.x = -1.2; }
      if (crouch > 0) { legL.upper.rotation.x -= crouch * 0.6; legR.upper.rotation.x -= crouch * 0.6; }
      hips.position.y = 0.95 - crouch * 0.28 + Math.abs(Math.cos(phase)) * 0.04 * swing;
      torso.rotation.x = crouch * 0.35 + (s > 4 ? 0.15 : 0);
      if (waveT > 0) {
        waveT -= dt;
        armR.upper.rotation.z = 2.6;
        armR.upper.rotation.x = 0;
        armR.lower.rotation.z = Math.sin(waveT * 14) * 0.5;
      } else { armR.upper.rotation.z = 0; armR.lower.rotation.z = 0; }
    },
    wave() { waveT = 1.6; },
    dispose() {
      for (const g of geos) g.dispose();
      for (const k of Object.keys(m) as (keyof typeof m)[]) m[k].dispose();
    },
  };
}
