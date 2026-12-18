// Third-person character controller on the real-map world (or inside an interior).
import * as THREE from 'three';
import type { Avatar } from '../render/avatar';
import type { Input } from '../input/input';

export interface Ground {
  groundAt(x: number, y: number, z: number): number;
  collide(x: number, y: number, r: number, zAboveGround: number): [number, number];
  insideBuilding(x: number, y: number): boolean;
  waterAt(x: number, y: number): number | null;
  isLoadedAt(x: number, y: number): boolean;
  bounds: number;
}

export const SPEED = { walk: 2.7, sprint: 6.6, sneak: 1.25, swim: 1.1 };
const GRAVITY = 22;
const JUMP_V = 6.4;
const RADIUS = 0.32;

export class Player {
  x = 0;
  y = 0;
  z = 0;
  vz = 0;
  vx = 0;
  vy = 0;
  heading = 0; // facing, radians CCW from east
  grounded = true;
  swimming = false;
  sneaking = false;
  sprinting = false;
  speed = 0;
  crouch = 0;
  frozen = false;

  constructor(public avatar: Avatar) {}

  place(x: number, y: number, z: number, heading: number) {
    this.x = x; this.y = y; this.z = z; this.heading = heading;
    this.vx = this.vy = this.vz = 0;
    this.sync();
  }

  /** camYaw: camera heading (radians CCW from east) that "forward" follows. */
  update(dt: number, input: Input, camYaw: number, world: Ground) {
    const fwdX = Math.cos(camYaw), fwdY = Math.sin(camYaw);
    const rightX = Math.sin(camYaw), rightY = -Math.cos(camYaw);
    const mx = this.frozen ? 0 : input.moveX, my = this.frozen ? 0 : input.moveY;
    this.sneaking = input.isHeld('sneak') && !this.swimming;
    this.sprinting = input.sprint && !this.sneaking && !this.swimming && my > 0.2;
    const top = this.swimming ? SPEED.swim : this.sneaking ? SPEED.sneak : this.sprinting ? SPEED.sprint : SPEED.walk;
    let dx = fwdX * my + rightX * mx, dy = fwdY * my + rightY * mx;
    const len = Math.hypot(dx, dy);
    if (len > 1) { dx /= len; dy /= len; }
    const tvx = dx * top, tvy = dy * top;
    const accel = this.grounded || this.swimming ? 14 : 3;
    const k = 1 - Math.exp(-accel * dt);
    this.vx += (tvx - this.vx) * k;
    this.vy += (tvy - this.vy) * k;
    this.speed = Math.hypot(this.vx, this.vy);
    if (this.speed > 0.15) {
      const target = Math.atan2(this.vy, this.vx);
      let d = target - this.heading;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.heading += d * Math.min(1, dt * 12);
    }
    // horizontal move with collision
    let nx = this.x + this.vx * dt, ny = this.y + this.vy * dt;
    const b = world.bounds;
    nx = Math.max(-b, Math.min(b, nx));
    ny = Math.max(-b, Math.min(b, ny));
    if (!world.isLoadedAt(nx, ny)) { nx = this.x; ny = this.y; this.vx = this.vy = 0; }
    const gHere = world.groundAt(this.x, this.y, this.z);
    [nx, ny] = world.collide(nx, ny, RADIUS, this.z - gHere);
    if (world.insideBuilding(nx, ny) && this.z - gHere < 1.5) { nx = this.x; ny = this.y; this.vx *= -0.2; this.vy *= -0.2; }
    // steep step check (walls of terrain / bridge edges)
    const gNew = world.groundAt(nx, ny, this.z + 0.6);
    if (this.grounded && gNew - this.z > 0.75 && !this.swimming) { nx = this.x; ny = this.y; }
    this.x = nx; this.y = ny;
    // vertical
    const g = world.groundAt(this.x, this.y, this.z + 0.6);
    const water = world.waterAt(this.x, this.y);
    this.swimming = water != null && g < water - 1.0;
    if (this.swimming) {
      const target = water! - 1.15;
      this.z += (target - this.z) * Math.min(1, dt * 6);
      this.vz = 0;
      this.grounded = false;
    } else {
      if (this.grounded && input.isHeld('jump') && !this.frozen) { this.vz = JUMP_V; this.grounded = false; }
      this.vz -= GRAVITY * dt;
      this.z += this.vz * dt;
      if (this.z <= g || (this.grounded && this.z - g < 0.45 && this.vz <= 0)) {
        this.z = g;
        this.vz = 0;
        this.grounded = true;
      } else this.grounded = false;
    }
    this.crouch += ((this.sneaking ? 1 : 0) - this.crouch) * Math.min(1, dt * 10);
    this.avatar.animate(dt, this.speed, this.crouch, !this.grounded && !this.swimming);
    this.sync();
  }

  sync() {
    const r = this.avatar.root;
    r.position.set(this.x, this.z, -this.y);
    // avatar faces +z (three) == map -y; rotate so it faces `heading`
    r.rotation.y = Math.atan2(Math.cos(this.heading), -Math.sin(this.heading));
  }

  get position3(): THREE.Vector3 { return new THREE.Vector3(this.x, this.z, -this.y); }
}
