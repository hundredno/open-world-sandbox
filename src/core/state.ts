// Serialisable game state. Everything the simulation needs lives here (no three.js, no DOM).
import type { CityId } from './data/cities';
import { CITIES } from './data/cities';
import { START_TIME, WEEK } from './clock';

export const STATE_VERSION = 1;

export type BodyType = 'slim' | 'average' | 'broad';
export type HairStyle = 'short' | 'long' | 'bun' | 'curly' | 'bald' | 'mohawk';

export interface Appearance {
  body: BodyType;
  height: number; // 0.9 .. 1.1
  skin: string;
  hairStyle: HairStyle;
  hairColor: string;
  top: string;
  bottom: string;
  shoes: string;
}

export interface Needs { energy: number; hunger: number; hygiene: number; fun: number }

export interface Shift {
  start: number;
  end: number;
  status: 'pending' | 'clocked' | 'worked' | 'late' | 'noshow' | 'sick';
  clockIn?: number;
}

export interface Strike { t: number; points: number; reason: string }

export interface JobState {
  id: string;
  title: string;
  pay: number;
  casual: boolean;
  workplace: { x: number; y: number; kind: string; label: string };
  hiredAt: number;
  roster: Shift[];
  strikes: Strike[];
  warnings: number; // 0 none, 1 verbal, 2 written
  performance: number; // 0..100
  sickDays: number;
  shiftsWorked: number;
}

export interface Letter {
  id: number;
  from: string;
  subject: string;
  body: string;
  kind: 'info' | 'warning' | 'bill' | 'fine' | 'job' | 'termination';
  createdAt: number;
  deliverAt: number;
  collected: boolean;
  read: boolean;
  /** official letters are reissued if lost (M5: postie interception) */
  official?: boolean;
  /** the fine notice this letter is about (late fees go on it) */
  noticeId?: number;
  /** in the postie's bag right now (not in the letterbox yet) */
  held?: boolean;
  /** the postie never made it (you punched him) */
  lost?: boolean;
}

/** A fine with a due date: unpaid -> reminder -> enforcement order (licence suspended) -> warrant. */
export interface Notice { id: number; label: string; amount: number; issued: number; due: number; stage: 0 | 1 | 2 | 3; paid: boolean }

/** Charges waiting for a court hearing. */
export interface CourtCase {
  id: number;
  charges: string[]; // offence ids
  hearingAt: number; // game time the hearing opens (09:00); the window closes 4 h later
  custody: boolean; // bail refused: heard straight away
  missed: boolean;
  court?: { x: number; y: number; name: string };
}

export interface Txn { t: number; amount: number; label: string }

export interface InvItem { id: string; n: number }

export interface OffenceRecord { t: number; offence: string; fine: number; reported: boolean; punished: boolean }

export interface Vehicle {
  id: number;
  model: string;
  color: string;
  plate: string;
  x: number;
  y: number;
  angle: number; // heading, radians CCW from east
  stolen: boolean;
  health: number; // 0..100
}

export interface Property {
  id: number;
  tier: number;
  name: string;
  x: number; // entrance (map coords)
  y: number;
  face: number;
  c: string; // building ref
  b: number;
  value: number;
  boughtAt: number;
}

export interface GameState {
  v: number;
  seed: number;
  rng: number;
  createdAt: string;
  time: number;
  player: {
    name: string;
    appearance: Appearance;
    city: CityId;
    money: number;
    health: number;
    needs: Needs;
    pos: { x: number; y: number; z: number; yaw: number };
    inside: null | 'home';
    licence: boolean;
    /** none -> learner (passed the knowledge test) -> provisional (passed the driving test) */
    licenceStage: 'none' | 'learner' | 'provisional' | 'full';
    /** demerit points (each expires after 3 years) */
    demerits?: { pts: number; t: number }[];
    /** licence suspended until this game time (demerits or unpaid fines) */
    suspendedUntil?: number;
    suspendReason?: string;
    provisionalSince?: number;
    /** last street/suburb you were on (for rumours and the feed) */
    place?: string;
    qualifications: { id: string; field?: string }[];
  };
  home: {
    tier: number;
    rented: boolean;
    weeklyRent: number;
    door: { x: number; y: number; face: number };
    building: { c: string; b: number };
    nextRentAt: number;
    arrears: number;
    fridgeMeals: number;
  };
  job: JobState | null;
  jobHistory: { id: string; title: string; from: number; to: number; reason: 'quit' | 'fired' }[];
  mail: Letter[];
  nextLetterId: number;
  ledger: Txn[];
  inventory: { pockets: InvItem[]; backpack: { slots: number; items: InvItem[] } | null; held: string | null; unpaid: { id: string; shop: string }[] };
  law: {
    wanted: number; reason: string; record: OffenceRecord[]; finesOwed: number; arrests: number; jailDays?: number; dirtyCash?: number;
    notices?: Notice[]; nextNoticeId?: number;
    warrant?: { reason: string; since: number } | null;
    court?: CourtCase | null;
    convictions?: number;
    communityHours?: number; communityDue?: number;
    bondUntil?: number;
  };
  /** in hospital until this game time (null when not admitted) */
  hospital: { until: number; reason: string; severity: 'minor' | 'moderate' | 'serious' | 'critical' } | null;
  /** hidden: what people think of you (-100..100) and how widely known you are (0..100) — derived from `people` */
  reputation: { score: number; fame: number };
  /** the city's residents: opinions of you, rumours going around, the social feed */
  people?: import('./people').PeopleState;
  /** odd job in progress (Odd Jobs app) */
  gig?: Gig | null;
  properties: Property[];
  vehicles: Vehicle[];
  stats: { shiftsWorked: number; earned: number; spent: number; mealsEaten: number; nightsSlept: number; firedCount: number; littered: number };
  goals: Record<string, number>; // achieved milestones -> time
  flags: Record<string, boolean>;
}

