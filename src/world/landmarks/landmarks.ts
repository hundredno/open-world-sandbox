// Hand-modelled low-poly landmarks, placed at their real positions (from the bake manifest).
// Each builder returns an Object3D in local coordinates (x east, y up, z south), base at y = 0.
import * as THREE from 'three';
import type { LandmarkDef } from '../mapdata/format';

const mats = new Map<string, THREE.MeshLambertMaterial>();
function mat(color: string, opts: THREE.MeshLambertMaterialParameters = {}): THREE.MeshLambertMaterial {
  const key = color + JSON.stringify(opts);
  let m = mats.get(key);
  if (!m) mats.set(key, (m = new THREE.MeshLambertMaterial({ color, ...opts })));
  return m;
}

function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(color));
  m.position.set(x, y + h / 2, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function cyl(rt: number, rb: number, h: number, color: string, seg = 10, y = 0): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat(color));
  m.position.y = y + h / 2;
  m.castShadow = true;
  return m;
}

/** A beam between two points (for trusses). */
function beam(a: THREE.Vector3, b: THREE.Vector3, w: number, color: string): THREE.Mesh {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, w, len), mat(color));
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.lookAt(b);
  m.castShadow = true;
  return m;
}

function merge(group: THREE.Group): THREE.Group {
  // keep it simple: groups of a few dozen meshes are cheap enough for one-off landmarks
  group.traverse((o) => { o.matrixAutoUpdate = false; o.updateMatrix(); });
  return group;
}

const num = (v: unknown, d: number) => (typeof v === 'number' ? v : d);

// ---------------------------------------------------------------- builders
function stadium(p: LandmarkDef['params']): THREE.Group {
  const g = new THREE.Group();
  const rx = num(p.rx, 100), ry = num(p.ry, 90), h = num(p.height, 40);
  const color = String(p.color ?? '#e6e2d8');
  const N = 48;
  const pos: number[] = [];
  const ring = (fx: number, fy: number, y: number) => {
    const out: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      out.push(new THREE.Vector3(Math.cos(a) * rx * fx, y, Math.sin(a) * ry * fy));
    }
    return out;
  };
  const rings = [ring(1, 1, 0), ring(1, 1, h), ring(0.93, 0.93, h - 1), ring(0.66, 0.68, 3), ring(0.64, 0.66, 1.5)];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
  for (let r = 0; r < rings.length - 1; r++) {
    for (let i = 0; i < N; i++) {
      const A = rings[r], B = rings[r + 1];
      if (r === 0) quad(A[i], A[i + 1], B[i + 1], B[i]);
      else quad(A[i], B[i], B[i + 1], A[i + 1]);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  const bowl = new THREE.Mesh(geo, mat(color, { side: THREE.DoubleSide }));
  bowl.castShadow = true;
  g.add(bowl);
  // seats colour band
  const seats = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.5, N, 1, true), mat('#4c6a8a', { side: THREE.DoubleSide }));
  seats.scale.set(rx * 0.8, 1, ry * 0.8);
  seats.position.y = h * 0.45;
  g.add(seats);
  const field = new THREE.Mesh(new THREE.CircleGeometry(1, N).rotateX(-Math.PI / 2), mat('#5f9e4a'));
  field.scale.set(rx * 0.65, 1, ry * 0.67);
  field.position.y = 1.6;
  g.add(field);
  const pitch = box(3, 0.1, 22, '#c9b486', 0, 1.65, 0);
  g.add(pitch);
  // roof canopy ring
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(1, 1.06, 2, N, 1, true), mat('#f4f4f2', { side: THREE.DoubleSide }));
  canopy.scale.set(rx * 0.92, 1, ry * 0.92);
  canopy.position.y = h + 2;
  g.add(canopy);
  const towers = num(p.towers, 0);
  for (let i = 0; i < towers; i++) {
    const a = (i / towers) * Math.PI * 2 + 0.3;
    const t = new THREE.Group();
    t.add(cyl(0.8, 1.4, h + 40, '#cfd2d4', 6));
    t.add(box(10, 5, 2, '#eeeeee', 0, h + 40, 0));
    t.position.set(Math.cos(a) * rx * 1.03, 0, Math.sin(a) * ry * 1.03);
    t.lookAt(0, 0, 0);
    g.add(t);
  }
  return g;
}

