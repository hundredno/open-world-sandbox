// Runtime decoder for the baked map format written by scripts/mapdata/bake.mjs.
// Coordinates: local metres around the city centre, x = east, y = north.

export const CHUNK_MAGIC = 0x3153574f; // 'OWS1'
export const HGRID = 33; // height samples per chunk side (8 m spacing)
export const WCELLS = 64; // water cells per chunk side (4 m)

export const enum BuildingKind {
  Generic = 0, House = 1, Terrace = 2, Apartments = 3, Office = 4, Retail = 5, Industrial = 6,
  Civic = 7, Religious = 8, Transport = 9, Shed = 10, Stadium = 11, Hotel = 12,
}

export const enum RoadClass {
  Motorway = 0, Trunk = 1, Primary = 2, Secondary = 3, Tertiary = 4, Residential = 5, Service = 6,
  Pedestrian = 7, Footway = 8, Track = 9,
}

export const enum RailClass { Rail = 0, Subway = 1, LightRail = 2, Tram = 3, Monorail = 4 }

export const enum AreaClass {
  Park = 0, Grass = 1, Wood = 2, Pitch = 3, Golf = 4, Cemetery = 5, Sand = 6, Parking = 7,
  Industrial = 8, Commercial = 9, Residential = 10, Campus = 11, Farm = 12, Wetland = 13, Rock = 15,
}

export interface Building {
  kind: BuildingKind;
  levels: number;
  height: number;
  minHeight: number;
  tint: number; // 0 = none, else 1-based index into manifest.tints
  roof: number; // 0 flat, 1 hipped, 2 gabled, 3 dome
  pts: Float32Array; // world xy pairs
}

export interface Road {
  cls: RoadClass;
  oneway: boolean;
  bridge: boolean;
  tunnel: boolean;
  lanes: number;
  speed: number;
  layer: number;
  name: number; // index into manifest.streets, 0xffff = none
  pts: Float32Array; // world xy pairs
  z: Float32Array | null; // deck heights for bridges
}

export interface Rail {
  cls: RailClass;
  bridge: boolean;
  tunnel: boolean;
  pts: Float32Array;
  z: Float32Array | null;
}

export interface Area {
  cls: AreaClass;
  pts: Float32Array;
}

export interface WaterRect {
  x0: number; y0: number; x1: number; y1: number; // world metres
  level: number;
}

export interface ChunkData {
  cx: number;
  cy: number;
  ox: number; // world origin (SW corner)
  oy: number;
  heights: Float32Array; // HGRID*HGRID, row-major from south
  waterMask: Uint8Array; // 64*64 bits
  water: WaterRect[];
  buildings: Building[];
  roads: Road[];
  rails: Rail[];
  areas: Area[];
  trees: Float32Array; // xy pairs
}

