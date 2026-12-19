// The city remembers (plan §4.12, §4.15): an abstract population of residents, each with an opinion
// of the player, a friends graph, and rumours that spread through it. Hidden reputation (score and
// fame) is derived from what these people think.
import { Rng, hash01 } from './rng';

export const POP = 3000;
const FRIENDS = 5;
const UNKNOWN = -128;
const CELL = 200;
const RADIUS = 2300; // residents live within this distance of the centre
const OP_SCALE = 1.27; // reputation -100..100 <-> opinion -127..127
const MAX_RUMOURS = 30;
const RUMOUR_DAYS = 7;

export interface DeedDef {
  delta: number; // opinion change (reputation units) for someone who saw it
  emb?: boolean; // embarrassing: costs little but spreads like wildfire
  text: [string, string, string]; // "the one who …", exaggerated with each retelling
}

export const DEEDS: Record<string, DeedDef> = {
  // bad
  littering: { delta: -2, text: ['dropped rubbish in the street', 'dumps rubbish everywhere', 'turned the park into a tip'] },
  trespass: { delta: -4, text: ['snuck into a building', 'sneaks into buildings at night', 'breaks into everywhere'] },
  shoplifting: { delta: -8, text: ['nicked stuff from a shop', 'cleaned out a whole shop', 'robbed every shop on the street'] },
  theft: { delta: -10, text: ['stole someone’s stuff', 'robs people in broad daylight', 'is a professional thief'] },
  break_enter: { delta: -14, text: ['broke into a house', 'broke into a few houses', 'burgled half the suburb'] },
  car_theft: { delta: -12, text: ['stole a car', 'stole a couple of cars', 'runs a car theft ring'] },
  unlicensed: { delta: -2, text: ['drives without a licence', 'has never had a licence', 'drives a stolen tank, no licence'] },
  suspended_driving: { delta: -3, text: ['drives while suspended', 'lost their licence and drives anyway', 'has been banned from driving for life'] },
  dangerous_driving: { delta: -6, text: ['drove like a maniac', 'nearly ran people over', 'mowed down a bus stop (apparently)'] },
  evading: { delta: -5, text: ['ran from the cops', 'led the police on a chase', 'outran half the police force'] },
  assault: { delta: -12, text: ['punched someone in the street', 'beat up two people', 'started a brawl with half the street'] },
  assault_postie: { delta: -10, emb: true, text: ['punched the postie', 'punched two posties', 'beat up the whole post office'] },
  assault_police: { delta: -16, text: ['punched a cop', 'knocked out two cops', 'took on the entire police force'] },
  weapon_threat: { delta: -14, text: ['pulled a weapon on people', 'waves a gun around', 'held the whole street at gunpoint'] },
  armed_assault: { delta: -20, text: ['shot someone', 'shot at people', 'went on a rampage'] },
  armed_robbery: { delta: -25, text: ['robbed a bank', 'robbed two banks', 'robbed every bank in town'] },
  firearm: { delta: -4, text: ['carries a gun', 'carries two guns', 'has an arsenal at home'] },
  murder: { delta: -40, text: ['killed someone', 'killed people', 'is a serial killer'] },
  kept_wallet: { delta: -7, text: ['kept a wallet they found', 'pinches wallets', 'is a pickpocket'] },
  fail_appear: { delta: -3, text: ['skipped court', 'is on the run from the law', 'escaped from a courtroom'] },
  // embarrassing
  arrested: { delta: -5, emb: true, text: ['got arrested in the street', 'got dragged off by the cops', 'got tackled by six cops'] },
  crash: { delta: -2, emb: true, text: ['crashed their car', 'wrapped their car around a pole', 'drove into a building'] },
  knocked_out: { delta: -1, emb: true, text: ['got knocked out cold', 'got flattened in a fight', 'got beaten up by a grandma'] },
  failed_test: { delta: -1, emb: true, text: ['failed the driving test', 'failed the driving test twice', 'crashed during the driving test'] },
  fired: { delta: -2, emb: true, text: ['got fired', 'got fired on the spot', 'got marched out by security'] },
  convicted: { delta: -6, text: ['was convicted in court', 'has a criminal record', 'has a rap sheet as long as your arm'] },
  community_service: { delta: 1, emb: true, text: ['was picking up litter in hi-vis (community service)', 'does community service every week', 'basically lives in a hi-vis vest'] },
  // good
  fines_paid: { delta: 2, text: ['pays their fines on time', 'always pays what they owe', 'is the most honest person in town'] },
  licence: { delta: 1, text: ['got their driver licence', 'passed the driving test first go', 'aced the driving test'] },
  wallet_returned: { delta: 12, text: ['returned a lost wallet', 'returned a wallet full of cash', 'returns every wallet they find — a legend'] },
  helped_up: { delta: 6, text: ['helped someone who tripped over', 'helped an old lady up', 'saved someone’s life (apparently)'] },
  directions: { delta: 3, text: ['gave a lost tourist directions', 'walked a tourist halfway across town', 'is basically the city’s tour guide'] },
  litter_picked: { delta: 2, text: ['picks up other people’s rubbish', 'cleans up the streets', 'cleaned the whole park by themselves'] },
  volunteered: { delta: 8, text: ['volunteers at the soup kitchen', 'feeds the homeless every week', 'is an actual saint'] },
  donated: { delta: 6, text: ['gave money to charity', 'gave a fortune to charity', 'gives away everything they own'] },
  odd_job: { delta: 3, text: ['does odd jobs for people', 'helps everyone out', 'never says no to a favour'] },
};

