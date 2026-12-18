// Orbiting third-person camera with wall avoidance.
import * as THREE from 'three';

export interface CameraWorld {
  rayBlocked(x0: number, y0: number, x1: number, y1: number, zAboveGround: number): number;
  heightAt(x: number, y: number): number;
}

export class CameraRig {
  yaw = Math.PI / 2; // heading the camera looks toward (radians CCW from east)
  pitch = 0.32;
  dist = 5;
  private curDist = 5;
  aim = 0;

  constructor(public camera: THREE.PerspectiveCamera) {}

  look(dx: number, dy: number) {
    this.yaw -= dx * 0.0032;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.0028, -0.35, 1.25);
  }

  update(dt: number, tx: number, ty: number, tz: number, world: CameraWorld | null, aiming: boolean, indoor = false) {
    this.aim += ((aiming ? 1 : 0) - this.aim) * Math.min(1, dt * 10);
    const desired = (indoor ? 3.2 : this.dist) * (1 - this.aim * 0.55);
    const shoulder = this.aim * 0.7;
    const head = tz + 1.55;
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const fx = Math.cos(this.yaw), fy = Math.sin(this.yaw);
    const rx = Math.sin(this.yaw), ry = -Math.cos(this.yaw);
    const ox = tx + rx * shoulder, oy = ty + ry * shoulder;
    let d = desired;
    if (world) {
      const cx = ox - fx * cp * desired, cy = oy - fy * cp * desired;
      const camZ = head + sp * desired;
      const t = world.rayBlocked(ox, oy, cx, cy, camZ - world.heightAt(cx, cy) - 0.5);
      if (t < 1) d = Math.max(0.8, desired * t - 0.35);
    }
    this.curDist += (d - this.curDist) * Math.min(1, dt * (d < this.curDist ? 18 : 4));
    const camX = ox - fx * cp * this.curDist;
    const camY = oy - fy * cp * this.curDist;
    let camZ = head + sp * this.curDist;
    if (world) camZ = Math.max(camZ, world.heightAt(camX, camY) + 0.4);
    this.camera.position.set(camX, camZ, -camY);
    this.camera.lookAt(ox + fx * 2, head - 0.1 + sp * 0.3, -(oy + fy * 2));
  }
}
