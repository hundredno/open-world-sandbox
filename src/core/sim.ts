// The life simulation: needs, money, rent, mail, jobs (roster, attendance, strikes, firing).
// Pure logic over GameState; the presentation layer reacts to the returned events.
import type { GameState, JobState, Letter, Needs, Shift } from './state';
import { DAY, WEEK, dayIndex, fmtTime, weekday, weekdayName, minuteOfDay } from './clock';
import { JOB_BY_ID, STRIKE_WINDOW_DAYS, strikesToFire, type JobDef } from './data/jobs';
import { ITEMS, POCKET_SLOTS } from './data/items';
import { CITIES } from './data/cities';
import { Rng } from './rng';

export type Tone = 'info' | 'good' | 'bad' | 'warn';
export type SimEvent =
  | { type: 'toast'; text: string; tone: Tone }
  | { type: 'letter'; letter: Letter }
  | { type: 'fired'; job: string }
  | { type: 'collapse' }
  | { type: 'goal'; id: string; text: string };

export type Activity = 'idle' | 'walk' | 'sprint' | 'sleep' | 'work' | 'drive' | 'tv';

/** Need change per game hour by activity. */
const DECAY: Record<Activity, Needs> = {
  idle: { energy: -3, hunger: -4, hygiene: -2.5, fun: -2 },
  walk: { energy: -3.5, hunger: -4.5, hygiene: -3, fun: -1.5 },
  sprint: { energy: -9, hunger: -6, hygiene: -6, fun: -1 },
  sleep: { energy: 14, hunger: -2, hygiene: -1.5, fun: 0 },
  work: { energy: -3.5, hunger: -4.5, hygiene: -3, fun: -3 },
  drive: { energy: -3, hunger: -4, hygiene: -2, fun: 0 },
  tv: { energy: -1.5, hunger: -4, hygiene: -2, fun: 10 },
};

const clamp = (v: number, a = 0, b = 100) => Math.max(a, Math.min(b, v));

export const GOALS: Record<string, string> = {
  firstJob: 'Got your first job',
  firstPay: 'First pay day',
  thousand: 'Saved 2,000 dollarz',
  backpack: 'Bought a backpack',
  week: 'Survived your first week',
};

export class Sim {
  rng: Rng;
  private events: SimEvent[] = [];
  constructor(public s: GameState) {
    this.rng = new Rng(s.rng);
  }

  private emit(e: SimEvent) { this.events.push(e); }
  private toast(text: string, tone: Tone = 'info') { this.emit({ type: 'toast', text, tone }); }
  drain(): SimEvent[] { const e = this.events; this.events = []; this.s.rng = this.rng.state; return e; }

  get money() { return this.s.player.money; }
  get cityInfo() { return CITIES[this.s.player.city]; }

  pay(amount: number, label: string) {
    this.s.player.money += amount;
    this.s.ledger.push({ t: this.s.time, amount, label });
    if (this.s.ledger.length > 200) this.s.ledger.splice(0, this.s.ledger.length - 200);
    if (amount > 0) this.s.stats.earned += amount; else this.s.stats.spent -= amount;
    if (this.s.player.money >= 2000) this.goal('thousand');
  }

  goal(id: string) {
    if (this.s.goals[id]) return;
    this.s.goals[id] = this.s.time;
    this.emit({ type: 'goal', id, text: GOALS[id] ?? id });
  }

  sendLetter(l: Omit<Letter, 'id' | 'createdAt' | 'deliverAt' | 'collected' | 'read'> & { delayDays?: number }) {
    const t = this.s.time;
    // delivered by the postie around 10:30 on a later day
    const days = l.delayDays ?? 1;
    const deliverAt = (dayIndex(t) + days) * DAY + 10 * 60 + 30;
    const letter: Letter = { id: this.s.nextLetterId++, from: l.from, subject: l.subject, body: l.body, kind: l.kind, official: l.official, createdAt: t, deliverAt, collected: false, read: false };
    this.s.mail.push(letter);
    return letter;
  }

  /** Letters waiting in the letterbox. */
  letterbox(): Letter[] { return this.s.mail.filter((m) => !m.collected && m.deliverAt <= this.s.time); }

  collectMail(): Letter[] {
    const got = this.letterbox();
    for (const m of got) m.collected = true;
    return got;
  }

