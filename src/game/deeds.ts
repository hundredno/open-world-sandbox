// Good deeds and odd jobs (plan §4.13): small world events near you (a lost wallet, litter, someone
// who trips over, a lost tourist), community-service litter duty, and gigs from the Odd Jobs app.
// They're how a reputation climbs; the bad options (keep the cash, take the phone) are always there.
import * as THREE from 'three';
import type { Crowd, Walker } from './crowd';
import type { Sim, Activity } from '../core/sim';
import type { GameState, Gig } from '../core/state';
import type { Entrance } from '../world/chunkMesh';
import type { Poi } from '../world/mapdata/format';
import { Rng } from '../core/rng';

export interface DeedSpot { x: number; y: number; r: number; label: string; act?: () => void; hold?: string; bad?: string; badAct?: () => void }

export interface DeedsCtx {
  scene: THREE.Scene;
  world: {
    heightAt(x: number, y: number): number;
    entrancesNear(x: number, y: number, r: number): Entrance[];
    insideBuilding(x: number, y: number): boolean;
    streetName(x: number, y: number): string | null;
    manifest: { pois: Poi[] };
  };
  crowd: Crowd;
  sim: Sim;
  state: GameState;
  player(): { x: number; y: number; heading: number };
  camYaw(): number;
  toast(text: string, tone?: 'info' | 'good' | 'bad' | 'warn', ms?: number): void;
  say(text: string, tone: 'good' | 'bad' | 'funny' | 'info', at: Walker | { x: number; y: number; z: number }, seconds?: number): void;
  offence(id: string, witnesses: number, boost?: number, deed?: string): boolean;
  witnesses(x: number, y: number, r: number): number;
  setWaypoint(x: number, y: number, label: string): void;
  clearWaypoint(label: string): void;
  skipTime(minutes: number, activity: Activity, text: string): Promise<void>;
  /** outdoors, on foot, not busy, no police around */
  canSpawn(): boolean;
  /** bring a pedestrian onto a footpath near you (sparse crowds on low settings) */
  spawnWalker(): Walker | null;
  poiDoor(poi: Poi): { x: number; y: number } | null;
}

interface Piece { mesh: THREE.Mesh; x: number; y: number }
type Ev =
  | { kind: 'wallet'; piece: Piece; until: number }
  | { kind: 'litter'; pieces: Piece[]; until: number }
  | { kind: 'trip'; w: Walker; until: number }
  | { kind: 'tourist'; w: Walker; target: { x: number; y: number; name: string }; until: number };

const FIRST = ['Margaret', 'Dave', 'Linh', 'Fatima', 'Steve', 'Grace', 'Arjun', 'Shirley', 'Connor', 'Mia', 'Bruce', 'Anh', 'Kylie', 'Mohammed', 'Ruth'];
const LAST = ['Nguyen', 'Smith', 'Papadopoulos', 'Williams', 'Chen', 'O’Brien', 'Singh', 'Brown', 'Kowalski', 'Taylor', 'Rossi', 'Wilson'];

let pieceGeo: THREE.BoxGeometry | null = null;
const pieceMats: Record<string, THREE.MeshLambertMaterial> = {};
function pieceMesh(kind: 'wallet' | 'paper' | 'can' | 'cup'): THREE.Mesh {
  pieceGeo ??= new THREE.BoxGeometry(1, 1, 1);
  const col = { wallet: '#6b4226', paper: '#f2f0e6', can: '#c62828', cup: '#fafafa' }[kind];
  const m = new THREE.Mesh(pieceGeo, (pieceMats[kind] ??= new THREE.MeshLambertMaterial({ color: col })));
  if (kind === 'wallet') m.scale.set(0.2, 0.05, 0.13);
  else if (kind === 'can') m.scale.set(0.08, 0.13, 0.08);
  else if (kind === 'cup') m.scale.set(0.1, 0.14, 0.1);
  else m.scale.set(0.16, 0.08, 0.13);
  return m;
}

