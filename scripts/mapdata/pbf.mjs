// Minimal OpenStreetMap PBF reader (no dependencies beyond node:zlib).
// Extracts the bake layers for a bbox and writes them in the same JSON shape the Overpass
// API returns (`out geom` / `out center`), so bake.mjs is agnostic of the source.
import { openSync, readSync, closeSync, fstatSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

// ---------- protobuf primitives ----------
class PB {
  constructor(buf, pos = 0, end = buf.length) { this.b = buf; this.p = pos; this.end = end; }
  varint() {
    // returns a Number (safe up to 2^53)
    let b = this.b[this.p++], v = b & 0x7f;
    if (b < 0x80) return v;
    let mul = 128;
    for (;;) {
      b = this.b[this.p++];
      v += (b & 0x7f) * mul;
      if (b < 0x80) return v;
      mul *= 128;
    }
  }
  svarint() { const v = this.varint(); return v % 2 === 0 ? v / 2 : -(v + 1) / 2; }
  bytes() { const len = this.varint(); const s = this.p; this.p += len; return [s, this.p]; }
  skip(wt) {
    if (wt === 0) this.varint();
    else if (wt === 1) this.p += 8;
    else if (wt === 2) { const len = this.varint(); this.p += len; }
    else if (wt === 5) this.p += 4;
    else throw new Error('bad wire type ' + wt);
  }
  *fields() {
    while (this.p < this.end) {
      const key = this.varint();
      yield [key >>> 3, key & 7];
    }
  }
}

function packedVarints(buf, s, e, signed, delta) {
  const pb = new PB(buf, s, e);
  const out = [];
  let acc = 0;
  while (pb.p < e) {
    const v = signed ? pb.svarint() : pb.varint();
    acc = delta ? acc + v : v;
    out.push(acc);
  }
  return out;
}

const dec = new TextDecoder();

function* blobs(path) {
  const fd = openSync(path, 'r');
  const size = fstatSync(fd).size;
  let off = 0;
  const lenBuf = Buffer.alloc(4);
  try {
    while (off < size) {
      readSync(fd, lenBuf, 0, 4, off); off += 4;
      const hl = lenBuf.readUInt32BE(0);
      const hb = Buffer.alloc(hl); readSync(fd, hb, 0, hl, off); off += hl;
      let type = '', dsize = 0;
      const h = new PB(hb);
      for (const [f, wt] of h.fields()) {
        if (f === 1) { const [s, e] = h.bytes(); type = dec.decode(hb.subarray(s, e)); }
        else if (f === 3) dsize = h.varint();
        else h.skip(wt);
      }
      const bb = Buffer.alloc(dsize); readSync(fd, bb, 0, dsize, off); off += dsize;
      const b = new PB(bb);
      let data = null;
      for (const [f, wt] of b.fields()) {
        if (f === 1) { const [s, e] = b.bytes(); data = bb.subarray(s, e); }
        else if (f === 3) { const [s, e] = b.bytes(); data = inflateSync(bb.subarray(s, e)); }
        else b.skip(wt);
      }
      if (type === 'OSMData' && data) yield data;
    }
  } finally { closeSync(fd); }
}

/** Calls handlers for each primitive in the file. Tags are objects. Coordinates in degrees. */
function readBlock(data, h) {
  const pb = new PB(data);
  const strings = [];
  const groups = [];
  let gran = 100, latOff = 0, lonOff = 0;
  for (const [f, wt] of pb.fields()) {
    if (f === 1) {
      const [s, e] = pb.bytes();
      const st = new PB(data, s, e);
      for (const [f2, wt2] of st.fields()) {
        if (f2 === 1) { const [a, b] = st.bytes(); strings.push(dec.decode(data.subarray(a, b))); } else st.skip(wt2);
      }
    } else if (f === 2) groups.push(pb.bytes());
    else if (f === 17) gran = pb.varint();
    else if (f === 19) latOff = pb.varint();
    else if (f === 20) lonOff = pb.varint();
    else pb.skip(wt);
  }
  const deg = (v, o) => 1e-9 * (o + gran * v);
  for (const [gs, ge] of groups) {
    const g = new PB(data, gs, ge);
    for (const [f, wt] of g.fields()) {
      if (f === 2 && h.node) {
        const [s, e] = g.bytes();
        const d = new PB(data, s, e);
        let ids = [], lats = [], lons = [], kv = null;
        for (const [f2, wt2] of d.fields()) {
          if (f2 === 1) { const [a, b] = d.bytes(); ids = packedVarints(data, a, b, true, true); }
          else if (f2 === 8) { const [a, b] = d.bytes(); lats = packedVarints(data, a, b, true, true); }
          else if (f2 === 9) { const [a, b] = d.bytes(); lons = packedVarints(data, a, b, true, true); }
          else if (f2 === 10) { const [a, b] = d.bytes(); kv = packedVarints(data, a, b, false, false); }
          else d.skip(wt2);
        }
        let k = 0;
        for (let i = 0; i < ids.length; i++) {
          let tags = null;
          if (kv) {
            while (k < kv.length && kv[k] !== 0) { (tags ??= {})[strings[kv[k]]] = strings[kv[k + 1]]; k += 2; }
            k++;
          }
          h.node(ids[i], deg(lats[i], latOff), deg(lons[i], lonOff), tags);
        }
      } else if (f === 1 && h.node) {
        const [s, e] = g.bytes();
        const n = new PB(data, s, e);
        let id = 0, lat = 0, lon = 0, keys = [], vals = [];
        for (const [f2, wt2] of n.fields()) {
          if (f2 === 1) id = n.svarint();
          else if (f2 === 2) { const [a, b] = n.bytes(); keys = packedVarints(data, a, b, false, false); }
          else if (f2 === 3) { const [a, b] = n.bytes(); vals = packedVarints(data, a, b, false, false); }
          else if (f2 === 8) lat = n.svarint();
          else if (f2 === 9) lon = n.svarint();
          else n.skip(wt2);
        }
        let tags = null;
        for (let i = 0; i < keys.length; i++) (tags ??= {})[strings[keys[i]]] = strings[vals[i]];
        h.node(id, deg(lat, latOff), deg(lon, lonOff), tags);
      } else if (f === 3 && h.way) {
        const [s, e] = g.bytes();
        const w = new PB(data, s, e);
        let id = 0, keys = [], vals = [], refs = [];
        for (const [f2, wt2] of w.fields()) {
          if (f2 === 1) id = w.varint();
          else if (f2 === 2) { const [a, b] = w.bytes(); keys = packedVarints(data, a, b, false, false); }
          else if (f2 === 3) { const [a, b] = w.bytes(); vals = packedVarints(data, a, b, false, false); }
          else if (f2 === 8) { const [a, b] = w.bytes(); refs = packedVarints(data, a, b, true, true); }
          else w.skip(wt2);
        }
        let tags = null;
        for (let i = 0; i < keys.length; i++) (tags ??= {})[strings[keys[i]]] = strings[vals[i]];
        h.way(id, tags, refs);
      } else if (f === 4 && h.relation) {
        const [s, e] = g.bytes();
        const r = new PB(data, s, e);
        let id = 0, keys = [], vals = [], roles = [], memids = [], types = [];
        for (const [f2, wt2] of r.fields()) {
          if (f2 === 1) id = r.varint();
          else if (f2 === 2) { const [a, b] = r.bytes(); keys = packedVarints(data, a, b, false, false); }
          else if (f2 === 3) { const [a, b] = r.bytes(); vals = packedVarints(data, a, b, false, false); }
          else if (f2 === 8) { const [a, b] = r.bytes(); roles = packedVarints(data, a, b, false, false); }
          else if (f2 === 9) { const [a, b] = r.bytes(); memids = packedVarints(data, a, b, true, true); }
          else if (f2 === 10) { const [a, b] = r.bytes(); types = packedVarints(data, a, b, false, false); }
          else r.skip(wt2);
        }
        let tags = null;
        for (let i = 0; i < keys.length; i++) (tags ??= {})[strings[keys[i]]] = strings[vals[i]];
        const members = memids.map((ref, i) => ({ type: ['node', 'way', 'relation'][types[i]], ref, role: strings[roles[i]] }));
        h.relation(id, tags, members);
      } else g.skip(wt);
    }
  }
}

// ---------- layer predicates (mirror sources.mjs LAYERS) ----------
const re = (s) => new RegExp(`^(${s})$`);
const P = {
  building: (t) => t.building && t.building !== 'no',
  road: (t) => !!t.highway,
  rail: (t) => re('rail|light_rail|tram|subway|narrow_gauge|monorail').test(t.railway || ''),
  waterWay: (t) => re('water|coastline').test(t.natural || '') || re('riverbank|dock').test(t.waterway || ''),
  waterRel: (t) => t.natural === 'water' || t.waterway === 'riverbank',
  greenWay: (t) =>
    re('park|garden|pitch|golf_course|playground|nature_reserve|recreation_ground|dog_park|common|stadium|track').test(t.leisure || '') ||
    re('grass|forest|meadow|recreation_ground|cemetery|village_green|railway|industrial|commercial|retail|residential|construction|brownfield|allotments|farmland|orchard|vineyard|education|religious').test(t.landuse || '') ||
    re('wood|scrub|beach|sand|grassland|heath|wetland|bare_rock').test(t.natural || '') ||
    re('parking|university|college|school|hospital').test(t.amenity || ''),
  greenRel: (t) =>
    re('park|garden|golf_course|nature_reserve|recreation_ground').test(t.leisure || '') ||
    re('grass|forest|cemetery|recreation_ground|industrial|commercial|retail|residential|education').test(t.landuse || '') ||
    re('wood|scrub|beach|wetland').test(t.natural || ''),
  poi: (t) =>
    re('hospital|police|courthouse|post_office|bank|cafe|restaurant|fast_food|pub|bar|fuel|pharmacy|doctors|clinic|library|townhall|university|college|school|cinema|marketplace|car_rental|ferry_terminal|bus_station|place_of_worship|prison|fire_station').test(t.amenity || '') ||
    !!t.shop || t.healthcare === 'hospital' || re('station|halt|tram_stop').test(t.railway || '') ||
    t.public_transport === 'station' || re('hotel|museum|attraction').test(t.tourism || '') ||
    re('stadium|sports_centre|fitness_centre').test(t.leisure || ''),
  place: (t) => re('suburb|neighbourhood|quarter').test(t.place || ''),
};

function waysLayers(t) {
  const out = [];
  if (P.building(t)) out.push('buildings');
  if (P.road(t)) out.push('roads');
  if (P.rail(t)) out.push('rail');
  if (P.waterWay(t)) out.push('water');
  if (P.greenWay(t)) out.push('green');
  if (P.poi(t)) out.push('pois');
  return out;
}
function relLayers(t) {
  const out = [];
  if (t.type === 'multipolygon' && P.building(t)) out.push('buildings');
  if (P.waterRel(t)) out.push('water');
  if (P.greenRel(t)) out.push('green');
  if (P.poi(t)) out.push('pois');
  return out;
}

export async function download(url, dest) {
  if (existsSync(dest)) return;
  mkdirSync(dirname(dest), { recursive: true });
  console.log(`  downloading ${url}`);
  // curl copes with slow IPv4-only hosts better than fetch's happy-eyeballs timeouts
  const tmp = dest + '.part';
  execFileSync('curl', ['-fL', '-4', '--retry', '4', '--retry-delay', '5', '-sS', '-A', 'open-world-sandbox-mapbake/0.1', '-o', tmp, url], { stdio: 'inherit' });
  renameSync(tmp, dest);
}

/**
 * Extracts all layers for bbox [s,w,n,e] from a PBF and writes
 * .cache/mapdata/<city>/<layer>.json in Overpass shape.
 */
export function extractLayers(pbfPath, cityId, bbox) {
  const [s, w, n, e] = bbox;
  const t0 = Date.now();
  // pass 1: relations of interest -> member way ids
  const rels = [];
  const wantWays = new Set();
  for (const data of blobs(pbfPath)) {
    readBlock(data, {
      relation(id, tags, members) {
        if (!tags) return;
        const layers = relLayers(tags);
        if (!layers.length) return;
        rels.push({ id, tags, members, layers });
        for (const m of members) if (m.type === 'way') wantWays.add(m.ref);
      },
    });
  }
  console.log(`  pbf pass 1: ${rels.length} relations (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  // pass 2: nodes (all coords, sorted ids) then ways (nodes precede ways in sorted PBFs, so
  // way geometry can be resolved and bbox-filtered on the fly)
  let cap = 1 << 22, count = 0;
  let ids = new Float64Array(cap), lat = new Int32Array(cap), lon = new Int32Array(cap);
  const out = { buildings: [], roads: [], rail: [], water: [], green: [], trees: [], pois: [] };
  const memberGeom = new Map();
  let lastId = -Infinity;
  const inBox = (la, lo) => la >= s && la <= n && lo >= w && lo <= e;
  const find = (id) => {
    let lo = 0, hi = count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = ids[mid];
      if (v === id) return mid;
      if (v < id) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  };
  const geomOf = (refs) => refs.map((r) => { const k = find(r); return k < 0 ? null : { lat: lat[k] / 1e7, lon: lon[k] / 1e7 }; });
  const overlaps = (g) => {
    let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
    for (const p of g) if (p) { a = Math.min(a, p.lat); b = Math.max(b, p.lat); c = Math.min(c, p.lon); d = Math.max(d, p.lon); }
    return a <= n && b >= s && c <= e && d >= w;
  };
  const centerOf = (pts) => ({ lat: pts.reduce((a, p) => a + p.lat, 0) / pts.length, lon: pts.reduce((a, p) => a + p.lon, 0) / pts.length });
  let nWays = 0;
  for (const data of blobs(pbfPath)) {
    readBlock(data, {
      node(id, la, lo, tags) {
        if (count === cap) {
          cap *= 2;
          const ni = new Float64Array(cap); ni.set(ids); ids = ni;
          const nl = new Int32Array(cap); nl.set(lat); lat = nl;
          const no = new Int32Array(cap); no.set(lon); lon = no;
        }
        if (id < lastId) throw new Error('PBF nodes not sorted by id');
        lastId = id;
        ids[count] = id; lat[count] = Math.round(la * 1e7); lon[count] = Math.round(lo * 1e7); count++;
        if (tags && inBox(la, lo)) {
          if (tags.natural === 'tree') out.trees.push({ type: 'node', id, lat: la, lon: lo });
          if (P.poi(tags) || P.place(tags)) out.pois.push({ type: 'node', id, lat: la, lon: lo, tags });
        }
      },
      way(id, tags, refs) {
        const layers = tags ? waysLayers(tags) : [];
        const member = wantWays.has(id);
        if (!layers.length && !member) return;
        const g = geomOf(refs);
        if (member) memberGeom.set(id, g);
        if (!layers.length || !overlaps(g)) return;
        nWays++;
        for (const layer of layers) {
          if (layer === 'pois') {
            const pts = g.filter(Boolean);
            if (!pts.length) continue;
            const c = centerOf(pts);
            if (inBox(c.lat, c.lon)) out.pois.push({ type: 'way', id, center: c, tags });
          } else out[layer].push({ type: 'way', id, tags, geometry: g });
        }
      },
    });
  }
  console.log(`  pbf pass 2: ${count} nodes, ${nWays} ways in bbox (${((Date.now() - t0) / 1000).toFixed(0)}s)`);
  for (const r of rels) {
    const members = r.members.filter((m) => m.type === 'way').map((m) => ({ type: 'way', ref: m.ref, role: m.role, geometry: memberGeom.get(m.ref) })).filter((m) => m.geometry);
    if (!members.length || !members.some((m) => overlaps(m.geometry))) continue;
    for (const layer of r.layers) {
      if (layer === 'pois') {
        const pts = members.flatMap((m) => m.geometry.filter(Boolean));
        const c = centerOf(pts);
        if (inBox(c.lat, c.lon)) out.pois.push({ type: 'relation', id: r.id, center: c, tags: r.tags });
      } else out[layer].push({ type: 'relation', id: r.id, tags: r.tags, members });
    }
  }
  for (const [layer, elements] of Object.entries(out)) {
    const p = `.cache/mapdata/${cityId}/${layer}.json`;
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify({ version: 0.6, generator: 'owsb-pbf', elements }));
    console.log(`  layer ${layer}: ${elements.length}`);
  }
  console.log(`  pbf extract done in ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}

/** Coastline-only extraction (for regional extracts that dropped natural=coastline). */
export function extractCoast(pbfPath, cityId, bbox) {
  const [s, w, n, e] = bbox;
  let cap = 1 << 22, count = 0;
  let ids = new Float64Array(cap), lat = new Int32Array(cap), lon = new Int32Array(cap);
  const find = (id) => {
    let lo = 0, hi = count - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = ids[mid];
      if (v === id) return mid;
      if (v < id) lo = mid + 1; else hi = mid - 1;
    }
    return -1;
  };
  // coastline ways are long: keep node coords in a generous box around the city
  const m = 0.6;
  const keep = (la, lo) => la >= s - m && la <= n + m && lo >= w - m && lo <= e + m;
  const elements = [];
  for (const data of blobs(pbfPath)) {
    readBlock(data, {
      node(id, la, lo) {
        if (!keep(la, lo)) return;
        if (count === cap) {
          cap *= 2;
          const ni = new Float64Array(cap); ni.set(ids); ids = ni;
          const nl = new Int32Array(cap); nl.set(lat); lat = nl;
          const no = new Int32Array(cap); no.set(lon); lon = no;
        }
        ids[count] = id; lat[count] = Math.round(la * 1e7); lon[count] = Math.round(lo * 1e7); count++;
      },
      way(id, tags, refs) {
        if (tags?.natural !== 'coastline') return;
        const g = refs.map((r) => { const k = find(r); return k < 0 ? null : { lat: lat[k] / 1e7, lon: lon[k] / 1e7 }; });
        let a = Infinity, b = -Infinity, c = Infinity, d = -Infinity;
        for (const p of g) if (p) { a = Math.min(a, p.lat); b = Math.max(b, p.lat); c = Math.min(c, p.lon); d = Math.max(d, p.lon); }
        if (!(a <= n && b >= s && c <= e && d >= w)) return;
        elements.push({ type: 'way', id, tags, geometry: g });
      },
    });
  }
  const p = `.cache/mapdata/${cityId}/coast.json`;
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify({ version: 0.6, generator: 'owsb-pbf-coast', elements }));
  console.log(`  coast: ${elements.length} coastline ways`);
}
