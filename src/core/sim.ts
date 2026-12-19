// The life simulation: needs, money, rent, mail, jobs (roster, attendance, strikes, firing).
// Pure logic over GameState; the presentation layer reacts to the returned events.
import { migrate, type GameState, type JobState, type Letter, type Needs, type Shift, type Property, type Vehicle, type Notice, type CourtCase } from './state';
import { People } from './people';
import { speedBand, sentenceFor, convictionChance, evidenceFor, describeSentence, LAWYER_BY_ID, LEGAL_AID_LIMIT, FINE_DUE_DAYS, REMINDER_DAYS, SUSPENSION_DAYS, P_TO_FULL_DAYS, DEMERIT_LIMIT, DEMERIT_EXPIRE_DAYS, COMMUNITY_DUE_DAYS, HOURLY_WORK_OFF, LATE_FEES, type LawyerId, type Sentence } from './justice';
import { CAR_BY_ID, CAR_COLORS, QUIZ, LICENCE_FEES } from './data/cars';
import { OFFENCES, repTier } from './law';
import { HOUSING_BY_TIER } from './data/housing';
import { DAY, WEEK, dayIndex, fmtTime, weekday, weekdayName, minuteOfDay } from './clock';
import { JOB_BY_ID, STRIKE_WINDOW_DAYS, strikesToFire, type JobDef } from './data/jobs';
import { ITEMS, POCKET_SLOTS, fencePrice } from './data/items';
import { CITIES } from './data/cities';
import { Rng } from './rng';

export type Tone = 'info' | 'good' | 'bad' | 'warn';
export type SimEvent =
  | { type: 'toast'; text: string; tone: Tone }
  | { type: 'letter'; letter: Letter }
  | { type: 'fired'; job: string }
  | { type: 'collapse' }
  | { type: 'police'; level: number; reason: string }
  | { type: 'goal'; id: string; text: string }
  | { type: 'warrant'; reason: string }
  | { type: 'suspended'; until: number; reason: string };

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
  licence: 'Got your driver licence',
  firstCar: 'Bought your first car',
};

export class Sim {
  rng: Rng;
  private events: SimEvent[] = [];
  constructor(public s: GameState) {
    migrate(s);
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

  // ---------------------------------------------------------------- the city's opinion of you
  private _people: People | null = null;
  get people(): People {
    if (!this._people) {
      const fresh = !this.s.people;
      this.s.people ??= People.fresh();
      this._people = new People(this.s.seed, this.s.player.city, this.s.people);
      if (fresh) {
        // you start out known (neutrally) to the neighbours; old saves keep their hidden score
        const r = this.s.reputation;
        if (r.score !== 0 || r.fame > 2) this._people.force(r.score, r.fame, this.rng);
        else this._people.seedNeighbours(this.s.home.door.x, this.s.home.door.y, 60);
      }
      this.syncRep();
    }
    return this._people;
  }

  private syncRep() {
    const st = this.people.stats();
    this.s.reputation.score = st.score;
    this.s.reputation.fame = st.fame;
  }

  /** Somebody saw you do something: a rumour starts where it happened. */
  rumour(deed: string, witnesses: number, x = this.s.player.pos.x, y = this.s.player.pos.y) {
    if (witnesses <= 0) return null;
    const r = this.people.hear(deed, x, y, witnesses, this.s.time, this.rng, this.s.player.place);
    this.syncRep();
    return r;
  }

  /** Admin: set what the city thinks of you. */
  setReputation(score: number, fame: number) {
    this.people.force(score, fame, this.rng);
    this.syncRep();
  }

  goal(id: string) {
    if (this.s.goals[id]) return;
    this.s.goals[id] = this.s.time;
    this.emit({ type: 'goal', id, text: GOALS[id] ?? id });
  }

  sendLetter(l: Omit<Letter, 'id' | 'createdAt' | 'deliverAt' | 'collected' | 'read' | 'held' | 'lost'> & { delayDays?: number }) {
    const t = this.s.time;
    // delivered by the postie around 10:30 on a later day
    const days = l.delayDays ?? 1;
    const deliverAt = (dayIndex(t) + days) * DAY + 10 * 60 + 30;
    const letter: Letter = { id: this.s.nextLetterId++, from: l.from, subject: l.subject, body: l.body, kind: l.kind, official: l.official, noticeId: l.noticeId, createdAt: t, deliverAt, collected: false, read: false };
    this.s.mail.push(letter);
    return letter;
  }

  /** Letters waiting in the letterbox. */
  letterbox(): Letter[] { return this.s.mail.filter((m) => !m.collected && !m.held && !m.lost && m.deliverAt <= this.s.time); }

  /** Letters the postie is bringing (not delivered yet, due by the end of this morning's round). */
  dueToday(until = dayIndex(this.s.time) * DAY + 11 * 60): Letter[] {
    return this.s.mail.filter((m) => !m.collected && !m.lost && !m.held && m.deliverAt > this.s.time && m.deliverAt <= until);
  }

  /** Give to charity (Bank app). */
  donate(amount: number): { ok: boolean; msg: string } {
    if (!this.canAfford(amount)) return { ok: false, msg: 'Not enough money.' };
    this.pay(-amount, 'Donation to charity');
    this.rumour('donated', amount >= 1000 ? 10 : amount >= 200 ? 5 : 2);
    return { ok: true, msg: `Donated ${amount} dollarz. Thank you! 💛` };
  }

  /** The postie was punched: his letters are lost. Official ones come back as a final notice with a late fee. */
  loseLetters(letters: Letter[]): number {
    let reissued = 0;
    for (const m of letters) {
      m.held = false;
      m.lost = true;
      m.collected = true;
      if (!m.official) continue;
      reissued++;
      const n = m.noticeId ? this.s.law.notices!.find((x) => x.id === m.noticeId && !x.paid) : undefined;
      if (n) { n.amount += 40; this.s.law.finesOwed += 40; n.due = Math.max(n.due, this.s.time + REMINDER_DAYS * DAY); }
      this.sendLetter({
        from: m.from, subject: `FINAL NOTICE — ${m.subject}`, kind: m.kind, official: true, noticeId: m.noticeId, delayDays: 3,
        body: `Our records show you did not respond to our earlier letter, which may not have reached you.${n ? ' A late fee of 40 dollarz has been added.' : ''}\n\n${m.body}`,
      });
    }
    return reissued;
  }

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
    const hourBefore = Math.floor(s.time / 60), dayBefore = dayIndex(s.time);
    if (s.flags.god) { n.energy = n.hunger = n.hygiene = n.fun = 100; p.health = 100; s.time += dt; this.rentCheck(); this.jobCheck(); this.clockTicks(hourBefore, dayBefore); return; }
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
    this.clockTicks(hourBefore, dayBefore);
    if (dayIndex(s.time) >= 7) this.goal('week');
  }

