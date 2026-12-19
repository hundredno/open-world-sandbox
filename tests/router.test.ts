import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeRoutes, route, polylineLength, snap } from '../src/world/router';

const load = (city: string) => { const b = readFileSync(`public/maps/${city}/routes.bin`); return decodeRoutes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };

describe('street routing', () => {
  const g = load('melbourne');
  const m = JSON.parse(readFileSync('public/maps/melbourne/manifest.json', 'utf8'));

  it('snaps points to the nearest street', () => {
    const s = snap(g, m.spawn.x, m.spawn.y);
    expect(s).not.toBeNull();
    expect(Math.hypot(s!.px - m.spawn.x, s!.py - m.spawn.y)).toBeLessThan(40);
  });

  it('routes from the starting apartment to Flinders Street along streets', () => {
    const fl = m.landmarks.find((l: { id: string }) => l.id === 'flinders-dome');
    const r = route(g, m.spawn.x, m.spawn.y, fl.x, fl.y);
    const straight = Math.hypot(fl.x - m.spawn.x, fl.y - m.spawn.y);
    const len = polylineLength(r);
    expect(r.length).toBeGreaterThan(10); // many points: it follows streets
    expect(len).toBeGreaterThan(straight * 0.98);
    expect(len).toBeLessThan(straight * 2.2); // but not absurdly long
  });

  it('works in every city', () => {
    for (const city of ['sydney', 'perth', 'adelaide', 'hobart', 'canberra']) {
      const gg = load(city);
      const mm = JSON.parse(readFileSync(`public/maps/${city}/manifest.json`, 'utf8'));
      const r = route(gg, mm.spawn.x, mm.spawn.y, 0, 0);
      expect(r.length).toBeGreaterThan(6);
      expect(polylineLength(r)).toBeLessThan(Math.hypot(mm.spawn.x, mm.spawn.y) * 2.5);
    }
  });
});