export class Deeds {
  private ev: Ev | null = null;
  private cooldown = 40;
  private rng = new Rng((Date.now() & 0x7fffffff) | 7);
  private walletOwner: { x: number; y: number; name: string } | null = null;
  private carriedLitter = 0;
  private community: { pieces: Piece[]; at: { x: number; y: number } } | null = null;
  offers: Gig[] = [];
  /** counts for the playtest bots */
  done: Record<string, number> = {};

  constructor(private c: DeedsCtx) {}

  get active(): string | null { return this.ev?.kind ?? (this.community ? 'community' : null); }
  get communityLeft(): number { return this.community?.pieces.length ?? 0; }
  get tourist() { return this.ev?.kind === 'tourist' ? this.ev.target : null; }

  private count(k: string) { this.done[k] = (this.done[k] ?? 0) + 1; }

  private place(kind: 'wallet' | 'paper' | 'can' | 'cup', x: number, y: number): Piece {
    const mesh = pieceMesh(kind);
    mesh.position.set(x, this.c.world.heightAt(x, y) + mesh.scale.y / 2, -y);
    mesh.rotation.y = this.rng.next() * Math.PI * 2;
    this.c.scene.add(mesh);
    return { mesh, x, y };
  }

  private drop(p: Piece) { this.c.scene.remove(p.mesh); }

  /** A free spot on the ground near (x, y), not inside a building. */
  private groundNear(x: number, y: number, rMin: number, rMax: number, ahead?: number): { x: number; y: number } | null {
    for (let i = 0; i < 16; i++) {
      const a = ahead != null ? ahead + (this.rng.next() - 0.5) * 1.2 : this.rng.next() * Math.PI * 2;
      const d = rMin + this.rng.next() * (rMax - rMin);
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
      if (!this.c.world.insideBuilding(px, py)) return { x: px, y: py };
    }
    return null;
  }

  private end() {
    const e = this.ev;
    if (!e) return;
    if (e.kind === 'wallet') this.drop(e.piece);
    if (e.kind === 'litter') e.pieces.forEach((p) => this.drop(p));
    if (e.kind === 'tourist') this.c.crowd.release(e.w);
    this.ev = null;
    this.cooldown = 60 + this.rng.next() * 90;
  }

  /** Start an event now (debug / bots), or a random one when it's time. */
  spawn(kind?: Ev['kind']): boolean {
    if (this.ev) this.end();
    const p = this.c.player();
    const now = this.c.state.time;
    const k = kind ?? this.rng.pick(['wallet', 'litter', 'litter', 'trip', 'tourist'] as const);
    if (k === 'wallet') {
      const at = this.groundNear(p.x, p.y, 4, 9, p.heading);
      if (!at) return false;
      this.ev = { kind: 'wallet', piece: this.place('wallet', at.x, at.y), until: now + 120 };
    } else if (k === 'litter') {
      const pieces: Piece[] = [];
      for (let i = 0; i < 3; i++) { const at = this.groundNear(p.x, p.y, 3, 12); if (at) pieces.push(this.place(this.rng.pick(['paper', 'can', 'cup'] as const), at.x, at.y)); }
      if (!pieces.length) return false;
      this.ev = { kind: 'litter', pieces, until: now + 90 };
    } else {
      const ws = this.c.crowd.walkers.filter((w) => (w.state === 'walk' || w.state === 'idle') && Math.hypot(w.x - p.x, w.y - p.y) < 18 && Math.hypot(w.x - p.x, w.y - p.y) > 2.5);
      if (!ws.length) { const nw = this.c.spawnWalker(); if (nw) ws.push(nw); }
      if (!ws.length) return false;
      const w = this.rng.pick(ws);
      if (k === 'trip') {
        this.c.crowd.trip(w, 40);
        this.c.say(this.rng.pick(['Ow! My ankle…', 'Oof! Could someone help me up?', 'Argh — these footpaths!']), 'info', w, 5);
        this.ev = { kind: 'trip', w, until: now + 40 };
      } else {
        const target = this.touristTarget(p.x, p.y);
        if (!target) return false;
        this.c.crowd.hold(w, 90, p.x, p.y);
        this.c.say(`Excuse me! Which way is ${target.name}?`, 'info', w, 6);
        this.ev = { kind: 'tourist', w, target, until: now + 60 };
      }
    }
    return true;
  }

