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
}

export interface Txn { t: number; amount: number; label: string }

export interface InvItem { id: string; n: number }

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
  inventory: { pockets: InvItem[]; backpack: { slots: number; items: InvItem[] } | null; held: string | null };
  stats: { shiftsWorked: number; earned: number; spent: number; mealsEaten: number; nightsSlept: number; firedCount: number; littered: number };
  goals: Record<string, number>; // achieved milestones -> time
  flags: Record<string, boolean>;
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
    inventory: { pockets: [], backpack: null, held: null },
    stats: { shiftsWorked: 0, earned: 0, spent: 0, mealsEaten: 0, nightsSlept: 0, firedCount: 0, littered: 0 },
    goals: {},
    flags: {},
  };
}

/** Upgrade older saves in place. */
export function migrate(s: GameState): GameState {
  if (!s.v) s.v = STATE_VERSION;
  return s;
}
