// Police response: someone calls the cops -> officers arrive -> foot chase -> arrest or escape.
import * as THREE from 'three';
import { createAvatar, type Avatar } from '../render/avatar';
import type { Appearance } from '../core/state';
import { DrivenCar, type DriveWorld } from './vehicles';
import { CAR_BY_ID } from '../core/data/cars';

export interface PoliceWorld extends DriveWorld {
  groundAt(x: number, y: number, z: number): number;
  collide(x: number, y: number, r: number, z: number): [number, number];
  insideBuilding(x: number, y: number): boolean;
  rayBlocked(x0: number, y0: number, x1: number, y1: number, z: number): number;
  walkwaysNear(x: number, y: number, r: number): { pts: Float32Array }[];
}

export interface Officer { av: Avatar; x: number; y: number; z: number; heading: number; speed: number; hp: number; downT: number; gear: 'taser' | 'gun'; looted: boolean; stagger: number }

const UNIFORM: Appearance = { body: 'average', height: 1.02, skin: '#c08a5e', hairStyle: 'cap' as never, hairColor: '#14213d', top: '#1b2a4a', bottom: '#1b2a4a', shoes: '#111' };
const SKINS = ['#f6d7c3', '#eac3a3', '#d9a87f', '#c08a5e', '#9c6a44', '#7a4e2f'];

export type PoliceStatus = 'idle' | 'dispatched' | 'searching' | 'chasing';

export class Police {
  status: PoliceStatus = 'idle';
  officers: Officer[] = [];
  private eta = 0;
  private unseen = 0;
  private closeT = 0;
  chaseTime = 0;
  level = 0;
  /** police car (when chasing a driver) */
  car: DrivenCar | null = null;

  onArrest: (() => void) | null = null;
  onLost: (() => void) | null = null;
  onArrive: (() => void) | null = null;
  /** an officer fires their taser at the player */
  onTase: (() => void) | null = null;
  private taseCd = 0;
  /** set by the game each frame: is the suspect holding a weapon? */
  suspectArmed = false;

  constructor(private scene: THREE.Scene) {}

  get active() { return this.status !== 'idle'; }

  /** Someone called the cops. Arrival time shortens with the wanted level. */
  dispatch(level: number) {
    this.level = Math.max(this.level, level);
    if (this.status === 'idle') {
      this.status = 'dispatched';
      this.eta = Math.max(8, 26 - level * 5 + Math.random() * 8);
    }
  }

  get etaSeconds() { return Math.ceil(this.eta); }

  /** Switch the officers into another scene (e.g. they follow you into a building). */
  setScene(scene: THREE.Scene) {
    for (const o of this.officers) { this.scene.remove(o.av.root); scene.add(o.av.root); }
    if (this.car) scene.add(this.car.group);
    this.scene = scene;
  }

  /** Officers appear near (x, y) — on a sidewalk out of sight when possible. */
  private spawnNear(px: number, py: number, world: PoliceWorld | null, atDoor?: { x: number; y: number }) {
    const n = 1 + Math.min(2, this.level);
    for (let i = 0; i < n; i++) {
      let x = px, y = py;
      if (atDoor) { x = atDoor.x + (i - 0.5) * 1.2; y = atDoor.y + 0.4; }
      else if (world) {
        const ways = world.walkwaysNear(px, py, 90);
        for (let k = 0; k < 20 && ways.length; k++) {
          const w = ways[Math.floor(Math.random() * ways.length)].pts;
          const j = Math.floor(Math.random() * (w.length / 2));
          const d = Math.hypot(w[j * 2] - px, w[j * 2 + 1] - py);
          if (d > 30 && d < 70 && !world.insideBuilding(w[j * 2], w[j * 2 + 1])) { x = w[j * 2]; y = w[j * 2 + 1]; break; }
        }
        if (x === px && y === py) { x = px + 45; y = py; }
      }
      const av = createAvatar({ ...UNIFORM, skin: SKINS[Math.floor(Math.random() * SKINS.length)], height: 0.97 + Math.random() * 0.1 }, { sleeves: 'long' });
      this.scene.add(av.root);
      this.officers.push({ av, x, y, z: world ? world.groundAt(x, y, 100) : 0, heading: 0, speed: 5.2 + Math.random() * 0.8, hp: 4, downT: 0, gear: Math.random() < 0.5 ? 'taser' : 'gun', looted: false, stagger: 0 });
    }
  }