export interface Rumour {
  id: number;
  deed: string;
  delta: number;
  emb: boolean;
  t: number;
  x: number;
  y: number;
  where?: string;
  /** who has heard it (bitset, base64 when saved) */
  known: string;
  /** residents still passing it on: [resident, triesLeft, hop] flattened */
  tellers: number[];
  reach: number;
}

export interface FeedPost { t: number; who: string; text: string; tone: 'good' | 'bad' | 'funny' }

export interface PeopleState {
  op: string; // base64 Int8Array, -128 = never heard of you
  rumours: Rumour[];
  nextId: number;
  feed: FeedPost[];
}

const FIRST = ['Sam', 'Jess', 'Mick', 'Priya', 'Tom', 'Mei', 'Liam', 'Chloe', 'Dev', 'Kirra', 'Nick', 'Aisha', 'Bec', 'Hamish', 'Ngoc', 'Zoe', 'Ollie', 'Tash', 'Raj', 'Bree'];
const LAST = ['k', 'b', '_m', 'smith', 'nguyen', '88', '_au', 'jones', 'w', 'tran', '_xo', 'p', 'lee', 'patel', '07'];

function toB64(a: Uint8Array): string {
  let s = '';
  for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode(...a.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(s: string, len: number): Uint8Array {
  const out = new Uint8Array(len);
  try { const b = atob(s); for (let i = 0; i < Math.min(len, b.length); i++) out[i] = b.charCodeAt(i); } catch { /* corrupt: start fresh */ }
  return out;
}

export function deedText(deed: string, level: number): string {
  const d = DEEDS[deed];
  return d ? d.text[Math.max(0, Math.min(2, level))] : 'did something';
}

export class People {
  readonly hx = new Float32Array(POP);
  readonly hy = new Float32Array(POP);
  readonly friends = new Uint16Array(POP * FRIENDS);
  readonly op: Int8Array;
  private grid = new Map<number, number[]>();
  private knownSets = new Map<number, Uint8Array>();

  constructor(seed: number, city: string, public st: PeopleState) {
    // homes: deterministic per save + city, denser towards the centre
    const r = new Rng((seed ^ Math.floor(hash01(city.length, city.charCodeAt(0), city.charCodeAt(1)) * 2 ** 31)) | 0);
    for (let i = 0; i < POP; i++) {
      const a = r.next() * Math.PI * 2, d = RADIUS * Math.pow(r.next(), 0.75);
      this.hx[i] = Math.cos(a) * d;
      this.hy[i] = Math.sin(a) * d;
      const k = this.key(this.hx[i], this.hy[i]);
      let l = this.grid.get(k);
      if (!l) this.grid.set(k, (l = []));
      l.push(i);
    }
    // friends: four neighbours (same street, same block) and one long tie (work, school, family)
    for (let i = 0; i < POP; i++) {
      const near = this.nearest(this.hx[i], this.hy[i], 12).filter((j) => j !== i);
      for (let f = 0; f < FRIENDS - 1; f++) this.friends[i * FRIENDS + f] = near.length ? near[Math.floor(r.next() * near.length)] : r.int(0, POP - 1);
      this.friends[i * FRIENDS + FRIENDS - 1] = r.int(0, POP - 1);
    }
    this.op = new Int8Array(fromB64(st.op, POP).buffer);
    if (!st.op) this.op.fill(UNKNOWN);
    for (const ru of st.rumours) this.knownSets.set(ru.id, fromB64(ru.known, (POP >> 3) + 1));
  }

  static fresh(): PeopleState { return { op: '', rumours: [], nextId: 1, feed: [] }; }

  private key(x: number, y: number) { return Math.floor(x / CELL) * 100000 + Math.floor(y / CELL); }

  /** Up to n residents living nearest to (x, y). */
  nearest(x: number, y: number, n: number): number[] {
    const out: { i: number; d: number }[] = [];
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let r = 0; r < 25 && out.length < n; r++) {
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        for (const i of this.grid.get((cx + dx) * 100000 + cy + dy) ?? []) out.push({ i, d: Math.hypot(this.hx[i] - x, this.hy[i] - y) });
      }
    }
    return out.sort((a, b) => a.d - b.d).slice(0, n).map((o) => o.i);
  }

  private learn(i: number, delta: number, hop: number) {
    const was = this.op[i] === UNKNOWN ? 0 : this.op[i];
    const w = Math.max(0.35, Math.pow(0.85, hop));
    this.op[i] = Math.max(-127, Math.min(127, Math.round(was + delta * OP_SCALE * w)));
  }

  /**
   * Something happened at (x, y) and `witnesses` people saw it. The nearest residents hear it
   * first; it spreads from there over the next hours/days.
   */
  hear(deed: string, x: number, y: number, witnesses: number, t: number, rng: Rng, where?: string): Rumour | null {
    const d = DEEDS[deed];
    if (!d || witnesses <= 0) return null;
    const known = new Uint8Array((POP >> 3) + 1);
    const ru: Rumour = { id: this.st.nextId++, deed, delta: d.delta, emb: !!d.emb, t, x, y, where, known: '', tellers: [], reach: 0 };
    // the people who saw it (plus a few who were passing through from further away)
    const seen = this.nearest(x, y, Math.ceil(witnesses * 0.7));
    while (seen.length < witnesses) seen.push(rng.int(0, POP - 1));
    for (const i of seen) {
      if (known[i >> 3] & (1 << (i & 7))) continue;
      known[i >> 3] |= 1 << (i & 7);
      this.learn(i, d.delta, 0);
      ru.tellers.push(i, 2, 0);
      ru.reach++;
    }
    this.st.rumours.push(ru);
    this.knownSets.set(ru.id, known);
    while (this.st.rumours.length > MAX_RUMOURS) this.knownSets.delete(this.st.rumours.shift()!.id);
    this.post(ru, 0, rng);
    return ru;
  }

  /** One game hour of gossip: everyone who's heard something new tells some of their friends. */
  spreadHour(t: number, rng: Rng) {
    for (const ru of this.st.rumours) {
      if (!ru.tellers.length) continue;
      if (t - ru.t > RUMOUR_DAYS * 1440) { ru.tellers = []; continue; }
      const known = this.knownSets.get(ru.id)!;
      const p = Math.min(0.55, 0.2 + (ru.emb ? 0.16 : 0) + Math.abs(ru.delta) / 160);
      const next: number[] = [];
      for (let k = 0; k < ru.tellers.length; k += 3) {
        const i = ru.tellers[k], tries = ru.tellers[k + 1], hop = ru.tellers[k + 2];
        for (let f = 0; f < FRIENDS; f++) {
          if (!rng.chance(p)) continue;
          const j = this.friends[i * FRIENDS + f];
          if (known[j >> 3] & (1 << (j & 7))) continue;
          known[j >> 3] |= 1 << (j & 7);
          this.learn(j, ru.delta, hop + 1);
          next.push(j, 2, hop + 1);
          ru.reach++;
        }
        if (tries > 1) next.push(i, tries - 1, hop);
      }
      const before = ru.reach - next.length / 3;
      ru.tellers = next;
      // a post on the feed when it really takes off
      if (before < 25 && ru.reach >= 25) this.post(ru, 2, rng);
      else if (before < 120 && ru.reach >= 120) this.post(ru, 4, rng);
    }
  }

  /** Opinions slowly drift back to neutral (people forget). */
  dailyDrift() {
    for (let i = 0; i < POP; i++) {
      const o = this.op[i];
      if (o === UNKNOWN || o === 0) continue;
      this.op[i] = o > 0 ? Math.max(0, o - Math.max(1, Math.round(o * 0.02))) : Math.min(0, o - Math.min(-1, Math.round(o * 0.02)));
    }
  }

  /** Hidden reputation: mean opinion of those who know you, and the share of the city who do. */
  stats(): { score: number; fame: number; knowers: number } {
    let n = 0, sum = 0;
    for (let i = 0; i < POP; i++) if (this.op[i] !== UNKNOWN) { n++; sum += this.op[i]; }
    return { score: n ? Math.round((sum / n) / OP_SCALE) : 0, fame: Math.round((n / POP) * 100), knowers: n };
  }

  /** Admin / test: make the city think `score` of you, with `fame`% knowing who you are. */
  force(score: number, fame: number, rng: Rng) {
    const want = Math.round((fame / 100) * POP);
    const idx = Array.from({ length: POP }, (_, i) => i);
    for (let i = POP - 1; i > 0; i--) { const j = rng.int(0, i); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    for (let k = 0; k < POP; k++) {
      const i = idx[k];
      this.op[i] = k < want ? Math.max(-127, Math.min(127, Math.round(score * OP_SCALE + rng.range(-6, 6)))) : UNKNOWN;
    }
    // the mean is pulled exactly to the target
    const s = this.stats();
    if (s.knowers && s.score !== score) for (let k = 0; k < want; k++) this.op[idx[k]] = Math.max(-127, Math.min(127, this.op[idx[k]] + Math.round((score - s.score) * OP_SCALE)));
  }

  /** Neighbours who know you from day one (you live here). */
  seedNeighbours(x: number, y: number, n: number) {
    for (const i of this.nearest(x, y, n)) if (this.op[i] === UNKNOWN) this.op[i] = 0;
  }

  /**
   * What a passer-by at (x, y) might say about you: a rumour they've likely heard (recent, nearby,
   * widely spread), already exaggerated by however many retellings it took to reach them.
   */
  gossipAbout(x: number, y: number, t: number, rng: Rng): { text: string; delta: number; emb: boolean } | null {
    let best: Rumour | null = null, bw = 0;
    for (const ru of this.st.rumours) {
      const age = (t - ru.t) / 1440;
      if (age > 21) continue;
      const near = Math.max(0.15, 1 - Math.hypot(ru.x - x, ru.y - y) / 2500);
      const w = (ru.reach / POP + ru.reach * 0.002 + (ru.emb ? 0.05 : 0)) * near * Math.max(0.1, 1 - age / 21);
      if (w > bw) { bw = w; best = ru; }
    }
    if (!best || !rng.chance(Math.min(0.85, bw * 6 + 0.1))) return null;
    const level = best.reach > 300 ? rng.int(1, 2) : best.reach > 40 ? rng.int(0, 1) : 0;
    return { text: deedText(best.deed, level), delta: best.delta, emb: best.emb };
  }

  /** Chance that a stranger at (x, y) recognises you. */
  recognise(x: number, y: number, t: number): number {
    let local = 0;
    for (const ru of this.st.rumours) if (t - ru.t < 14 * 1440 && Math.hypot(ru.x - x, ru.y - y) < 900) local += Math.min(0.3, ru.reach / 300);
    return Math.min(0.9, this.stats().fame / 100 + local);
  }

  private post(ru: Rumour, level: number, rng: Rng) {
    const who = `@${rng.pick(FIRST).toLowerCase()}${rng.pick(LAST)}`;
    const what = deedText(ru.deed, level > 3 ? 2 : level > 1 ? 1 : 0);
    const where = ru.where ? ` on ${ru.where}` : '';
    const bad = ru.delta < 0;
    const lines = ru.emb
      ? [`lmao someone ${what}${where} 😂`, `ok who ${what}${where}?? asking for a friend`, `Saw someone who ${what}${where}. The secondhand embarrassment 😬`]
      : bad
        ? [`Watch out — someone ${what}${where}. Stay safe everyone`, `Heard someone ${what}${where}. What is this city coming to`, `Someone ${what}${where} today and nobody did anything 😡`]
        : [`Faith in humanity restored: someone ${what}${where} ❤️`, `Shoutout to the legend who ${what}${where} 🙌`, `Someone ${what}${where}. Good people still exist!`];
    this.st.feed.unshift({ t: ru.t, who, text: rng.pick(lines), tone: ru.emb ? 'funny' : bad ? 'bad' : 'good' });
    if (this.st.feed.length > 40) this.st.feed.length = 40;
  }

  /** Serialise opinions + rumour audiences into the save. */
  save(): PeopleState {
    this.st.op = toB64(new Uint8Array(this.op.buffer));
    for (const ru of this.st.rumours) ru.known = toB64(this.knownSets.get(ru.id)!);
    return this.st;
  }
}
