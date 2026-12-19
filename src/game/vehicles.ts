// Cars: shared low-poly model, instanced fleets (parked / owned / traffic), traffic AI on the real
// street network (we drive on the left), and the player's arcade driving physics.
import * as THREE from 'three';
import type { DriveRoad } from '../world/world';
import { CAR_BY_ID, CAR_COLORS, type CarModel } from '../core/data/cars';
import { hash01 } from '../core/rng';

// ---------------------------------------------------------------- model
// Unit car: length 1 along +x (front at +x), width 1 along z, height 1. Scaled per model.
let geos: { body: THREE.BufferGeometry; trim: THREE.BufferGeometry } | null = null;

function boxAt(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) {
  return new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
}

function mergeColored(parts: [THREE.BufferGeometry, string][]): THREE.BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  for (const [g0, hex] of parts) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    c.set(hex);
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      nor.push(n.getX(i), n.getY(i), n.getZ(i));
      col.push(c.r, c.g, c.b);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return out;
}

export function carGeometries() {
  if (geos) return geos;
  const W = '#ffffff';
  // body panels (tinted by the car colour)
  const body = mergeColored([
    [boxAt(-0.5, 0.5, 0.2, 0.5, -0.5, 0.5), W], // lower body
    [boxAt(0.18, 0.5, 0.5, 0.58, -0.47, 0.47), W], // bonnet
    [boxAt(-0.5, -0.3, 0.5, 0.6, -0.47, 0.47), W], // boot
    [boxAt(-0.26, 0.2, 0.9, 0.96, -0.43, 0.43), W], // roof
    [boxAt(-0.27, -0.2, 0.58, 0.92, -0.45, 0.45), W], // C-pillar
  ]);
  // fixed colours: glass, tyres, lights, bumpers
  const trim = mergeColored([
    [new THREE.BoxGeometry(0.46, 0.33, 0.9).translate(-0.02, 0.75, 0), '#22303d'], // cabin glass
    [new THREE.BoxGeometry(0.06, 0.3, 0.82).rotateZ(-0.55).translate(0.23, 0.74, 0), '#2b3a48'], // windscreen
    ...([[0.31, 0.5], [0.31, -0.5], [-0.31, 0.5], [-0.31, -0.5]] as const).map(([x, z]) => [new THREE.CylinderGeometry(0.17, 0.17, 0.12, 10).rotateX(Math.PI / 2).translate(x, 0.17, z * 0.92), '#151515'] as [THREE.BufferGeometry, string]),
    ...([[0.31, 0.5], [0.31, -0.5], [-0.31, 0.5], [-0.31, -0.5]] as const).map(([x, z]) => [new THREE.CylinderGeometry(0.09, 0.09, 0.125, 8).rotateX(Math.PI / 2).translate(x, 0.17, z * 0.93), '#9aa0a6'] as [THREE.BufferGeometry, string]),
    [boxAt(0.495, 0.51, 0.38, 0.46, 0.25, 0.42), '#fff6d0'], // headlights
    [boxAt(0.495, 0.51, 0.38, 0.46, -0.42, -0.25), '#fff6d0'],
    [boxAt(-0.51, -0.495, 0.42, 0.5, 0.28, 0.44), '#c0181e'], // tail lights
    [boxAt(-0.51, -0.495, 0.42, 0.5, -0.44, -0.28), '#c0181e'],
    [boxAt(0.49, 0.53, 0.18, 0.3, -0.48, 0.48), '#2a2a2a'], // bumpers
    [boxAt(-0.53, -0.49, 0.18, 0.3, -0.48, 0.48), '#2a2a2a'],
    [boxAt(-0.06, 0.06, 0.62, 0.68, -0.53, -0.47), '#222'], // mirrors
    [boxAt(-0.06, 0.06, 0.62, 0.68, 0.47, 0.53), '#222'],
  ]);
  geos = { body, trim };
  return geos;
}

const DEFAULT_MODEL = CAR_BY_ID.sedan;

export interface CarInstance { x: number; y: number; z: number; angle: number; color: THREE.Color; model: CarModel; pitch?: number }

