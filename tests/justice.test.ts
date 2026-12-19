import { describe, it, expect } from 'vitest';
import { createNewState, type Appearance } from '../src/core/state';
import { Sim } from '../src/core/sim';
import { speedBand, sentenceFor, LEGAL_AID_LIMIT } from '../src/core/justice';
import { DAY } from '../src/core/clock';

const ap: Appearance = { body: 'average', height: 1, skin: '#c08a5e', hairStyle: 'short', hairColor: '#222', top: '#2d6cdf', bottom: '#1f2933', shoes: '#111' };
const fresh = (seed = 5) => new Sim(createNewState({ name: 'J', appearance: ap, city: 'melbourne', seed, spawn: { x: 0, y: 0, face: 0, c: '0_0', b: 0 } }));
const licensed = () => { const s = fresh(); s.s.player.licence = true; s.s.player.licenceStage = 'provisional'; s.s.player.provisionalSince = s.s.time; return s; };

describe('speed cameras and demerit points', () => {
  it('Australian-style bands with a small tolerance', () => {
    expect(speedBand(62, 60)).toBeNull();
    expect(speedBand(66, 60)).toMatchObject({ fine: 240, points: 1 });
    expect(speedBand(75, 60)).toMatchObject({ fine: 400, points: 3 });
    expect(speedBand(85, 60)).toMatchObject({ points: 4 });
    expect(speedBand(110, 60)).toMatchObject({ points: 8, suspend: true });
  });

  it('a camera flash posts an infringement notice with demerits; a P-plater is suspended at 5 points', () => {
    const sim = licensed();
    const r = sim.speedCamera(84, 60, { model: 'Hatchback', stolen: false });
    expect(r).toMatchObject({ points: 4, stolen: false });
    expect(sim.s.law.finesOwed).toBe(640);
    expect(sim.s.mail.some((m) => /speeding/.test(m.subject))).toBe(true);
    expect(sim.licenceValid).toBe(true);
    sim.speedCamera(75, 60, { model: 'Hatchback', stolen: false });
    expect(sim.licenceValid).toBe(false);
    expect(sim.drain().some((e) => e.type === 'suspended')).toBe(true);
  });

  it('cameras send the fine to the real owner of a stolen car', () => {
    const sim = licensed();
    expect(sim.speedCamera(90, 60, { model: 'Ute', stolen: true })?.stolen).toBe(true);
    expect(sim.s.law.finesOwed).toBe(0);
  });

  it('P plates come off after 28 days without a suspension', () => {
    const sim = licensed();
    sim.advance(29 * DAY, 'idle');
    expect(sim.s.player.licenceStage).toBe('full');
  });
});

describe('unpaid fines escalate', () => {
  it('reminder + late fee -> enforcement order (licence suspended) -> warrant; paying withdraws it', () => {
    const sim = licensed();
    sim.s.flags.god = true;
    sim.issueFine('Speed camera', 400, { from: 'x', subject: 'y', body: 'z' });
    sim.advance(29 * DAY, 'idle');
    expect(sim.s.law.notices![0].stage).toBe(1);
    expect(sim.s.law.finesOwed).toBe(430);
    sim.advance(15 * DAY, 'idle');
    expect(sim.s.law.notices![0].stage).toBe(2);
    expect(sim.licenceValid).toBe(false);
    sim.advance(15 * DAY, 'idle');
    expect(sim.s.law.warrant?.reason).toBe('Unpaid fines');
    sim.s.player.money = 10000;
    sim.payFines();
    expect(sim.s.law.warrant).toBeNull();
    expect(sim.licenceValid).toBe(true);
  });

  it('arrested on a warrant while broke: fines become community service hours', () => {
    const sim = fresh();
    sim.issueFine('Court fine', 2000, { from: 'x', subject: 'y', body: 'z' });
    sim.issueWarrant('Unpaid fines');
    sim.s.player.money = 400;
    const r = sim.arrest(false);
    expect(r.warrant).toMatch(/community service/);
    expect(sim.s.player.money).toBe(0);
    expect(sim.s.law.finesOwed).toBe(0);
    expect(sim.s.law.communityHours).toBe(Math.ceil(1600 / 40));
    expect(sim.s.law.warrant).toBeNull();
  });
});

describe('court', () => {
  it('charged and bailed: a hearing in two days; miss it and a warrant is issued', () => {
    const sim = fresh();
    sim.s.flags.god = true;
    sim.commitOffence('break_enter', { witnessed: true, reported: true });
    const r = sim.arrest(false);
    expect(r.court?.custody).toBe(false);
    expect(sim.s.mail.some((m) => m.subject === 'Court attendance notice' && m.collected)).toBe(true);
    sim.advance(3 * DAY, 'idle');
    expect(sim.s.law.court?.missed).toBe(true);
    expect(sim.s.law.warrant?.reason).toMatch(/appear/);
    // picked up on the warrant: heard in custody
    expect(sim.arrest(false).court?.custody).toBe(true);
  });

  it('guilty plea discount, good character, priors; legal aid only for the broke', () => {
    const base = { worst: 3, fines: 2500, priors: 1, guilty: false, goodCharacter: false, skill: 0 };
    expect(sentenceFor({ ...base, guilty: true }).hours).toBeLessThan(sentenceFor(base).hours);
    expect(sentenceFor({ ...base, priors: 0, goodCharacter: true }).bondDays).toBe(180);
    expect(sentenceFor({ ...base, worst: 4, priors: 2 }).jail).toBeGreaterThan(sentenceFor({ ...base, worst: 4, priors: 0 }).jail);
    const sim = fresh();
    sim.commitOffence('break_enter', { witnessed: true, reported: true });
    sim.arrest(false);
    sim.s.player.money = LEGAL_AID_LIMIT + 1;
    expect(sim.courtHearing('legal_aid', 'guilty').ok).toBe(false);
    sim.s.player.money = 100;
    const v = sim.courtHearing('legal_aid', 'guilty');
    expect(v.convicted).toBe(true);
    expect(v.sentence!.hours + v.sentence!.bondDays + v.sentence!.fine).toBeGreaterThan(0);
    expect(sim.s.law.court).toBeNull();
    expect(sim.s.law.convictions).toBe(1);
  });

  it('community service is worked off hour by hour', () => {
    const sim = fresh();
    sim.s.law.communityHours = 2;
    expect(sim.communityService(60)).toBe(false);
    expect(sim.communityService(60)).toBe(true);
    expect(sim.s.law.communityHours).toBe(0);
  });
});
