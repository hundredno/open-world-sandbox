// Player / creator / NPC-in-interior character: one mesh per body part, posed by body.ts.
import * as THREE from 'three';
import type { Appearance } from '../core/state';
import { SLOTS, HAIR_SLOT, bodyGeometries, pose, hairGeoName, type Pose, type ColorKey } from './body';

export interface Avatar {
  root: THREE.Group;
  setAppearance(a: Appearance): void;
  /** speed in m/s (0 idle), crouch 0..1, dt seconds */
  animate(dt: number, speed: number, crouch: number, airborne: boolean): void;
  wave(): void;
  setArmsUp(v: number): void;
  punch(): void;
  setAim(v: number): void;
  /** 0 standing .. 1 lying on the ground (knocked down) */
  setDown(v: number): void;
  setProp(kind: 'gun' | 'taser' | 'bag' | null): void;
  dispose(): void;
}

export function createAvatar(a: Appearance, opts: { sleeves?: 'short' | 'long' } = {}): Avatar {
  const root = new THREE.Group();
  const g = bodyGeometries();
  const mats: Record<ColorKey, THREE.MeshLambertMaterial> = {
    skin: new THREE.MeshLambertMaterial(),
    top: new THREE.MeshLambertMaterial(),
    bottom: new THREE.MeshLambertMaterial(),
    shoes: new THREE.MeshLambertMaterial({ vertexColors: true }),
    hair: new THREE.MeshLambertMaterial(),
    white: new THREE.MeshLambertMaterial({ vertexColors: true }),
  };
  const sleeveMat = new THREE.MeshLambertMaterial();
  const body = new THREE.Group();
  root.add(body);
  const meshes = SLOTS.map((slot, i) => {
    const m = new THREE.Mesh(g[slot.geo] ?? g.hair_short, mats[slot.color]);
    if (i === 9 || i === 10) m.material = mats.skin; // forearms (sleeves swap below)
    m.matrixAutoUpdate = false;
    m.castShadow = true;
    body.add(m);
    return m;
  });
  const p: Pose = { phase: 0, swing: 0, run: false, crouch: 0, airborne: false, wave: 0, armsUp: 0, punch: 0, aim: 0, bodyWidth: 1, sleeves: opts.sleeves ?? 'short' };
  let punchT = 0;
  let down = 0;
  let prop: THREE.Mesh | null = null;
  const mats4 = SLOTS.map(() => new THREE.Matrix4());
  const ident = new THREE.Matrix4();
  const apply = () => {
    pose(p, ident, mats4);
    meshes.forEach((m, i) => m.matrix.copy(mats4[i]));
    // knocked down: lie on the back
    body.rotation.x = -down * Math.PI / 2;
    body.position.y = down * 0.18;
    body.position.z = -down * 0.9;
  };
  const setAppearance = (ap: Appearance) => {
    mats.skin.color.set(ap.skin);
    mats.hair.color.set(ap.hairColor);
    mats.top.color.set(ap.top);
    mats.bottom.color.set(ap.bottom);
    mats.shoes.color.set(ap.shoes);
    sleeveMat.color.set(ap.top);
    p.bodyWidth = ap.body === 'slim' ? 0.88 : ap.body === 'broad' ? 1.16 : 1;
    root.scale.setScalar(ap.height);
    const hair = g[hairGeoName(ap.hairStyle as never)] ?? g.hair_short;
    meshes[HAIR_SLOT].geometry = hair;
    meshes[HAIR_SLOT].visible = ap.hairStyle !== 'bald';
    for (const i of [9, 10]) meshes[i].material = p.sleeves === 'long' ? sleeveMat : mats.skin;
    apply();
  };
  setAppearance(a);
  return {
    root,
    setAppearance,
    animate(dt, speed, crouch, airborne) {
      const s = Math.min(speed, 8);
      p.phase += dt * (2.4 + s * 1.45);
      p.swing += (Math.min(1, s / 2.4) - p.swing) * Math.min(1, dt * 10);
      p.run = s > 4.2;
      p.crouch = crouch;
      p.airborne = airborne;
      if (p.wave > 0) p.wave = Math.max(0, p.wave - dt);
      if (punchT > 0) { punchT = Math.max(0, punchT - dt * 3.2); p.punch = 1 - punchT; if (punchT === 0) p.punch = 0; }
      apply();
    },
    punch() { punchT = 1; },
    setAim(v) { p.aim = v; },
    setDown(v) { down = v; apply(); },
    setProp(kind) {
      if (prop) { prop.parent?.remove(prop); prop.geometry.dispose(); (prop.material as THREE.Material).dispose(); prop = null; }
      if (!kind) return;
      const g = kind === 'gun' ? new THREE.BoxGeometry(0.04, 0.09, 0.2).translate(0, -0.33, 0.08) : kind === 'bag' ? new THREE.BoxGeometry(0.12, 0.3, 0.36).translate(0, -0.42, 0) : new THREE.BoxGeometry(0.05, 0.09, 0.17).translate(0, -0.33, 0.07);
      prop = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: kind === 'gun' ? '#1b1b1b' : kind === 'bag' ? '#c62828' : '#f4d03f' }));
      prop.matrixAutoUpdate = false;
      meshes[12].add(prop);
    },
    wave() { p.wave = 1.6; },
    setArmsUp(v) { p.armsUp = v; apply(); },
    dispose() {
      for (const m of Object.values(mats)) m.dispose();
      sleeveMat.dispose();
    },
  };
}