/** Instanced renderer for many cars (two draw calls: body + trim). */
export class CarFleet {
  private body: THREE.InstancedMesh;
  private trim: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private white = new THREE.Color(1, 1, 1);
  constructor(scene: THREE.Scene | THREE.Group, public capacity: number) {
    const g = carGeometries();
    this.body = new THREE.InstancedMesh(g.body, new THREE.MeshLambertMaterial({ vertexColors: true }), capacity);
    this.trim = new THREE.InstancedMesh(g.trim, new THREE.MeshLambertMaterial({ vertexColors: true }), capacity);
    for (const im of [this.body, this.trim]) {
      im.frustumCulled = false;
      im.count = 0;
      im.castShadow = true;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.setColorAt(0, this.white);
      scene.add(im);
    }
  }
  set(cars: CarInstance[]) {
    const n = Math.min(cars.length, this.capacity);
    const s = new THREE.Vector3(), p = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const c = cars[i];
      this.q.setFromEuler(this.e.set(0, c.angle, c.pitch ?? 0, 'YXZ'));
      this.m.compose(p.set(c.x, c.z, -c.y), this.q, s.set(c.model.length, c.model.height, c.model.width));
      this.body.setMatrixAt(i, this.m);
      this.trim.setMatrixAt(i, this.m);
      this.body.setColorAt(i, c.color);
      this.trim.setColorAt(i, this.white);
    }
    for (const im of [this.body, this.trim]) {
      im.count = n;
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
    }
  }
  setVisible(v: boolean) { this.body.visible = this.trim.visible = v; }
}

/** Parked-car model + colour from the bake's per-car seed. */
export function parkedLook(seed: number): { model: CarModel; color: THREE.Color } {
  const ids = ['beater', 'sedan', 'sedan', 'suv', 'ute', 'van', 'sedan', 'coupe', 'luxury', 'suv'];
  return { model: CAR_BY_ID[ids[Math.floor(seed * ids.length) % ids.length]] ?? DEFAULT_MODEL, color: new THREE.Color(CAR_COLORS[Math.floor(hash01(Math.floor(seed * 1e6)) * CAR_COLORS.length)]) };
}

// ---------------------------------------------------------------- traffic
export interface TrafficWorld {
  drivableNear(x: number, y: number, r: number): DriveRoad[];
  heightAt(x: number, y: number): number;
}

interface TrafficCar extends CarInstance {
  road: DriveRoad;
  seg: number;
  t: number;
  dir: 1 | -1;
  speed: number;
  cruise: number;
  lane: number;
  id: number;
}

const LANE = 3.2;

export class Traffic {
  cars: TrafficCar[] = [];
  target = 10;
  private nextId = 1;
  private spawnT = 0;
  private roads: DriveRoad[] = [];
  private roadsAt = { x: 1e9, y: 1e9 };

  constructor(private fleet: CarFleet) {}

  private refreshRoads(px: number, py: number, world: TrafficWorld) {
    if (Math.hypot(px - this.roadsAt.x, py - this.roadsAt.y) < 60 && this.roads.length) return;
    this.roads = world.drivableNear(px, py, 300).filter((r) => r.cls <= 5);
    this.roadsAt = { x: px, y: py };
  }

  private spawn(px: number, py: number, world: TrafficWorld) {
    for (let a = 0; a < 12 && this.roads.length; a++) {
      const r = this.roads[Math.floor(Math.random() * this.roads.length)];
      const n = r.pts.length / 2;
      const seg = Math.floor(Math.random() * (n - 1));
      const x = r.pts[seg * 2], y = r.pts[seg * 2 + 1];
      const d = Math.hypot(x - px, y - py);
      if (d < 70 || d > 230) continue;
      const dir: 1 | -1 = r.oneway || Math.random() < 0.5 ? 1 : -1;
      const look = parkedLook(Math.random());
      const lanesPerDir = r.oneway ? r.lanes : Math.max(1, Math.floor(r.lanes / 2));
      const lane = r.oneway ? ((Math.floor(Math.random() * r.lanes) + 0.5) - r.lanes / 2) * LANE : -(0.5 + Math.floor(Math.random() * lanesPerDir)) * LANE;
      this.cars.push({
        id: this.nextId++, road: r, seg, t: dir > 0 ? 0 : 1, dir, speed: 6, cruise: Math.min(r.speed / 3.6, 17) * (0.8 + Math.random() * 0.15),
        lane, x, y, z: world.heightAt(x, y), angle: 0, model: look.model, color: look.color,
      });
      return;
    }
  }

