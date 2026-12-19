#!/usr/bin/env node
// Map bake: OpenStreetMap + Copernicus GLO-30 elevation -> compact binary chunks per city.
//
//   npm run bake                # all cities
//   npm run bake -- melbourne   # one city
//
// Output (committed): public/maps/<city>/{manifest.json, far.bin, skyline.bin, c/<cx>_<cy>.bin}
// Format is documented in src/world/mapdata/format.ts (runtime decoder).
// Map data © OpenStreetMap contributors (ODbL). Elevation: Copernicus GLO-30 (© DLR e.V. / Airbus, provided under COPERNICUS by the EU and ESA).
import { mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import {
  makeProj, polygonArea, centroid, pointInPolygon, simplify, simplifyRing, dedupe,
  splitPolylineByChunk, clipPolygonRect, assembleRings, orientedBox,
} from './geom.mjs';
import { overpass, loadDem } from './sources.mjs';
import { download, extractLayers, extractCoast } from './pbf.mjs';
import { existsSync } from 'node:fs';

const geo = JSON.parse(readFileSync(new URL('../../src/world/cities/geo.json', import.meta.url), 'utf8'));
const CS = geo.chunkSize; // 256 m
const H = geo.halfSize; // 3072 m
const NCH = (2 * H) / CS; // chunks per axis
const CMIN = -H / CS; // min chunk index
const FAR_HALF = geo.farSize / 2;
const FAR_N = 129;
const MAGIC = 0x3153574f; // 'OWS1'

// ---------- classification ----------
const ROAD_CLASS = {
  motorway: 0, motorway_link: 0, trunk: 1, trunk_link: 1, primary: 2, primary_link: 2,
  secondary: 3, secondary_link: 3, tertiary: 4, tertiary_link: 4, residential: 5, unclassified: 5,
  living_street: 5, road: 5, service: 6, pedestrian: 7, footway: 8, path: 8, steps: 8, cycleway: 8,
  bridleway: 8, track: 9,
};
const DEFAULT_LANES = [4, 4, 4, 2, 2, 2, 1, 2, 1, 1];
const DEFAULT_SPEED = [100, 80, 60, 60, 50, 50, 20, 10, 10, 30];
const RAIL_CLASS = { rail: 0, narrow_gauge: 0, subway: 1, light_rail: 2, tram: 3, monorail: 4 };

// building kinds (keep in sync with src/world/mapdata/format.ts)
const BK = { generic: 0, house: 1, terrace: 2, apartments: 3, office: 4, retail: 5, industrial: 6, civic: 7, religious: 8, transport: 9, shed: 10, stadium: 11, hotel: 12 };
function buildingKind(t) {
  const b = t.building;
  if (['house', 'detached', 'semidetached_house', 'bungalow', 'cabin', 'farm', 'hut', 'static_caravan'].includes(b)) return BK.house;
  if (b === 'terrace') return BK.terrace;
  if (['apartments', 'residential', 'dormitory', 'flats'].includes(b)) return BK.apartments;
  if (['commercial', 'office'].includes(b)) return BK.office;
  if (['retail', 'supermarket', 'kiosk', 'shop'].includes(b)) return BK.retail;
  if (['industrial', 'warehouse', 'factory', 'manufacture', 'storage_tank', 'service'].includes(b)) return BK.industrial;
  if (['public', 'government', 'civic', 'hospital', 'school', 'university', 'college', 'kindergarten', 'library', 'museum', 'fire_station', 'police', 'courthouse'].includes(b)) return BK.civic;
  if (['church', 'cathedral', 'chapel', 'mosque', 'temple', 'synagogue', 'shrine', 'religious'].includes(b)) return BK.religious;
  if (['train_station', 'transportation', 'station'].includes(b)) return BK.transport;
  if (['shed', 'garage', 'garages', 'carport', 'roof', 'hut', 'toilets', 'greenhouse', 'container'].includes(b)) return BK.shed;
  if (['stadium', 'grandstand', 'sports_hall', 'sports_centre', 'pavilion'].includes(b)) return BK.stadium;
  if (b === 'hotel') return BK.hotel;
  return BK.generic;
}

// area classes (keep in sync with format.ts)
function areaClass(t) {
  const l = t.leisure, u = t.landuse, n = t.natural, a = t.amenity;
  if (['park', 'garden', 'recreation_ground', 'common', 'dog_park', 'playground'].includes(l) || ['recreation_ground', 'village_green'].includes(u)) return 0;
  if (['grass', 'meadow'].includes(u) || n === 'grassland') return 1;
  if (u === 'forest' || ['wood', 'scrub', 'heath'].includes(n) || l === 'nature_reserve') return 2;
  if (['pitch', 'track', 'stadium'].includes(l)) return 3;
  if (l === 'golf_course') return 4;
  if (u === 'cemetery') return 5;
  if (['beach', 'sand'].includes(n)) return 6;
  if (a === 'parking') return 7;
  if (['industrial', 'railway', 'brownfield', 'construction'].includes(u)) return 8;
  if (['commercial', 'retail'].includes(u)) return 9;
  if (u === 'residential') return 10;
  if (['education'].includes(u) || ['university', 'college', 'school', 'hospital'].includes(a)) return 11;
  if (['farmland', 'orchard', 'vineyard', 'allotments'].includes(u)) return 12;
  if (n === 'wetland') return 13;
  if (n === 'bare_rock') return 15;
  return -1;
}

function num(v) {
  if (v == null) return null;
  const m = String(v).match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  let x = parseFloat(m[0]);
  if (/ft|'/.test(String(v))) x *= 0.3048;
  return Number.isFinite(x) ? x : null;
}

function speedOf(t, cls) {
  const v = t.maxspeed;
  if (v) {
    const x = num(v);
    if (x) return Math.round(/mph/.test(v) ? x * 1.609 : x);
  }
  return DEFAULT_SPEED[cls];
}

function hash32(n) {
  let x = (Number(n) ^ 0x9e3779b9) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

// ---------- binary writer ----------
class Writer {
  constructor() { this.buf = new ArrayBuffer(1 << 16); this.dv = new DataView(this.buf); this.o = 0; }
  ensure(n) {
    if (this.o + n <= this.buf.byteLength) return;
    let len = this.buf.byteLength * 2;
    while (len < this.o + n) len *= 2;
    const nb = new ArrayBuffer(len);
    new Uint8Array(nb).set(new Uint8Array(this.buf, 0, this.o));
    this.buf = nb; this.dv = new DataView(nb);
  }
  u8(v) { this.ensure(1); this.dv.setUint8(this.o, v); this.o += 1; }
  i8(v) { this.ensure(1); this.dv.setInt8(this.o, v); this.o += 1; }
  u16(v) { this.ensure(2); this.dv.setUint16(this.o, v, true); this.o += 2; }
  i16(v) { this.ensure(2); this.dv.setInt16(this.o, Math.max(-32768, Math.min(32767, Math.round(v))), true); this.o += 2; }
  u32(v) { this.ensure(4); this.dv.setUint32(this.o, v, true); this.o += 4; }
  bytes(u8) { this.ensure(u8.length); new Uint8Array(this.buf, this.o, u8.length).set(u8); this.o += u8.length; }
  out() { return Buffer.from(this.buf, 0, this.o); }
}

// ---------- raster helpers ----------
function fillPolygon(grid, n, x0, cell, ring, value = 1) {
  // cells: index i covers [x0 + i*cell, x0 + (i+1)*cell); sample at cell centre
  let minY = Infinity, maxY = -Infinity;
  for (const p of ring) { if (p[1] < minY) minY = p[1]; if (p[1] > maxY) maxY = p[1]; }
  const j0 = Math.max(0, Math.floor((minY - x0) / cell)), j1 = Math.min(n - 1, Math.ceil((maxY - x0) / cell));
  const xs = [];
  for (let j = j0; j <= j1; j++) {
    const y = x0 + (j + 0.5) * cell;
    xs.length = 0;
    for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
      const a = ring[k], b = ring[i];
      if ((a[1] > y) !== (b[1] > y)) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const i0 = Math.max(0, Math.ceil((xs[k] - x0) / cell - 0.5));
      const i1 = Math.min(n - 1, Math.floor((xs[k + 1] - x0) / cell - 0.5));
      for (let i = i0; i <= i1; i++) {
        if (value === -1) grid[j * n + i] ^= 1; // even-odd for multipolygons
        else grid[j * n + i] = value;
      }
    }
  }
}

function drawLine(grid, n, x0, cell, a, b, value) {
  let i0 = Math.floor((a[0] - x0) / cell), j0 = Math.floor((a[1] - x0) / cell);
  const i1 = Math.floor((b[0] - x0) / cell), j1 = Math.floor((b[1] - x0) / cell);
  const di = Math.abs(i1 - i0), dj = Math.abs(j1 - j0);
  const si = i0 < i1 ? 1 : -1, sj = j0 < j1 ? 1 : -1;
  let err = di - dj;
  for (let guard = 0; guard < 100000; guard++) {
    if (i0 >= 0 && j0 >= 0 && i0 < n && j0 < n) grid[j0 * n + i0] = value;
    if (i0 === i1 && j0 === j1) break;
    const e2 = 2 * err;
    // 4-connected stepping so a 4-connected flood fill cannot leak diagonally
    if (e2 > -dj && (e2 >= di || Math.abs(e2 + dj) < Math.abs(e2 - di))) { err -= dj; i0 += si; }
    else { err += di; j0 += sj; }
  }
}

function floodFill(mask, barrier, n, seeds) {
  const stack = [];
  for (const s of seeds) if (!barrier[s] && !mask[s]) { mask[s] = 1; stack.push(s); }
  while (stack.length) {
    const c = stack.pop();
    const i = c % n, j = (c / n) | 0;
    const nb = [i > 0 ? c - 1 : -1, i < n - 1 ? c + 1 : -1, j > 0 ? c - n : -1, j < n - 1 ? c + n : -1];
    for (const q of nb) if (q >= 0 && !mask[q] && !barrier[q]) { mask[q] = 1; stack.push(q); }
  }
}

function blur(src, n, radius) {
  const sigma = radius / 2;
  const k = [];
  let sum = 0;
  for (let i = -radius; i <= radius; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let d = -radius; d <= radius; d++) acc += src[j * n + Math.min(n - 1, Math.max(0, i + d))] * k[d + radius];
    tmp[j * n + i] = acc;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let acc = 0;
    for (let d = -radius; d <= radius; d++) acc += tmp[Math.min(n - 1, Math.max(0, j + d)) * n + i] * k[d + radius];
    out[j * n + i] = acc;
  }
  return out;
}

// ---------- bake ----------
async function bakeCity(city) {
  const t0 = Date.now();
  console.log(`\n== ${city.name}`);
  const proj = makeProj(city.center[0], city.center[1]);
  const M = 150; // fetch margin (m)
  const [s, w] = proj.toLL(-H - M, -H - M);
  const [n, e] = proj.toLL(H + M, H + M);
  const bbox = [s, w, n, e].map((v) => +v.toFixed(6));

  const layers = {};
  const LAYER_NAMES = ['buildings', 'roads', 'rail', 'water', 'green', 'trees', 'pois'];
  if (city.pbf && LAYER_NAMES.some((l) => !existsSync(`.cache/mapdata/${city.id}/${l}.json`))) {
    // Prefer a regional extract over hammering the public Overpass servers.
    const pbfPath = `.cache/mapdata/pbf/${city.pbf.split('/').pop()}`;
    await download(city.pbf, pbfPath);
    extractLayers(pbfPath, city.id, bbox);
  }
  for (const layer of LAYER_NAMES) {
    layers[layer] = await overpass(city.id, layer, bbox);
  }
  if (!layers.water.elements.some((el) => el.tags?.natural === 'coastline') && city.coastPbf !== false) {
    if (city.coastPbf && !existsSync(`.cache/mapdata/${city.id}/coast.json`)) {
      const coastPath = `.cache/mapdata/pbf/${city.coastPbf.split('/').pop()}`;
      await download(city.coastPbf, coastPath);
      extractCoast(coastPath, city.id, bbox);
    }
    const coast = await overpass(city.id, 'coast', bbox);
    layers.water.elements.push(...coast.elements);
  }
  const P = (g) => g.filter(Boolean).map((p) => proj.toXY(p.lat, p.lon));

  // ---- buildings ----
  let buildings = [];
  for (const el of layers.buildings.elements) {
    const t = el.tags || {};
    if (t.building === 'no' || t['building:part']) continue;
    let rings = [];
    if (el.type === 'way' && el.geometry) rings = [P(el.geometry)];
    else if (el.type === 'relation') rings = assembleRings((el.members || []).filter((m) => m.role !== 'inner' && m.geometry).map((m) => P(m.geometry)));
    for (let ring of rings) {
      ring = dedupe(ring);
      if (ring.length < 3) continue;
      let area = polygonArea(ring);
      if (area < 0) { ring.reverse(); area = -area; }
      if (area < 6) continue;
      ring = simplifyRing(ring, 0.25);
      if (ring.length < 3) continue;
      const c = centroid(ring);
      if (Math.abs(c[0]) >= H || Math.abs(c[1]) >= H) continue;
      const kind = buildingKind(t);
      const levels = num(t['building:levels']);
      let h = num(t.height);
      const minH = num(t.min_height) ?? (num(t['building:min_level']) != null ? num(t['building:min_level']) * 3.2 : 0);
      const seed = hash32(el.id);
      buildings.push({ id: el.id, ring, area, c, kind, levels, h, minH: minH || 0, roofShape: t['roof:shape'], seed, tint: 0 });
    }
  }

  // ---- green / landuse ----
  const areas = [];
  for (const el of layers.green.elements) {
    const t = el.tags || {};
    const cls = areaClass(t);
    if (cls < 0) continue;
    let rings = [];
    if (el.type === 'way' && el.geometry) rings = [P(el.geometry)];
    else if (el.type === 'relation') rings = assembleRings((el.members || []).filter((m) => m.role !== 'inner' && m.geometry).map((m) => P(m.geometry)));
    for (let ring of rings) {
      ring = dedupe(ring);
      if (ring.length < 3) continue;
      if (polygonArea(ring) < 0) ring.reverse();
      ring = simplifyRing(ring, 0.8);
      if (ring.length >= 3) areas.push({ cls, ring, area: Math.abs(polygonArea(ring)) });
    }
  }
  const residential = areas.filter((a) => a.cls === 10);
  const commercial = areas.filter((a) => a.cls === 9);
  const inAny = (list, x, y) => list.some((a) => pointInPolygon(x, y, a.ring));

  // building heights
  for (const b of buildings) {
    if (b.h == null) {
      if (b.levels != null) b.h = b.levels * 3.2 + (b.kind === BK.house ? 1.5 : 0.8);
      else {
        const dist = Math.hypot(b.c[0], b.c[1]);
        const r = (b.seed % 1000) / 1000;
        const base = {
          [BK.house]: 5.5, [BK.terrace]: 7, [BK.apartments]: 11, [BK.office]: 14, [BK.retail]: 7,
          [BK.industrial]: 8, [BK.civic]: 12, [BK.religious]: 14, [BK.transport]: 10, [BK.shed]: 3,
          [BK.stadium]: 18, [BK.hotel]: 25, [BK.generic]: 8,
        }[b.kind];
        let hh = base * (0.85 + 0.3 * r);
        if (b.kind === BK.generic || b.kind === BK.office) {
          if (dist < 900 && b.area > 250) hh = 18 + r * 30; // CBD default
          else if (b.area < 200) hh = 6 + r * 3;
        }
        b.h = hh;
      }
    }
    b.h = Math.min(Math.max(b.h, 2.5), 600);
    if (b.minH >= b.h) b.minH = 0;
    b.levelsOut = Math.min(255, Math.round(b.levels ?? Math.max(1, b.h / 3.2)));
    b.roof = b.roofShape === 'gabled' ? 2 : b.roofShape === 'hipped' ? 1 : b.roofShape === 'dome' ? 3
      : (b.kind === BK.house && b.area < 450 ? 1 : b.kind === BK.terrace ? 2 : 0);
  }

  // ---- landmarks: placement, replacement and tints ----
  const tints = [];
  const landmarks = [];
  for (const lm of city.landmarks) {
    const [x, y] = proj.toXY(lm.at[0], lm.at[1]);
    const out = { id: lm.id, kind: lm.kind, x: +x.toFixed(1), y: +y.toFixed(1), params: lm.params || {} };
    if (lm.alignToBuilding) {
      let best = null, bd = 80;
      for (const b of buildings) {
        const d = pointInPolygon(x, y, b.ring) ? 0 : Math.hypot(b.c[0] - x, b.c[1] - y);
        if (d < bd || (d === 0 && best && b.area > best.area)) { bd = d; best = b; }
      }
      if (best) {
        const ob = orientedBox(best.ring);
        Object.assign(out, { x: +ob.cx.toFixed(1), y: +ob.cy.toFixed(1), angle: +ob.angle.toFixed(4), w: +ob.w.toFixed(1), l: +ob.l.toFixed(1) });
      }
    }
    if (lm.alignToWay) {
      let best = null;
      for (const el of layers.roads.elements) {
        const t = el.tags || {};
        if (t.name !== lm.alignToWay || !el.geometry) continue;
        const pts = P(el.geometry);
        const a = pts[0], b = pts[pts.length - 1];
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (!best || len > best.len) best = { len, a, b };
      }
      if (best) out.angle = +Math.atan2(best.b[1] - best.a[1], best.b[0] - best.a[0]).toFixed(4);
    }
    if (lm.replace) {
      const before = buildings.length;
      buildings = buildings.filter((b) => Math.hypot(b.c[0] - out.x, b.c[1] - out.y) > lm.replace);
      out.replaced = before - buildings.length;
    }
    if (lm.tint) {
      tints.push(lm.tint.color);
      const ti = tints.length; // 1-based
      for (const b of buildings) if (Math.hypot(b.c[0] - x, b.c[1] - y) < lm.tint.radius) b.tint = ti;
    }
    if (lm.kind !== 'tint') landmarks.push(out);
  }

  // ---- roads / rail ----
  const streetNames = [];
  const streetIndex = new Map();
  const nameIdx = (nm) => {
    if (!nm) return 0xffff;
    if (!streetIndex.has(nm)) { streetIndex.set(nm, streetNames.length); streetNames.push(nm); }
    return streetIndex.get(nm);
  };
  const roads = [];
  for (const el of layers.roads.elements) {
    const t = el.tags || {};
    const cls = ROAD_CLASS[t.highway];
    if (cls == null || !el.geometry || t.area === 'yes') continue;
    const pts = dedupe(simplify(P(el.geometry), 0.6), 0.05);
    if (pts.length < 2) continue;
    const lanes = Math.max(1, Math.min(12, Math.round(num(t.lanes) ?? DEFAULT_LANES[cls])));
    roads.push({
      cls, lanes, speed: Math.min(130, speedOf(t, cls)), name: nameIdx(t.name),
      oneway: t.oneway === 'yes' || t.junction === 'roundabout' || cls === 0,
      bridge: !!t.bridge && t.bridge !== 'no', tunnel: !!t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage',
      layer: Math.max(-5, Math.min(5, Math.round(num(t.layer) ?? (t.bridge && t.bridge !== 'no' ? 1 : 0)))),
      pts, osmName: t.name,
    });
  }
  const rails = [];
  for (const el of layers.rail.elements) {
    const t = el.tags || {};
    const cls = RAIL_CLASS[t.railway];
    if (cls == null || !el.geometry) continue;
    if (t.service === 'yard' || t.service === 'siding') continue;
    const pts = dedupe(simplify(P(el.geometry), 0.6), 0.05);
    if (pts.length < 2) continue;
    rails.push({ cls, bridge: !!t.bridge && t.bridge !== 'no', tunnel: (!!t.tunnel && t.tunnel !== 'no') || cls === 1, layer: Math.round(num(t.layer) ?? 0), pts });
  }

  // ---- trees ----
  const trees = layers.trees.elements.filter((el) => el.lat != null).map((el) => proj.toXY(el.lat, el.lon)).filter((p) => Math.abs(p[0]) < H && Math.abs(p[1]) < H);

  // ---- elevation ----
  const [fs, fw] = proj.toLL(-FAR_HALF - 500, -FAR_HALF - 500);
  const [fn, fe] = proj.toLL(FAR_HALF + 500, FAR_HALF + 500);
  const dem = await loadDem(city.id, fs, fw, fn, fe);
  const demXY = (x, y) => { const [la, lo] = proj.toLL(x, y); return dem(la, lo); };

  // 8 m vertex grid
  const N8 = (2 * H) / 8 + 1;
  const raw8 = new Float32Array(N8 * N8);
  for (let j = 0; j < N8; j++) for (let i = 0; i < N8; i++) raw8[j * N8 + i] = demXY(-H + 8 * i, -H + 8 * j);
  // building mask on a 16 m grid
  const N16 = (2 * H) / 16 + 1;
  const bm16 = new Uint8Array(N16 * N16);
  for (const b of buildings) fillPolygon(bm16, N16, -H - 8, 16, b.ring, 1);
  // robust ground estimate: low percentile of non-building samples
  const dtm16 = new Float32Array(N16 * N16);
  const vals = [];
  for (let j = 0; j < N16; j++) for (let i = 0; i < N16; i++) {
    let r = 3;
    for (; r <= 9; r += 3) {
      vals.length = 0;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (di * di + dj * dj > r * r) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= N16 || jj >= N16) continue;
        if (bm16[jj * N16 + ii]) continue;
        vals.push(raw8[(jj * 2) * N8 + ii * 2]);
      }
      if (vals.length >= 6) break;
    }
    if (vals.length < 6) { vals.length = 0; vals.push(raw8[(j * 2) * N8 + i * 2]); }
    vals.sort((a, b) => a - b);
    dtm16[j * N16 + i] = vals[Math.floor(vals.length * 0.3)];
  }
  const dtm16b = blur(dtm16, N16, 2);
  const dtm8 = new Float32Array(N8 * N8);
  for (let j = 0; j < N8; j++) for (let i = 0; i < N8; i++) {
    const fx = i / 2, fy = j / 2;
    const ix = Math.min(N16 - 2, Math.floor(fx)), iy = Math.min(N16 - 2, Math.floor(fy));
    const tx = fx - ix, ty = fy - iy;
    const a = dtm16b[iy * N16 + ix], b = dtm16b[iy * N16 + ix + 1], c = dtm16b[(iy + 1) * N16 + ix], d = dtm16b[(iy + 1) * N16 + ix + 1];
    dtm8[j * N8 + i] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  }

  // ---- water: 4 m cells ----
  const N4 = (2 * H) / 4;
  const water = new Uint8Array(N4 * N4);
  // inland water polygons (even-odd per feature so islands stay dry)
  const coast = [];
  for (const el of layers.water.elements) {
    const t = el.tags || {};
    if (t.natural === 'coastline') { if (el.geometry) coast.push(P(el.geometry)); continue; }
    let rings = [];
    if (el.type === 'way' && el.geometry) {
      const pts = P(el.geometry);
      if (pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.5) rings = [pts.slice(0, -1)];
    } else if (el.type === 'relation') {
      rings = assembleRings((el.members || []).filter((m) => m.geometry).map((m) => P(m.geometry)));
    }
    if (!rings.length) continue;
    const tmp = new Uint8Array(N4 * N4);
    for (const r of rings) fillPolygon(tmp, N4, -H, 4, r, -1);
    for (let k = 0; k < tmp.length; k++) if (tmp[k]) water[k] = 1;
  }
  // sea from coastline: land on the left of the way direction, water on the right
  let hasSea = false;
  if (coast.length) {
    const barrier = new Uint8Array(N4 * N4);
    const seeds = [];
    for (const line of coast) {
      for (let k = 0; k + 1 < line.length; k++) {
        const a = line[k], b = line[k + 1];
        drawLine(barrier, N4, -H, 4, a, b, 1);
      }
    }
    for (const line of coast) {
      for (let k = 0; k + 1 < line.length; k++) {
        const a = line[k], b = line[k + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < 4) continue;
        const nx = dy / len, ny = -dx / len; // right-hand normal
        for (const f of [0.25, 0.5, 0.75]) {
          const px = a[0] + dx * f + nx * 6, py = a[1] + dy * f + ny * 6;
          const i = Math.floor((px + H) / 4), j = Math.floor((py + H) / 4);
          if (i >= 0 && j >= 0 && i < N4 && j < N4) seeds.push(j * N4 + i);
        }
      }
    }
    const sea = new Uint8Array(N4 * N4);
    floodFill(sea, barrier, N4, seeds);
    let seaCells = 0;
    for (let k = 0; k < sea.length; k++) {
      if (sea[k] || (barrier[k] && hasSeaNeighbour(sea, N4, k))) { water[k] = 1; sea[k] = 1; seaCells++; }
    }
    hasSea = seaCells > 0;
    console.log(`  sea: ${(100 * seaCells / sea.length).toFixed(1)}% of core`);
    layers._sea = sea;
  }
  function hasSeaNeighbour(sea, nn, k) {
    const i = k % nn, j = (k / nn) | 0;
    return (i > 0 && sea[k - 1]) || (i < nn - 1 && sea[k + 1]) || (j > 0 && sea[k - nn]) || (j < nn - 1 && sea[k + nn]);
  }
  // components + levels
  const comp = new Int32Array(N4 * N4).fill(-1);
  const levels = [];
  for (let k = 0; k < water.length; k++) {
    if (!water[k] || comp[k] >= 0) continue;
    const id = levels.length;
    const stack = [k];
    comp[k] = id;
    const samples = [];
    let isSea = false, count = 0;
    while (stack.length) {
      const c = stack.pop();
      count++;
      if (layers._sea && layers._sea[c]) isSea = true;
      if (count % 7 === 0 && samples.length < 4000) {
        const i = c % N4, j = (c / N4) | 0;
        samples.push(demXY(-H + 4 * i + 2, -H + 4 * j + 2));
      }
      const i = c % N4, j = (c / N4) | 0;
      for (const q of [i > 0 ? c - 1 : -1, i < N4 - 1 ? c + 1 : -1, j > 0 ? c - N4 : -1, j < N4 - 1 ? c + N4 : -1]) {
        if (q >= 0 && water[q] && comp[q] < 0) { comp[q] = id; stack.push(q); }
      }
    }
    if (!samples.length) { const i = k % N4, j = (k / N4) | 0; samples.push(demXY(-H + 4 * i + 2, -H + 4 * j + 2)); }
    samples.sort((a, b) => a - b);
    let lv = isSea ? 0 : samples[Math.floor(samples.length * 0.5)];
    if (!isSea && lv < 0.6 && hasSea) lv = 0; // tidal rivers sit at sea level
    levels.push(Math.round(lv * 10) / 10);
  }
  // big sea-level water bodies (harbours mapped as water polygons, tidal rivers) count as sea
  if (!hasSea) {
    let low = 0;
    for (let k = 0; k < water.length; k++) if (water[k] && levels[comp[k]] <= 0.5) low++;
    if (low / water.length > 0.03) {
      hasSea = true;
      for (let i = 0; i < levels.length; i++) if (levels[i] <= 0.5) levels[i] = 0;
      console.log(`  sea-level water: ${(100 * low / water.length).toFixed(1)}% of core`);
    }
  }
  console.log(`  water bodies: ${levels.length} (levels ${[...new Set(levels)].slice(0, 8).join(', ')}${levels.length > 8 ? '…' : ''})`);

  // final terrain heights on the 8 m grid
  const hgt = new Float32Array(N8 * N8);
  const cellAt = (i, j) => (i < 0 || j < 0 || i >= N4 || j >= N4 ? -1 : j * N4 + i);
  for (let j = 0; j < N8; j++) for (let i = 0; i < N8; i++) {
    let h = dtm8[j * N8 + i];
    // the four 4 m cells touching this vertex
    const ci = 2 * i, cj = 2 * j;
    let wcount = 0, lvMin = Infinity, near = -Infinity;
    for (const [di, dj] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) {
      const c = cellAt(ci + di, cj + dj);
      if (c >= 0 && water[c]) { wcount++; lvMin = Math.min(lvMin, levels[comp[c]]); }
    }
    if (wcount === 4) h = lvMin - 1.5;
    else if (wcount > 0) h = lvMin - 0.4;
    else {
      for (let dj = -3; dj <= 2; dj++) for (let di = -3; di <= 2; di++) {
        const c = cellAt(ci + di, cj + dj);
        if (c >= 0 && water[c]) near = Math.max(near, levels[comp[c]]);
      }
      if (near > -Infinity) h = Math.max(h, near + 0.5);
      if (hasSea) h = Math.max(h, 0.4);
    }
    hgt[j * N8 + i] = h;
  }
  const sampleH = (x, y) => {
    const fx = Math.max(0, Math.min(N8 - 1.001, (x + H) / 8)), fy = Math.max(0, Math.min(N8 - 1.001, (y + H) / 8));
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const a = hgt[iy * N8 + ix], b = hgt[iy * N8 + ix + 1], c = hgt[(iy + 1) * N8 + ix], d = hgt[(iy + 1) * N8 + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };
  const waterLevelAt = (x, y) => {
    const c = cellAt(Math.floor((x + H) / 4), Math.floor((y + H) / 4));
    return c >= 0 && water[c] ? levels[comp[c]] : null;
  };

  // ---- bridge deck heights ----
  const deckOverride = new Map();
  for (const lm of landmarks) {
    if (lm.kind === 'archBridge' && city.landmarks.find((l) => l.id === lm.id)?.alignToWay) {
      deckOverride.set(city.landmarks.find((l) => l.id === lm.id).alignToWay, { x: lm.x, y: lm.y, deck: lm.params.deck ?? 49, half: (lm.params.span ?? 500) / 2 + 120 });
    }
  }
  function bridgeHeights(pts, layer, osmName) {
    // densify every 10 m
    const dense = [];
    for (let k = 0; k + 1 < pts.length; k++) {
      const a = pts[k], b = pts[k + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const steps = Math.max(1, Math.ceil(len / 10));
      for (let q = 0; q < steps; q++) dense.push([a[0] + ((b[0] - a[0]) * q) / steps, a[1] + ((b[1] - a[1]) * q) / steps]);
    }
    dense.push(pts[pts.length - 1]);
    const cum = [0];
    for (let k = 1; k < dense.length; k++) cum.push(cum[k - 1] + Math.hypot(dense[k][0] - dense[k - 1][0], dense[k][1] - dense[k - 1][1]));
    const total = cum[cum.length - 1] || 1;
    const hA = sampleH(...dense[0]), hB = sampleH(...dense[dense.length - 1]);
    const ov = osmName ? deckOverride.get(osmName) : null;
    const z = dense.map((p, k) => {
      const t = cum[k] / total;
      const base = hA + (hB - hA) * t;
      const ramp = Math.min(1, Math.min(cum[k], total - cum[k]) / 40);
      const wl = waterLevelAt(p[0], p[1]);
      let need = sampleH(p[0], p[1]) + 0.4;
      if (wl != null) need = Math.max(need, wl + Math.max(3, Math.min(25, total * 0.04)));
      else need = Math.max(need, sampleH(p[0], p[1]) + Math.min(5.5 * Math.max(1, layer), total * 0.15) * ramp);
      let h = Math.max(base, base + (need - base) * Math.min(1, ramp * 1.5));
      h = Math.max(h, need * ramp + base * (1 - ramp));
      if (ov) {
        const d = Math.hypot(p[0] - ov.x, p[1] - ov.y);
        if (d < ov.half) h = Math.max(h, ov.deck - Math.max(0, d - (ov.half - 160)) * 0.2);
      }
      return h;
    });
    // smooth
    const sm = z.map((_, k) => {
      let acc = 0, cnt = 0;
      for (let q = Math.max(0, k - 3); q <= Math.min(z.length - 1, k + 3); q++) { acc += z[q]; cnt++; }
      return acc / cnt;
    });
    sm[0] = z[0]; sm[sm.length - 1] = z[z.length - 1];
    return dense.map((p, k) => [p[0], p[1], sm[k]]);
  }

  // ---- chunking ----
  const chunks = new Map();
  const chunkOf = (key) => {
    let c = chunks.get(key);
    if (!c) chunks.set(key, (c = { buildings: [], roads: [], rails: [], areas: [], trees: [] }));
    return c;
  };
  const chunkKey = (x, y) => `${Math.floor(x / CS)}_${Math.floor(y / CS)}`;
  for (const b of buildings) chunkOf(chunkKey(b.c[0], b.c[1])).buildings.push(b);

  function splitWithZ(pts3) {
    // like splitPolylineByChunk but carries z by interpolation
    const out = new Map();
    const flat = pts3.map((p) => [p[0], p[1]]);
    const pieces = splitPolylineByChunk(flat, CS);
    // build lookup: z at arbitrary point = interpolate on nearest original segment
    const zAt = (x, y) => {
      let best = Infinity, z = pts3[0][2];
      for (let k = 0; k + 1 < pts3.length; k++) {
        const a = pts3[k], b = pts3[k + 1];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const l2 = dx * dx + dy * dy || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
        const d = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
        if (d < best) { best = d; z = a[2] + (b[2] - a[2]) * t; }
      }
      return z;
    };
    for (const [key, lines] of pieces) out.set(key, lines.map((ln) => ln.map((p) => [p[0], p[1], zAt(p[0], p[1])])));
    return out;
  }

  for (const r of roads) {
    const pts = r.bridge ? bridgeHeights(r.pts, r.layer, r.osmName) : r.pts;
    const pieces = r.bridge ? splitWithZ(pts) : splitPolylineByChunk(pts, CS);
    for (const [key, lines] of pieces) for (const ln of lines) chunkOf(key).roads.push({ ...r, pts: ln });
  }
  for (const r of rails) {
    const pts = r.bridge ? bridgeHeights(r.pts, r.layer, null) : r.pts;
    const pieces = r.bridge ? splitWithZ(pts) : splitPolylineByChunk(pts, CS);
    for (const [key, lines] of pieces) for (const ln of lines) chunkOf(key).rails.push({ ...r, pts: ln });
  }
  for (const a of areas) {
    if (a.cls === 10) continue; // residential: classification only
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of a.ring) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); }
    for (let cx = Math.max(CMIN, Math.floor(minX / CS)); cx <= Math.min(CMIN + NCH - 1, Math.floor(maxX / CS)); cx++) {
      for (let cy = Math.max(CMIN, Math.floor(minY / CS)); cy <= Math.min(CMIN + NCH - 1, Math.floor(maxY / CS)); cy++) {
        const clipped = clipPolygonRect(a.ring, cx * CS, cy * CS, (cx + 1) * CS, (cy + 1) * CS);
        if (clipped.length >= 3 && Math.abs(polygonArea(clipped)) > 4) chunkOf(`${cx}_${cy}`).areas.push({ cls: a.cls, ring: dedupe(clipped) });
      }
    }
  }
  for (const p of trees) chunkOf(chunkKey(p[0], p[1])).trees.push(p);

  // ---- encode chunks ----
  const outDir = `public/maps/${city.id}`;
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(`${outDir}/c`, { recursive: true });
  const chunkList = [];
  let totalBytes = 0, maxBytes = 0, maxKey = '';
  for (let cx = CMIN; cx < CMIN + NCH; cx++) {
    for (let cy = CMIN; cy < CMIN + NCH; cy++) {
      const key = `${cx}_${cy}`;
      const c = chunks.get(key) || { buildings: [], roads: [], rails: [], areas: [], trees: [] };
      const ox = cx * CS, oy = cy * CS;
      const W = new Writer();
      const dm = (v, o) => Math.round((v - o) * 10);
      W.u32(MAGIC); W.i16(cx); W.i16(cy);
      // heights 33x33
      const gi0 = (ox + H) / 8, gj0 = (oy + H) / 8;
      for (let j = 0; j <= 32; j++) for (let i = 0; i <= 32; i++) W.i16(hgt[(gj0 + j) * N8 + gi0 + i] * 10);
      // water mask 64x64 bits
      const ci0 = (ox + H) / 4, cj0 = (oy + H) / 4;
      const mask = new Uint8Array(512);
      const cells = new Int32Array(64 * 64).fill(-1);
      for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
        const k = (cj0 + j) * N4 + ci0 + i;
        if (water[k]) { const bit = j * 64 + i; mask[bit >> 3] |= 1 << (bit & 7); cells[j * 64 + i] = comp[k]; }
      }
      W.bytes(mask);
      // water rects (greedy, on a 1-cell dilated mask so shores have no gaps)
      const dil = new Int32Array(64 * 64).fill(-1);
      for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
        if (cells[j * 64 + i] >= 0) { dil[j * 64 + i] = cells[j * 64 + i]; continue; }
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ii = i + di, jj = j + dj;
          if (ii >= 0 && jj >= 0 && ii < 64 && jj < 64 && cells[jj * 64 + ii] >= 0) { dil[j * 64 + i] = cells[jj * 64 + ii]; break; }
        }
      }
      const used = new Uint8Array(64 * 64);
      const rects = [];
      for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
        const id = dil[j * 64 + i];
        if (id < 0 || used[j * 64 + i]) continue;
        let i1 = i;
        while (i1 + 1 < 64 && dil[j * 64 + i1 + 1] === id && !used[j * 64 + i1 + 1]) i1++;
        let j1 = j;
        outer: while (j1 + 1 < 64) {
          for (let q = i; q <= i1; q++) if (dil[(j1 + 1) * 64 + q] !== id || used[(j1 + 1) * 64 + q]) break outer;
          j1++;
        }
        for (let jj = j; jj <= j1; jj++) for (let q = i; q <= i1; q++) used[jj * 64 + q] = 1;
        rects.push([i, j, i1 + 1, j1 + 1, levels[id]]);
      }
      W.u16(rects.length);
      for (const r of rects) { W.u8(r[0]); W.u8(r[1]); W.u8(r[2]); W.u8(r[3]); W.i16(r[4] * 10); }
      // buildings
      W.u16(c.buildings.length);
      for (const b of c.buildings) {
        W.u8(b.kind); W.u8(b.levelsOut); W.u16(Math.round(b.h * 10)); W.u16(Math.round(b.minH * 10)); W.u8(b.tint); W.u8(b.roof);
        W.u16(b.ring.length);
        for (const p of b.ring) { W.i16(dm(p[0], ox)); W.i16(dm(p[1], oy)); }
      }
      // roads
      W.u16(c.roads.length);
      for (const r of c.roads) {
        const flags = (r.oneway ? 1 : 0) | (r.bridge ? 2 : 0) | (r.tunnel ? 4 : 0);
        W.u8(r.cls); W.u8(flags); W.u8(r.lanes); W.u8(r.speed); W.i8(r.layer); W.u8(0); W.u16(r.name);
        W.u16(r.pts.length);
        for (const p of r.pts) { W.i16(dm(p[0], ox)); W.i16(dm(p[1], oy)); }
        if (r.bridge) for (const p of r.pts) W.i16(p[2] * 10);
      }
      // rails
      W.u16(c.rails.length);
      for (const r of c.rails) {
        W.u8(r.cls); W.u8((r.bridge ? 2 : 0) | (r.tunnel ? 4 : 0)); W.u16(r.pts.length);
        for (const p of r.pts) { W.i16(dm(p[0], ox)); W.i16(dm(p[1], oy)); }
        if (r.bridge) for (const p of r.pts) W.i16(p[2] * 10);
      }
      // areas
      W.u16(c.areas.length);
      for (const a of c.areas) {
        W.u8(a.cls); W.u8(0); W.u16(a.ring.length);
        for (const p of a.ring) { W.i16(dm(p[0], ox)); W.i16(dm(p[1], oy)); }
      }
      // trees
      W.u16(Math.min(c.trees.length, 65535));
      for (const p of c.trees.slice(0, 65535)) { W.i16(dm(p[0], ox)); W.i16(dm(p[1], oy)); }
      const buf = W.out();
      writeFileSync(`${outDir}/c/${key}.bin`, buf);
      chunkList.push(key);
      totalBytes += buf.length;
      if (buf.length > maxBytes) { maxBytes = buf.length; maxKey = key; }
    }
  }

  // ---- routing graph (all streets, junctions preserved) for the waypoint route line ----
  {
    const RT = H + 140;
    const keyOf = (p) => `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
    const roadEls = layers.roads.elements.filter((el) => {
      const t = el.tags || {};
      const cls = ROAD_CLASS[t.highway];
      return cls != null && cls <= 7 && el.geometry && t.area !== 'yes' && !(t.tunnel && t.tunnel !== 'no' && t.tunnel !== 'building_passage') && !(t.access === 'private');
    });
    const uses = new Map();
    for (const el of roadEls) {
      el.geometry.forEach((g, i) => {
        if (!g) return;
        const k = keyOf(g);
        uses.set(k, (uses.get(k) ?? 0) + (i === 0 || i === el.geometry.length - 1 ? 2 : 1));
      });
    }
    const nodeIdx = new Map();
    const nodes = [];
    const nodeOf = (k, x, y) => {
      let i = nodeIdx.get(k);
      if (i == null) { i = nodes.length; nodeIdx.set(k, i); nodes.push([x, y]); }
      return i;
    };
    const edges = [];
    for (const el of roadEls) {
      const cls = ROAD_CLASS[el.tags.highway];
      const g = el.geometry.filter(Boolean);
      let piece = [];
      let startKey = null;
      for (let i = 0; i < g.length; i++) {
        const [x, y] = proj.toXY(g[i].lat, g[i].lon);
        const k = keyOf(g[i]);
        piece.push([x, y]);
        if (startKey == null) { startKey = k; continue; }
        const junction = (uses.get(k) ?? 0) >= 2 || i === g.length - 1;
        if (!junction) continue;
        const inside = piece.some((q) => Math.abs(q[0]) < RT && Math.abs(q[1]) < RT);
        if (inside && piece.length >= 2) {
          const a = nodeOf(startKey, piece[0][0], piece[0][1]);
          const b = nodeOf(k, x, y);
          const mid = simplify(piece, 1.2).slice(1, -1);
          if (a !== b || mid.length) edges.push({ a, b, cls, mid });
        }
        piece = [[x, y]];
        startKey = k;
      }
    }
    const W = new Writer();
    W.u32(0x54554f52); // 'ROUT'
    W.u32(nodes.length);
    const q = (v) => Math.max(-32767, Math.min(32767, Math.round(v * 10)));
    for (const [x, y] of nodes) { W.i16(q(x)); W.i16(q(y)); }
    W.u32(edges.length);
    for (const e of edges) {
      W.u32(e.a); W.u32(e.b); W.u8(e.cls); W.u8(0); W.u16(e.mid.length);
      for (const [x, y] of e.mid) { W.i16(q(x)); W.i16(q(y)); }
    }
    writeFileSync(`${outDir}/routes.bin`, W.out());
    console.log(`  routes: ${nodes.length} junctions, ${edges.length} street segments`);
  }

  // ---- far terrain (24 km) ----
  {
    const W = new Writer();
    W.u32(0x52414657); // 'WFAR'
    W.u16(FAR_N); W.u32(geo.farSize);
    const step = geo.farSize / (FAR_N - 1);
    const raw = new Float32Array(FAR_N * FAR_N);
    const sea = new Uint8Array(FAR_N * FAR_N);
    for (let j = 0; j < FAR_N; j++) for (let i = 0; i < FAR_N; i++) {
      const x = -FAR_HALF + i * step, y = -FAR_HALF + j * step;
      if (Math.abs(x) < H - 8 && Math.abs(y) < H - 8) {
        const wl = waterLevelAt(x, y);
        raw[j * FAR_N + i] = sampleH(x, y);
        sea[j * FAR_N + i] = wl != null && wl <= 0.5 && hasSea ? 1 : 0;
      } else {
        let mn = Infinity, mid = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const v = demXY(x + di * 60, y + dj * 60);
          if (di === 0 && dj === 0) mid = v;
          mn = Math.min(mn, v);
        }
        raw[j * FAR_N + i] = mn;
        sea[j * FAR_N + i] = mid <= 0.3 && mn <= 0.15 ? 1 : 0;
      }
    }
    for (let k = 0; k < raw.length; k++) {
      W.i16(sea[k] ? -32000 : Math.max(hasSea ? 0.4 : -9999, raw[k]) * 10);
    }
    writeFileSync(`${outDir}/far.bin`, W.out());
  }

  // ---- skyline (tall buildings as oriented boxes, for distant views) ----
  {
    const W = new Writer();
    W.u32(0x4c4b5953); // 'SYKL'
    const tall = buildings.filter((b) => b.h >= 14 && b.area > 60);
    W.u32(tall.length);
    for (const b of tall) {
      const ob = orientedBox(b.ring);
      let ang = ob.angle % Math.PI; if (ang < 0) ang += Math.PI;
      W.i16(ob.cx * 10 / 2); W.i16(ob.cy * 10 / 2); // 0.2 m units (range ±6.5 km)
      W.u16(Math.min(65535, ob.w * 10)); W.u16(Math.min(65535, ob.l * 10)); W.u16(b.h * 10);
      W.u8(Math.round((ang / Math.PI) * 255) & 255); W.u8(b.kind | (b.tint << 4));
      W.i16(sampleH(ob.cx, ob.cy) * 10);
    }
    writeFileSync(`${outDir}/skyline.bin`, W.out());
    console.log(`  skyline: ${tall.length} tall buildings`);
  }

  // ---- POIs, places, spawn ----
  const grid = new Map();
  for (const [key, c] of chunks) c.buildings.forEach((b, idx) => { b.ref = { c: key, b: idx }; });
  const findBuilding = (x, y) => {
    const [kx, ky] = [Math.floor(x / CS), Math.floor(y / CS)];
    let best = null, bd = 25;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const c = chunks.get(`${kx + dx}_${ky + dy}`);
      if (!c) continue;
      for (const b of c.buildings) {
        if (pointInPolygon(x, y, b.ring)) return b;
        const d = Math.hypot(b.c[0] - x, b.c[1] - y);
        if (d < bd) { bd = d; best = b; }
      }
    }
    return best;
  };
  void grid;
  const pois = [];
  const places = [];
  for (const el of layers.pois.elements) {
    const t = el.tags || {};
    const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
    if (lat == null) continue;
    const [x, y] = proj.toXY(lat, lon);
    if (Math.abs(x) >= H || Math.abs(y) >= H) continue;
    if (t.place) { if (t.name) places.push({ n: t.name, k: t.place, x: Math.round(x), y: Math.round(y) }); continue; }
    let k = null, name;
    if (t.amenity === 'hospital' || t.healthcare === 'hospital') k = /private/i.test(t.name || '') || t['operator:type'] === 'private' ? 'hospital_private' : 'hospital';
    else if (t.railway === 'station' || t.public_transport === 'station' || t.railway === 'halt') { k = 'station'; name = t.name; }
    else if (t.railway === 'tram_stop') { k = 'tram_stop'; name = t.name; }
    else if (t.amenity === 'ferry_terminal') { k = 'ferry'; name = t.name; }
    else if (t.shop) {
      const sm = { supermarket: 'supermarket', convenience: 'convenience', clothes: 'clothes', shoes: 'clothes', fashion: 'clothes', boutique: 'clothes', furniture: 'furniture', car: 'car_dealer', car_repair: 'mechanic', electronics: 'electronics', mobile_phone: 'electronics', hardware: 'hardware', doityourself: 'hardware', department_store: 'department_store', mall: 'mall', bakery: 'bakery', pawnbroker: 'pawn', second_hand: 'pawn', estate_agent: 'real_estate', sports: 'sports', bag: 'clothes' };
      k = sm[t.shop] || 'shop';
    } else if (t.amenity) {
      const am = { police: 'police', courthouse: 'court', post_office: 'post_office', bank: 'bank', cafe: 'cafe', restaurant: 'restaurant', fast_food: 'fast_food', pub: 'pub', bar: 'pub', fuel: 'fuel', pharmacy: 'pharmacy', doctors: 'gp', clinic: 'gp', library: 'library', townhall: 'townhall', university: 'university', college: 'tafe', school: 'school', cinema: 'cinema', marketplace: 'market', car_rental: 'car_rental', bus_station: 'bus_station', place_of_worship: 'worship', prison: 'prison', fire_station: 'fire_station' };
      k = am[t.amenity];
    } else if (t.tourism) k = t.tourism;
    else if (t.leisure) k = t.leisure === 'fitness_centre' || t.leisure === 'sports_centre' ? 'gym' : t.leisure;
    if (!k) continue;
    const b = findBuilding(x, y);
    const poi = { k, x: Math.round(x), y: Math.round(y) };
    if (b?.ref) { poi.c = b.ref.c; poi.b = b.ref.b; }
    if (name) poi.n = name;
    pois.push(poi);
  }

  // spawn: an older walk-up apartment block in an inner residential area
  const cands = buildings.filter((b) => {
    const d = Math.hypot(b.c[0], b.c[1]);
    return (b.kind === BK.apartments || (b.kind === BK.generic && b.h > 8 && b.h < 18)) && b.h <= 18 && b.area > 250 && b.area < 1600 && d > 1100 && d < 2700 && b.ref;
  });
  const scored = cands
    .map((b) => ({ b, inRes: residential.length ? inAny(residential, b.c[0], b.c[1]) : true, inCom: inAny(commercial, b.c[0], b.c[1]) }))
    .filter((x) => x.inRes && !x.inCom && !waterLevelAt(x.b.c[0], x.b.c[1]))
    .sort((p, q) => p.b.seed - q.b.seed);
  const pick = (scored[0] || { b: cands[0] || buildings.find((b) => b.ref) }).b;
  // door: footprint edge midpoint closest to the nearest street
  let near = null, nd = Infinity;
  for (const r of roads) {
    if (r.cls < 2 || r.cls > 6 || r.tunnel || r.bridge) continue;
    for (let k = 0; k + 1 < r.pts.length; k++) {
      const a = r.pts[k], b = r.pts[k + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((pick.c[0] - a[0]) * dx + (pick.c[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      const px = a[0] + t * dx, py = a[1] + t * dy;
      const d = Math.hypot(px - pick.c[0], py - pick.c[1]);
      if (d < nd) { nd = d; near = [px, py]; }
    }
  }
  let door = pick.c, face = 0, de = Infinity;
  for (let k = 0; k < pick.ring.length; k++) {
    const a = pick.ring[k], b = pick.ring[(k + 1) % pick.ring.length];
    const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const d = near ? Math.hypot(m[0] - near[0], m[1] - near[1]) : 0;
    if (d < de && Math.hypot(b[0] - a[0], b[1] - a[1]) > 3) {
      de = d; door = m;
      face = Math.atan2(-(b[0] - a[0]), b[1] - a[1]); // outward normal (CCW ring -> right side)
    }
  }
  const spawn = { c: pick.ref.c, b: pick.ref.b, x: +door[0].toFixed(1), y: +door[1].toFixed(1), face: +face.toFixed(3), h: +pick.h.toFixed(1) };

  const manifest = {
    v: 1, id: city.id, name: city.name, center: city.center, chunkSize: CS, half: H, farSize: geo.farSize,
    hasSea, chunks: chunkList.length, streets: streetNames, places, pois, landmarks, tints, spawn,
    attribution: 'Map data © OpenStreetMap contributors (ODbL). Elevation: Copernicus GLO-30.',
    stats: { buildings: buildings.length, roads: roads.length, trees: trees.length, bytes: totalBytes, maxChunk: maxKey, maxChunkBytes: maxBytes },
  };
  writeFileSync(`${outDir}/manifest.json`, JSON.stringify(manifest));
  console.log(`  ${buildings.length} buildings, ${roads.length} roads, ${trees.length} trees, ${pois.length} POIs, ${places.length} places`);
  console.log(`  chunks: ${(totalBytes / 1e6).toFixed(2)} MB raw, biggest ${maxKey} ${(maxBytes / 1e3).toFixed(0)} KB; spawn ${spawn.c} (${spawn.x}, ${spawn.y}); ${(Date.now() - t0) / 1000}s`);
}

const want = process.argv.slice(2);
for (const city of geo.cities) {
  if (want.length && !want.includes(city.id)) continue;
  await bakeCity(city);
}