  // ---------------------------------------------------------------- time
  /** Advance the world by `minutes` of game time with the player doing `activity`. */
  advance(minutes: number, activity: Activity): SimEvent[] {
    // step in chunks of at most 10 game minutes so schedules trigger in order
    let left = minutes;
    while (left > 1e-6) {
      const dt = Math.min(10, left);
      this.step(dt, activity);
      left -= dt;
    }
    return this.drain();
  }

  private step(dt: number, activity: Activity) {
    const s = this.s;
    const p = s.player;
    const hrs = dt / 60;
    const d = DECAY[activity];
    const n = p.needs;
    n.energy = clamp(n.energy + d.energy * hrs);
    n.hunger = clamp(n.hunger + d.hunger * hrs);
    n.hygiene = clamp(n.hygiene + d.hygiene * hrs);
    n.fun = clamp(n.fun + d.fun * hrs);
    // health
    if (n.hunger < 8) p.health = clamp(p.health - 3 * hrs);
    else if (n.energy > 20 && n.hunger > 30) p.health = clamp(p.health + 1.5 * hrs);
    s.time += dt;

    if (n.energy <= 0.5 && activity !== 'sleep' && !s.flags.collapsedToday) {
      s.flags.collapsedToday = true;
      this.emit({ type: 'collapse' });
    }
    if (minuteOfDay(s.time) < dt) s.flags.collapsedToday = false;

    this.rentCheck();
    this.jobCheck();
    if (dayIndex(s.time) >= 7) this.goal('week');
  }

  private rentCheck() {
    const h = this.s.home;
    if (!h.rented || this.s.time < h.nextRentAt) return;
    const rent = h.weeklyRent;
    const bills = Math.round(35 * this.cityInfo.costOfLiving);
    h.nextRentAt += WEEK;
    if (this.s.player.money >= rent + bills) {
      this.pay(-rent, 'Rent');
      this.pay(-bills, 'Phone + utilities');
      if (h.arrears > 0 && this.s.player.money >= h.arrears) {
        this.pay(-h.arrears, 'Rent arrears');
        h.arrears = 0;
      }
      this.toast(`Rent paid: ${rent} dollarz (+${bills} bills)`, 'info');
    } else {
      h.arrears += rent + bills;
      this.toast('Rent bounced — not enough money!', 'bad');
      this.emit({
        type: 'letter',
        letter: this.sendLetter({
          from: 'Landlord', subject: 'Rent arrears notice', kind: 'bill', official: true,
          body: `Your rent of ${rent} dollarz was not paid. You now owe ${h.arrears} dollarz. Three weeks in arrears and you will be evicted.`,
        }),
      });
    }
  }

  // ---------------------------------------------------------------- shopping & needs
  canAfford(price: number) { return this.s.player.money >= price; }

  priceOf(itemId: string): number {
    const it = ITEMS[itemId];
    return Math.round(it.price * this.cityInfo.costOfLiving * 100) / 100;
  }

  invCount(): number {
    const inv = this.s.inventory;
    return inv.pockets.reduce((a, i) => a + i.n, 0) + (inv.backpack ? inv.backpack.items.reduce((a, i) => a + i.n, 0) : 0);
  }
  invCapacity(): number { return POCKET_SLOTS + (this.s.inventory.backpack?.slots ?? 0); }

  addItem(id: string): boolean {
    if (this.invCount() >= this.invCapacity()) return false;
    const inv = this.s.inventory;
    const list = inv.pockets.reduce((a, i) => a + i.n, 0) < POCKET_SLOTS ? inv.pockets : inv.backpack!.items;
    const e = list.find((i) => i.id === id);
    if (e) e.n++; else list.push({ id, n: 1 });
    return true;
  }

  removeItem(id: string): boolean {
    const inv = this.s.inventory;
    for (const list of [inv.pockets, inv.backpack?.items ?? []]) {
      const e = list.find((i) => i.id === id);
      if (e) {
        e.n--;
        if (e.n <= 0) list.splice(list.indexOf(e), 1);
        if (inv.held === id && !this.hasItem(id)) inv.held = null;
        return true;
      }
    }
    return false;
  }

  hasItem(id: string): boolean {
    const inv = this.s.inventory;
    return [...inv.pockets, ...(inv.backpack?.items ?? [])].some((i) => i.id === id && i.n > 0);
  }