  /** Continue onto a connected street at the end of the current one (or turn around). */
  private nextRoad(c: TrafficCar) {
    const n = c.road.pts.length / 2;
    const end = c.dir > 0 ? n - 1 : 0;
    const ex = c.road.pts[end * 2], ey = c.road.pts[end * 2 + 1];
    const opts: { r: DriveRoad; atStart: boolean }[] = [];
    for (const r of this.roads) {
      if (r === c.road) continue;
      const m = r.pts.length / 2;
      if (Math.hypot(r.pts[0] - ex, r.pts[1] - ey) < 4) opts.push({ r, atStart: true });
      else if (!r.oneway && Math.hypot(r.pts[(m - 1) * 2] - ex, r.pts[(m - 1) * 2 + 1] - ey) < 4) opts.push({ r, atStart: false });
    }
    if (opts.length) {
      const o = opts[Math.floor(Math.random() * opts.length)];
      c.road = o.r;
      c.dir = o.atStart ? 1 : -1;
      c.seg = o.atStart ? 0 : o.r.pts.length / 2 - 2;
      c.t = o.atStart ? 0 : 1;
      c.cruise = Math.min(o.r.speed / 3.6, 17) * (0.8 + Math.random() * 0.15);
      if (o.r.oneway) c.lane = 0;
      else if (c.lane > 0) c.lane = -LANE / 2;
      return true;
    }
    if (c.road.oneway) return false;
    c.dir = c.dir > 0 ? -1 : 1; // U-turn at a dead end
    return true;
  }

  update(dt: number, px: number, py: number, world: TrafficWorld, obstacles: { x: number; y: number }[]) {
    this.refreshRoads(px, py, world);
    this.cars = this.cars.filter((c) => Math.hypot(c.x - px, c.y - py) < 280);
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = 0.2;
      for (let i = 0; i < 2 && this.cars.length < this.target; i++) this.spawn(px, py, world);
    }
    for (const c of this.cars) {
      const hx = Math.cos(c.angle), hy = Math.sin(c.angle);
      // brake for anything in our lane ahead: other cars, the player, the player's car
      let gap = 99;
      const check = (ox: number, oy: number, len: number) => {
        const rx = ox - c.x, ry = oy - c.y;
        const ahead = rx * hx + ry * hy;
        const side = Math.abs(-rx * hy + ry * hx);
        if (ahead > 0 && ahead < 22 && side < 2.1) gap = Math.min(gap, ahead - len);
      };
      for (const o of this.cars) if (o !== c) check(o.x, o.y, o.model.length / 2 + c.model.length / 2);
      for (const o of obstacles) check(o.x, o.y, c.model.length / 2 + 1);
      const want = gap < 4 ? 0 : gap < 14 ? c.cruise * ((gap - 4) / 10) : c.cruise;
      c.speed += Math.max(-9 * dt, Math.min(3 * dt, want - c.speed));
      let move = Math.max(0, c.speed) * dt;
      let guard = 0;
      while (move > 0 && guard++ < 8) {
        const n = c.road.pts.length / 2;
        const a = c.seg, b = c.seg + 1;
        const ax = c.road.pts[a * 2], ay = c.road.pts[a * 2 + 1], bx = c.road.pts[b * 2], by = c.road.pts[b * 2 + 1];
        const len = Math.hypot(bx - ax, by - ay) || 0.01;
        const left = c.dir > 0 ? (1 - c.t) * len : c.t * len;
        if (move < left) { c.t += (c.dir * move) / len; move = 0; break; }
        move -= left;
        if (c.dir > 0) { if (c.seg + 1 >= n - 1) { if (!this.nextRoad(c)) { c.speed = 0; break; } } else { c.seg++; c.t = 0; } }
        else { if (c.seg <= 0) { if (!this.nextRoad(c)) { c.speed = 0; break; } } else { c.seg--; c.t = 1; } }
      }
      const a = c.seg, b = c.seg + 1;
      const ax = c.road.pts[a * 2], ay = c.road.pts[a * 2 + 1], bx = c.road.pts[b * 2], by = c.road.pts[b * 2 + 1];
      const dx = (bx - ax) * c.dir, dy = (by - ay) * c.dir;
      const len = Math.hypot(dx, dy) || 1;
      const target = Math.atan2(dy, dx);
      let da = target - c.angle;
      while (da > Math.PI) da -= Math.PI * 2;
      while (da < -Math.PI) da += Math.PI * 2;
      c.angle += da * Math.min(1, dt * 5);
      // lane offset: negative lane = to the left of travel (we drive on the left)
      const lx = -dy / len, ly = dx / len;
      const off = -c.lane;
      c.x = ax + (bx - ax) * c.t + lx * off;
      c.y = ay + (by - ay) * c.t + ly * off;
      const zr = c.road.z;
      c.z = zr ? zr[a] + (zr[b] - zr[a]) * c.t : world.heightAt(c.x, c.y);
    }
    this.fleet.set(this.cars);
  }

  clear() { this.cars = []; this.fleet.set([]); }
}

