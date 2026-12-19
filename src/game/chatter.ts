// Speech bubbles: what passers-by say about you (plan §4.15 — how you perceive your hidden
// reputation). Strangers who recognise you repeat the rumours they've heard (exaggerated), or greet
// you according to your reputation tier. At Evil / Villain people scatter.
import * as THREE from 'three';
import type { Crowd, Walker } from './crowd';
import type { Hud } from '../ui/hud';
import type { Sim } from '../core/sim';
import { Rng } from '../core/rng';

type Tone = 'good' | 'bad' | 'funny' | 'info';
interface Said { b: ReturnType<Hud['bubble']>; w?: Walker; x: number; y: number; z: number; t: number }

const GREETING: Record<string, string[]> = {
  Idol: ['OMG it’s YOU! Can I get a selfie?!', 'No way — it’s actually you! 😍', 'I’m your biggest fan!'],
  Angel: ['Morning! Lovely to see you.', 'Oh hello, love!', 'You’re a good egg, you know that?'],
  'Good Person': ['G’day!', 'Hey! How’re you going?', 'Morning!'],
  'Do-Gooder': ['Hey there.', '*nods*', 'Hiya.'],
  'Bad Person': ['…', '*looks away*', 'Hmph.'],
  Criminal: ['Ugh. Them again.', 'Hold on to your bag…', 'Cross the road, quick.'],
  Evil: ['Don’t make eye contact…', 'Somebody call the cops!', 'Oh no. Oh no no no.'],
  Villain: ['RUN!', 'It’s THEM! Everybody run!', 'I’ve seen your face on the news!'],
};
const SMALL_TALK = ['Lovely day for it.', 'Reckon it’ll rain?', 'Nice shoes.', 'Traffic’s shocking today.'];

export class Chatter {
  private said: Said[] = [];
  private t = 5;
  private rng = new Rng((Date.now() & 0x7fffffff) | 1);
  private v = new THREE.Vector3();
  /** last thing said, for the playtest bots */
  last: { text: string; tone: Tone } | null = null;
  heard = 0;
  /** remarks from passers-by (not scripted lines) */
  ambient = 0;

  constructor(private hud: Hud, private crowd: Crowd, private sim: Sim) {}

  /** Someone says something (above a walker's head, or at a point). */
  say(text: string, tone: Tone, at: Walker | { x: number; y: number; z: number }, seconds = 4) {
    const w = 'pose' in at ? (at as Walker) : undefined;
    const existing = w && this.said.find((s) => s.w === w);
    if (existing) { existing.b.remove(); this.said.splice(this.said.indexOf(existing), 1); }
    while (this.said.length >= 3) this.said.shift()!.b.remove();
    this.said.push({ b: this.hud.bubble(text, tone), w, x: at.x, y: at.y, z: at.z, t: seconds });
    this.last = { text, tone };
    this.heard++;
  }

  clear() { for (const s of this.said) s.b.remove(); this.said = []; }

  /**
   * Move bubbles with their speakers; now and then a passer-by who recognises you says something.
   * `ambient` false while indoors / driving / busy. Returns true if someone scattered at the sight of you.
   */
  update(dt: number, cam: THREE.Camera, px: number, py: number, pz: number, ambient: boolean, hidden = false): boolean {
    const W = innerWidth, H = innerHeight;
    for (let i = this.said.length - 1; i >= 0; i--) {
      const s = this.said[i];
      s.t -= dt;
      if (s.w && !this.crowd.walkers.includes(s.w)) s.t = 0;
      if (s.t <= 0) { s.b.remove(); this.said.splice(i, 1); continue; }
      if (s.w) { s.x = s.w.x; s.y = s.w.y; s.z = s.w.z + 1.95 * s.w.height + (s.w.down > 0.5 ? -1.4 : 0); }
      this.v.set(s.x, s.z, -s.y).project(cam);
      const vis = !hidden && this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1 && Math.hypot(s.x - px, s.y - py) < 35;
      s.b.move(((this.v.x + 1) / 2) * W, ((1 - this.v.y) / 2) * H, vis);
    }
    if (!ambient) return false;
    this.t -= dt;
    if (this.t > 0) return false;
    this.t = 5 + this.rng.next() * 7;
    // someone nearby, in view, not already talking
    const cands = this.crowd.walkers.filter((w) => (w.state === 'walk' || w.state === 'idle' || w.state === 'watch') && Math.hypot(w.x - px, w.y - py) < 14 && !this.said.some((s) => s.w === w) && this.inView(cam, w));
    if (!cands.length) return false;
    const w = this.rng.pick(cands);
    const people = this.sim.people;
    const now = this.sim.s.time;
    if (!this.rng.chance(people.recognise(px, py, now))) {
      if (this.rng.chance(0.08)) { this.say(this.rng.pick(SMALL_TALK), 'info', w, 3); this.ambient++; }
      return false;
    }
    w.heading = Math.atan2(py - w.y, px - w.x);
    this.ambient++;
    const g = people.gossipAbout(px, py, now, this.rng);
    const tier = this.sim.repTier;
    if (g && this.rng.chance(0.7)) {
      const t = g.text;
      const lines = g.emb
        ? [`Isn’t that the one who ${t}? 😂`, `Psst — that’s the one who ${t}.`, `Oh my god, it’s the person who ${t}!`]
        : g.delta < 0
          ? [`That’s the one who ${t}. Keep walking…`, `Careful — that’s the one who ${t}.`, `I heard that’s the one who ${t}.`]
          : [`Hey, you’re the one who ${t}! Legend.`, `That’s them — the one who ${t}! 🙌`, `My cousin says you’re the one who ${t}. Good on you.`];
      this.say(this.rng.pick(lines), g.emb ? 'funny' : g.delta < 0 ? 'bad' : 'good', w, 4.5);
    } else if (GREETING[tier]) {
      this.say(this.rng.pick(GREETING[tier]), tier === 'Bad Person' || tier === 'Criminal' || tier === 'Evil' || tier === 'Villain' ? 'bad' : 'good', w, 3);
    } else return false;
    void pz;
    if (tier === 'Evil' || tier === 'Villain') { this.crowd.shun(px, py, 12); return true; }
    return false;
  }

  private inView(cam: THREE.Camera, w: Walker): boolean {
    this.v.set(w.x, w.z + 1.7, -w.y).project(cam);
    return this.v.z < 1 && Math.abs(this.v.x) < 0.9 && Math.abs(this.v.y) < 0.9;
  }
}
