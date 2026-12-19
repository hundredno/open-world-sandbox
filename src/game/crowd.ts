// Pedestrian crowd on the real sidewalks / footpaths. All walkers share one InstancedMesh per body
// part, so a street full of people costs ~20 draw calls.
import * as THREE from 'three';
import { SLOTS, HAIR_SLOT, bodyGeometries, pose, type Pose } from '../render/body';
import { hash01 } from '../core/rng';

export interface Walkway { pts: Float32Array; key: string }

export interface CrowdWorld {
  walkwaysNear(x: number, y: number, r: number): Walkway[];
  heightAt(x: number, y: number): number;
  rayBlocked(x0: number, y0: number, x1: number, y1: number, z: number): number;
  insideBuilding(x: number, y: number): boolean;
  /** front doors near a point (people walk home to these at night) */
  homesNear(x: number, y: number, r: number): { x: number; y: number }[];
}

const SKINS = ['#f6d7c3', '#eac3a3', '#d9a87f', '#c08a5e', '#9c6a44', '#7a4e2f', '#5a3822'];
const HAIRC = ['#1b1611', '#3b2a1e', '#6b4a2b', '#a0703f', '#d8b36a', '#9aa0a6', '#e9d8a6', '#8c2f1f'];
const TOPS = ['#2d6cdf', '#d64545', '#2f9e66', '#f0b429', '#7b4fd6', '#1f2933', '#f5f5f5', '#e26d2e', '#11999e', '#8a5a44', '#c2c8cf', '#ff7aa2', '#334e68', '#6b8e23', '#222'];
const BOTTOMS = ['#1f2933', '#334e68', '#4a3b2f', '#6b7280', '#2b3a55', '#c2b280', '#111', '#5b4636'];
const SHOES = ['#111', '#f5f5f5', '#6b4a2b', '#333', '#c0392b', '#2d6cdf'];
const STYLES = ['short', 'long', 'bun', 'curly', 'bald', 'mohawk', 'cap'] as const;

export interface Walker {
  id: number;
  x: number; y: number; z: number;
  heading: number;
  speed: number;
  path: Float32Array;
  seg: number;
  t: number;
  dir: 1 | -1;
  state: 'walk' | 'idle' | 'flee' | 'watch' | 'home' | 'handsup' | 'down' | 'dead';
  hp: number;
  home: { x: number; y: number } | null;
  down: number; // 0..1 lying
  timer: number;
  /** fell over by accident (gets up and walks on, doesn't run away) */
  calm?: boolean;
  fleeFrom: [number, number];
  pose: Pose;
  height: number;
  style: number;
  colors: { skin: THREE.Color; top: THREE.Color; bottom: THREE.Color; shoes: THREE.Color; hair: THREE.Color; white: THREE.Color };
}

export class Crowd {
  walkers: Walker[] = [];
  private meshes = new Map<string, THREE.InstancedMesh>();
  private hair: THREE.InstancedMesh[] = [];
  private slotIndexInGeo: number[] = [];
  private perGeo = new Map<string, number>();
  private mats = SLOTS.map(() => new THREE.Matrix4());
  private rootM = new THREE.Matrix4();
  private lie = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  private nextId = 1;
  private spawnT = 0;
  target = 30;
  private group = new THREE.Group();

  constructor(scene: THREE.Scene, public max: number) {
    const g = bodyGeometries();
    const matPlain = new THREE.MeshLambertMaterial();
    const matVC = new THREE.MeshLambertMaterial({ vertexColors: true });
    SLOTS.forEach((slot, i) => {
      if (i === HAIR_SLOT) { this.slotIndexInGeo.push(0); return; }
      const n = this.perGeo.get(slot.geo) ?? 0;
      this.slotIndexInGeo.push(n);
      this.perGeo.set(slot.geo, n + 1);
    });
    for (const [geo, count] of this.perGeo) {
      const vc = geo === 'face' || geo === 'shoe';
      const m = new THREE.InstancedMesh(g[geo], vc ? matVC : matPlain, max * count);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      this.meshes.set(geo, m);
      this.group.add(m);
    }
    for (const st of STYLES) {
      const m = new THREE.InstancedMesh(g[`hair_${st}`] ?? g.hair_short, matPlain, max);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.frustumCulled = false;
      m.count = 0;
      m.setColorAt(0, new THREE.Color(1, 1, 1));
      this.hair.push(m);
      this.group.add(m);
    }
    this.group.name = 'crowd';
    scene.add(this.group);
  }

  setVisible(v: boolean) { this.group.visible = v; }