// ---------------------------------------------------------------- the player's car
export interface DriveWorld {
  groundAt(x: number, y: number, z: number): number;
  heightAt(x: number, y: number): number;
  collide(x: number, y: number, r: number, z: number): [number, number];
  insideBuilding(x: number, y: number): boolean;
  waterAt(x: number, y: number): number | null;
  isLoadedAt(x: number, y: number): boolean;
  bounds: number;
}

export interface DriveInput { throttle: number; steer: number; handbrake: boolean }

export class DrivenCar {
  x: number; y: number; z: number; angle: number;
  speed = 0;
  steer = 0;
  pitch = 0;
  sunk = false;
  readonly group = new THREE.Group();
  private bodyMat: THREE.MeshLambertMaterial;

  constructor(public model: CarModel, color: string, x: number, y: number, z: number, angle: number, public vehicleId: number | null, opts: { police?: boolean; learner?: boolean } = {}) {
    this.x = x; this.y = y; this.z = z; this.angle = angle;
    const g = carGeometries();
    this.bodyMat = new THREE.MeshLambertMaterial({ vertexColors: true, color });
    const body = new THREE.Mesh(g.body, this.bodyMat);
    const trim = new THREE.Mesh(g.trim, new THREE.MeshLambertMaterial({ vertexColors: true }));
    const inner = new THREE.Group();
    inner.scale.set(model.length, model.height, model.width);
    inner.add(body, trim);
    for (const m of [body, trim]) m.castShadow = true;
    this.group.add(inner);
    if (opts.police) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.12, 1.2), new THREE.MeshBasicMaterial({ color: '#1e5bff' }));
      bar.position.set(-0.1 * model.length, model.height * 0.97 + 0.06, 0);
      bar.name = 'lightbar';
      this.group.add(bar);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(model.length * 1.002, 0.14, model.width * 1.01), new THREE.MeshLambertMaterial({ color: '#1b3a8a' }));
      stripe.position.y = 0.38 * model.height;
      this.group.add(stripe);
    }
    if (opts.learner) {
      const lp = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.3), new THREE.MeshBasicMaterial({ color: '#ffd400', side: THREE.DoubleSide }));
      lp.position.set(model.length * 0.51, 0.45, 0);
      lp.rotation.y = Math.PI / 2;
      this.group.add(lp);
    }
    this.sync();
  }

  get kmh() { return Math.abs(this.speed) * 3.6; }

  setColor(c: string) { this.bodyMat.color.set(c); }

  /** Returns impact speed (m/s) if we hit something this frame. */
  update(dt: number, inp: DriveInput, world: DriveWorld, extra: { x: number; y: number; r: number }[] = []): number {
    const m = this.model;
    if (this.sunk) { this.speed = 0; return 0; }
    // engine / brakes
    if (inp.throttle > 0) {
      if (this.speed < -0.3) this.speed += 10 * dt * inp.throttle;
      else this.speed += m.accel * inp.throttle * Math.max(0.25, 1 - this.speed / m.topSpeed) * dt;
    } else if (inp.throttle < 0) {
      if (this.speed > 0.3) this.speed -= 10 * dt * -inp.throttle;
      else this.speed = Math.max(-6, this.speed - 3 * dt * -inp.throttle);
    } else {
      const roll = (0.6 + 0.0022 * this.speed * this.speed) * dt;
      this.speed = Math.abs(this.speed) <= roll ? 0 : this.speed - Math.sign(this.speed) * roll;
    }
    if (inp.handbrake) this.speed *= Math.max(0, 1 - 1.6 * dt);
    this.speed = Math.max(-6, Math.min(m.topSpeed, this.speed));
    // steering (A/D), stronger at low speed, with a little handbrake drift
    this.steer += (inp.steer - this.steer) * Math.min(1, dt * 6);
    const maxAngle = 0.6 * m.grip * (1 - Math.min(0.55, Math.abs(this.speed) / 70));
    const yawRate = (this.speed / 2.7) * Math.tan(this.steer * maxAngle) * (inp.handbrake ? 1.5 : 1);
    this.angle += yawRate * dt;
    // move with collision (front + back circles)
    const ox = this.x, oy = this.y;
    let nx = this.x + Math.cos(this.angle) * this.speed * dt;
    let ny = this.y + Math.sin(this.angle) * this.speed * dt;
    const b = world.bounds;
    nx = Math.max(-b, Math.min(b, nx));
    ny = Math.max(-b, Math.min(b, ny));
    if (!world.isLoadedAt(nx, ny)) { nx = ox; ny = oy; this.speed = 0; }
    const r = m.width / 2;
    const h = m.length * 0.3;
    let impact = 0;
    const gz = world.groundAt(nx, ny, this.z + 1) - world.heightAt(nx, ny);
    for (const s of [h, -h]) {
      const cx = nx + Math.cos(this.angle) * s, cy = ny + Math.sin(this.angle) * s;
      let [px, py] = world.collide(cx, cy, r, gz);
      for (const o of extra) {
        const dx = px - o.x, dy = py - o.y, rr = r + o.r, d = Math.hypot(dx, dy);
        if (d < rr && d > 1e-6) { px = o.x + (dx / d) * rr; py = o.y + (dy / d) * rr; }
      }
      if (Math.abs(px - cx) > 1e-4 || Math.abs(py - cy) > 1e-4) {
        nx += px - cx;
        ny += py - cy;
        impact = Math.max(impact, Math.abs(this.speed));
      }
    }
    if (world.insideBuilding(nx, ny) && gz < 2) { nx = ox; ny = oy; impact = Math.max(impact, Math.abs(this.speed)); }
    if (impact > 0.5) this.speed *= -0.25;
    this.x = nx; this.y = ny;
    // ground + bridges, pitch from front/back heights
    const g = world.groundAt(this.x, this.y, this.z + 1.2);
    this.z += (g - this.z) * Math.min(1, dt * 12);
    const fz = world.groundAt(this.x + Math.cos(this.angle) * h, this.y + Math.sin(this.angle) * h, this.z + 1.2);
    const bz = world.groundAt(this.x - Math.cos(this.angle) * h, this.y - Math.sin(this.angle) * h, this.z + 1.2);
    this.pitch += (Math.atan2(fz - bz, 2 * h) - this.pitch) * Math.min(1, dt * 8);
    const water = world.waterAt(this.x, this.y);
    if (water != null && g < water - 0.6) { this.sunk = true; this.z = water - 0.9; this.speed = 0; }
    this.sync();
    return impact;
  }

  sync() {
    this.group.position.set(this.x, this.z, -this.y);
    this.group.rotation.set(0, this.angle, this.pitch, 'YXZ');
  }

  dispose() { this.group.parent?.remove(this.group); }
}
