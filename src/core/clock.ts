// Game time. Decided: 1 in-game day = 40 real minutes => 0.6 game minutes per real second.
// `time` is game minutes since the start of the game (day 0 = a Monday, 00:00).

export const REAL_SECONDS_PER_DAY = 40 * 60;
export const GAME_MIN_PER_REAL_SEC = 1440 / REAL_SECONDS_PER_DAY; // 0.6
export const DAY = 1440;
export const WEEK = DAY * 7;
export const START_TIME = 7 * 60 + 30; // Monday 07:30

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function dayIndex(t: number): number { return Math.floor(t / DAY); }
export function weekday(t: number): number { return dayIndex(t) % 7; } // 0 = Monday
export function minuteOfDay(t: number): number { return ((t % DAY) + DAY) % DAY; }
export function hourOfDay(t: number): number { return minuteOfDay(t) / 60; }
export function weekdayName(t: number, short = false): string {
  const n = DAYS[weekday(t)];
  return short ? n.slice(0, 3) : n;
}
export function fmtTime(t: number): string {
  const m = Math.floor(minuteOfDay(t));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
export function fmtDayTime(t: number): string {
  return `${weekdayName(t, true)} ${fmtTime(t)} · Day ${dayIndex(t) + 1}`;
}
/** Next occurrence (>= t) of a given weekday + minute-of-day. */
export function nextAt(t: number, wd: number, minute: number): number {
  const base = dayIndex(t) * DAY;
  for (let d = 0; d < 8; d++) {
    const cand = base + d * DAY + minute;
    if (weekday(cand) === wd && cand >= t) return cand;
  }
  return base + WEEK + minute;
}
/** Sun elevation proxy in [-1, 1] (simple seasonal-free model, noon = 1). */
export function sunHeight(t: number): number {
  const h = hourOfDay(t);
  return Math.sin(((h - 6) / 12) * Math.PI);
}
