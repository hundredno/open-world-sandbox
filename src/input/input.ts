// Unified input: keyboard + mouse (pointer lock), touch (virtual stick/buttons), gamepad.
import { actionForCode, type Action } from './bindings';

export type InputEvent = Action | 'abandon' | 'badMenu' | 'throw';

export class Input {
  moveX = 0; // -1 left .. 1 right
  moveY = 0; // -1 back .. 1 forward
  lookDX = 0;
  lookDY = 0;
  sprint = false;
  held = new Set<Action>();
  private events: InputEvent[] = [];
  private keys = new Set<string>();
  private lastW = 0;
  private wSprint = false;
  private qDown = 0;
  private vDown = 0;
  private qFired = false;
  private vFired = false;
  enabled = true;
  pointerLocked = false;
  /** set while a UI deliberately released the pointer (phone, backpack) */
  expectUnlock = false;
  onPointerLost: (() => void) | null = null;
  // touch
  touchMove = { x: 0, y: 0, active: false };
  touchSprint = false;
  // gamepad
  private padPrev: boolean[] = [];
  invertY = false;
  sensitivity = 1;

  constructor(private canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => { this.keys.clear(); this.held.clear(); });
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const locked = document.pointerLockElement === this.canvas;
      if (this.pointerLocked && !locked && !this.expectUnlock) this.onPointerLost?.();
      this.pointerLocked = locked;
      if (locked) this.expectUnlock = false;
    });
  }

  /** Request pointer lock (desktop only). */
  lock() {
    if (matchMedia('(pointer: coarse)').matches) return;
    if (document.pointerLockElement !== this.canvas) {
      try {
        const p = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
        p?.catch?.(() => {});
      } catch {
        /* ignore */
      }
    }
  }

  unlock() {
    if (document.pointerLockElement) {
      this.expectUnlock = true;
      document.exitPointerLock();
    }
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const a = actionForCode(e.code);
    if (a === 'phone' || e.code === 'Space' || e.code === 'Tab') e.preventDefault();
    if (!a || e.repeat) return;
    this.keys.add(e.code);
    if (a === 'forward' && e.code === 'KeyW') {
      const now = performance.now();
      this.wSprint = now - this.lastW < 300;
      this.lastW = now;
    }
    this.press(a);
  };

  private onKeyUp = (e: KeyboardEvent) => {
    const a = actionForCode(e.code);
    this.keys.delete(e.code);
    if (!a) return;
    if (a === 'forward') this.wSprint = false;
    this.release(a);
  };

  /** Shared press logic (keyboard, touch, gamepad). */
  press(a: Action) {
    if (!this.enabled && a !== 'pause' && a !== 'phone' && a !== 'backpack' && a !== 'map') return;
    this.held.add(a);
    if (a === 'drop') { this.qDown = performance.now(); this.qFired = false; return; }
    if (a === 'bad') { this.vDown = performance.now(); this.vFired = false; return; }
    this.events.push(a);
  }

  release(a: Action) {
    if (!this.held.has(a)) return;
    this.held.delete(a);
    if (a === 'drop' && !this.qFired) this.events.push('drop');
    if (a === 'bad' && !this.vFired) this.events.push('bad');
  }

  private onMouseDown = (e: MouseEvent) => {
    if (!this.pointerLocked) return; // first click just locks the pointer
    if (e.button === 0) { this.press('use'); if (this.held.has('aim')) this.events.push('throw'); }
    if (e.button === 2) this.press('aim');
  };
  private onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) this.release('use');
    if (e.button === 2) this.release('aim');
  };
  private onMouseMove = (e: MouseEvent) => {
    if (!this.pointerLocked) return;
    this.lookDX += e.movementX * this.sensitivity;
    this.lookDY += e.movementY * this.sensitivity * (this.invertY ? -1 : 1);
  };

  /** Touch look (pixels). */
  touchLook(dx: number, dy: number) {
    this.lookDX += dx * 1.6 * this.sensitivity;
    this.lookDY += dy * 1.6 * this.sensitivity * (this.invertY ? -1 : 1);
  }

  /** Call once per frame before reading state. */
  update() {
    const k = (codes: string[]) => codes.some((c) => this.keys.has(c));
    let x = (k(['KeyD', 'ArrowRight']) ? 1 : 0) - (k(['KeyA', 'ArrowLeft']) ? 1 : 0);
    let y = (k(['KeyW', 'ArrowUp']) ? 1 : 0) - (k(['KeyS', 'ArrowDown']) ? 1 : 0);
    let sprint = this.wSprint && y > 0;
    if (this.touchMove.active) {
      x = this.touchMove.x; y = this.touchMove.y;
      sprint = Math.hypot(x, y) > 0.92;
    }
    this.pollGamepad((gx, gy, gs) => { if (Math.hypot(gx, gy) > 0.15) { x = gx; y = gy; sprint = gs; } });
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    this.moveX = this.enabled ? x : 0;
    this.moveY = this.enabled ? y : 0;
    this.sprint = this.enabled && sprint;
    const now = performance.now();
    if (this.held.has('drop') && !this.qFired && now - this.qDown > 650) { this.qFired = true; this.events.push('abandon'); }
    if (this.held.has('bad') && !this.vFired && now - this.vDown > 450) { this.vFired = true; this.events.push('badMenu'); }
  }

  private pollGamepad(apply: (x: number, y: number, sprint: boolean) => void) {
    const pads = navigator.getGamepads?.() ?? [];
    const gp = [...pads].find((p) => p && p.connected);
    if (!gp) return;
    const dz = (v: number) => (Math.abs(v) < 0.15 ? 0 : v);
    apply(dz(gp.axes[0] ?? 0), -dz(gp.axes[1] ?? 0), !!gp.buttons[10]?.pressed);
    this.lookDX += dz(gp.axes[2] ?? 0) * 14 * this.sensitivity;
    this.lookDY += dz(gp.axes[3] ?? 0) * 10 * this.sensitivity * (this.invertY ? -1 : 1);
    const map: [number, Action][] = [[0, 'jump'], [1, 'sneak'], [2, 'interact'], [3, 'backpack'], [4, 'drop'], [5, 'hold'], [6, 'aim'], [7, 'use'], [8, 'phone'], [9, 'pause'], [13, 'bad']];
    for (const [i, a] of map) {
      const on = !!gp.buttons[i]?.pressed;
      if (on && !this.padPrev[i]) this.press(a);
      if (!on && this.padPrev[i]) this.release(a);
      this.padPrev[i] = on;
    }
  }

  consumeEvents(): InputEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  consumeLook(): [number, number] {
    const r: [number, number] = [this.lookDX, this.lookDY];
    this.lookDX = 0;
    this.lookDY = 0;
    return r;
  }

  isHeld(a: Action) { return this.enabled && this.held.has(a); }
}
