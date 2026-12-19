import { describe, it, expect } from 'vitest';
import { createNewState, type Appearance } from '../src/core/state';
import { Sim } from '../src/core/sim';
import { People, POP, deedText } from '../src/core/people';
import { Rng } from '../src/core/rng';

const ap: Appearance = { body: 'average', height: 1, skin: '#c08a5e', hairStyle: 'short', hairColor: '#222', top: '#2d6cdf', bottom: '#1f2933', shoes: '#111' };
const fresh = () => new Sim(createNewState({ name: 'P', appearance: ap, city: 'sydney', seed: 9, spawn: { x: 300, y: 200, face: 0, c: '0_0', b: 0 } }));

describe('the city remembers (population + gossip)', () => {
  it('starts out known to the neighbours, neutral', () => {
    const sim = fresh();
    expect(sim.s.reputation.score).toBe(0);
    expect(sim.s.reputation.fame).toBe(2);
    expect(sim.repTier).toBe('Neutral');
  });

  it('a witnessed punch spreads through friends over the next hours and lowers the score', () => {
    const sim = fresh();
    const r = sim.rumour('assault', 5)!;
    expect(r.reach).toBe(5);
    expect(sim.s.reputation.score).toBeLessThan(0);
    sim.advance(24 * 60, 'idle');
    expect(r.reach).toBeGreaterThan(15);
    expect(sim.s.reputation.fame).toBeGreaterThanOrEqual(2);
  });

  it('embarrassing things spread further than they hurt', () => {
    const a = fresh(), b = fresh();
    const emb = a.rumour('crash', 5)!;
    const bad = b.rumour('littering', 5)!;
    a.advance(48 * 60, 'idle');
    b.advance(48 * 60, 'idle');
    expect(emb.reach).toBeGreaterThan(bad.reach);
  });

  it('good deeds win people over; repeated ones climb the tiers', () => {
    const sim = fresh();
    for (let i = 0; i < 12; i++) { sim.rumour(i % 2 ? 'wallet_returned' : 'volunteered', 6, 300 + i * 40, 200); sim.advance(12 * 60, 'idle'); }
    expect(sim.s.reputation.score).toBeGreaterThanOrEqual(5);
    expect(['Do-Gooder', 'Good Person', 'Angel']).toContain(sim.repTier);
  });

  it('rumours get exaggerated as they are retold', () => {
    expect(deedText('assault_postie', 0)).toBe('punched the postie');
    expect(deedText('assault_postie', 2)).toMatch(/whole post office/);
  });

  it('admin force + save/load round trip', () => {
    const sim = fresh();
    sim.setReputation(-60, 40);
    expect(sim.s.reputation.score).toBe(-60);
    expect(Math.abs(sim.s.reputation.fame - 40)).toBeLessThanOrEqual(1);
    expect(sim.repTier).toBe('Evil');
    sim.rumour('theft', 4);
    const saved = JSON.parse(JSON.stringify(sim.people.save()));
    const again = new People(sim.s.seed, 'sydney', saved);
    expect(again.stats()).toEqual(sim.people.stats());
    expect(again.op.length).toBe(POP);
  });

  it('the feed gets posts and passers-by can gossip about you', () => {
    const sim = fresh();
    sim.rumour('assault_postie', 8);
    sim.advance(36 * 60, 'idle');
    expect(sim.s.people!.feed.length).toBeGreaterThan(0);
    let said = 0;
    const rng = new Rng(4);
    for (let i = 0; i < 40; i++) if (sim.people.gossipAbout(300, 200, sim.s.time, rng)) said++;
    expect(said).toBeGreaterThan(0);
  });
});