export interface Gig {
  kind: 'groceries' | 'courier' | 'lawn' | 'moving';
  title: string;
  pay: number;
  pickup?: { x: number; y: number; label: string };
  dropoff: { x: number; y: number; label: string };
  picked: boolean;
  until: number; // expires
}

export interface NewGameOptions {
  name: string;
  appearance: Appearance;
  city: CityId;
  seed?: number;
  spawn: { x: number; y: number; face: number; c: string; b: number };
}

export function weeklyRentFor(city: CityId, tier: number): number {
  const base = [0, 120, 250, 350, 450, 600, 750, 900, 1200, 2000, 3500, 0][tier] ?? 250;
  return Math.round((base * CITIES[city].priceMultiplier) / 5) * 5;
}

export function createNewState(o: NewGameOptions): GameState {
  const seed = o.seed ?? Math.floor(Math.random() * 2 ** 31);
  return {
    v: STATE_VERSION,
    seed,
    rng: seed,
    createdAt: new Date().toISOString(),
    time: START_TIME,
    player: {
      name: o.name.trim().slice(0, 24) || 'Alex',
      appearance: o.appearance,
      city: o.city,
      money: 1000,
      health: 100,
      needs: { energy: 85, hunger: 70, hygiene: 80, fun: 60 },
      pos: { x: o.spawn.x, y: o.spawn.y, z: 0, yaw: o.spawn.face },
      inside: 'home',
      licence: false,
      licenceStage: 'none',
      qualifications: [],
    },
    home: {
      tier: 2,
      rented: true,
      weeklyRent: weeklyRentFor(o.city, 2),
      door: { x: o.spawn.x, y: o.spawn.y, face: o.spawn.face },
      building: { c: o.spawn.c, b: o.spawn.b },
      nextRentAt: WEEK + 9 * 60, // first week prepaid; next rent Monday 09:00 of week 2
      arrears: 0,
      fridgeMeals: 3,
    },
    job: null,
    jobHistory: [],
    mail: [],
    nextLetterId: 1,
    ledger: [{ t: START_TIME, amount: 1000, label: 'Starting savings' }],
    inventory: { pockets: [], backpack: null, held: null, unpaid: [] },
    law: { wanted: 0, reason: '', record: [], finesOwed: 0, arrests: 0, notices: [], nextNoticeId: 1, warrant: null, court: null },
    gig: null,
    reputation: { score: 0, fame: 2 },
    hospital: null,
    properties: [],
    vehicles: [],
    stats: { shiftsWorked: 0, earned: 0, spent: 0, mealsEaten: 0, nightsSlept: 0, firedCount: 0, littered: 0 },
    goals: {},
    flags: {},
  };
}

/** Upgrade older saves in place. */
export function migrate(s: GameState): GameState {
  if (!s.v) s.v = STATE_VERSION;
  s.inventory.unpaid ??= [];
  s.law ??= { wanted: 0, reason: '', record: [], finesOwed: 0, arrests: 0 };
  s.reputation ??= { score: 0, fame: 2 };
  s.properties ??= [];
  s.vehicles ??= [];
  s.hospital ??= null;
  s.player.licenceStage ??= s.player.licence ? 'provisional' : 'none';
  s.law.notices ??= s.law.finesOwed > 0 ? [{ id: 1, label: 'Outstanding fines', amount: s.law.finesOwed, issued: s.time, due: s.time + 28 * 1440, stage: 0, paid: false }] : [];
  s.law.nextNoticeId ??= s.law.notices.length + 1;
  s.law.warrant ??= null;
  s.law.court ??= null;
  if (s.player.licenceStage === 'provisional') s.player.provisionalSince ??= s.time;
  for (const m of s.mail) m.held = false; // the postie isn't saved: anything in his bag arrives
  s.gig ??= null;
  s.flags ??= {};
  return s;
}
