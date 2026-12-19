// Shared human body: part geometries + a pose function. Used by the player avatar (one mesh per
// part) and the pedestrian crowd (one InstancedMesh per part for everyone).
// Units: metres, feet at y = 0, facing +z.
import * as THREE from 'three';

export type ColorKey = 'skin' | 'top' | 'bottom' | 'shoes' | 'hair' | 'white';
export type HairStyle = 'short' | 'long' | 'bun' | 'curly' | 'bald' | 'mohawk' | 'cap' | 'hood';

export interface PartSlot { geo: string; color: ColorKey }

/** Draw order of part instances for one body (pose() writes matrices in this order). */
export const SLOTS: PartSlot[] = [
  { geo: 'pelvis', color: 'bottom' },
  { geo: 'abdomen', color: 'top' },
  { geo: 'chest', color: 'top' },
  { geo: 'neck', color: 'skin' },
  { geo: 'head', color: 'skin' },
  { geo: 'face', color: 'white' },
  { geo: 'brows', color: 'hair' },
  { geo: 'upperArm', color: 'top' }, // L
  { geo: 'upperArm', color: 'top' }, // R
  { geo: 'forearm', color: 'skin' }, // L
  { geo: 'forearm', color: 'skin' }, // R
  { geo: 'hand', color: 'skin' }, // L
  { geo: 'hand', color: 'skin' }, // R
  { geo: 'thigh', color: 'bottom' }, // L
  { geo: 'thigh', color: 'bottom' }, // R
  { geo: 'shin', color: 'bottom' }, // L
  { geo: 'shin', color: 'bottom' }, // R
  { geo: 'shoe', color: 'shoes' }, // L
  { geo: 'shoe', color: 'shoes' }, // R
  { geo: 'hair', color: 'hair' }, // style chosen per body
];
export const HAIR_SLOT = SLOTS.length - 1;

let geos: Record<string, THREE.BufferGeometry> | null = null;

function capsule(r: number, len: number, sx = 1, sz = 1, y = 0, segs = 8): THREE.BufferGeometry {
  return new THREE.CapsuleGeometry(r, len, 3, segs).scale(sx, 1, sz).translate(0, y, 0);
}

