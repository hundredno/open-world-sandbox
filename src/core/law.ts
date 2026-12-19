// Offences, hidden reputation tiers and police response (first slice of the M5 law system).

export interface OffenceDef {
  id: string;
  name: string;
  fine: number; // dollarz
  severity: 0 | 1 | 2 | 3 | 4 | 5; // 3+ arrest + record; 4+ jail time
  rep: number; // reputation change when witnessed
  wanted: number; // wanted level when reported
}

export const OFFENCES: Record<string, OffenceDef> = {
  littering: { id: 'littering', name: 'Littering', fine: 150, severity: 0, rep: -1, wanted: 0 },
  trespass: { id: 'trespass', name: 'Trespassing', fine: 400, severity: 1, rep: -4, wanted: 1 },
  shoplifting: { id: 'shoplifting', name: 'Shoplifting', fine: 650, severity: 2, rep: -8, wanted: 1 },
  break_enter: { id: 'break_enter', name: 'Break and enter', fine: 2500, severity: 3, rep: -14, wanted: 2 },
  theft: { id: 'theft', name: 'Theft', fine: 1500, severity: 3, rep: -10, wanted: 2 },
  evading: { id: 'evading', name: 'Evading police', fine: 900, severity: 2, rep: -5, wanted: 1 },
  car_theft: { id: 'car_theft', name: 'Car theft', fine: 3000, severity: 3, rep: -12, wanted: 2 },
  unlicensed: { id: 'unlicensed', name: 'Driving unlicensed', fine: 600, severity: 1, rep: -2, wanted: 1 },
  dangerous_driving: { id: 'dangerous_driving', name: 'Dangerous driving', fine: 900, severity: 2, rep: -6, wanted: 1 },
  assault: { id: 'assault', name: 'Assault', fine: 1500, severity: 2, rep: -10, wanted: 1 },
  assault_police: { id: 'assault_police', name: 'Assaulting police', fine: 5000, severity: 3, rep: -15, wanted: 3 },
  weapon_threat: { id: 'weapon_threat', name: 'Threatening with a weapon', fine: 2500, severity: 3, rep: -12, wanted: 2 },
  armed_assault: { id: 'armed_assault', name: 'Armed assault', fine: 8000, severity: 4, rep: -20, wanted: 4 },
  armed_robbery: { id: 'armed_robbery', name: 'Armed robbery', fine: 20000, severity: 4, rep: -25, wanted: 4 },
  firearm: { id: 'firearm', name: 'Illegal firearm possession', fine: 3000, severity: 2, rep: -4, wanted: 1 },
  murder: { id: 'murder', name: 'Murder', fine: 0, severity: 5, rep: -40, wanted: 5 },
  suspended_driving: { id: 'suspended_driving', name: 'Driving while suspended', fine: 1100, severity: 2, rep: -3, wanted: 1 },
  fail_appear: { id: 'fail_appear', name: 'Failure to appear in court', fine: 1000, severity: 2, rep: -3, wanted: 0 },
};

export type RepTier = 'Idol' | 'Angel' | 'Good Person' | 'Do-Gooder' | 'Neutral' | 'Bad Person' | 'Criminal' | 'Evil' | 'Villain';

/** Plan §4.15: score is the mean opinion (-100..100), fame the share of people who know you. */
export function repTier(score: number, fame: number): RepTier {
  if (score >= 70 && fame >= 60) return 'Idol';
  if (score >= 50) return 'Angel';
  if (score >= 20) return 'Good Person';
  if (score >= 5) return 'Do-Gooder';
  if (score > -5) return 'Neutral';
  if (score <= -70 && fame >= 60) return 'Villain';
  if (score <= -50) return 'Evil';
  if (score <= -20) return 'Criminal';
  return 'Bad Person';
}

export const REP_TIERS: RepTier[] = ['Idol', 'Angel', 'Good Person', 'Do-Gooder', 'Neutral', 'Bad Person', 'Criminal', 'Evil', 'Villain'];

/** How likely a witness reports a crime (better-known villains get reported more). */
export function reportChance(severity: number, reputationScore: number): number {
  const base = [0.08, 0.45, 0.6, 0.85][severity] ?? 0.6;
  return Math.min(0.97, base + Math.max(0, -reputationScore) / 400);
}

/** Probability someone is home, by hour of day (residents work days, sleep nights). */
export function occupiedChance(hour: number): number {
  if (hour >= 22 || hour < 6.5) return 0.85;
  if (hour >= 9 && hour < 16) return 0.3;
  return 0.6;
}

/** Shops are open 7:00–22:00 (servos and convenience stores 24 h). */
export function shopOpen(kind: string, hour: number): boolean {
  if (kind === 'fuel' || kind === 'convenience') return true;
  if (kind === 'pub') return hour >= 11 || hour < 1;
  return hour >= 7 && hour < 22;
}

/** Interim sentencing until the full justice + prison update (plan §4.9): days in jail by worst offence. */
export function jailDays(maxSeverity: number): number {
  return maxSeverity >= 5 ? 90 : maxSeverity >= 4 ? 14 : 0;
}

/** How many people are out on the streets (pedestrians + traffic) by hour: everyone goes home at night. */
export function streetLife(hour: number): number {
  if (hour >= 7 && hour < 20) return 1;
  if (hour >= 20 && hour < 22) return 0.55;
  if (hour >= 5 && hour < 7) return 0.4;
  return 0.1;
}

export const isNight = (hour: number) => hour >= 21.5 || hour < 5;