function shrine(): THREE.Group {
  const g = new THREE.Group();
  const s = '#cdbb98';
  g.add(box(60, 3, 60, '#bba886'));
  g.add(box(42, 16, 42, s, 0, 3));
  for (const [x, z] of [[0, 22], [0, -22], [22, 0], [-22, 0]]) {
    const portico = new THREE.Group();
    for (let i = -3; i <= 3; i++) {
      const c = cyl(0.9, 0.9, 12, '#d8c8a6', 8, 3);
      if (x === 0) c.position.x = i * 3; else c.position.z = i * 3;
      portico.add(c);
    }
    portico.add(box(x === 0 ? 24 : 6, 3, x === 0 ? 6 : 24, s, 0, 15));
    portico.position.set(x, 0, z);
    g.add(portico);
  }
  for (let i = 0; i < 6; i++) g.add(box(32 - i * 5, 2.4, 32 - i * 5, '#c2ae88', 0, 19 + i * 2.4));
  g.add(box(4, 3, 4, '#bfa780', 0, 33.4));
  return g;
}

function exhibition(lm: LandmarkDef): THREE.Group {
  const g = new THREE.Group();
  const w = Math.min(160, lm.w ?? 150), l = Math.min(60, lm.l ?? 40);
  const brick = '#b7846a', cream = '#e3d6bd';
  g.add(box(w, 18, l * 0.7, brick));
  g.add(box(w * 0.38, 22, l * 1.15, brick));
  g.add(box(w + 2, 2, l * 0.7 + 2, cream, 0, 18));
  const drum = cyl(13, 13, 10, cream, 16, 22);
  g.add(drum);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(13, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat('#8d9a8e'));
  dome.position.y = 32;
  dome.scale.y = 1.25;
  g.add(dome);
  g.add(cyl(2, 2.5, 8, cream, 8, 47));
  g.add(cyl(0.2, 1.2, 6, '#c8a84a', 6, 55));
  return g;
}

function flindersDome(): THREE.Group {
  const g = new THREE.Group();
  g.add(cyl(10, 11, 8, '#d9a24a', 16, 14));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 18, 10, 0, Math.PI * 2, 0, Math.PI / 2), mat('#7aa38e'));
  dome.position.y = 22;
  dome.scale.y = 1.15;
  g.add(dome);
  g.add(cyl(1.2, 1.6, 5, '#d9a24a', 8, 33));
  // the famous row of clocks over the entrance
  for (let i = -4; i <= 4; i++) {
    const c = new THREE.Mesh(new THREE.CircleGeometry(0.9, 12), mat('#f7f1e1'));
    c.position.set(i * 2.1, 7.5, 11.2);
    g.add(c);
  }
  return g;
}

function clockTower(height: number, color: string): THREE.Group {
  const g = new THREE.Group();
  g.add(box(9, height * 0.8, 9, color));
  g.add(box(10, 2, 10, '#c9b392', 0, height * 0.8));
  g.add(box(7.5, height * 0.12, 7.5, color, 0, height * 0.8 + 2));
  for (const [x, z, ry] of [[0, 4.6, 0], [0, -4.6, Math.PI], [4.6, 0, Math.PI / 2], [-4.6, 0, -Math.PI / 2]]) {
    const c = new THREE.Mesh(new THREE.CircleGeometry(2.6, 16), mat('#f7f2e4'));
    c.position.set(x, height * 0.72, z);
    c.rotation.y = ry;
    g.add(c);
  }
  const roof = new THREE.Mesh(new THREE.ConeGeometry(5.5, height * 0.14, 4), mat('#6b6f74'));
  roof.position.y = height * 0.92 + 2 + height * 0.07;
  roof.rotation.y = Math.PI / 4;
  g.add(roof);
  return g;
}

function artsSpire(): THREE.Group {
  const g = new THREE.Group();
  const H = 162, R = 14, legs = 8;
  const white = '#f2f2ef';
  for (let i = 0; i < legs; i++) {
    const a = (i / legs) * Math.PI * 2;
    g.add(beam(new THREE.Vector3(Math.cos(a) * R, 18, Math.sin(a) * R), new THREE.Vector3(0, H, 0), 0.9, white));
  }
  for (let k = 1; k < 10; k++) {
    const y = 18 + (k / 10) * (H - 18);
    const r = R * (1 - k / 10);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.35, 4, 16), mat(white));
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    g.add(ring);
  }
  g.add(cyl(R + 2, R + 4, 18, '#d7d3c8', 16));
  return g;
}

function goldCrown(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(26, 26, 20, '#d4a72c', 0, 262));
  g.add(box(8, 10, 8, '#d4a72c', 0, 288));
  return g;
}

