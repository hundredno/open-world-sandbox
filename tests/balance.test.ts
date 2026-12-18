// Headless balance simulation: plays the pure sim core for several weeks with different
// strategies and checks the balance targets from the plan.  `npm run balance` prints the table.
import { describe, it, expect } from 'vitest';
import { createNewState, type Appearance } from '../src/core/state';
import { Sim } from '../src/core/sim';
import { DAY, WEEK, minuteOfDay } from '../src/core/clock';

const ap: Appearance = { body: 'average', height: 1, skin: '#c08a5e', hairStyle: 'short', hairColor: '#222', top: '#2d6cdf', bottom: '#1f2933', shoes: '#111' };
const wp = { x: 0, y: 0, kind: 'fast_food', label: 'Work' };
const COMMUTE = 25; // minutes each way

type Strategy = { name: string; job: string | null; skip: (shiftIndex: number) => boolean };

function play(strategy: Strategy, weeks: number, city: 'melbourne' | 'sydney' | 'hobart' = 'melbourne', seed = 7) {
  const sim = new Sim(createNewState({ name: 'Bal', appearance: ap, city, seed, spawn: { x: 0, y: 0, face: 0, c: '0_0', b: 0 } }));
  const s = sim.s;
  const end = s.time + weeks * WEEK;
  const weekly: number[] = [];
  let shiftIndex = 0;
  let firedAtDay: number | null = null;
  if (strategy.job) sim.applyJob(strategy.job, wp);
  let nextWeekMark = s.time + WEEK;
  let guard = 0;
  while (s.time < end && guard++ < 20000) {
    if (s.time >= nextWeekMark) { weekly.push(Math.round(s.player.money)); nextWeekMark += WEEK; }
    const upcoming = s.job ? sim.nextShift() : null;
    const slack = upcoming && upcoming.status === 'pending' ? upcoming.start - s.time : Infinity;
    // keep fed: cook at home, restock groceries when low (only when there's time before work)
    if (s.player.needs.hunger < 45 && slack > 120) {
      if (s.home.fridgeMeals === 0 && sim.canAfford(sim.priceOf('groceries'))) { sim.advance(COMMUTE, 'walk'); sim.buy('groceries'); sim.advance(COMMUTE, 'walk'); }
      if (s.home.fridgeMeals > 0) sim.eatAtHome();
      else if (sim.canAfford(sim.priceOf('burger'))) { sim.buy('burger'); }
    }
    if (s.player.needs.hygiene < 40 && slack > 60) sim.shower();
    const next = s.job ? sim.nextShift() : null;
    if (next && next.status === 'pending' && next.start - s.time <= COMMUTE + 15 && next.start > s.time) {
      if (strategy.skip(shiftIndex++)) { sim.advance(next.end - s.time + 5, 'idle'); continue; }
      sim.advance(Math.max(0, next.start - s.time - 5), 'walk');
      if (sim.clockIn().ok) sim.workShift();
      sim.advance(COMMUTE, 'walk');
      continue;
    }
    if (strategy.job && !s.job && firedAtDay === null) firedAtDay = Math.floor(s.time / DAY);
    const m = minuteOfDay(s.time);
    const untilShift = next && next.status === 'pending' ? next.start - s.time : Infinity;
    if ((m >= 22 * 60 || m < 6 * 60) && untilShift > 90) { sim.sleep(); continue; }
    // otherwise pass the time (TV / errands) in 30-minute steps, never past the next shift's departure
    let step = 30;
    if (next && next.status === 'pending') step = Math.max(1, Math.min(step, next.start - s.time - COMMUTE - 15));
    sim.advance(step, s.player.needs.fun < 40 ? 'tv' : 'idle');
  }
  weekly.push(Math.round(s.player.money));
  return { strategy: strategy.name, city, weekly, final: Math.round(s.player.money), job: s.job?.title ?? null, firedAtDay, arrears: s.home.arrears, health: Math.round(s.player.health), shifts: s.stats.shiftsWorked };
}

const worker: Strategy = { name: 'worker', job: 'fastfood', skip: () => false };
const monthly: Strategy = { name: 'misses 1 shift / month', job: 'fastfood', skip: (i) => i % 22 === 4 };
const fortnightly: Strategy = { name: 'misses 1 shift / fortnight', job: 'fastfood', skip: (i) => i % 10 === 4 };
const slacker: Strategy = { name: 'slacker', job: 'fastfood', skip: () => true };
const unemployed: Strategy = { name: 'unemployed', job: null, skip: () => true };
const labourer: Strategy = { name: 'labourer', job: 'labourer', skip: () => false };

describe('balance', () => {
  const rows = [play(worker, 8), play(labourer, 8), play(monthly, 8), play(fortnightly, 8), play(slacker, 4), play(unemployed, 8), play(worker, 8, 'sydney'), play(worker, 8, 'hobart')];
  console.table(rows.map((r) => ({ ...r, weekly: r.weekly.join(' → ') })));
  const [w, lab, lz, fn, sl, un, syd, hob] = rows;

  it('a steady entry-level worker saves money every week (tight but survivable start)', () => {
    expect(w.job).toBe('Fast food crew');
    expect(w.final).toBeGreaterThan(2500);
    for (let i = 1; i < w.weekly.length; i++) expect(w.weekly[i]).toBeGreaterThan(w.weekly[i - 1] - 50);
    expect(w.health).toBeGreaterThan(60);
  });

  it('harder entry jobs pay a bit more', () => {
    expect(lab.final).toBeGreaterThan(w.final);
  });

  it('missing one shift a month is recoverable (strikes expire after 4 weeks)', () => {
    expect(lz.job).toBe('Fast food crew');
  });

  it('a casual worker missing a shift every fortnight is fired (2nd strike in 4 weeks)', () => {
    expect(fn.job).toBeNull();
  });

  it('a slacker gets fired within the first fortnight', () => {
    expect(sl.job).toBeNull();
    expect(sl.firedAtDay).not.toBeNull();
    expect(sl.firedAtDay!).toBeLessThanOrEqual(14);
  });

  it('without a job the 1,000 dollarz runs out and rent falls into arrears', () => {
    expect(un.arrears).toBeGreaterThan(0);
  });

  it('Sydney is harder than Hobart on the same wage', () => {
    expect(syd.final).toBeLessThan(hob.final);
  });
});
