import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { decodeChunk, decodeFar, decodeSkyline, type Manifest } from '../src/world/mapdata/format';

const buf = (p: string) => { const b = readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
const cities = ['melbourne', 'sydney', 'perth', 'adelaide', 'hobart', 'canberra'];

describe('baked map data', () => {
  for (const city of cities) {
    it(`${city}: manifest, chunks, far terrain and skyline decode`, () => {
      const m = JSON.parse(readFileSync(`public/maps/${city}/manifest.json`, 'utf8')) as Manifest;
      expect(m.id).toBe(city);
      expect(m.chunks).toBe(576);
      expect(readdirSync(`public/maps/${city}/c`).length).toBe(576);
      // spawn chunk decodes and contains the spawn building
      const c = decodeChunk(buf(`public/maps/${city}/c/${m.spawn.c}.bin`), m.chunkSize);
      expect(c.buildings.length).toBeGreaterThan(m.spawn.b);
      expect(c.heights.every((h) => Number.isFinite(h))).toBe(true);
      const far = decodeFar(buf(`public/maps/${city}/far.bin`));
      expect(far.n).toBe(129);
      expect(decodeSkyline(buf(`public/maps/${city}/skyline.bin`)).length).toBeGreaterThan(50);
      // the city has the kinds of places the game needs
      const kinds = new Set(m.pois.map((p) => p.k));
      for (const k of ['supermarket', 'cafe', 'fast_food']) expect(kinds.has(k)).toBe(true);
      expect(m.streets.length).toBeGreaterThan(200);
    });
  }

  it('the CBD chunk of Melbourne is dense with real buildings and named streets', () => {
    const m = JSON.parse(readFileSync('public/maps/melbourne/manifest.json', 'utf8')) as Manifest;
    const c = decodeChunk(buf('public/maps/melbourne/c/0_0.bin'), m.chunkSize);
    expect(c.buildings.length).toBeGreaterThan(40);
    const names = new Set(c.roads.filter((r) => r.name !== 0xffff).map((r) => m.streets[r.name]));
    expect([...names].some((n) => /Street|Lane|Place/.test(n))).toBe(true);
  });
});
