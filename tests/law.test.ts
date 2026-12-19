import { describe, it, expect } from 'vitest';
import { createNewState, migrate, type Appearance } from '../src/core/state';
import { Sim } from '../src/core/sim';
import { repTier, occupiedChance, shopOpen, reportChance } from '../src/core/law';

const ap: Appearance = { body: 'average', height: 1, skin: '#c08a5e', hairStyle: 'short', hairColor: '#222', top: '#2d6cdf', bottom: '#1f2933', shoes: '#111' };
const fresh = () => new Sim(createNewState({ name: 'Law', appearance: ap, city: 'melbourne', seed: 3, spawn: { x: 0, y: 0, face: 0, c: '0_0', b: 0 } }));

describe('hidden reputation', () => {
  it('maps score + fame to the plan tiers', () => {
    expect(repTier(0, 0)).toBe('Neutral');
    expect(repTier(10, 0)).toBe('Do-Gooder');
    expect(repTier(30, 0)).toBe('Good Person');
    expect(repTier(55, 10)).toBe('Angel');
    expect(repTier(80, 70)).toBe('Idol');
    expect(repTier(80, 10)).toBe('Angel'); // extreme but not famous
    expect(repTier(-10, 0)).toBe('Bad Person');
    expect(repTier(-30, 0)).toBe('Criminal');
    expect(repTier(-60, 0)).toBe('Evil');
    expect(repTier(-80, 80)).toBe('Villain');
  });
});

describe('offences, police and arrest', () => {
  it('a witnessed, reported break-in costs reputation and brings the police', () => {
    const sim = fresh();
    sim.commitOffence('break_enter', { witnessed: true, reported: true });
    const ev = sim.drain();
    expect(ev.some((e) => e.type === 'police')).toBe(true);
    expect(sim.s.law.wanted).toBe(2);
    expect(sim.s.reputation.score).toBeLessThan(0);
  });

  it('an unseen crime is recorded but nobody calls the cops', () => {
    const sim = fresh();
    sim.commitOffence('theft', { witnessed: false, reported: false });
    expect(sim.s.law.wanted).toBe(0);
    expect(sim.s.law.record.length).toBe(1);
    expect(sim.s.reputation.score).toBe(0);
  });

  it('arrest for minor offences: penalty notice by post, record, watch-house night, stolen goods confiscated, then pay fines', () => {
    const sim = fresh();
    sim.addItem('hot_tv');
    sim.commitOffence('shoplifting', { witnessed: true, reported: true });
    sim.drain();
    const t0 = sim.s.time;
    const r = sim.arrest(true);
    expect(r.court).toBeUndefined();
    expect(r.total).toBe(650 + 900); // shoplifting + evading police
    expect(sim.s.law.wanted).toBe(0);
    expect(sim.s.law.finesOwed).toBe(1550);
    expect(sim.s.law.notices!.filter((n) => !n.paid)).toHaveLength(1);
    expect(sim.s.time - t0).toBeGreaterThanOrEqual(600);
    expect(sim.hasItem('hot_tv')).toBe(false);
    expect(sim.s.mail.some((m) => m.subject === 'Penalty notice')).toBe(true);
    sim.s.player.money = 5000;
    expect(sim.payFines().ok).toBe(true);
    expect(sim.s.law.finesOwed).toBe(0);
    expect(sim.s.law.notices!.every((n) => n.paid)).toBe(true);
  });

  it('reporting gets likelier for serious crimes and for people with a bad name', () => {
    expect(reportChance(3, 0)).toBeGreaterThan(reportChance(1, 0));
    expect(reportChance(1, -80)).toBeGreaterThan(reportChance(1, 0));
  });

  it('homes are most likely occupied at night; shops close at night (servos stay open)', () => {
    expect(occupiedChance(2)).toBeGreaterThan(occupiedChance(11));
    expect(shopOpen('supermarket', 23)).toBe(false);
    expect(shopOpen('supermarket', 12)).toBe(true);
    expect(shopOpen('fuel', 3)).toBe(true);
  });
});

describe('walk-in shopping', () => {
  it('pick up from the shelf, pay at the checkout', () => {
    const sim = fresh();
    expect(sim.pickUp('milk', 'supermarket').ok).toBe(true);
    expect(sim.unpaidTotal()).toBeGreaterThan(0);
    const before = sim.s.player.money;
    expect(sim.checkout().ok).toBe(true);
    expect(sim.s.player.money).toBeLessThan(before);
    expect(sim.s.inventory.unpaid.length).toBe(0);
    expect(sim.hasItem('milk')).toBe(true);
  });

  it('putting things back removes them; walking out unpaid keeps them (stolen)', () => {
    const sim = fresh();
    sim.pickUp('bread', 'supermarket');
    expect(sim.putBack()).toBe(true);
    expect(sim.hasItem('bread')).toBe(false);
    sim.pickUp('apple', 'supermarket');
    expect(sim.takeUnpaid()).toBe(1);
    expect(sim.hasItem('apple')).toBe(true);
  });
});

describe('property', () => {
  it('owning a home and moving in stops rent', () => {
    const sim = fresh();
    const p = sim.addProperty({ tier: 7, name: 'Family house', x: 10, y: 10, face: 0, c: '0_0', b: 3, value: sim.propertyPrice(7) });
    expect(sim.moveInto(p.id)).toBe(true);
    expect(sim.s.home.rented).toBe(false);
    expect(sim.s.home.weeklyRent).toBe(0);
    expect(sim.s.home.tier).toBe(7);
  });

  it('old saves migrate to the new state shape', () => {
    const s = createNewState({ name: 'Old', appearance: ap, city: 'hobart', spawn: { x: 0, y: 0, face: 0, c: '0_0', b: 0 } }) as unknown as Record<string, unknown>;
    delete s.law; delete s.reputation; delete s.properties;
    (s.inventory as Record<string, unknown>).unpaid = undefined;
    const m = migrate(s as never);
    expect(m.law.wanted).toBe(0);
    expect(m.reputation.score).toBe(0);
    expect(m.properties).toEqual([]);
    expect(m.inventory.unpaid).toEqual([]);
  });
});

