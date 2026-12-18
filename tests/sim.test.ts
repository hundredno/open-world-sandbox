import { describe, it, expect } from 'vitest';
import { createNewState, type Appearance } from '../src/core/state';
import { Sim } from '../src/core/sim';
import { DAY, WEEK, START_TIME } from '../src/core/clock';
import { JOB_BY_ID } from '../src/core/data/jobs';

const ap: Appearance = { body: 'average', height: 1, skin: '#c08a5e', hairStyle: 'short', hairColor: '#222', top: '#2d6cdf', bottom: '#1f2933', shoes: '#111' };
const fresh = (city: 'melbourne' | 'sydney' = 'melbourne') => new Sim(createNewState({ name: 'Test', appearance: ap, city, seed: 42, spawn: { x: 0, y: 0, face: 0, c: '0_0', b: 0 } }));
const wp = { x: 10, y: 10, kind: 'fast_food', label: 'Burger place' };

describe('new life', () => {
  it('starts with 1000 dollarz in a rented run-down apartment', () => {
    const sim = fresh();
    expect(sim.s.player.money).toBe(1000);
    expect(sim.s.home.tier).toBe(2);
    expect(sim.s.home.rented).toBe(true);
    expect(sim.s.time).toBe(START_TIME);
  });

  it('Sydney rent is higher than Melbourne', () => {
    expect(fresh('sydney').s.home.weeklyRent).toBeGreaterThan(fresh('melbourne').s.home.weeklyRent);
  });
});

describe('needs and rent', () => {
  it('needs decay with time and sleeping restores energy', () => {
    const sim = fresh();
    sim.advance(8 * 60, 'walk');
    expect(sim.s.player.needs.hunger).toBeLessThan(40);
    const e = sim.s.player.needs.energy;
    sim.sleep();
    expect(sim.s.player.needs.energy).toBeGreaterThan(e);
  });

  it('charges rent on Monday of week two and records arrears when broke', () => {
    const sim = fresh();
    sim.advance(WEEK + 10 * 60 - START_TIME, 'idle');
    const rent = sim.s.home.weeklyRent;
    expect(sim.s.player.money).toBeLessThan(1000 - rent + 1);
    sim.s.player.money = 5;
    sim.advance(WEEK, 'idle');
    expect(sim.s.home.arrears).toBeGreaterThan(0);
    expect(sim.s.mail.some((m) => m.subject === 'Rent arrears notice')).toBe(true);
  });
});

describe('jobs: attendance, warnings and firing', () => {
  it('hires, rosters shifts and pays for worked shifts', () => {
    const sim = fresh();
    const r = sim.applyJob('fastfood', wp);
    expect(r.ok).toBe(true);
    const sh = sim.nextShift()!;
    expect(sh.start).toBeGreaterThan(sim.s.time);
    sim.advance(sh.start - sim.s.time - 10, 'idle');
    expect(sim.clockIn().ok).toBe(true);
    const before = sim.s.player.money;
    sim.workShift();
    expect(sim.s.player.money).toBeGreaterThan(before + 100);
    expect(sim.s.job!.shiftsWorked).toBe(1);
  });

  it('casual job: verbal warning on the first no-show, fired on the second', () => {
    const sim = fresh();
    sim.applyJob('fastfood', wp);
    const first = sim.nextShift()!;
    const events1 = sim.advance(first.end - sim.s.time + 5, 'idle');
    expect(sim.s.job).not.toBeNull();
    expect(sim.s.job!.warnings).toBe(1);
    expect(events1.some((e) => e.type === 'toast' && /Boss/.test(e.text))).toBe(true);
    const second = sim.nextShift()!;
    const events2 = sim.advance(second.end - sim.s.time + 5, 'idle');
    expect(sim.s.job).toBeNull();
    expect(events2.some((e) => e.type === 'fired')).toBe(true);
    expect(sim.s.mail.some((m) => m.kind === 'termination')).toBe(true);
    expect(sim.s.jobHistory[0].reason).toBe('fired');
  });

  it('non-casual job: verbal, then written warning letter, then fired', () => {
    const sim = fresh();
    sim.s.player.qualifications.push({ id: 'tafe-cert3', field: 'Hospitality' });
    expect(sim.applyJob('chef', { ...wp, kind: 'restaurant' }).ok).toBe(true);
    expect(JOB_BY_ID.chef.casual).toBe(false);
    const miss = () => { const sh = sim.nextShift()!; sim.advance(sh.end - sim.s.time + 5, 'idle'); };
    miss();
    expect(sim.s.job!.warnings).toBe(1);
    miss();
    expect(sim.s.job!.warnings).toBe(2);
    expect(sim.s.mail.some((m) => m.subject === 'Formal written warning')).toBe(true);
    miss();
    expect(sim.s.job).toBeNull();
  });

  it('calling in sick avoids a strike', () => {
    const sim = fresh();
    sim.applyJob('fastfood', wp);
    expect(sim.callInSick().ok).toBe(true);
    sim.advance(2 * DAY, 'idle');
    // the sick shift is excused, but the next missed shift still counts
    expect(sim.s.job!.strikes.filter((s) => s.reason.includes('No-show')).length).toBeLessThanOrEqual(1);
  });

  it('more than 30 minutes late counts as half a strike', () => {
    const sim = fresh();
    sim.applyJob('fastfood', wp);
    const sh = sim.nextShift()!;
    sim.advance(sh.start - sim.s.time + 45, 'idle');
    expect(sim.clockIn().ok).toBe(true);
    expect(sim.strikePoints()).toBe(0.5);
  });

  it('locks professional jobs without a degree', () => {
    const sim = fresh();
    expect(sim.meetsRequirements(JOB_BY_ID.nurse).ok).toBe(false);
    expect(sim.applyJob('nurse', wp).ok).toBe(false);
  });
});

describe('shopping and inventory', () => {
  it('pockets hold three items until you buy a backpack', () => {
    const sim = fresh();
    for (let i = 0; i < 3; i++) expect(sim.buy('snack').ok).toBe(true);
    expect(sim.buy('snack').ok).toBe(false);
    expect(sim.buy('backpack_s').ok).toBe(true);
    expect(sim.buy('snack').ok).toBe(true);
    expect(sim.invCapacity()).toBe(9);
  });

  it('groceries stock the fridge and eating at home feeds you', () => {
    const sim = fresh();
    sim.buy('groceries');
    const meals = sim.s.home.fridgeMeals;
    sim.s.player.needs.hunger = 20;
    expect(sim.eatAtHome().ok).toBe(true);
    expect(sim.s.home.fridgeMeals).toBe(meals - 1);
    expect(sim.s.player.needs.hunger).toBeGreaterThan(50);
  });
});