  buy(itemId: string): { ok: boolean; msg: string } {
    const it = ITEMS[itemId];
    const price = this.priceOf(itemId);
    if (!this.canAfford(price)) return { ok: false, msg: 'Not enough money.' };
    if (it.carry && this.invCount() >= this.invCapacity()) return { ok: false, msg: 'Your pockets are full. A backpack would help.' };
    if (it.backpackSlots) {
      const cur = this.s.inventory.backpack?.slots ?? 0;
      if (cur >= it.backpackSlots) return { ok: false, msg: 'You already have a bigger backpack.' };
    }
    this.pay(-price, it.name);
    if (it.eatNow && it.effect) this.applyEffect(it.effect, true);
    else if (it.fridgeMeals) this.s.home.fridgeMeals += it.fridgeMeals;
    else if (it.backpackSlots) {
      const old = this.s.inventory.backpack?.items ?? [];
      this.s.inventory.backpack = { slots: it.backpackSlots, items: old };
      this.goal('backpack');
    } else if (it.carry) this.addItem(itemId);
    return { ok: true, msg: `Bought ${it.name}.` };
  }

  applyEffect(e: { hunger?: number; energy?: number; hygiene?: number; fun?: number; health?: number }, meal = false) {
    const n = this.s.player.needs;
    if (e.hunger) n.hunger = clamp(n.hunger + e.hunger);
    if (e.energy) n.energy = clamp(n.energy + e.energy);
    if (e.hygiene) n.hygiene = clamp(n.hygiene + e.hygiene);
    if (e.fun) n.fun = clamp(n.fun + e.fun);
    if (e.health) this.s.player.health = clamp(this.s.player.health + e.health);
    if (meal) this.s.stats.mealsEaten++;
  }

  /** Use (consume) a carried item. Returns true if it leaves rubbish. */
  useItem(id: string): { ok: boolean; rubbish: boolean } {
    const it = ITEMS[id];
    if (!it?.effect || !this.removeItem(id)) return { ok: false, rubbish: false };
    this.applyEffect(it.effect, !!it.effect.hunger);
    return { ok: true, rubbish: !!it.rubbish };
  }

  eatAtHome(): { ok: boolean; msg: string } {
    if (this.s.home.fridgeMeals <= 0) return { ok: false, msg: 'The fridge is empty. Buy groceries at a supermarket.' };
    this.s.home.fridgeMeals--;
    this.applyEffect({ hunger: 38, fun: 2 }, true);
    this.advance(20, 'idle');
    return { ok: true, msg: `You cook something simple. ${this.s.home.fridgeMeals} meals left.` };
  }

  shower(): SimEvent[] {
    this.s.player.needs.hygiene = 100;
    return this.advance(15, 'idle');
  }

  /** Sleep until `wakeMinute` of the next suitable morning or until rested. */
  sleep(maxHours = 9): SimEvent[] {
    const n = this.s.player.needs;
    const need = Math.max(1, Math.min(maxHours, (100 - n.energy) / 14 + 0.5));
    // don't sleep through a shift: stop 45 min before the next pending shift
    const next = this.nextShift();
    let mins = need * 60;
    if (next && next.start - this.s.time > 60) mins = Math.min(mins, next.start - this.s.time - 45);
    const ev = this.advance(Math.max(30, mins), 'sleep');
    this.s.stats.nightsSlept++;
    return ev;
  }

  watchTv(hours = 1): SimEvent[] { return this.advance(hours * 60, 'tv'); }

  // ---------------------------------------------------------------- jobs
  meetsRequirements(def: JobDef): { ok: boolean; why?: string } {
    const p = this.s.player;
    const r = def.requires;
    if (r.qualification && !p.qualifications.some((q) => q.id === r.qualification && (!r.field || q.field === r.field))) {
      return { ok: false, why: `Needs ${r.qualification.replace('tafe-', 'TAFE ').replace('cert', 'Cert ')}${r.field ? ' in ' + r.field : ''}.` };
    }
    if (r.licence && !p.licence) return { ok: false, why: 'Needs a driver licence.' };
    if (r.car) return { ok: false, why: 'Needs your own car.' };
    return { ok: true };
  }