describe('cars and licences', () => {
  it('knowledge test needs every answer right, then the driving test gives a P licence', async () => {
    const { QUIZ } = await import('../src/core/data/cars');
    const sim = fresh();
    const qs = sim.knowledgeQuestions(3);
    expect(sim.takeKnowledgeTest(qs, qs.map(() => 99)).ok).toBe(false);
    expect(sim.s.player.licenceStage).toBe('none');
    expect(sim.takeKnowledgeTest(qs, qs.map((q) => QUIZ[q].answer)).ok).toBe(true);
    expect(sim.s.player.licenceStage).toBe('learner');
    expect(sim.payDrivingTest().ok).toBe(true);
    sim.passDrivingTest();
    expect(sim.s.player.licence).toBe(true);
    expect(sim.s.player.licenceStage).toBe('provisional');
  });

  it('a beater is affordable from the 1,000 start after a little work; buying adds a car with a plate', () => {
    const sim = fresh();
    expect(sim.buyCar('beater', { x: 0, y: 0, angle: 0 }).ok).toBe(false);
    sim.s.player.money = 1500;
    const r = sim.buyCar('beater', { x: 1, y: 2, angle: 0 });
    expect(r.ok).toBe(true);
    expect(sim.s.vehicles).toHaveLength(1);
    expect(sim.s.vehicles[0].plate).toMatch(/^[A-Z]{3}·\d{3}$/);
    expect(sim.s.goals.firstCar).toBeDefined();
  });

  it('car theft is a serious, reported offence', () => {
    const sim = fresh();
    sim.commitOffence('car_theft', { witnessed: true, reported: true });
    expect(sim.s.law.wanted).toBe(2);
  });
});

describe('violence, weapons, black market, hospital', () => {
  it('serious crimes go to court; murder: bail refused, prison, job lost, permanent record', async () => {
    const { jailDays } = await import('../src/core/law');
    expect(jailDays(3)).toBe(0);
    expect(jailDays(4)).toBe(14);
    expect(jailDays(5)).toBe(90);
    const sim = fresh();
    sim.applyJob('fastfood', { x: 0, y: 0, kind: 'fast_food', label: 'w' });
    sim.commitOffence('murder', { witnessed: true, reported: true });
    expect(sim.s.law.wanted).toBe(5);
    const r = sim.arrest(false);
    expect(r.court?.custody).toBe(true);
    const t0 = sim.s.time;
    const v = sim.courtHearing('legal_aid', 'guilty');
    expect(v.convicted).toBe(true);
    expect(v.sentence!.jail).toBeGreaterThanOrEqual(60); // 90 days, less the guilty-plea discount
    expect(sim.s.time - t0).toBeGreaterThanOrEqual(60 * 1440);
    expect(sim.s.job).toBeNull();
    expect(sim.s.flags.prisonRecord).toBe(true);
  });

  it('assaulting police is worse than assault', async () => {
    const { OFFENCES } = await import('../src/core/law');
    expect(OFFENCES.assault_police.severity).toBeGreaterThan(OFFENCES.assault.severity);
    expect(OFFENCES.assault_police.wanted).toBe(3);
  });

  it('black market: fence pays for stolen goods; buying a gun is illegal and it is confiscated on arrest', () => {
    const sim = fresh();
    sim.addItem('hot_laptop');
    expect(sim.crooked).toBe(true);
    const before = sim.s.player.money;
    expect(sim.sellToFence('hot_laptop').ok).toBe(true);
    expect(sim.s.player.money).toBeGreaterThan(before);
    sim.s.player.money = 5000;
    expect(sim.buyIllegal('handgun').ok).toBe(true);
    expect(sim.hasItem('handgun')).toBe(true);
    sim.commitOffence('assault', { witnessed: true, reported: true });
    const r = sim.arrest(false);
    expect(r.offences).toContain('Illegal firearm possession');
    expect(sim.hasItem('handgun')).toBe(false);
  });

  it('an honest player is not "crooked" (the stranger at night beats them up instead)', () => {
    expect(fresh().crooked).toBe(false);
  });

  it('hospital: stay length by severity, ambulance bill (free in Hobart), rest + discharge', () => {
    const sim = fresh();
    const money = sim.s.player.money;
    expect(sim.hospitalise('Beaten up', 'moderate')).toBe(24);
    expect(sim.s.hospital).not.toBeNull();
    expect(sim.s.player.money).toBe(money - 950);
    sim.restInHospital();
    expect(sim.s.time).toBeGreaterThanOrEqual(sim.s.hospital!.until);
    sim.discharge(false);
    expect(sim.s.hospital).toBeNull();
    expect(sim.s.player.health).toBeGreaterThanOrEqual(85);
    const hob = new Sim(createNewState({ name: 'H', appearance: ap, city: 'hobart', seed: 1, spawn: { x: 0, y: 0, face: 0, c: '0_0', b: 0 } }));
    const m2 = hob.s.player.money;
    hob.hospitalise('Crash', 'serious');
    expect(hob.s.player.money).toBe(m2);
  });

  it('streets empty out at night', async () => {
    const { streetLife } = await import('../src/core/law');
    expect(streetLife(12)).toBe(1);
    expect(streetLife(2)).toBeLessThan(0.2);
  });
});