function archBridge(p: LandmarkDef['params']): THREE.Group {
  const g = new THREE.Group();
  const span = num(p.span, 503), rise = num(p.rise, 134), deck = num(p.deck, 49);
  const steel = '#7c8288';
  const half = span / 2;
  const N = 24;
  for (const side of [-14, 14]) {
    const lower: THREE.Vector3[] = [], upper: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) {
      const x = -half + (i / N) * span;
      const f = 1 - (x / half) ** 2;
      lower.push(new THREE.Vector3(x, 6 + (rise - 22) * f, side));
      upper.push(new THREE.Vector3(x, Math.max(deck + 6, 6 + rise * f), side));
    }
    for (let i = 0; i < N; i++) {
      g.add(beam(lower[i], lower[i + 1], 5, steel));
      g.add(beam(upper[i], upper[i + 1], 3.5, steel));
      g.add(beam(lower[i], upper[i], 1.6, steel));
      g.add(beam(lower[i], upper[i + 1], 1.2, steel));
      // hangers down to the deck where the arch is above it
      if (lower[i].y > deck + 2) g.add(beam(new THREE.Vector3(lower[i].x, deck, side), lower[i], 0.8, steel));
    }
    g.add(beam(lower[N], upper[N], 1.6, steel));
  }
  // cross bracing between the two arches
  for (let i = 2; i < N - 1; i += 2) {
    const x = -half + (i / N) * span;
    const f = 1 - (x / half) ** 2;
    const y = 6 + rise * f;
    g.add(beam(new THREE.Vector3(x, y, -14), new THREE.Vector3(x, y, 14), 1.4, steel));
  }
  // granite pylons
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    g.add(box(20, 89, 16, '#bfae92', sx * (half + 14), 0, sz * 22));
    g.add(box(14, 6, 10, '#ad9c80', sx * (half + 14), 89, sz * 22));
  }
  return g;
}

function operaHouse(lm: LandmarkDef): THREE.Group {
  const g = new THREE.Group();
  const w = Math.min(190, lm.w ?? 180), l = Math.min(130, lm.l ?? 120);
  g.add(box(w, 7, l * 0.85, '#c9a888'));
  const shellMat = mat('#f3efe6', { side: THREE.DoubleSide });
  const ribs = mat('#d8d2c4', { side: THREE.DoubleSide });
  const shell = (len: number, hgt: number, x: number, z: number, tilt: number) => {
    const geo = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI, 0, Math.PI / 2);
    const m = new THREE.Mesh(geo, shellMat);
    m.scale.set(len, hgt, len * 0.55);
    m.rotation.set(0, Math.PI / 2, tilt);
    m.position.set(x, 7, z);
    m.castShadow = true;
    const edge = new THREE.Mesh(new THREE.TorusGeometry(1, 0.012, 3, 16, Math.PI), ribs);
    edge.scale.copy(m.scale);
    edge.rotation.copy(m.rotation);
    edge.position.copy(m.position);
    g.add(m, edge);
  };
  // two parallel sets of shells (concert hall + theatre), tallest near the land end
  for (const [z, sc] of [[-l * 0.18, 1], [l * 0.2, 0.82]] as const) {
    const seq = [[-w * 0.3, 32, 60], [-w * 0.12, 28, 52], [w * 0.05, 22, 42], [w * 0.2, 15, 30]];
    for (const [x, len, hgt] of seq) shell(len * sc, hgt * sc, x, z, -0.25);
  }
  // restaurant shells near the steps
  shell(12, 22, -w * 0.43, l * 0.02, -0.2);
  return g;
}

function needleTower(p: LandmarkDef['params']): THREE.Group {
  const g = new THREE.Group();
  const H = num(p.height, 300), ph = num(p.podHeight, 250), pr = num(p.podRadius, 18);
  const color = String(p.color ?? '#d8c070');
  g.add(cyl(3.2, 3.6, ph, '#cfcfcc', 12));
  const pod = new THREE.Group();
  pod.add(cyl(pr * 0.75, pr, 6, color, 20, 0));
  pod.add(cyl(pr, pr, 10, '#6c8aa0', 20, 6));
  pod.add(cyl(pr * 0.7, pr, 6, color, 20, 16));
  pod.position.y = ph - 12;
  g.add(pod);
  g.add(cyl(0.5, 1.4, H - ph + 10, '#d0d0d0', 6, ph + 10));
  return g;
}

function bellTower(): THREE.Group {
  const g = new THREE.Group();
  const spire = new THREE.Mesh(new THREE.ConeGeometry(9, 82, 4), mat('#7fa6b8', { transparent: true, opacity: 0.88 }));
  spire.position.y = 41;
  spire.rotation.y = Math.PI / 4;
  g.add(spire);
  for (const sx of [-1, 1]) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 70, 8), mat('#b5773f'));
    fin.position.set(sx * 6, 35, 0);
    fin.rotation.z = -sx * 0.1;
    g.add(fin);
  }
  g.add(cyl(10, 11, 10, '#c9b9a0', 12));
  return g;
}