  /** Arrive by car near the player (who is driving). */
  private spawnCar(px: number, py: number, world: PoliceWorld) {
    let x = px + 60, y = py, ang = Math.PI;
    const ways = world.walkwaysNear(px, py, 120);
    for (let k = 0; k < 25 && ways.length; k++) {
      const w = ways[Math.floor(Math.random() * ways.length)].pts;
      const j = Math.floor(Math.random() * (w.length / 2));
      const d = Math.hypot(w[j * 2] - px, w[j * 2 + 1] - py);
      if (d > 45 && d < 110 && !world.insideBuilding(w[j * 2], w[j * 2 + 1])) { x = w[j * 2]; y = w[j * 2 + 1]; ang = Math.atan2(py - y, px - x); break; }
    }
    this.car = new DrivenCar(CAR_BY_ID.sedan, '#f4f6f8', x, y, world.groundAt(x, y, 200), ang, null, { police: true });
    this.scene.add(this.car.group);
  }

  /** The driver got out: officers jump out of the police car and chase on foot. */
  private bailOfficers(world: PoliceWorld) {
    if (!this.car) return;
    const c = this.car;
    this.spawnNear(c.x, c.y, world, { x: c.x + Math.sin(c.angle) * 1.5, y: c.y - Math.cos(c.angle) * 1.5 });
    for (const o of this.officers) o.z = world.groundAt(o.x, o.y, c.z + 1);
  }

  despawn() {
    for (const o of this.officers) { this.scene.remove(o.av.root); o.av.dispose(); }
    this.officers = [];
    if (this.car) { this.car.dispose(); this.car = null; }
    this.status = 'idle';
    this.level = 0;
    this.chaseTime = 0;
    this.unseen = 0;
    this.closeT = 0;
  }

  /**
   * world = null while the player is inside an interior (officers enter through `door`).
   * Returns true while officers can see the player.
   */
  update(dt: number, px: number, py: number, pz: number, world: PoliceWorld | null, door?: { x: number; y: number }, driving?: { speed: number }): boolean {
    if (this.status === 'idle') return false;
    if (this.status === 'dispatched') {
      this.eta -= dt;
      if (this.eta > 0) return false;
      if (driving && world) this.spawnCar(px, py, world);
      else this.spawnNear(px, py, world, world ? undefined : door);
      this.status = 'searching';
      this.onArrive?.();
    }
    if (this.car && world) {
      const close = Math.hypot(px - this.car.x, py - this.car.y) < 14;
      if (!this.officers.length && (!driving || (close && Math.abs(driving.speed) < 2))) this.bailOfficers(world);
      if (!this.officers.length) return this.updateCar(dt, px, py, world, driving?.speed ?? 0);
    }
    let sees = false;
    this.taseCd -= dt;
    for (const o of this.officers) {
      if (o.downT > 0) {
        o.downT -= dt;
        if (o.downT <= 0) { o.av.setDown(0); o.hp = 3; }
        continue;
      }
      if (o.stagger > 0) { o.stagger -= dt; o.av.animate(dt, 0, 0, false); this.closeT = 0; continue; }
      const dx = px - o.x, dy = py - o.y;
      const d = Math.hypot(dx, dy);
      const los = !world || world.rayBlocked(o.x, o.y, px, py, 1.5) >= 0.999;
      if (los && d < (world ? 70 : 40)) sees = true;
      const speed = this.status === 'chasing' ? o.speed : 2.4;
      if (d > 0.9) {
        let nx = o.x + (dx / d) * speed * dt, ny = o.y + (dy / d) * speed * dt;
        if (world) {
          [nx, ny] = world.collide(nx, ny, 0.32, 0);
          if (world.insideBuilding(nx, ny)) { nx = o.x + (-dy / d) * speed * dt; ny = o.y + (dx / d) * speed * dt; }
          o.z = world.groundAt(nx, ny, o.z + 0.6);
        } else o.z = 0;
        o.x = nx; o.y = ny;
        o.heading = Math.atan2(dy, dx);
      }
      o.av.animate(dt, d > 0.9 ? speed : 0, 0, false);
      // high wanted levels: officers use their tasers at close range
      // tasers come out for armed suspects or serious crimes (fist fights stay winnable)
      if ((this.level >= 4 || this.suspectArmed) && los && d < 7 && d > 1.5 && this.taseCd <= 0 && Math.random() < dt * 0.6) { this.taseCd = 4; o.av.setAim(1); this.onTase?.(); }
      o.av.root.position.set(o.x, o.z, -o.y);
      o.av.root.rotation.y = Math.atan2(Math.cos(o.heading), -Math.sin(o.heading));
    }
    if (sees) { this.status = 'chasing'; this.unseen = 0; } else this.unseen += dt;
    if (this.status === 'chasing') this.chaseTime += dt;
    const up = this.officers.filter((o) => o.downT <= 0);
    const nearest = Math.min(...up.map((o) => Math.hypot(px - o.x, py - o.y)), Infinity);
    if (nearest < 1.4 && Math.abs(pz - (up[0]?.z ?? pz)) < 2) {
      this.closeT += dt;
      if (this.closeT > 1.2) { this.onArrest?.(); return sees; }
    } else this.closeT = 0;
    if ((this.unseen > 22 && nearest > 45) || (up.length === 0 && this.unseen > 12 && this.officers.every((o) => Math.hypot(px - o.x, py - o.y) > 30))) { this.onLost?.(); }
    return sees;
  }