  private touristTarget(x: number, y: number): { x: number; y: number; name: string } | null {
    const kinds = new Set(['attraction', 'museum', 'station', 'stadium', 'mall', 'university', 'library']);
    const c = this.c.world.manifest.pois.filter((p) => kinds.has(p.k) && p.n && Math.hypot(p.x - x, p.y - y) > 250 && Math.hypot(p.x - x, p.y - y) < 3000);
    if (!c.length) return null;
    const p = this.rng.pick(c);
    return { x: p.x, y: p.y, name: p.n! };
  }

  update(dt: number) {
    const now = this.c.state.time;
    const e = this.ev;
    if (e) {
      const p = this.c.player();
      const far = e.kind === 'wallet' ? Math.hypot(e.piece.x - p.x, e.piece.y - p.y) : e.kind === 'litter' ? Math.hypot(e.pieces[0].x - p.x, e.pieces[0].y - p.y) : Math.hypot(e.w.x - p.x, e.w.y - p.y);
      const gone = (e.kind === 'trip' || e.kind === 'tourist') && !this.c.crowd.walkers.includes(e.w);
      if (now > e.until || far > 90 || gone || (e.kind === 'trip' && e.w.state !== 'down')) this.end();
      return;
    }
    this.cooldown -= dt;
    const hr = (now / 60) % 24;
    if (this.cooldown <= 0 && hr >= 8 && hr < 19.5 && this.c.canSpawn() && !this.community && !this.c.state.flags.noDeeds) {
      this.cooldown = 20;
      if (this.rng.chance(0.35)) this.spawn();
    }
  }

  /** Context actions for nearby deed spots. */
  spots(): DeedSpot[] {
    const out: DeedSpot[] = [];
    const s = this.c.state;
    const e = this.ev;
    if (e?.kind === 'wallet') {
      const act = () => this.pickWallet();
      out.push({ x: e.piece.x, y: e.piece.y, r: 1.8, label: 'Pick up the wallet', hold: 'Pick up the wallet', act });
    } else if (e?.kind === 'litter') {
      for (const pc of e.pieces) out.push({ x: pc.x, y: pc.y, r: 1.5, label: 'Pick up the rubbish', hold: 'Pick up the rubbish', act: () => this.pickLitter(pc) });
    } else if (e?.kind === 'trip') {
      out.push({ x: e.w.x, y: e.w.y, r: 2.2, label: 'Help them up', act: () => this.helpUp(), bad: 'Take their phone', badAct: () => this.takePhone() });
    } else if (e?.kind === 'tourist') {
      out.push({ x: e.w.x, y: e.w.y, r: 3, label: `Point the way to ${e.target.name} (face that way first)`, act: () => this.pointWay() });
    }
    if (this.walletOwner && s.inventory.held === 'found_wallet') {
      const o = this.walletOwner;
      out.push({ x: o.x, y: o.y, r: 2.4, label: `Return the wallet to ${o.name}`, act: () => this.returnWallet() });
    }
    if (this.community) for (const pc of this.community.pieces) out.push({ x: pc.x, y: pc.y, r: 1.5, label: 'Pick up litter (community service)', hold: 'Pick up litter (community service)', act: () => this.pickCommunity(pc) });
    const g = s.gig;
    if (g) {
      if (g.pickup && !g.picked) out.push({ x: g.pickup.x, y: g.pickup.y, r: 3, label: `${g.kind === 'groceries' ? 'Collect the grocery order' : 'Collect the documents'} (Odd Jobs)`, act: () => this.gigPickup() });
      else out.push({ x: g.dropoff.x, y: g.dropoff.y, r: 3, label: g.kind === 'lawn' ? 'Mow the lawn (1.5 h)' : g.kind === 'moving' ? 'Help them move house (3 h)' : g.kind === 'groceries' ? 'Deliver the groceries' : 'Deliver the documents', act: () => void this.gigDropoff() });
    }
    return out;
  }