  /** Apply for a job. `workplace` is a real building chosen by the caller from map POIs. */
  applyJob(jobId: string, workplace: JobState['workplace']): { ok: boolean; msg: string } {
    const def = JOB_BY_ID[jobId];
    if (!def) return { ok: false, msg: 'Unknown job.' };
    if (this.s.job) return { ok: false, msg: 'You already have a job. Quit it first.' };
    const req = this.meetsRequirements(def);
    if (!req.ok) return { ok: false, msg: req.why! };
    // recent firings make employers wary
    const recentFire = this.s.jobHistory.some((h) => h.reason === 'fired' && this.s.time - h.to < 14 * DAY);
    if (recentFire && this.rng.chance(0.5)) return { ok: false, msg: 'They checked your references and passed. Try again in a few days.' };
    const job: JobState = {
      id: def.id, title: def.title, pay: def.pay, casual: def.casual, workplace,
      hiredAt: this.s.time, roster: [], strikes: [], warnings: 0, performance: 60,
      sickDays: def.casual ? 2 : 10, shiftsWorked: 0,
    };
    this.s.job = job;
    this.extendRoster(true);
    this.goal('firstJob');
    const first = this.nextShift();
    return { ok: true, msg: `Hired as ${def.title}! First shift: ${first ? `${weekdayName(first.start)} ${fmtTime(first.start)}` : 'soon'} at ${workplace.label}.` };
  }

  quitJob(): string {
    const j = this.s.job;
    if (!j) return 'No job to quit.';
    this.s.jobHistory.push({ id: j.id, title: j.title, from: j.hiredAt, to: this.s.time, reason: 'quit' });
    this.s.job = null;
    return `You quit as ${j.title}. Your boss wishes you well (good reference kept).`;
  }

  /** Keep two weeks of shifts on the roster. */
  extendRoster(firstWeek = false) {
    const j = this.s.job;
    if (!j) return;
    const def = JOB_BY_ID[j.id];
    const lastEnd = j.roster.length ? j.roster[j.roster.length - 1].start : this.s.time;
    const horizon = this.s.time + 14 * DAY;
    let day = dayIndex(Math.max(lastEnd, this.s.time)) + (j.roster.length ? 1 : 0);
    // first shift no earlier than tomorrow so the player can get there
    if (firstWeek) day = dayIndex(this.s.time) + 1;
    const startHour = def.startHours[Math.floor(this.rng.next() * def.startHours.length)];
    while (day * DAY < horizon) {
      const wd = weekday(day * DAY);
      const workDay = def.shiftsPerWeek >= 5 ? wd < 5 : wd < def.shiftsPerWeek;
      if (workDay) {
        const start = day * DAY + startHour * 60;
        if (start > this.s.time + 60) j.roster.push({ start, end: start + def.shiftHours * 60, status: 'pending' });
      }
      day++;
    }
  }

  nextShift(): Shift | null {
    const j = this.s.job;
    if (!j) return null;
    return j.roster.find((sh) => sh.status === 'pending' || sh.status === 'clocked') ?? null;
  }

  currentShiftWindow(): Shift | null {
    const sh = this.nextShift();
    if (!sh) return null;
    const t = this.s.time;
    return t >= sh.start - 30 && t <= sh.end - 60 ? sh : null;
  }

  clockIn(): { ok: boolean; msg: string; shift?: Shift } {
    const j = this.s.job;
    if (!j) return { ok: false, msg: 'You don\'t work here.' };
    const sh = this.currentShiftWindow();
    if (!sh) {
      const next = this.nextShift();
      return { ok: false, msg: next ? `Your next shift is ${weekdayName(next.start)} ${fmtTime(next.start)}.` : 'No shifts rostered.' };
    }
    if (sh.status === 'clocked') return { ok: true, msg: 'Already clocked in.', shift: sh };
    sh.clockIn = this.s.time;
    sh.status = 'clocked';
    const late = this.s.time - sh.start;
    if (late > 30) {
      this.addStrike(0.5, `Over 30 minutes late (${Math.round(late)} min)`);
      sh.status = 'clocked';
    } else if (late > 0) {
      j.performance = clamp(j.performance - 4);
      this.toast(`Clocked in ${Math.round(late)} min late. The boss noticed.`, 'warn');
    } else this.toast('Clocked in on time.', 'good');
    return { ok: true, msg: 'Clocked in.', shift: sh };
  }