  /** The officer standing in front of the player (for punches). */
  officerInFront(x: number, y: number, heading: number, range: number): Officer | null {
    for (const o of this.officers) {
      const dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy);
      if (d > range) continue;
      let a = Math.atan2(dy, dx) - heading;
      while (a > Math.PI) a -= Math.PI * 2;
      while (a < -Math.PI) a += Math.PI * 2;
      if (Math.abs(a) < 0.9) return o;
    }
    return null;
  }

  hitOfficer(o: Officer, dmg: number): boolean {
    if (o.downT > 0) return true;
    o.hp -= dmg;
    o.stagger = 0.9;
    this.closeT = 0;
    if (o.hp <= 0) { o.downT = 25; o.av.setDown(1); this.level = Math.max(this.level, 3); return true; }
    return false;
  }

  /** A downed officer within reach whose gear hasn't been taken. */
  lootable(x: number, y: number): Officer | null {
    return this.officers.find((o) => o.downT > 0 && !o.looted && Math.hypot(o.x - x, o.y - y) < 2.2) ?? null;
  }

  /** Pursuit: steer at the player's car; box them in to make the arrest. */
  private updateCar(dt: number, px: number, py: number, world: PoliceWorld, playerSpeed: number): boolean {
    const c = this.car!;
    const dx = px - c.x, dy = py - c.y;
    const d = Math.hypot(dx, dy);
    let da = Math.atan2(dy, dx) - c.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;
    const los = world.rayBlocked(c.x, c.y, px, py, 1.2) >= 0.999;
    const sees = los && d < 160;
    if (sees) { this.status = 'chasing'; this.unseen = 0; } else this.unseen += dt;
    if (this.status === 'chasing') this.chaseTime += dt;
    const throttle = d < 7 ? (c.speed > 2 ? -1 : 0) : Math.abs(da) > 1.4 && c.speed > 8 ? -0.6 : 1;
    c.update(dt, { throttle, steer: Math.max(-1, Math.min(1, da * 2)), handbrake: false }, world);
    if (Math.abs(c.speed) < 0.3 && d > 8) c.speed = -2; // stuck on a wall: back off and retry
    const bar = c.group.getObjectByName('lightbar') as THREE.Mesh | undefined;
    if (bar) (bar.material as THREE.MeshBasicMaterial).color.set(Math.floor(performance.now() / 250) % 2 ? '#1e5bff' : '#ff2a2a');
    if (d < 6.5 && Math.abs(playerSpeed) < 2.5) {
      this.closeT += dt;
      if (this.closeT > 1.2) this.onArrest?.();
    } else this.closeT = 0;
    if (this.unseen > 20 && d > 120) this.onLost?.();
    return sees;
  }
}