  private clockTicks(hourBefore: number, dayBefore: number) {
    if (Math.floor(this.s.time / 60) !== hourBefore) {
      this.people.spreadHour(this.s.time, this.rng);
      this.syncRep();
      this.lawHourly();
    }
    if (dayIndex(this.s.time) !== dayBefore) {
      this.people.dailyDrift();
      this.lawDaily();
    }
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

  // ---------------------------------------------------------------- reputation & law
  get repTier() { return repTier(this.s.reputation.score, this.s.reputation.fame); }

  /** Record an offence. Witnessed crimes cost reputation; reported ones bring the police. */
  commitOffence(id: string, opts: { witnessed: boolean; reported: boolean; witnesses?: number; deed?: string }) {
    const o = OFFENCES[id];
    if (!o) return;
    const law = this.s.law;
    law.record.push({ t: this.s.time, offence: id, fine: o.fine, reported: opts.reported, punished: false });
    if (opts.witnessed) this.rumour(opts.deed ?? id, Math.max(1, opts.witnesses ?? 3));
    if (law.bondUntil && law.bondUntil > this.s.time && o.severity >= 2 && opts.reported) {
      law.bondUntil = 0;
      this.toast('That breaks your good-behaviour bond.', 'bad');
    }
    if (opts.reported && o.wanted > 0) {
      law.wanted = Math.max(law.wanted, o.wanted);
      law.reason = o.name;
      this.emit({ type: 'police', level: law.wanted, reason: o.name });
    }
  }

  /**
   * Arrested. Minor offences: a penalty notice by post. Serious ones (severity 3+): charged and bailed
   * to appear in court (armed robbery, murder or a missed hearing: bail refused, heard next morning).
   * On a warrant: unpaid fines are taken from your account and the rest becomes community service.
   */
  arrest(evaded: boolean): { total: number; offences: string[]; jail: number; court?: CourtCase; warrant?: string } {
    const law = this.s.law;
    if (evaded) law.record.push({ t: this.s.time, offence: 'evading', fine: OFFENCES.evading.fine, reported: true, punished: false });
    // possession of illegal weapons is discovered on arrest
    for (const id of ['handgun', 'taser']) if (this.hasItem(id)) law.record.push({ t: this.s.time, offence: 'firearm', fine: OFFENCES.firearm.fine, reported: true, punished: false });
    const due = law.record.filter((r) => r.reported && !r.punished);
    if (!due.length && law.reason && !law.warrant) due.push({ t: this.s.time, offence: 'trespass', fine: OFFENCES.trespass.fine, reported: true, punished: false });
    for (const r of due) r.punished = true;
    law.arrests++;
    law.wanted = 0;
    law.reason = '';
    this.rumour('arrested', 6);
    const names = due.map((r) => OFFENCES[r.offence]?.name ?? r.offence);
    const worst = Math.max(0, ...due.map((r) => OFFENCES[r.offence]?.severity ?? 0));
    // stolen goods and illegal weapons are confiscated
    const inv = this.s.inventory;
    const confiscate = (id: string) => id.startsWith('hot_') || !!ITEMS[id]?.illegal;
    for (const list of [inv.pockets, inv.backpack?.items ?? []]) for (let i = list.length - 1; i >= 0; i--) if (confiscate(list[i].id)) list.splice(i, 1);
    inv.unpaid = [];
    if (inv.held && confiscate(inv.held)) inv.held = null;
    const warrant = law.warrant ? this.settleWarrant() : undefined;
    let total = 0;
    let court: CourtCase | undefined;
    const missed = !!law.court?.missed;
    if (worst >= 3 || missed) {
      const charges = [...(law.court?.charges ?? []), ...due.map((r) => r.offence)];
      const custody = worst >= 4 || missed;
      court = law.court = {
        id: (law.court?.id ?? 0) + 1, charges, custody, missed: false, court: law.court?.court,
        hearingAt: custody ? this.s.time + 10 * 60 : (dayIndex(this.s.time) + 2) * DAY + 9 * 60,
      };
      if (!custody) {
        // handed over at the station (also kept in the mail app)
        const l = this.sendLetter({
          from: "Magistrates' Court", subject: 'Court attendance notice', kind: 'warning', official: true, delayDays: 0,
          body: `You have been charged with: ${charges.map((c) => OFFENCES[c]?.name ?? c).join(', ')}.\nYou are on bail and must attend court on ${weekdayName(court.hearingAt)} between 9:00 and 13:00${court.court ? ` at ${court.court.name}` : ''}.\nIf you do not attend, a warrant will be issued for your arrest.`,
        });
        l.deliverAt = this.s.time;
        l.collected = true;
      }
    } else {
      for (const r of due) total += r.fine;
      if (total > 0) this.issueFine('Penalty notice', total, {
        from: 'State Police — Infringements', subject: 'Penalty notice',
        body: `You were arrested for: ${names.join(', ')}.\nTotal penalty: ${total} dollarz, payable within ${FINE_DUE_DAYS} days through the Bank app.\nThis has been added to your criminal record.`,
      });
    }
    // a night in the watch-house (bail refused: the hearing is first thing in the morning)
    this.pass(10 * 60, 'sleep');
    return { total, offences: names, jail: 0, court, warrant };
  }

  /** Step time without draining events (used inside actions that report their own events). */
  private pass(minutes: number, activity: Activity) {
    let left = minutes;
    while (left > 1e-6) { const dt = Math.min(10, left); this.step(dt, activity); left -= dt; }
  }

  // ---------------------------------------------------------------- fines, licence, warrants
  /** A fine with a due date (escalates if unpaid) and its letter. */
  issueFine(label: string, amount: number, o: { from: string; subject: string; body: string; delayDays?: number }): Notice {
    const law = this.s.law;
    const n: Notice = { id: law.nextNoticeId!++, label, amount, issued: this.s.time, due: this.s.time + FINE_DUE_DAYS * DAY, stage: 0, paid: false };
    law.notices!.push(n);
    law.finesOwed += amount;
    this.emit({ type: 'letter', letter: this.sendLetter({ from: o.from, subject: o.subject, body: o.body, kind: 'fine', official: true, noticeId: n.id, delayDays: o.delayDays ?? 1 }) });
    return n;
  }

  get licenceValid(): boolean { return this.s.player.licence && !((this.s.player.suspendedUntil ?? 0) > this.s.time); }

  demeritTotal(): number { return (this.s.player.demerits ?? []).reduce((a, d) => a + d.pts, 0); }

  /** Flashed by a speed camera: infringement notice by post with demerit points. */
  speedCamera(kmh: number, limit: number, o: { model: string; stolen: boolean }): { fine: number; points: number; over: number; stolen: boolean } | null {
    const band = speedBand(kmh, limit);
    if (!band) return null;
    if (o.stolen) return { ...band, stolen: true }; // the fine goes to the car's real owner
    const p = this.s.player;
    this.issueFine('Speed camera', band.fine, {
      from: 'Traffic Camera Office', subject: 'Infringement notice — speeding', delayDays: 3,
      body: `Your ${o.model} was photographed travelling at ${Math.round(kmh)} km/h in a ${limit} km/h zone (${band.over} km/h over the limit).\nPenalty: ${band.fine} dollarz and ${band.points} demerit point${band.points > 1 ? 's' : ''}.\nPay within ${FINE_DUE_DAYS} days in the Bank app.`,
    });
    if (!p.licence) this.issueFine('Driving unlicensed', OFFENCES.unlicensed.fine, { from: 'Traffic Camera Office', subject: 'Infringement notice — no licence', delayDays: 3, body: `The driver photographed in your ${o.model} holds no driver licence.\nPenalty: ${OFFENCES.unlicensed.fine} dollarz.` });
    else if (!this.licenceValid) this.issueFine('Driving while suspended', OFFENCES.suspended_driving.fine, { from: 'Traffic Camera Office', subject: 'Infringement notice — driving while suspended', delayDays: 3, body: `You were photographed driving while your licence is suspended.\nPenalty: ${OFFENCES.suspended_driving.fine} dollarz.` });
    if (p.licence) this.addDemerits(band.points, band.suspend);
    return { ...band, stolen: false };
  }

  addDemerits(pts: number, immediate = false) {
    const p = this.s.player;
    (p.demerits ??= []).push({ pts, t: this.s.time });
    const limit = p.licenceStage === 'full' ? DEMERIT_LIMIT.full : DEMERIT_LIMIT.provisional;
    if (immediate || this.demeritTotal() >= limit) {
      p.demerits = [];
      this.suspend(SUSPENSION_DAYS, immediate ? 'excessive speed' : `${limit}+ demerit points`);
    }
  }

  private suspend(days: number, reason: string) {
    const p = this.s.player;
    p.suspendedUntil = Math.max(p.suspendedUntil ?? 0, this.s.time + days * DAY);
    p.suspendReason = reason;
    this.emit({ type: 'suspended', until: p.suspendedUntil, reason });
    this.emit({ type: 'letter', letter: this.sendLetter({ from: 'Roads & Licensing', subject: 'Notice of licence suspension', kind: 'warning', official: true, delayDays: 2, body: `Your driver licence is suspended ${days >= 3000 ? 'until your unpaid fines are paid' : `for ${days} days`} (${reason}).\nDriving while suspended is an offence.` }) });
  }

  private liftFineSuspension() {
    const p = this.s.player;
    if (p.suspendReason === 'unpaid fines') { p.suspendedUntil = 0; p.suspendReason = ''; this.toast('Your licence suspension for unpaid fines has been lifted.', 'good'); }
  }

  issueWarrant(reason: string) {
    const law = this.s.law;
    if (law.warrant) return;
    law.warrant = { reason, since: this.s.time };
    this.emit({ type: 'warrant', reason });
    this.emit({ type: 'letter', letter: this.sendLetter({ from: "Magistrates' Court", subject: 'Warrant issued for your arrest', kind: 'warning', official: true, delayDays: 1, body: `A warrant has been issued for your arrest: ${reason}.\nPolice may arrest you on sight. Hand yourself in at a police station, or ${reason === 'Unpaid fines' ? 'pay your fines in full' : 'expect to be picked up'}.` }) });
  }

  /** Arrested on a warrant: fines are seized; what can't be paid is worked off in community service. */
  private settleWarrant(): string {
    const law = this.s.law;
    const w = law.warrant!;
    law.warrant = null;
    let msg = `Arrested on a warrant (${w.reason}).`;
    const owed = Math.round(law.finesOwed);
    if (owed > 0) {
      const take = Math.min(owed, Math.max(0, Math.floor(this.s.player.money)));
      if (take > 0) this.pay(-take, 'Fines seized (warrant)');
      const rest = owed - take;
      for (const n of law.notices!) if (!n.paid) { n.paid = true; n.amount = 0; }
      law.finesOwed = 0;
      if (rest > 0) {
        const h = Math.ceil(rest / HOURLY_WORK_OFF);
        law.communityHours = (law.communityHours ?? 0) + h;
        law.communityDue = this.s.time + COMMUNITY_DUE_DAYS * DAY;
        msg += ` ${take} dollarz was taken from your account; the other ${rest} became ${h} hours of community service.`;
      } else msg += ` The ${take} dollarz you owed was taken from your account.`;
      this.liftFineSuspension();
    }
    if (w.reason.startsWith('Community service')) {
      law.communityDue = this.s.time + 14 * DAY;
      msg += ' You have 14 more days to finish your community service.';
    }
    return msg;
  }

  private lawHourly() {
    const c = this.s.law.court;
    if (c && !c.custody && !c.missed && this.s.time > c.hearingAt + 4 * 60) {
      c.missed = true;
      this.s.law.record.push({ t: this.s.time, offence: 'fail_appear', fine: OFFENCES.fail_appear.fine, reported: true, punished: false });
      this.issueWarrant('Failed to appear in court');
    }
  }

  private lawDaily() {
    const s = this.s, law = s.law, p = s.player, t = s.time;
    for (const n of law.notices!) {
      if (n.paid || t < n.due) continue;
      if (n.stage === 0) {
        n.stage = 1; n.amount += LATE_FEES[1]; law.finesOwed += LATE_FEES[1]; n.due = t + REMINDER_DAYS * DAY;
        this.emit({ type: 'letter', letter: this.sendLetter({ from: 'Fines Enforcement', subject: `Penalty reminder notice — ${n.label}`, kind: 'fine', official: true, noticeId: n.id, body: `You have not paid your ${n.label.toLowerCase()}. A late fee of ${LATE_FEES[1]} dollarz has been added.\nNow owing: ${n.amount} dollarz, due within ${REMINDER_DAYS} days.\nIf you don't pay, your driver licence will be suspended.` }) });
      } else if (n.stage === 1) {
        n.stage = 2; n.amount += LATE_FEES[2]; law.finesOwed += LATE_FEES[2]; n.due = t + REMINDER_DAYS * DAY;
        this.emit({ type: 'letter', letter: this.sendLetter({ from: 'Fines Enforcement', subject: `Enforcement order — ${n.label}`, kind: 'fine', official: true, noticeId: n.id, body: `An enforcement order has been made for your unpaid ${n.label.toLowerCase()} (${n.amount} dollarz, including ${LATE_FEES[2]} dollarz in costs).\nYour driver licence is suspended until it is paid.\nIf it is still unpaid in ${REMINDER_DAYS} days, a warrant will be issued for your arrest.` }) });
        if (p.licence) this.suspend(3650, 'unpaid fines');
      } else if (n.stage === 2) {
        n.stage = 3;
        this.issueWarrant('Unpaid fines');
      }
    }
    if (p.demerits?.length) p.demerits = p.demerits.filter((d) => t - d.t < DEMERIT_EXPIRE_DAYS * DAY);
    if (p.suspendedUntil && t >= p.suspendedUntil) {
      p.suspendedUntil = 0;
      p.suspendReason = '';
      this.emit({ type: 'letter', letter: this.sendLetter({ from: 'Roads & Licensing', subject: 'Licence suspension ended', kind: 'info', body: 'Your licence suspension has ended. You may drive again. Drive safely.' }) });
    }
    if (p.licence && p.licenceStage === 'provisional' && p.provisionalSince && t - p.provisionalSince >= P_TO_FULL_DAYS * DAY && !((p.suspendedUntil ?? 0) > t)) {
      p.licenceStage = 'full';
      this.emit({ type: 'letter', letter: this.sendLetter({ from: 'Roads & Licensing', subject: 'Your full driver licence', kind: 'info', body: `Congratulations — your P plates are off. You now hold a full driver licence (demerit limit ${DEMERIT_LIMIT.full} points).` }) });
    }
    if ((law.communityHours ?? 0) > 0 && law.communityDue && t > law.communityDue) this.issueWarrant('Community service not completed');
  }

  // ---------------------------------------------------------------- court
  /** Your day in court: choose a lawyer and a plea; the magistrate decides. */
  courtHearing(lawyer: LawyerId, plea: 'guilty' | 'not_guilty'): { ok: boolean; msg: string; convicted?: boolean; sentence?: Sentence } {
    const law = this.s.law;
    const c = law.court;
    if (!c) return { ok: false, msg: 'You have no court case.' };
    const L = LAWYER_BY_ID[lawyer];
    if (lawyer === 'legal_aid' && this.s.player.money >= LEGAL_AID_LIMIT) return { ok: false, msg: `Not eligible for legal aid — you have over ${LEGAL_AID_LIMIT.toLocaleString()} dollarz.` };
    if (L.fee > this.s.player.money) return { ok: false, msg: `You can't afford ${L.name} (${L.fee.toLocaleString()} dollarz).` };
    if (L.fee) this.pay(-L.fee, `Lawyer: ${L.name}`);
    const lawDegree = this.s.player.qualifications.some((q) => q.field === 'Law');
    const skill = lawyer === 'self' && lawDegree ? 0.25 : L.skill;
    const defs = c.charges.map((id) => OFFENCES[id]).filter(Boolean);
    const worst = Math.max(0, ...defs.map((d) => d.severity));
    const fines = defs.reduce((a, d) => a + d.fine, 0);
    const guilty = plea === 'guilty';
    law.court = null;
    if (!guilty && !this.rng.chance(convictionChance(evidenceFor(defs.length, worst), skill))) {
      return { ok: true, convicted: false, msg: `NOT GUILTY. ${lawyer === 'self' ? 'You' : 'Your lawyer'} picked the prosecution's case apart. The charges are dismissed and you walk free.` };
    }
    const tier = this.repTier;
    const sentence = sentenceFor({ worst, fines, priors: law.convictions ?? 0, guilty, goodCharacter: tier === 'Idol' || tier === 'Angel' || tier === 'Good Person', skill });
    law.convictions = (law.convictions ?? 0) + 1;
    this.rumour('convicted', 4);
    if (sentence.fine) this.issueFine('Court fine', sentence.fine, { from: "Magistrates' Court", subject: 'Court fine', delayDays: 0, body: `Fine imposed by the Magistrates' Court: ${sentence.fine} dollarz.\nPay within ${FINE_DUE_DAYS} days in the Bank app.` });
    if (sentence.hours) { law.communityHours = (law.communityHours ?? 0) + sentence.hours; law.communityDue = this.s.time + COMMUNITY_DUE_DAYS * DAY; }
    if (sentence.bondDays) law.bondUntil = this.s.time + sentence.bondDays * DAY;
    const msg = `${guilty ? 'You plead guilty.' : 'GUILTY.'} The magistrate sentences you to ${describeSentence(sentence)}.${sentence.hours ? ` Report to the court to do your community service within ${COMMUNITY_DUE_DAYS} days.` : ''}`;
    if (sentence.jail) {
      // interim: the full prison (plan §4.9) comes later; the days still pass and life outside goes on
      law.jailDays = (law.jailDays ?? 0) + sentence.jail;
      this.s.flags.prisonRecord = true;
      if (this.s.job) { this.s.jobHistory.push({ id: this.s.job.id, title: this.s.job.title, from: this.s.job.hiredAt, to: this.s.time, reason: 'fired' }); this.s.job = null; }
      this.pass(sentence.jail * DAY, 'sleep');
      Object.assign(this.s.player.needs, { energy: 70, hunger: 60, hygiene: 50, fun: 20 });
    }
    return { ok: true, convicted: true, sentence, msg };
  }

  /** Time served picking up litter (community service). */
  communityService(minutes: number): boolean {
    const law = this.s.law;
    if (!law.communityHours) return false;
    law.communityHours = Math.max(0, law.communityHours - minutes / 60);
    if (law.communityHours <= 0.01) {
      law.communityHours = 0;
      law.communityDue = 0;
      if (law.warrant?.reason.startsWith('Community service')) law.warrant = null;
      this.toast('Community service complete. ✔', 'good');
      return true;
    }
    return false;
  }

  // ---------------------------------------------------------------- hospital
  /** Knocked out / badly hurt: ambulance to the public hospital (Medicare), stay depends on severity. */
  hospitalise(reason: string, severity: 'minor' | 'moderate' | 'serious' | 'critical'): number {
    const hours = { minor: 4, moderate: 24, serious: 72, critical: 240 }[severity];
    this.s.hospital = { until: this.s.time + hours * 60, reason, severity };
    this.s.player.health = Math.max(this.s.player.health, 15);
    const fee = this.cityInfo.freeAmbulance ? 0 : 950;
    this.sendLetter({
      from: 'Ambulance Service', subject: fee ? 'Ambulance invoice' : 'Ambulance — no charge', kind: 'bill', official: !!fee,
      body: fee ? `You were taken to hospital by ambulance (${reason}). Ambulance callout: ${fee} dollarz. Hospital treatment in a public hospital is covered by Medicare.` : `You were taken to hospital by ambulance (${reason}). Tasmanian residents don't pay for ambulance trips. Public hospital treatment is covered by Medicare.`,
    });
    if (fee) this.pay(-fee, 'Ambulance');
    return hours;
  }

  /** Rest in the hospital bed: skip up to one day (or until you're due for discharge). */
  restInHospital(): SimEvent[] {
    const h = this.s.hospital;
    if (!h) return [];
    const mins = Math.max(30, Math.min(DAY, h.until - this.s.time));
    const ev = this.advance(mins, 'sleep');
    this.s.player.health = Math.min(100, this.s.player.health + mins / 60 * 2.5);
    this.s.player.needs.hunger = Math.max(this.s.player.needs.hunger, 60); // hospital meals
    return ev;
  }

  discharge(againstAdvice: boolean) {
    if (!this.s.hospital) return;
    if (!againstAdvice) this.s.player.health = Math.max(this.s.player.health, 85);
    else this.s.player.health = Math.max(20, this.s.player.health - 10);
    this.s.hospital = null;
  }

  // ---------------------------------------------------------------- black market
  sellToFence(id: string): { ok: boolean; msg: string } {
    if (!this.removeItem(id)) return { ok: false, msg: 'You don\'t have that.' };
    const v = fencePrice(id);
    this.pay(v, `Sold to a fence: ${ITEMS[id]?.name ?? id}`);
    this.s.law.dirtyCash = (this.s.law.dirtyCash ?? 0) + v;
    return { ok: true, msg: `The fence peels off ${v} dollarz in cash.` };
  }

  buyIllegal(id: string): { ok: boolean; msg: string } {
    const it = ITEMS[id];
    if (!it) return { ok: false, msg: 'Unknown item.' };
    if (!this.canAfford(it.price)) return { ok: false, msg: 'Not enough cash.' };
    if (this.invCount() >= this.invCapacity()) return { ok: false, msg: 'No room to carry it.' };
    this.pay(-it.price, `Cash: ${it.name}`);
    this.addItem(id);
    if (it.weapon) this.s.law.record.push({ t: this.s.time, offence: 'firearm', fine: 0, reported: false, punished: false });
    return { ok: true, msg: `${it.name} — "Pleasure doing business."` };
  }

  /** Has the player done crime (so the underworld trusts them)? */
  get crooked(): boolean {
    const inv = this.s.inventory;
    const hot = [...inv.pockets, ...(inv.backpack?.items ?? [])].some((i) => i.id.startsWith('hot_'));
    return hot || this.s.law.record.length > 0 || this.s.vehicles.some((v) => v.stolen);
  }

  payFines(): { ok: boolean; msg: string } {
    const owed = this.s.law.finesOwed;
    if (owed <= 0) return { ok: false, msg: 'No fines owing.' };
    const amt = Math.min(owed, Math.floor(this.s.player.money));
    if (amt <= 0) return { ok: false, msg: 'Not enough money to pay anything.' };
    this.pay(-amt, 'Fine payment');
    const law = this.s.law;
    law.finesOwed -= amt;
    // oldest notices first
    let left = amt;
    for (const n of [...law.notices!].filter((x) => !x.paid).sort((a, b) => a.issued - b.issued)) {
      const k = Math.min(left, n.amount);
      n.amount -= k;
      left -= k;
      if (n.amount <= 0.01) { n.amount = 0; n.paid = true; }
      if (left <= 0) break;
    }
    if (law.finesOwed <= 0.01) {
      law.finesOwed = 0;
      this.rumour('fines_paid', 2);
      this.liftFineSuspension();
      if (law.warrant?.reason === 'Unpaid fines') { law.warrant = null; this.toast('The warrant for your unpaid fines has been withdrawn.', 'good'); }
    }
    return { ok: true, msg: this.s.law.finesOwed > 0 ? `Paid ${amt}. Still owing ${this.s.law.finesOwed}.` : 'Fines paid in full.' };
  }

  // ---------------------------------------------------------------- shop floor (pick up, pay, or steal)
  pickUp(itemId: string, shop: string): { ok: boolean; msg: string } {
    if (!this.addItem(itemId)) return { ok: false, msg: 'Your hands and pockets are full.' };
    this.s.inventory.unpaid.push({ id: itemId, shop });
    return { ok: true, msg: `Picked up ${ITEMS[itemId]?.name ?? itemId}. Pay at the checkout.` };
  }

  unpaidTotal(): number { return this.s.inventory.unpaid.reduce((a, u) => a + this.priceOf(u.id), 0); }

  checkout(): { ok: boolean; msg: string } {
    const u = this.s.inventory.unpaid;
    if (!u.length) return { ok: false, msg: 'Nothing to pay for.' };
    const total = Math.round(this.unpaidTotal() * 100) / 100;
    if (!this.canAfford(total)) return { ok: false, msg: `That's ${total} dollarz — you can't afford it. Put something back (Q).` };
    this.pay(-total, `Shopping (${u.length} items)`);
    this.s.inventory.unpaid = [];
    return { ok: true, msg: `Paid ${total} dollarz.` };
  }

  /** Walking out with unpaid items: they become stolen goods. Returns how many. */
  takeUnpaid(): number {
    const n = this.s.inventory.unpaid.length;
    this.s.inventory.unpaid = [];
    return n;
  }

  putBack(): boolean {
    const u = this.s.inventory.unpaid.pop();
    if (!u) return false;
    this.removeItem(u.id);
    return true;
  }

  // ---------------------------------------------------------------- cars & licence
  plate(): string {
    const L = 'ABCDEFGHJKLMNPRSTUVWXYZ';
    const r = () => L[Math.floor(this.rng.next() * L.length)];
    return `${r()}${r()}${r()}·${Math.floor(this.rng.next() * 900 + 100)}`;
  }

  addVehicle(v: Omit<Vehicle, 'id' | 'plate' | 'health'> & { plate?: string }): Vehicle {
    const car: Vehicle = { ...v, id: (this.s.vehicles.reduce((m, x) => Math.max(m, x.id), 0) || 0) + 1, plate: v.plate ?? this.plate(), health: 100 };
    this.s.vehicles.push(car);
    return car;
  }

  buyCar(modelId: string, at: { x: number; y: number; angle: number }, color?: string): { ok: boolean; msg: string; car?: Vehicle } {
    const m = CAR_BY_ID[modelId];
    if (!m) return { ok: false, msg: 'Unknown car.' };
    if (!this.canAfford(m.price)) return { ok: false, msg: `You need ${m.price} dollarz (car loans arrive with the finance update).` };
    this.pay(-m.price, `Bought: ${m.name}`);
    const car = this.addVehicle({ model: modelId, color: color ?? CAR_COLORS[Math.floor(this.rng.next() * CAR_COLORS.length)], x: at.x, y: at.y, angle: at.angle, stolen: false });
    this.goal('firstCar');
    return { ok: true, msg: `You bought a ${m.name} (${car.plate}).${this.s.player.licence ? '' : ' You still need a licence to drive it legally.'}`, car };
  }

  /** Learner permit knowledge test: pass with every answer right. */
  knowledgeQuestions(n = 3): number[] {
    const idx = QUIZ.map((_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(this.rng.next() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    return idx.slice(0, n);
  }

  takeKnowledgeTest(questions: number[], answers: number[]): { ok: boolean; msg: string } {
    if (this.s.player.licenceStage !== 'none') return { ok: false, msg: 'You already have your learner permit.' };
    if (!this.canAfford(LICENCE_FEES.knowledge)) return { ok: false, msg: 'Not enough money for the test fee.' };
    this.pay(-LICENCE_FEES.knowledge, 'Learner knowledge test');
    const right = questions.filter((q, i) => QUIZ[q].answer === answers[i]).length;
    if (right < questions.length) return { ok: false, msg: `You got ${right}/${questions.length}. You need all of them right — try again.` };
    this.s.player.licenceStage = 'learner';
    return { ok: true, msg: 'Passed! You have your learner permit (L plates). Book a driving test next.' };
  }

  payDrivingTest(): { ok: boolean; msg: string } {
    if (this.s.player.licenceStage === 'none') return { ok: false, msg: 'Pass the learner knowledge test first.' };
    if (this.s.player.licence) return { ok: false, msg: 'You already have a licence.' };
    if (!this.canAfford(LICENCE_FEES.driving)) return { ok: false, msg: 'Not enough money for the driving test fee.' };
    this.pay(-LICENCE_FEES.driving, 'Driving test');
    return { ok: true, msg: 'Driving test booked. The examiner is waiting in a test car nearby.' };
  }

  passDrivingTest() {
    this.s.player.licence = true;
    this.s.player.licenceStage = 'provisional';
    this.s.player.provisionalSince = this.s.time;
    this.goal('licence');
    this.rumour('licence', 2);
  }

  // ---------------------------------------------------------------- property
  addProperty(p: Omit<Property, 'id' | 'boughtAt'>): Property {
    const prop: Property = { ...p, id: (this.s.properties.reduce((m, x) => Math.max(m, x.id), 0) || 0) + 1, boughtAt: this.s.time };
    this.s.properties.push(prop);
    return prop;
  }

  buyProperty(p: Omit<Property, 'id' | 'boughtAt'>): { ok: boolean; msg: string; prop?: Property } {
    if (!this.canAfford(p.value)) return { ok: false, msg: 'Not enough money (home loans arrive with the housing update).' };
    this.pay(-p.value, `Bought ${p.name}`);
    return { ok: true, msg: `You bought a ${p.name}!`, prop: this.addProperty(p) };
  }

  moveInto(id: number): boolean {
    const p = this.s.properties.find((x) => x.id === id);
    if (!p) return false;
    const h = this.s.home;
    h.tier = p.tier;
    h.rented = false;
    h.weeklyRent = 0;
    h.arrears = 0;
    h.door = { x: p.x, y: p.y, face: p.face };
    h.building = { c: p.c, b: p.b };
    this.s.flags.ownsHome = true;
    return true;
  }

  propertyPrice(tier: number): number {
    const t = HOUSING_BY_TIER[tier];
    return t ? Math.round(t.buy * this.cityInfo.priceMultiplier) : 0;
  }

  // ---------------------------------------------------------------- shopping & needs
  canAfford(price: number) { return this.s.player.money >= price; }

  priceOf(itemId: string): number {
    const it = ITEMS[itemId];
    return Math.round(it.price * this.cityInfo.costOfLiving * this.repPriceFactor() * 100) / 100;
  }

  /** Shopkeepers know you: discounts for the well-loved, a markup for the notorious. */
  repPriceFactor(): number {
    return ({ Idol: 0.9, Angel: 0.95, 'Good Person': 1, 'Do-Gooder': 1, Neutral: 1, 'Bad Person': 1.05, Criminal: 1.1, Evil: 1.15, Villain: 1.15 } as const)[this.repTier];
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
    // word gets around: employers have heard of you
    const refuse = ({ 'Bad Person': 0.15, Criminal: 0.5, Evil: 0.85, Villain: 0.95 } as Record<string, number>)[this.repTier] ?? 0;
    if (refuse && this.rng.chance(refuse)) return { ok: false, msg: `"Sorry, we've, uh, filled the position." (They've heard about you.)` };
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
    this.rumour('fired', 3, j.workplace.x, j.workplace.y);
    const letter = this.sendLetter({
      from: `${j.workplace.label} — Management`, subject: 'Termination of employment', kind: 'termination', official: true,
      body: `${reason}. Due to repeated absences your employment as ${j.title} is terminated effective immediately. Your final pay has been processed.`,
    });
    this.emit({ type: 'letter', letter });
    this.emit({ type: 'fired', job: j.title });
    this.toast(`📞 You've been fired from ${j.title}.`, 'bad');
  }
}