function obelisk(p: LandmarkDef['params']): THREE.Group {
  const g = new THREE.Group();
  const H = num(p.height, 18);
  g.add(box(8, 1.5, 8, '#b9ad9b'));
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.8, H, 4), mat('#cfc4b0'));
  shaft.position.y = 1.5 + H / 2;
  shaft.rotation.y = Math.PI / 4;
  g.add(shaft);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(1.25, 2, 4), mat('#cfc4b0'));
  tip.position.y = 1.5 + H + 1;
  tip.rotation.y = Math.PI / 4;
  g.add(tip);
  return g;
}

function flagMast(p: LandmarkDef['params']): THREE.Group {
  const g = new THREE.Group();
  const H = num(p.height, 81);
  const steel = '#c9ccd0';
  for (const [x, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    g.add(beam(new THREE.Vector3(x * 14, 0, z * 14), new THREE.Vector3(x * 1.2, H, z * 1.2), 1.2, steel));
  }
  const tex = flagTexture();
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(25, 12.5), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
  flag.position.set(13, H - 8, 0);
  g.add(flag);
  return g;
}

function flagTexture(): THREE.Texture {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = '#012169'; x.fillRect(0, 0, 128, 64);
  x.strokeStyle = '#fff'; x.lineWidth = 6;
  x.beginPath(); x.moveTo(0, 0); x.lineTo(64, 32); x.moveTo(64, 0); x.lineTo(0, 32); x.stroke();
  x.strokeStyle = '#c8102e'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(0, 0); x.lineTo(64, 32); x.moveTo(64, 0); x.lineTo(0, 32); x.stroke();
  x.fillStyle = '#fff'; x.fillRect(27, 0, 10, 32); x.fillRect(0, 11, 64, 10);
  x.fillStyle = '#c8102e'; x.fillRect(29, 0, 6, 32); x.fillRect(0, 13, 64, 6);
  x.fillStyle = '#fff';
  const star = (cx: number, cy: number, r: number) => {
    x.beginPath();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 - Math.PI / 2;
      const rr = i % 2 ? r * 0.45 : r;
      x.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    x.fill();
  };
  star(32, 48, 8);
  for (const [sx, sy] of [[96, 14], [80, 30], [110, 26], [96, 52], [102, 37]]) star(sx, sy, 4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function waterJet(p: LandmarkDef['params']): THREE.Group {
  const g = new THREE.Group();
  const H = num(p.height, 147);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 4, H, 10, 1, true), mat('#eef6fb', { transparent: true, opacity: 0.55, side: THREE.DoubleSide }));
  m.position.y = H / 2;
  g.add(m);
  const spray = new THREE.Mesh(new THREE.SphereGeometry(14, 10, 6), mat('#f4fafd', { transparent: true, opacity: 0.35 }));
  spray.position.set(6, H - 10, 0);
  spray.scale.set(1.3, 0.8, 1);
  g.add(spray);
  return g;
}

// ---------------------------------------------------------------- entry
export function buildLandmark(lm: LandmarkDef, groundAt: (x: number, y: number) => number): THREE.Object3D | null {
  let o: THREE.Group;
  switch (lm.kind) {
    case 'stadium': o = stadium(lm.params); break;
    case 'shrine': o = shrine(); break;
    case 'exhibitionBuilding': o = exhibition(lm); break;
    case 'flindersDome': o = flindersDome(); break;
    case 'flindersClockTower': o = clockTower(42, '#d9a24a'); break;
    case 'clockTower': o = clockTower(num(lm.params.height, 70), String(lm.params.color ?? '#d6b98a')); break;
    case 'artsSpire': o = artsSpire(); break;
    case 'goldCrown': o = goldCrown(); break;
    case 'archBridge': o = archBridge(lm.params); break;
    case 'operaHouse': o = operaHouse(lm); break;
    case 'needleTower': o = needleTower(lm.params); break;
    case 'bellTower': o = bellTower(); break;
    case 'obelisk': o = obelisk(lm.params); break;
    case 'flagMast': o = flagMast(lm.params); break;
    case 'waterJet': o = waterJet(lm.params); break;
    default: return null;
  }
  o.name = `landmark ${lm.id}`;
  const water = lm.kind === 'archBridge' || lm.kind === 'waterJet';
  o.position.set(lm.x, water ? 0 : groundAt(lm.x, lm.y), -lm.y);
  o.rotation.y = lm.angle ?? 0;
  o.userData.landmark = lm;
  return merge(o);
}