export function decodeChunk(buf: ArrayBuffer, chunkSize: number): ChunkData {
  const dv = new DataView(buf);
  let o = 0;
  const u8 = () => dv.getUint8(o++);
  const i8 = () => dv.getInt8(o++);
  const u16 = () => { const v = dv.getUint16(o, true); o += 2; return v; };
  const i16 = () => { const v = dv.getInt16(o, true); o += 2; return v; };
  const u32 = () => { const v = dv.getUint32(o, true); o += 4; return v; };
  if (u32() !== CHUNK_MAGIC) throw new Error('bad chunk magic');
  const cx = i16(), cy = i16();
  const ox = cx * chunkSize, oy = cy * chunkSize;
  const heights = new Float32Array(HGRID * HGRID);
  for (let i = 0; i < heights.length; i++) heights[i] = i16() / 10;
  const waterMask = new Uint8Array(buf.slice(o, o + 512));
  o += 512;
  const water: WaterRect[] = [];
  for (let n = u16(); n > 0; n--) {
    const x0 = u8(), y0 = u8(), x1 = u8(), y1 = u8();
    water.push({ x0: ox + x0 * 4, y0: oy + y0 * 4, x1: ox + x1 * 4, y1: oy + y1 * 4, level: i16() / 10 });
  }
  const pts = (n: number) => {
    const a = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) { a[i * 2] = ox + i16() / 10; a[i * 2 + 1] = oy + i16() / 10; }
    return a;
  };
  const zs = (n: number) => {
    const a = new Float32Array(n);
    for (let i = 0; i < n; i++) a[i] = i16() / 10;
    return a;
  };
  const buildings: Building[] = [];
  for (let n = u16(); n > 0; n--) {
    const kind = u8(), levels = u8(), height = u16() / 10, minHeight = u16() / 10, tint = u8(), roof = u8();
    buildings.push({ kind, levels, height, minHeight, tint, roof, pts: pts(u16()) });
  }
  const roads: Road[] = [];
  for (let n = u16(); n > 0; n--) {
    const cls = u8(), flags = u8(), lanes = u8(), speed = u8(), layer = i8();
    u8();
    const name = u16();
    const np = u16();
    const p = pts(np);
    const bridge = (flags & 2) !== 0;
    roads.push({ cls, oneway: (flags & 1) !== 0, bridge, tunnel: (flags & 4) !== 0, lanes, speed, layer, name, pts: p, z: bridge ? zs(np) : null });
  }
  const rails: Rail[] = [];
  for (let n = u16(); n > 0; n--) {
    const cls = u8(), flags = u8(), np = u16();
    const p = pts(np);
    const bridge = (flags & 2) !== 0;
    rails.push({ cls, bridge, tunnel: (flags & 4) !== 0, pts: p, z: bridge ? zs(np) : null });
  }
  const areas: Area[] = [];
  for (let n = u16(); n > 0; n--) {
    const cls = u8();
    u8();
    areas.push({ cls, pts: pts(u16()) });
  }
  const trees = pts(u16());
  return { cx, cy, ox, oy, heights, waterMask, water, buildings, roads, rails, areas, trees };
}

export interface FarTerrain {
  n: number;
  size: number;
  heights: Float32Array; // NaN = sea
}

export function decodeFar(buf: ArrayBuffer): FarTerrain {
  const dv = new DataView(buf);
  const n = dv.getUint16(4, true);
  const size = dv.getUint32(6, true);
  const heights = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const v = dv.getInt16(10 + i * 2, true);
    heights[i] = v === -32000 ? NaN : v / 10;
  }
  return { n, size, heights };
}

export interface SkylineBox {
  x: number; y: number; w: number; l: number; h: number; angle: number; kind: number; tint: number; base: number;
}

export function decodeSkyline(buf: ArrayBuffer): SkylineBox[] {
  const dv = new DataView(buf);
  const n = dv.getUint32(4, true);
  const out: SkylineBox[] = [];
  let o = 8;
  for (let i = 0; i < n; i++) {
    const x = dv.getInt16(o, true) * 0.2, y = dv.getInt16(o + 2, true) * 0.2;
    const w = dv.getUint16(o + 4, true) / 10, l = dv.getUint16(o + 6, true) / 10, h = dv.getUint16(o + 8, true) / 10;
    const angle = (dv.getUint8(o + 10) / 255) * Math.PI;
    const kt = dv.getUint8(o + 11);
    const base = dv.getInt16(o + 12, true) / 10;
    out.push({ x, y, w, l, h, angle, kind: kt & 15, tint: kt >> 4, base });
    o += 14;
  }
  return out;
}

export interface Poi { k: string; x: number; y: number; c?: string; b?: number; n?: string }
export interface Place { n: string; k: string; x: number; y: number }
export interface LandmarkDef {
  id: string; kind: string; x: number; y: number; angle?: number; w?: number; l?: number;
  params: Record<string, number | string>;
}

export interface Manifest {
  v: number;
  id: string;
  name: string;
  center: [number, number];
  chunkSize: number;
  half: number;
  farSize: number;
  hasSea: boolean;
  chunks: number;
  streets: string[];
  places: Place[];
  pois: Poi[];
  landmarks: LandmarkDef[];
  tints: string[];
  spawn: { c: string; b: number; x: number; y: number; face: number; h: number };
  attribution: string;
}

/** Water bit for local cell (i, j) in a chunk. */
export function waterBit(mask: Uint8Array, i: number, j: number): boolean {
  const bit = j * WCELLS + i;
  return (mask[bit >> 3] & (1 << (bit & 7))) !== 0;
}
