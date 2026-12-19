// The postie (plan §4.10): on mornings with mail for you, if you're around, a postie in hi-vis walks
// the streets to your letterbox and drops the letters in. Punch them first and the letters are lost
// (official ones come back later as a FINAL NOTICE with a late fee).
import type * as THREE from 'three';
import type { Sim } from '../core/sim';
import type { GameState, Letter } from '../core/state';
import { createAvatar, type Avatar } from '../render/avatar';
import { route as streetRoute, snap, type RouteGraph } from '../world/router';
import { dayIndex, hourOfDay } from '../core/clock';

export interface PostieCtx {
  scene: THREE.Scene;
  sim: Sim;
  state: GameState;
  graph(): RouteGraph | null;
  heightAt(x: number, y: number): number;
  letterbox(): { x: number; y: number };
  player(): { x: number; y: number; inside: boolean };
  toast(text: string, tone?: 'info' | 'good' | 'bad' | 'warn', ms?: number): void;
  say(text: string, tone: 'good' | 'bad' | 'funny' | 'info', at: { x: number; y: number; z: number }, seconds?: number): void;
}

export class Postie {
  av: Avatar | null = null;
  x = 0; y = 0; heading = 0;
  state: 'walk' | 'return' | 'flee' = 'walk';
  private path: number[] = [];
  private pi = 0;
  private bag: Letter[] = [];
  private t = 0;
  /** for the bots */
  delivered = 0;
  intercepted = 0;

  constructor(private c: PostieCtx) {}

  get active() { return !!this.av; }
  get carrying() { return this.bag.length; }

  update(dt: number) {
    if (!this.av) { this.maybeStart(); return; }
    const p = this.c.player();
    this.t -= dt;
    // you went far away: the round finishes without you watching
    if (Math.hypot(p.x - this.x, p.y - this.y) > 700) { this.finish(true); return; }
    const speed = this.state === 'flee' ? 4.2 : 1.45;
    if (this.state === 'flee') {
      const dx = this.x - p.x, dy = this.y - p.y, d = Math.hypot(dx, dy) || 1;
      this.x += (dx / d) * speed * dt; this.y += (dy / d) * speed * dt;
      this.heading = Math.atan2(dy, dx);
      if (this.t <= 0 || d > 60) { this.finish(false); return; }
    } else {
      const end = this.path.length / 2 - 1;
      let move = speed * dt;
      while (move > 0 && this.pi < end) {
        const tx = this.path[(this.pi + 1) * 2], ty = this.path[(this.pi + 1) * 2 + 1];
        const dx = tx - this.x, dy = ty - this.y, d = Math.hypot(dx, dy);
        if (d <= move) { this.x = tx; this.y = ty; this.pi++; move -= d; } else { this.x += (dx / d) * move; this.y += (dy / d) * move; this.heading = Math.atan2(dy, dx); move = 0; }
      }
      if (this.pi >= end) {
        if (this.state === 'walk') this.deliver();
        else { this.finish(false); return; }
      }
    }
    this.av.animate(dt, speed, 0, false);
    this.av.root.position.set(this.x, this.c.heightAt(this.x, this.y), -this.y);
    this.av.root.rotation.y = Math.atan2(Math.cos(this.heading), -Math.sin(this.heading));
  }

  /** Mornings (9:15–10:25) with letters due today, while you're near home and outdoors. */
  private maybeStart(force = false) {
    const s = this.c.state;
    const today = dayIndex(s.time);
    const f = s.flags as Record<string, unknown>;
    if (!force) {
      const hr = hourOfDay(s.time);
      if (hr < 9.25 || hr > 10.4 || f.postieDay === today) return;
      const p = this.c.player();
      const lb = this.c.letterbox();
      if (p.inside || Math.hypot(p.x - lb.x, p.y - lb.y) > 350) return;
    }
    const due = this.c.sim.dueToday();
    const g = this.c.graph();
    if (!due.length || !g) return;
    f.postieDay = today;
    this.start(due, g);
  }

