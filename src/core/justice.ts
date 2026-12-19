// Fines with teeth, demerit points, warrants and a basic court (plan §4.8, §4.9 — M5 scope).
// Pure helpers; Sim applies them to the game state.

export const FINE_DUE_DAYS = 28;
export const REMINDER_DAYS = 14;
export const SUSPENSION_DAYS = 28;
export const P_TO_FULL_DAYS = 28;
export const DEMERIT_LIMIT = { provisional: 5, full: 12 } as const;
export const DEMERIT_EXPIRE_DAYS = 3 * 365;
export const COMMUNITY_DUE_DAYS = 28;
export const HOURLY_WORK_OFF = 40; // dollarz of unpaid fines worked off per community-service hour
export const LATE_FEES = [0, 30, 70] as const; // reminder, enforcement order

/** Speed camera infringement (Australian-style bands). */
export function speedBand(kmh: number, limit: number): { over: number; fine: number; points: number; suspend: boolean } | null {
  const over = Math.round(kmh - limit);
  if (over <= 2) return null; // camera tolerance
  if (over < 10) return { over, fine: 240, points: 1, suspend: false };
  if (over < 20) return { over, fine: 400, points: 3, suspend: false };
  if (over < 30) return { over, fine: 640, points: 4, suspend: false };
  if (over < 45) return { over, fine: 900, points: 6, suspend: false };
  return { over, fine: 1600, points: 8, suspend: true };
}

export type LawyerId = 'legal_aid' | 'budget' | 'solid' | 'silk' | 'self';

export interface LawyerDef { id: LawyerId; name: string; fee: number; skill: number; blurb: string }

export const LAWYERS: LawyerDef[] = [
  { id: 'legal_aid', name: 'Legal Aid duty lawyer', fee: 0, skill: 0.06, blurb: 'Free if you have under Z$5,000. Overworked, met you five minutes ago.' },
  { id: 'budget', name: 'Strip-mall solicitor', fee: 1500, skill: 0.12, blurb: 'Knows the magistrate by name.' },
  { id: 'solid', name: 'Criminal defence firm', fee: 4000, skill: 0.22, blurb: 'Actually read your file.' },
  { id: 'silk', name: 'Senior Counsel (a "silk")', fee: 12000, skill: 0.35, blurb: 'Expensive. Terrifying in cross-examination.' },
  { id: 'self', name: 'Represent yourself', fee: 0, skill: -0.05, blurb: 'Free. Unwise — unless you have a Law degree.' },
];
export const LAWYER_BY_ID = Object.fromEntries(LAWYERS.map((l) => [l.id, l])) as Record<LawyerId, LawyerDef>;
export const LEGAL_AID_LIMIT = 5000;

export interface Sentence { fine: number; hours: number; bondDays: number; jail: number }

/**
 * Sentence for a conviction. `worst` is the most serious charge (severity 0–5), `fines` the sum of
 * the charges' fines, `priors` earlier convictions. Pleading guilty takes 25% off; a good
 * reputation (character references) 15%; a good lawyer a little more.
 */
export function sentenceFor(o: { worst: number; fines: number; priors: number; guilty: boolean; goodCharacter: boolean; skill: number }): Sentence {
  let fine = 0, hours = 0, bondDays = 0, jail = 0;
  const p = Math.min(4, o.priors);
  if (o.worst >= 5) jail = 90 + 30 * p;
  else if (o.worst >= 4) jail = 14 + 7 * p;
  else if (o.worst >= 3) {
    fine = Math.round(o.fines * 0.6);
    if (p === 0 && o.goodCharacter) bondDays = 180;
    else hours = 20 + 10 * p;
  } else {
    fine = o.fines;
    if (p >= 2) hours = 10;
  }
  const k = (o.guilty ? 0.75 : 1) * (o.goodCharacter ? 0.85 : 1) * (1 - Math.max(0, o.skill) * 0.5);
  const r = (v: number) => Math.round(v * k);
  return { fine: Math.round(r(fine) / 10) * 10, hours: r(hours), bondDays, jail: r(jail) };
}

/** Chance a "not guilty" plea still ends in a conviction. */
export function convictionChance(evidence: number, skill: number): number {
  return Math.max(0.08, Math.min(0.95, evidence - skill));
}

/** Strength of the prosecution case from the charges (all came with witnesses / police). */
export function evidenceFor(charges: number, worst: number): number {
  return Math.min(0.95, 0.5 + 0.08 * charges + (worst >= 4 ? 0.15 : 0));
}

export function describeSentence(s: Sentence): string {
  const parts: string[] = [];
  if (s.jail) parts.push(`${s.jail} days in prison`);
  if (s.hours) parts.push(`${s.hours} hours of community service`);
  if (s.bondDays) parts.push(`a ${Math.round(s.bondDays / 30)}-month good-behaviour bond`);
  if (s.fine) parts.push(`a fine of ${s.fine.toLocaleString()} dollarz`);
  return parts.length ? parts.join(', ') : 'no further penalty';
}