  /** Someone comes round the corner: a walker on a footpath close to (x, y) (for good-deed events). */
  spawnNear(world: CrowdWorld, x: number, y: number): Walker | null {
    // the closest stretch of each nearby footpath, nudged a few metres along it
    const cands: { w: Walkway; seg: number; t: number }[] = [];
    for (const w of world.walkwaysNear(x, y, 30)) {
      for (let i = 0; i < w.pts.length / 2 - 1; i++) {
        const ax = w.pts[i * 2], ay = w.pts[i * 2 + 1], bx = w.pts[i * 2 + 2], by = w.pts[i * 2 + 3];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        if (l2 < 0.01) continue;
        const l = Math.sqrt(l2);
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2 + ((Math.random() - 0.5) * 14) / l));
        const d = Math.hypot(ax + dx * t - x, ay + dy * t - y);
        if (d >= 4 && d <= 16) cands.push({ w, seg: i, t });
      }
    }
    for (let k = 0; k < 8 && cands.length; k++) {
      const c = cands.splice(Math.floor(Math.random() * cands.length), 1)[0];
      if (this.spawn(world, x, y, 0, 1e9, c)) return this.walkers[this.walkers.length - 1];
    }
    return null;
  }

  private spawn(world: CrowdWorld, px: number, py: number, minD = 25, maxD = 125, at?: { w: Walkway; seg: number; t: number }): boolean {
    const ways = at ? [at.w] : world.walkwaysNear(px, py, maxD + 5);
    if (!ways.length) return false;
    for (let attempt = 0; attempt < (at ? 1 : 14); attempt++) {
      const w = ways[Math.floor(Math.random() * ways.length)];
      const n = w.pts.length / 2;
      if (n < 2) continue;
      const seg = at ? at.seg : Math.floor(Math.random() * (n - 1));
      const t = at ? at.t : Math.random();
      const x = w.pts[seg * 2] + (w.pts[seg * 2 + 2] - w.pts[seg * 2]) * t;
      const y = w.pts[seg * 2 + 1] + (w.pts[seg * 2 + 3] - w.pts[seg * 2 + 1]) * t;
      const d = Math.hypot(x - px, y - py);
      if (d < minD || d > maxD || world.insideBuilding(x, y)) continue;
      const r = () => Math.random();
      const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)];
      const style = Math.floor(r() * STYLES.length);
      const body = r();
      this.walkers.push({
        id: this.nextId++, x, y, z: world.heightAt(x, y), heading: 0, speed: 1.05 + r() * 0.55, hp: 2, home: null, down: 0,
        path: w.pts, seg, t, dir: r() < 0.5 ? 1 : -1, state: 'walk', timer: 4 + r() * 20, fleeFrom: [0, 0],
        pose: { phase: r() * 6, swing: 1, run: false, crouch: 0, airborne: false, wave: 0, bodyWidth: body < 0.3 ? 0.9 : body > 0.8 ? 1.12 : 1, sleeves: r() < 0.4 ? 'long' : 'short' },
        height: 0.92 + r() * 0.14,
        style,
        colors: {
          skin: new THREE.Color(pick(SKINS)), top: new THREE.Color(pick(TOPS)), bottom: new THREE.Color(pick(BOTTOMS)),
          shoes: new THREE.Color(pick(SHOES)), hair: new THREE.Color(pick(HAIRC)), white: new THREE.Color(1, 1, 1),
        },
      });
      return true;
    }
    return false;
  }

  /** Nearby walkers who can see (x, y). */
  witnesses(x: number, y: number, r: number, world: CrowdWorld): Walker[] {
    return this.walkers.filter((w) => {
      const d = Math.hypot(w.x - x, w.y - y);
      return d < r && world.rayBlocked(w.x, w.y, x, y, 1.5) >= 0.999;
    });
  }

  /** Something alarming happened: nearby people run away. */
  alarm(x: number, y: number, r: number) {
    for (const w of this.walkers) {
      if (w.state === 'down' || w.state === 'dead' || w.state === 'handsup') continue;
      if (Math.hypot(w.x - x, w.y - y) < r) { w.state = 'flee'; w.timer = 7; w.fleeFrom = [x, y]; }
    }
  }

  /** The person standing in front of (x, y) facing `heading`, within `range` and a cone. */
  inFront(x: number, y: number, heading: number, range: number, cone = 0.9): Walker | null {
    let best: Walker | null = null, bd = range;
    for (const w of this.walkers) {
      if (w.state === 'dead') continue;
      const dx = w.x - x, dy = w.y - y, d = Math.hypot(dx, dy);
      if (d > bd || d < 0.01) continue;
      let a = Math.atan2(dy, dx) - heading;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      if (Math.abs(a) < cone) { bd = d; best = w; }
    }
    return best;
  }

  /** Hit someone. Returns what happened. */
  hit(w: Walker, dmg: number, lethal: boolean, from: [number, number]): 'hurt' | 'down' | 'dead' {
    w.hp -= dmg;
    if (w.hp <= -2 && lethal) { w.state = 'dead'; w.timer = 6; w.down = 1; return 'dead'; }
    if (w.hp <= 0) { w.state = 'down'; w.timer = 12; w.down = 1; return 'down'; }
    w.state = 'flee'; w.timer = 6; w.fleeFrom = from;
    return 'hurt';
  }

  /** Someone points a weapon at people: everyone in the cone freezes with hands up. */
  menace(x: number, y: number, heading: number, range: number) {
    for (const w of this.walkers) {
      if (w.state === 'down' || w.state === 'dead') continue;
      const dx = w.x - x, dy = w.y - y, d = Math.hypot(dx, dy);
      if (d > range) continue;
      let a = Math.atan2(dy, dx) - heading;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      if (Math.abs(a) < 0.35 || d < 4) { w.state = 'handsup'; w.timer = 2.5; w.fleeFrom = [x, y]; w.heading = Math.atan2(-dy, -dx); }
    }
  }

  clear() { this.walkers = []; }

  /** Someone trips over (a good-deed event): lies there a while, then gets up and walks on. */
  trip(w: Walker, seconds = 30) { w.state = 'down'; w.timer = seconds; w.down = 1; w.calm = true; }

  /** Helped up: stands, says thanks, carries on. */
  helpUp(w: Walker, faceX: number, faceY: number) { w.state = 'watch'; w.timer = 4; w.down = 0; w.calm = false; w.heading = Math.atan2(faceY - w.y, faceX - w.x); }

  /** Stop and stand (talking to you). */
  hold(w: Walker, seconds: number, faceX: number, faceY: number) { w.state = 'idle'; w.timer = seconds; w.heading = Math.atan2(faceY - w.y, faceX - w.x); }

  /** Release a held walker. */
  release(w: Walker) { if (w.state === 'idle') { w.state = 'walk'; w.timer = 10; } }

  /** People who see someone notorious scatter (Evil / Villain). */
  shun(x: number, y: number, r: number) {
    for (const w of this.walkers) if ((w.state === 'walk' || w.state === 'idle') && Math.hypot(w.x - x, w.y - y) < r) { w.state = 'flee'; w.timer = 5; w.fleeFrom = [x, y]; }
  }

  update(dt: number, px: number, py: number, world: CrowdWorld, life = 1) {
    // population control (+ everyone heads home at night)
    this.walkers = this.walkers.filter((w) => Math.hypot(w.x - px, w.y - py) < 150 && !(w.state === 'dead' && w.timer <= 0));
    const want = Math.round(Math.min(this.max, this.target) * life);
    let excess = this.walkers.filter((w) => w.state !== 'home' && w.state !== 'down' && w.state !== 'dead').length - want;
    for (const w of this.walkers) {
      if (excess <= 0) break;
      if (w.state !== 'walk' && w.state !== 'idle') continue;
      const homes = world.homesNear(w.x, w.y, 70);
      if (!homes.length) continue;
      homes.sort((a, b) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y));
      w.state = 'home'; w.home = homes[0]; w.timer = 45;
      excess--;
    }
    this.walkers = this.walkers.filter((w) => !(w.state === 'home' && (w.timer <= 0 || (w.home && Math.hypot(w.home.x - w.x, w.home.y - w.y) < 1.2))));
    if (this.walkers.length > want + 8) this.walkers.sort((a, b) => Math.hypot(a.x - px, a.y - py) - Math.hypot(b.x - px, b.y - py)).length = want + 8;
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 0.1;
      for (let i = 0; i < 3 && this.walkers.length < want; i++) if (!this.spawn(world, px, py)) break;
    }
    for (const w of this.walkers) this.step(w, dt, world);
    this.upload();
  }

  private step(w: Walker, dt: number, world: CrowdWorld) {
    w.timer -= dt;
    let speed = 0;
    if (w.state === 'down' || w.state === 'dead') {
      if (w.state === 'down' && w.timer <= 0) { w.state = w.calm ? 'walk' : 'flee'; w.timer = 8; w.hp = Math.max(1, w.hp); w.down = 0; w.calm = false; }
    } else if (w.state === 'handsup') {
      if (w.timer <= 0) { w.state = 'flee'; w.timer = 8; }
    } else if (w.state === 'home' && w.home) {
      const dx = w.home.x - w.x, dy = w.home.y - w.y, d = Math.hypot(dx, dy) || 1;
      speed = 1.4;
      w.x += (dx / d) * speed * dt; w.y += (dy / d) * speed * dt;
      w.heading = Math.atan2(dy, dx);
    } else if (w.state === 'idle' || w.state === 'watch') {
      if (w.timer <= 0) { w.state = 'walk'; w.timer = 8 + Math.random() * 25; }
    } else if (w.state === 'flee') {
      const dx = w.x - w.fleeFrom[0], dy = w.y - w.fleeFrom[1];
      const len = Math.hypot(dx, dy) || 1;
      speed = 4.6;
      const nx = w.x + (dx / len) * speed * dt, ny = w.y + (dy / len) * speed * dt;
      if (!world.insideBuilding(nx, ny)) { w.x = nx; w.y = ny; }
      w.heading = Math.atan2(dy, dx);
      if (w.timer <= 0) { w.state = 'watch'; w.timer = 6; }
    } else {
      speed = w.speed;
      const n = w.path.length / 2;
      let move = speed * dt;
      while (move > 0) {
        const a = w.seg, b = w.seg + 1;
        const ax = w.path[a * 2], ay = w.path[a * 2 + 1], bx = w.path[b * 2], by = w.path[b * 2 + 1];
        const len = Math.hypot(bx - ax, by - ay) || 0.001;
        const left = w.dir > 0 ? (1 - w.t) * len : w.t * len;
        if (move < left) { w.t += (w.dir * move) / len; move = 0; }
        else {
          move -= left;
          if (w.dir > 0) { if (w.seg + 1 >= n - 1) { w.dir = -1; w.t = 1; break; } w.seg++; w.t = 0; }
          else { if (w.seg <= 0) { w.dir = 1; w.t = 0; break; } w.seg--; w.t = 1; }
        }
        w.heading = Math.atan2((by - ay) * w.dir, (bx - ax) * w.dir);
      }
      const ax = w.path[w.seg * 2], ay = w.path[w.seg * 2 + 1], bx = w.path[w.seg * 2 + 2], by = w.path[w.seg * 2 + 3];
      w.x = ax + (bx - ax) * w.t;
      w.y = ay + (by - ay) * w.t;
      if (w.timer <= 0) { w.state = 'idle'; w.timer = 2 + Math.random() * 6; }
    }
    w.z = world.heightAt(w.x, w.y);
    const p = w.pose;
    p.swing += ((speed > 0.2 ? Math.min(1, speed / 1.4) : 0) - p.swing) * Math.min(1, dt * 6);
    p.run = speed > 3;
    p.phase += dt * (2.4 + speed * 1.45);
    p.wave = w.state === 'watch' && hash01(w.id) < 0.15 ? 0.5 : 0;
    p.armsUp = w.state === 'handsup' ? 1 : 0;
    if (w.state === 'down' || w.state === 'dead') { p.swing = 0; }
  }

  private upload() {
    const counts = new Map<string, number>();
    const hairCounts = this.hair.map(() => 0);
    const tmp = new THREE.Color();
    let wi = 0;
    const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
    for (const w of this.walkers) {
      // avatar faces +z; heading is radians CCW from east in map space
      q.setFromAxisAngle(up, Math.atan2(Math.cos(w.heading), -Math.sin(w.heading)));
      if (w.down > 0) q.multiply(this.lie);
      this.rootM.compose(pos.set(w.x, w.z + (w.down > 0 ? 0.18 : 0), -w.y), q, scl.setScalar(w.height));
      pose(w.pose, this.rootM, this.mats);
      SLOTS.forEach((slot, i) => {
        if (i === HAIR_SLOT) {
          if (STYLES[w.style] === 'bald') return;
          const hm = this.hair[w.style];
          const k = hairCounts[w.style]++;
          this.mats[i].toArray(hm.instanceMatrix.array as Float32Array, k * 16);
          hm.setColorAt(k, w.colors.hair);
          return;
        }
        const m = this.meshes.get(slot.geo)!;
        const k = wi * this.perGeo.get(slot.geo)! + this.slotIndexInGeo[i];
        this.mats[i].toArray(m.instanceMatrix.array as Float32Array, k * 16);
        let c = w.colors[slot.color];
        if ((i === 9 || i === 10) && w.pose.sleeves === 'long') c = w.colors.top;
        m.setColorAt(k, slot.geo === 'shoe' ? tmp.copy(c) : c);
        counts.set(slot.geo, k + 1);
      });
      wi++;
    }
    for (const [geo, m] of this.meshes) {
      m.count = wi ? wi * this.perGeo.get(geo)! : 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    this.hair.forEach((m, s) => {
      m.count = hairCounts[s];
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }
}