function merge(parts: THREE.BufferGeometry[], colors?: THREE.Color[]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  parts.forEach((g0, i) => {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let k = 0; k < p.count; k++) {
      pos.push(p.getX(k), p.getY(k), p.getZ(k));
      nor.push(n.getX(k), n.getY(k), n.getZ(k));
      const c = colors?.[i] ?? new THREE.Color(1, 1, 1);
      col.push(c.r, c.g, c.b);
    }
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  if (colors) out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

export function bodyGeometries(): Record<string, THREE.BufferGeometry> {
  if (geos) return geos;
  const head = merge([
    new THREE.SphereGeometry(0.112, 14, 10).scale(0.9, 1.08, 1.0).translate(0, 0.12, 0),
    new THREE.SphereGeometry(0.06, 8, 6).scale(1.2, 0.8, 1.05).translate(0, 0.05, 0.035), // jaw
    new THREE.BoxGeometry(0.03, 0.045, 0.04).translate(0, 0.1, 0.11), // nose
    new THREE.SphereGeometry(0.025, 6, 5).scale(0.6, 1, 1).translate(-0.1, 0.11, 0), // ears
    new THREE.SphereGeometry(0.025, 6, 5).scale(0.6, 1, 1).translate(0.1, 0.11, 0),
  ]);
  const white = new THREE.Color('#f4f1ec'), dark = new THREE.Color('#1d1a18'), lips = new THREE.Color('#8e4b45');
  const face = merge([
    new THREE.SphereGeometry(0.019, 8, 6).scale(1.2, 0.8, 0.6).translate(-0.038, 0.135, 0.094),
    new THREE.SphereGeometry(0.019, 8, 6).scale(1.2, 0.8, 0.6).translate(0.038, 0.135, 0.094),
    new THREE.SphereGeometry(0.011, 6, 5).translate(-0.038, 0.135, 0.104),
    new THREE.SphereGeometry(0.011, 6, 5).translate(0.038, 0.135, 0.104),
    new THREE.BoxGeometry(0.045, 0.011, 0.01).translate(0, 0.06, 0.1),
  ], [white, white, dark, dark, lips]);
  const brows = merge([
    new THREE.BoxGeometry(0.035, 0.009, 0.012).translate(-0.04, 0.163, 0.098),
    new THREE.BoxGeometry(0.035, 0.009, 0.012).translate(0.04, 0.163, 0.098),
  ]);
  const shoeDark = new THREE.Color(1, 1, 1), sole = new THREE.Color('#e8e6e1');
  const shoe = merge([
    new THREE.CapsuleGeometry(0.048, 0.15, 3, 8).rotateX(Math.PI / 2).scale(1.05, 0.8, 1).translate(0, 0.012, 0.045),
    new THREE.BoxGeometry(0.1, 0.022, 0.25).translate(0, -0.018, 0.045),
  ], [shoeDark, sole]);
  geos = {
    pelvis: capsule(0.13, 0.08, 1.2, 0.8, 0.0, 10).rotateZ(Math.PI / 2).scale(1, 0.9, 1),
    abdomen: capsule(0.135, 0.12, 1.08, 0.72, 0.12, 10),
    chest: capsule(0.155, 0.18, 1.18, 0.72, 0.36, 10),
    neck: new THREE.CylinderGeometry(0.045, 0.052, 0.1, 8).translate(0, 0.03, 0),
    head,
    face,
    brows,
    upperArm: capsule(0.052, 0.2, 1, 1, -0.14),
    forearm: capsule(0.045, 0.19, 1, 1, -0.13),
    hand: new THREE.SphereGeometry(0.048, 8, 6).scale(0.75, 1.15, 0.55).translate(0, -0.3, 0),
    thigh: capsule(0.075, 0.28, 1, 1, -0.2),
    shin: capsule(0.058, 0.3, 1, 1, -0.2),
    shoe,
    // hair styles (positioned like the head: pivot at the neck top)
    hair_short: merge([new THREE.SphereGeometry(0.118, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.42).scale(0.94, 1.05, 1.06).translate(0, 0.132, -0.006)]),
    hair_long: merge([
      new THREE.SphereGeometry(0.12, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5).scale(0.95, 1.08, 1.07).translate(0, 0.128, -0.008),
      new THREE.BoxGeometry(0.22, 0.28, 0.06).translate(0, 0.02, -0.09),
      new THREE.BoxGeometry(0.04, 0.2, 0.12).translate(-0.1, 0.06, -0.02),
      new THREE.BoxGeometry(0.04, 0.2, 0.12).translate(0.1, 0.06, -0.02),
    ]),
    hair_bun: merge([
      new THREE.SphereGeometry(0.118, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45).scale(0.94, 1.05, 1.06).translate(0, 0.132, -0.006),
      new THREE.SphereGeometry(0.055, 8, 6).translate(0, 0.2, -0.1),
    ]),
    hair_curly: merge(Array.from({ length: 10 }, (_, i) => {
      const a = (i / 10) * Math.PI * 2;
      return new THREE.IcosahedronGeometry(0.055, 0).translate(Math.cos(a) * 0.085, 0.2 + (i % 2) * 0.02, Math.sin(a) * 0.08 - 0.01);
    }).concat([new THREE.IcosahedronGeometry(0.075, 0).translate(0, 0.23, -0.01)])),
    hair_mohawk: merge([new THREE.BoxGeometry(0.035, 0.09, 0.22).translate(0, 0.25, -0.01)]),
    hair_cap: merge([
      new THREE.SphereGeometry(0.122, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.45).scale(0.95, 0.95, 1.05).translate(0, 0.14, -0.006),
      new THREE.CylinderGeometry(0.075, 0.075, 0.012, 12).scale(1, 1, 1.4).translate(0, 0.17, 0.1),
    ]),
    hair_hood: merge([
      new THREE.SphereGeometry(0.145, 12, 9, 0, Math.PI * 2, 0, Math.PI * 0.62).scale(1, 1.08, 1.12).translate(0, 0.11, -0.025),
      new THREE.CylinderGeometry(0.15, 0.17, 0.14, 12, 1, true).translate(0, 0.0, -0.02),
    ]),
    hair_bald: new THREE.BufferGeometry(),
  };
  return geos;
}

export interface Pose {
  phase: number; // walk cycle
  swing: number; // 0 idle .. 1 full stride
  run: boolean;
  crouch: number; // 0..1
  airborne: boolean;
  wave: number; // >0 while waving
  armsUp?: number; // 0..1 (hands up / carrying)
  punch?: number; // 0..1 progress of a right jab
  aim?: number; // 0..1 arm raised pointing forward (holding a weapon up)
  bodyWidth: number; // 0.88 slim .. 1.16 broad
  sleeves: 'short' | 'long';
}

const _r = new THREE.Matrix4(), _t = new THREE.Matrix4(), _s = new THREE.Matrix4(), _e = new THREE.Euler();
const M = () => new THREE.Matrix4();
const scratch = Array.from({ length: 16 }, M);

function trs(out: THREE.Matrix4, parent: THREE.Matrix4, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
  _t.makeTranslation(x, y, z);
  _r.makeRotationFromEuler(_e.set(rx, ry, rz, 'XYZ'));
  return out.multiplyMatrices(parent, _t).multiply(_r);
}

/**
 * Writes one matrix per SLOT (relative to the body root) into `out` (length >= SLOTS.length).
 * `root` is the body's root transform (identity for a scene-graph avatar).
 */
export function pose(p: Pose, root: THREE.Matrix4, out: THREE.Matrix4[]) {
  const s = p.swing;
  const sw = Math.sin(p.phase) * s * (p.run ? 0.95 : 0.55);
  const bob = Math.abs(Math.cos(p.phase)) * 0.035 * s;
  const crouch = p.crouch;
  const bw = p.bodyWidth;
  const hips = trs(scratch[0], root, 0, 0.94 - crouch * 0.26 + bob, 0, 0, Math.sin(p.phase) * 0.08 * s, 0);
  out[0].copy(hips).multiply(_s.makeScale(bw, 1, bw));
  const lean = crouch * 0.38 + (p.run ? 0.16 : 0.03 * s);
  const torso = trs(scratch[1], hips, 0, 0.02, 0, lean, -Math.sin(p.phase) * 0.12 * s, 0);
  out[1].copy(torso).multiply(_s.makeScale(bw, 1, bw));
  out[2].copy(torso).multiply(_s.makeScale(bw, 1, bw));
  const neck = trs(scratch[2], torso, 0, 0.56, 0, -lean * 0.6, 0, 0);
  out[3].copy(neck);
  const head = trs(scratch[3], neck, 0, 0.06, 0, 0, Math.sin(p.phase * 0.5) * 0.05 * s, 0);
  out[4].copy(head); out[5].copy(head); out[6].copy(head); out[HAIR_SLOT].copy(head);
  // arms
  const armSwing = -sw * 0.9;
  const up = p.armsUp ?? 0;
  for (const side of [-1, 1]) {
    const i = side < 0 ? 0 : 1;
    let rx = side < 0 ? armSwing : -armSwing, rz = side * 0.08;
    if (p.airborne) { rx = -1.1; rz = side * 0.3; }
    if (up > 0) { rx = rx * (1 - up) - 1.3 * up; }
    let elbow = -0.22 - s * (p.run ? 0.9 : 0.35);
    if (side > 0 && p.wave > 0) { rx = 0; rz = 2.7; elbow = -0.2 + Math.sin(p.wave * 14) * 0.45; }
    if (side > 0 && (p.aim ?? 0) > 0) { rx = rx * (1 - p.aim!) - 1.45 * p.aim!; elbow *= 1 - p.aim!; rz = 0.05; }
    if (side > 0 && (p.punch ?? 0) > 0) { const k = Math.sin(p.punch! * Math.PI); rx = -1.5 * k + rx * (1 - k); elbow = -0.1 * k + elbow * (1 - k); }
    const sh = trs(scratch[4 + i], torso, side * 0.205 * bw, 0.5, 0, rx, 0, rz);
    out[7 + i].copy(sh);
    const el = trs(scratch[6 + i], sh, 0, -0.29, 0, elbow, 0, 0);
    out[9 + i].copy(el);
    out[11 + i].copy(el);
  }
  // legs
  for (const side of [-1, 1]) {
    const i = side < 0 ? 0 : 1;
    let rx = side < 0 ? sw : -sw;
    let knee = Math.max(0, (side < 0 ? -1 : 1) * Math.sin(p.phase - 0.7)) * s * (p.run ? 1.5 : 0.9) + crouch * 1.15;
    if (p.airborne) { rx = side < 0 ? 0.55 : -0.25; knee = side < 0 ? 0.9 : 0.4; }
    rx -= crouch * 0.55;
    const hip = trs(scratch[8 + i], hips, side * 0.1 * bw, -0.04, 0, rx, 0, 0);
    out[13 + i].copy(hip);
    const kn = trs(scratch[10 + i], hip, 0, -0.43, 0, knee, 0, 0);
    out[15 + i].copy(kn);
    const ft = trs(scratch[12 + i], kn, 0, -0.44, 0, -knee * 0.5 - rx * 0.4 + crouch * 0.2, 0, 0);
    out[17 + i].copy(ft);
  }
}

export function hairGeoName(style: HairStyle): string { return `hair_${style}`; }