  /** V while holding a found wallet. */
  badPrompt(): string | null { return this.c.state.inventory.held === 'found_wallet' ? 'Keep the cash, bin the wallet' : null; }
  doBad(): boolean {
    if (this.c.state.inventory.held !== 'found_wallet') return false;
    const p = this.c.player();
    const cash = Math.round(40 + this.rng.next() * 110);
    this.c.sim.removeItem('found_wallet');
    this.c.state.inventory.held = null;
    this.c.sim.pay(cash, 'Cash from a found wallet');
    const seen = this.c.witnesses(p.x, p.y, 20);
    if (seen) this.c.offence('theft', seen, -0.3, 'kept_wallet');
    this.c.toast(`You pocket ${cash} dollarz and drop the wallet in a bin.${seen ? ' Someone saw you.' : ''}`, seen ? 'bad' : 'warn', 5000);
    this.c.clearWaypoint('Return the wallet');
    this.walletOwner = null;
    this.count('kept_wallet');
    return true;
  }

  // ---------------------------------------------------------------- wallet
  private pickWallet() {
    const e = this.ev;
    if (e?.kind !== 'wallet') return;
    if (!this.c.sim.addItem('found_wallet')) { this.c.toast('Your hands and pockets are full.', 'warn'); return; }
    this.c.state.inventory.held = 'found_wallet';
    const houses = this.c.world.entrancesNear(e.piece.x, e.piece.y, 400).filter((x) => x.kind === 'house' && Math.hypot(x.x - e.piece.x, x.y - e.piece.y) > 60);
    const home = houses.length ? this.rng.pick(houses) : null;
    const name = `${this.rng.pick(FIRST)} ${this.rng.pick(LAST)}`;
    this.end();
    if (home) {
      this.walletOwner = { x: home.x, y: home.y, name };
      const street = this.c.world.streetName(home.x, home.y);
      this.c.setWaypoint(home.x, home.y, 'Return the wallet');
      this.c.toast(`👛 A wallet: ${name}’s licence, some cards, a bit of cash. The address is ${street || 'nearby'} — follow the yellow line to return it, or keep the cash (V).`, 'info', 9000);
    } else this.c.toast('👛 A wallet with some cash and no address. Hand it in… or keep the cash (V).', 'info', 6000);
  }

  private returnWallet() {
    const o = this.walletOwner;
    if (!o) return;
    this.c.sim.removeItem('found_wallet');
    this.c.state.inventory.held = null;
    const reward = Math.round(20 + this.rng.next() * 40);
    this.c.sim.pay(reward, 'Reward for returning a wallet');
    this.c.sim.rumour('wallet_returned', 6, o.x, o.y);
    this.c.clearWaypoint('Return the wallet');
    this.c.say('My wallet! Oh, thank you — please, take this.', 'good', { x: o.x, y: o.y, z: this.c.world.heightAt(o.x, o.y) + 2 }, 4);
    this.c.toast(`${o.name} is overjoyed and insists you take ${reward} dollarz. Word gets around.`, 'good', 6000);
    this.walletOwner = null;
    this.count('wallet_returned');
  }

  // ---------------------------------------------------------------- litter
  private pickLitter(pc: Piece) {
    const e = this.ev;
    if (e?.kind !== 'litter') return;
    this.drop(pc);
    e.pieces.splice(e.pieces.indexOf(pc), 1);
    this.carriedLitter++;
    this.c.state.flags.rubbish = true;
    this.c.toast(e.pieces.length ? 'Picked up some rubbish.' : 'Picked up the rubbish — find a bin (Q near a door or bin).', 'info', 2500);
    if (!e.pieces.length) this.ev = null;
  }

  /** Called when you put rubbish in a bin. */
  binned(witnesses: number) {
    if (!this.carriedLitter) return;
    const p = this.c.player();
    if (witnesses) this.c.sim.rumour('litter_picked', witnesses, p.x, p.y);
    this.carriedLitter = 0;
    this.count('litter_picked');
  }