  /** Debug / bots: start the round now (adds a junk letter if there's no mail due). */
  forceStart(): boolean {
    if (this.av && this.state === 'walk') return true;
    if (this.av) this.finish(true);
    const until = this.c.state.time + 120;
    if (!this.c.sim.dueToday(until).length) this.c.sim.sendLetter({ from: 'Pizza Palace', subject: 'Two-for-one Tuesdays!', kind: 'info', body: 'Large pizzas, two for one. Every Tuesday. Even Wednesdays.', delayDays: 0 }).deliverAt = this.c.state.time + 30;
    const g = this.c.graph();
    if (!g) return false;
    this.start(this.c.sim.dueToday(until), g);
    return !!this.av;
  }

  /** Debug / bots: jump ahead to `metres` before the letterbox (slow headless frame rates). */
  warp(metres: number) {
    if (!this.av || this.state !== 'walk') return;
    let left = metres;
    for (let i = this.path.length / 2 - 1; i > 0; i--) {
      const ax = this.path[(i - 1) * 2], ay = this.path[(i - 1) * 2 + 1], bx = this.path[i * 2], by = this.path[i * 2 + 1];
      const l = Math.hypot(bx - ax, by - ay);
      if (l >= left) { const t = 1 - left / l; this.x = ax + (bx - ax) * t; this.y = ay + (by - ay) * t; this.pi = i - 1; return; }
      left -= l;
    }
  }

  private start(due: Letter[], g: RouteGraph) {
    const lb = this.c.letterbox();
    // start on a street ~150 m away and walk the real streets to your letterbox
    let from = null;
    for (let i = 0; i < 8 && !from; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = snap(g, lb.x + Math.cos(a) * 150, lb.y + Math.sin(a) * 150, 200);
      if (sp && Math.hypot(sp.px - lb.x, sp.py - lb.y) > 60) from = sp;
    }
    if (!from) return;
    this.path = streetRoute(g, from.px, from.py, lb.x, lb.y);
    this.pi = 0;
    this.x = from.px; this.y = from.py;
    this.state = 'walk';
    this.bag = due;
    for (const m of due) m.held = true;
    this.av = createAvatar({ body: 'average', height: 1.0, skin: '#d9a87f', hairStyle: 'short', hairColor: '#3b2a1e', top: '#ff7a00', bottom: '#1f2a44', shoes: '#111' });
    this.av.setProp('bag');
    this.c.scene.add(this.av.root);
  }

  private deliver() {
    const n = this.bag.length;
    for (const m of this.bag) { m.held = false; m.deliverAt = Math.min(m.deliverAt, this.c.state.time); }
    this.bag = [];
    this.delivered += n;
    const lb = this.c.letterbox();
    this.c.say(n > 1 ? `Morning! ${n} letters for you.` : 'Morning! Post for you.', 'info', { x: lb.x, y: lb.y, z: this.c.heightAt(lb.x, lb.y) + 2 }, 4);
    this.c.toast(`📬 The postie drops ${n} letter${n > 1 ? 's' : ''} in your letterbox.`, 'info', 5000);
    // and back the way they came
    const back: number[] = [];
    for (let i = this.path.length - 2; i >= 0; i -= 2) back.push(this.path[i], this.path[i + 1]);
    this.path = back;
    this.pi = 0;
    this.state = 'return';
  }

  /** Punched: the bag goes flying and the letters are lost. Returns how many letters. */
  hit(): number {
    if (!this.av || this.state === 'flee') return 0;
    const lost = this.bag;
    this.bag = [];
    const official = this.c.sim.loseLetters(lost);
    this.intercepted += lost.length;
    this.state = 'flee';
    this.t = 12;
    this.av.setProp(null);
    this.c.say('OI! What was that for?! My letters!', 'bad', { x: this.x, y: this.y, z: this.c.heightAt(this.x, this.y) + 2 }, 4);
    void official;
    return lost.length;
  }

  private finish(deliverRest: boolean) {
    if (deliverRest) for (const m of this.bag) { m.held = false; m.deliverAt = Math.min(m.deliverAt, this.c.state.time); }
    this.bag = [];
    if (this.av) { this.c.scene.remove(this.av.root); this.av.dispose(); }
    this.av = null;
  }

  dispose() { this.finish(true); }
}