  /** Work the clocked-in shift to the end (time skip). */
  workShift(): SimEvent[] {
    const j = this.s.job;
    const sh = j?.roster.find((x) => x.status === 'clocked');
    if (!j || !sh) return [];
    const def = JOB_BY_ID[j.id];
    const mins = Math.max(0, sh.end - this.s.time);
    this.advance(mins, 'work');
    // extra energy cost of the job beyond the generic work decay
    this.s.player.needs.energy = clamp(this.s.player.needs.energy - (def.energyCost - 2) * (mins / 60));
    const hours = (sh.end - (sh.clockIn ?? sh.start)) / 60;
    const paidHours = Math.min(hours, def.shiftHours);
    const wage = Math.round(paidHours * j.pay);
    this.pay(wage, `${j.title} shift`);
    sh.status = (sh.clockIn ?? sh.start) - sh.start > 30 ? 'late' : 'worked';
    j.shiftsWorked++;
    this.s.stats.shiftsWorked++;
    const n = this.s.player.needs;
    const mood = (n.energy + n.hunger + n.hygiene) / 3;
    j.performance = clamp(j.performance + (mood > 50 ? 3 : mood > 25 ? 0 : -4));
    this.goal('firstPay');
    this.toast(`Shift done: +${wage} dollarz.`, 'good');
    if (j.shiftsWorked % 15 === 0 && j.performance > 75) {
      j.pay = Math.round(j.pay * 1.06 * 10) / 10;
      this.toast(`Great work! Pay rise to ${j.pay}/hr.`, 'good');
    }
    this.extendRoster();
    return this.drain();
  }

  callInSick(): { ok: boolean; msg: string } {
    const j = this.s.job;
    const sh = this.nextShift();
    if (!j || !sh) return { ok: false, msg: 'No upcoming shift.' };
    if (this.s.time >= sh.start) return { ok: false, msg: 'Too late — call before your shift starts.' };
    if (j.sickDays <= 0) return { ok: false, msg: 'No sick days left. Missing it will count as a no-show.' };
    j.sickDays--;
    sh.status = 'sick';
    this.s.flags.sickToday = true;
    return { ok: true, msg: `You called in sick for ${weekdayName(sh.start)}. ${j.sickDays} sick days left.${j.casual ? ' (unpaid)' : ''}` };
  }

  private jobCheck() {
    const j = this.s.job;
    if (!j) return;
    for (const sh of j.roster) {
      if (sh.status === 'pending' && this.s.time > sh.end - 60) {
        sh.status = 'noshow';
        this.addStrike(1, `No-show for the ${weekdayName(sh.start)} ${fmtTime(sh.start)} shift`);
        if (!this.s.job) return;
      }
    }
    // keep roster tidy
    const cutoff = this.s.time - 21 * DAY;
    j.roster = j.roster.filter((sh) => sh.end > cutoff);
    if (j.roster.filter((sh) => sh.status === 'pending').length < 4) this.extendRoster();
  }

  strikePoints(): number {
    const j = this.s.job;
    if (!j) return 0;
    const since = this.s.time - STRIKE_WINDOW_DAYS * DAY;
    return j.strikes.filter((x) => x.t >= since).reduce((a, x) => a + x.points, 0);
  }

  private addStrike(points: number, reason: string) {
    const j = this.s.job!;
    j.strikes.push({ t: this.s.time, points, reason });
    j.performance = clamp(j.performance - 10 * points);
    const def = JOB_BY_ID[j.id];
    const pts = this.strikePoints();
    const limit = strikesToFire(def);
    if (pts >= limit) {
      this.fire(reason);
      return;
    }
    if (pts >= 2 && j.warnings < 2) {
      j.warnings = 2;
      const letter = this.sendLetter({
        from: `${j.workplace.label} — Management`, subject: 'Formal written warning', kind: 'warning', official: true,
        body: `${reason}. This is a formal written warning. One more missed shift within four weeks and your employment will be terminated.`,
      });
      this.emit({ type: 'letter', letter });
      this.toast('Your boss is sending a written warning letter.', 'bad');
    } else if (j.warnings < 1) {
      j.warnings = 1;
      this.toast(`📞 Boss: "${reason}. Don't let it happen again${def.casual ? ' — next time you\'re out' : ''}."`, 'warn');
    } else {
      this.toast(`📞 Boss: "${reason}. Last chance."`, 'warn');
    }
  }

  private fire(reason: string) {
    const j = this.s.job!;
    this.s.jobHistory.push({ id: j.id, title: j.title, from: j.hiredAt, to: this.s.time, reason: 'fired' });
    this.s.job = null;
    this.s.stats.firedCount++;
    const letter = this.sendLetter({
      from: `${j.workplace.label} — Management`, subject: 'Termination of employment', kind: 'termination', official: true,
      body: `${reason}. Due to repeated absences your employment as ${j.title} is terminated effective immediately. Your final pay has been processed.`,
    });
    this.emit({ type: 'letter', letter });
    this.emit({ type: 'fired', job: j.title });
    this.toast(`📞 You've been fired from ${j.title}.`, 'bad');
  }
}