  // ---------------------------------------------------------------- someone tripped
  private helpUp() {
    const e = this.ev;
    if (e?.kind !== 'trip') return;
    const p = this.c.player();
    this.c.crowd.helpUp(e.w, p.x, p.y);
    this.c.say(this.rng.pick(['Oh, thank you so much!', 'You’re very kind. Thank you, love.', 'Cheers — knew someone would stop.']), 'good', e.w, 4);
    this.c.sim.rumour('helped_up', 1 + this.c.witnesses(p.x, p.y, 25), p.x, p.y);
    this.ev = null;
    this.cooldown = 60;
    this.count('helped_up');
  }

  private takePhone() {
    const e = this.ev;
    if (e?.kind !== 'trip') return;
    const p = this.c.player();
    if (!this.c.sim.addItem('hot_phone')) { this.c.toast('No room to carry it.', 'warn'); return; }
    this.c.say('Hey! That’s my phone! THIEF!', 'bad', e.w, 4);
    this.c.offence('theft', 1 + this.c.witnesses(p.x, p.y, 20), 0.2);
    this.ev = null;
    this.count('took_phone');
  }

  // ---------------------------------------------------------------- lost tourist
  private pointWay() {
    const e = this.ev;
    if (e?.kind !== 'tourist') return;
    const p = this.c.player();
    let d = Math.atan2(e.target.y - p.y, e.target.x - p.x) - this.c.camYaw();
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) < 0.8) {
      this.c.say('That way? Brilliant — thanks heaps!', 'good', e.w, 4);
      this.c.sim.rumour('directions', 2, p.x, p.y);
      this.count('directions');
    } else this.c.say('Hmm… are you sure? My map says the other way. I’ll ask someone else.', 'info', e.w, 4);
    this.c.crowd.release(e.w);
    this.ev = null;
    this.cooldown = 60;
  }

  // ---------------------------------------------------------------- community service
  /** Report at the court: pick up litter around the area; each piece is 20 minutes served. */
  startCommunity(at: { x: number; y: number }) {
    if (this.community) return;
    this.end();
    const pieces: Piece[] = [];
    for (let i = 0; i < 6; i++) { const g = this.groundNear(at.x, at.y, 5, 22); if (g) pieces.push(this.place(this.rng.pick(['paper', 'can', 'cup'] as const), g.x, g.y)); }
    this.community = { pieces, at };
    this.c.toast(`🦺 Hi-vis on. Pick up the litter around here (${pieces.length} pieces, 20 minutes each). ${Math.ceil(this.c.state.law.communityHours ?? 0)} h of community service left.`, 'info', 8000);
    const p = this.c.player();
    this.c.sim.rumour('community_service', this.c.witnesses(p.x, p.y, 30), p.x, p.y);
  }

  private pickCommunity(pc: Piece) {
    const cm = this.community;
    if (!cm) return;
    this.drop(pc);
    cm.pieces.splice(cm.pieces.indexOf(pc), 1);
    this.c.sim.advance(20, 'walk');
    const finished = this.c.sim.communityService(20);
    this.count('community');
    if (finished || !cm.pieces.length) {
      cm.pieces.forEach((q) => this.drop(q));
      this.community = null;
      const left = this.c.state.law.communityHours ?? 0;
      this.c.toast(left > 0 ? `Session done. ${left.toFixed(1)} h of community service left — come back to the court for more.` : 'That’s your community service done. 🦺✔', 'good', 6000);
    }
  }

  // ---------------------------------------------------------------- odd jobs (gigs)
  /** Fresh gigs near you for the Odd Jobs app. */
  makeOffers(): Gig[] {
    const p = this.c.player();
    const now = this.c.state.time;
    const near = this.c.world.entrancesNear(p.x, p.y, 700);
    const houses = near.filter((e) => e.kind === 'house');
    const offices = near.filter((e) => e.kind === 'office' || e.kind === 'shop');
    const offers: Gig[] = [];
    const label = (e: { x: number; y: number }, what: string) => `${what}, ${this.c.world.streetName(e.x, e.y) || 'nearby'}`;
    const shops = this.c.world.manifest.pois.filter((q) => (q.k === 'supermarket' || q.k === 'convenience') && Math.hypot(q.x - p.x, q.y - p.y) < 700)
      .map((q) => ({ q, d: this.c.poiDoor(q) })).filter((o) => o.d);
    if (shops.length && houses.length) {
      const s = this.rng.pick(shops), hs = this.rng.pick(houses);
      const dist = Math.hypot(hs.x - s.d!.x, hs.y - s.d!.y);
      offers.push({ kind: 'groceries', title: `Deliver groceries from ${s.q.n || 'the supermarket'}`, pay: Math.round(18 + dist / 35), pickup: { x: s.d!.x, y: s.d!.y, label: s.q.n || 'Supermarket' }, dropoff: { x: hs.x, y: hs.y, label: label(hs, 'A house') }, picked: false, until: now + 6 * 60 });
    }
    if (offices.length >= 2) {
      const a = this.rng.pick(offices);
      const b = offices.filter((o) => Math.hypot(o.x - a.x, o.y - a.y) > 250);
      if (b.length) {
        const bb = this.rng.pick(b);
        const dist = Math.hypot(bb.x - a.x, bb.y - a.y);
        offers.push({ kind: 'courier', title: 'Courier urgent documents', pay: Math.round(25 + dist / 25), pickup: { x: a.x, y: a.y, label: label(a, 'Pick up') }, dropoff: { x: bb.x, y: bb.y, label: label(bb, 'Drop off') }, picked: false, until: now + 4 * 60 });
      }
    }
    if (houses.length) {
      const hs = this.rng.pick(houses);
      offers.push({ kind: 'lawn', title: 'Mow a lawn', pay: 45, dropoff: { x: hs.x, y: hs.y, label: label(hs, 'A house') }, picked: true, until: now + 8 * 60 });
      const h2 = this.rng.pick(houses);
      offers.push({ kind: 'moving', title: 'Help someone move house', pay: 120, dropoff: { x: h2.x, y: h2.y, label: label(h2, 'A house') }, picked: true, until: now + 8 * 60 });
    }
    this.offers = offers;
    return offers;
  }

  acceptGig(i: number): string {
    const g = this.offers[i];
    if (!g) return 'That job has gone.';
    if (this.c.state.gig) return 'Finish your current odd job first.';
    this.c.state.gig = { ...g };
    const t = g.pickup && !g.picked ? g.pickup : g.dropoff;
    this.c.setWaypoint(t.x, t.y, g.title);
    this.offers = [];
    return `Accepted: ${g.title} (${g.pay} dollarz). Follow the yellow line.`;
  }

  cancelGig() {
    const g = this.c.state.gig;
    if (!g) return;
    this.c.clearWaypoint(g.title);
    this.c.state.gig = null;
  }

  private gigPickup() {
    const g = this.c.state.gig;
    if (!g || !g.pickup) return;
    g.picked = true;
    this.c.setWaypoint(g.dropoff.x, g.dropoff.y, g.title);
    this.c.toast(`Got it. Now take it to ${g.dropoff.label}.`, 'info', 5000);
  }

  private async gigDropoff() {
    const g = this.c.state.gig;
    if (!g || !g.picked) return;
    if (g.kind === 'lawn' || g.kind === 'moving') await this.c.skipTime(g.kind === 'lawn' ? 90 : 180, 'work', g.kind === 'lawn' ? 'You mow the lawn. Stripes and everything.' : 'You carry boxes, a couch and an unreasonably heavy fridge.');
    this.c.sim.pay(g.pay, `Odd job: ${g.title}`);
    this.c.sim.rumour('odd_job', 2, g.dropoff.x, g.dropoff.y);
    this.c.clearWaypoint(g.title);
    this.c.state.gig = null;
    this.c.toast(`✅ Job done: +${g.pay} dollarz. "Thanks so much!"`, 'good', 5000);
    this.count('odd_job');
  }

  checkGigExpiry() {
    const g = this.c.state.gig;
    if (g && this.c.state.time > g.until) { this.c.toast(`⌛ The odd job "${g.title}" expired.`, 'warn'); this.cancelGig(); }
  }

  dispose() {
    this.end();
    if (this.community) { this.community.pieces.forEach((p) => this.drop(p)); this.community = null; }
  }
}
