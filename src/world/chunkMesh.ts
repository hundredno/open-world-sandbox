// Builds three.js meshes for one baked map chunk.
// World mapping: map (x east, y north, h up) -> three (x, h, -y).
import * as THREE from 'three';
import { type ChunkData, type Road, HGRID, BuildingKind, RoadClass, RailClass, AreaClass, waterBit } from './mapdata/format';
import { hash01 } from '../core/rng';

export interface ChunkBuildOptions {
  chunkSize: number;
  texSize: number;
  treeDensity: number;
  hasSea: boolean;
  tints: string[];
  /** areas where bridges carry no piers (e.g. under a hand-modelled arch) */
  noPier: { x: number; y: number; r: number }[];
  /** shop/business POIs inside this chunk's buildings: building index -> POI kind */
  shops: Map<number, string>;
  streetFurniture: boolean;
  materials: {
    ground: THREE.Material;
    building: THREE.Material;
    water: THREE.Material;
    vcolor: THREE.Material;
    lamp: THREE.Material;
  };
}

export type EntranceKind = 'shop' | 'mall' | 'office' | 'house';
export interface Entrance {
  key: string; // `${cx}_${cy}:${b}`
  b: number;
  x: number; // just outside the door (map coords)
  y: number;
  face: number; // outward normal angle
  kind: EntranceKind;
  poiKind?: string;
  height: number;
  buildingKind: BuildingKind;
  area: number;
}

const MALL_KINDS = new Set(['mall', 'department_store']);
const SHOP_KINDS = new Set(['fast_food', 'cafe', 'bakery', 'restaurant', 'pub', 'supermarket', 'convenience', 'fuel', 'pharmacy', 'clothes', 'sports', 'electronics', 'hardware', 'shop', 'pawn', 'car_dealer', 'bank']);
const AWNING: Record<string, string> = { supermarket: '#2f8f4e', fast_food: '#c0392b', cafe: '#6b4a2b', bakery: '#b5651d', restaurant: '#7b1e1e', pub: '#1f4d2e', clothes: '#7b4fd6', pharmacy: '#1e8f6e', car_dealer: '#b03a2e', bank: '#0b4f8a', convenience: '#e67e22', fuel: '#d4ac0d', sports: '#2d6cdf', mall: '#34495e', department_store: '#34495e' };

export interface BuiltChunk {
  group: THREE.Group;
  entrances: Entrance[];
  /** parked cars: [x, y, z, angle, seed] per car (rendered + simulated by the vehicle system) */
  parked: Float32Array;
  dispose(): void;
  /** Bridge deck segments for physics: [x0,y0,z0,x1,y1,z1,halfWidth] */
  decks: Float32Array;
  /** Tree trunk circles for physics: [x,y,r] */
  treeCircles: Float32Array;
  /** fixed speed cameras: [x, y, roadAngle, speedLimit] */
  cameras: Float32Array;
}

// ---------------------------------------------------------------- colours
const AREA_COLOR: Partial<Record<AreaClass, string>> = {
  [AreaClass.Park]: '#7cad62', [AreaClass.Grass]: '#8dbb66', [AreaClass.Wood]: '#5b8a47', [AreaClass.Pitch]: '#69a84e',
  [AreaClass.Golf]: '#7fbd5e', [AreaClass.Cemetery]: '#8c9f78', [AreaClass.Sand]: '#e4d3a2', [AreaClass.Parking]: '#77777b',
  [AreaClass.Industrial]: '#a49d90', [AreaClass.Commercial]: '#b8b3a8', [AreaClass.Campus]: '#aab59a', [AreaClass.Farm]: '#b9ab70',
  [AreaClass.Wetland]: '#6f8f6c', [AreaClass.Rock]: '#8d8a84',
};
const AREA_ORDER: AreaClass[] = [
  AreaClass.Farm, AreaClass.Industrial, AreaClass.Commercial, AreaClass.Campus, AreaClass.Cemetery, AreaClass.Wood,
  AreaClass.Park, AreaClass.Grass, AreaClass.Golf, AreaClass.Wetland, AreaClass.Sand, AreaClass.Rock, AreaClass.Pitch, AreaClass.Parking,
];

function roadWidth(r: Road): number {
  switch (r.cls) {
    case RoadClass.Motorway: return Math.max(2, r.lanes) * 3.6;
    case RoadClass.Trunk: return Math.max(2, r.lanes) * 3.5;
    case RoadClass.Primary: return Math.max(2, r.lanes) * 3.4;
    case RoadClass.Secondary:
    case RoadClass.Tertiary: return Math.max(2, r.lanes) * 3.3;
    case RoadClass.Residential: return Math.max(2, r.lanes) * 3.1 + 2;
    case RoadClass.Service: return 4.5;
    case RoadClass.Pedestrian: return 7;
    case RoadClass.Footway: return 2.2;
    case RoadClass.Track: return 3;
  }
  return 4;
}
const ROAD_COLOR: Record<number, string> = { 0: '#4d4e52', 1: '#505155', 2: '#55565a', 3: '#58595d', 4: '#5a5b5f', 5: '#5e5f63', 6: '#6a6a6e', 7: '#d6cdbc', 8: '#cfc6b5', 9: '#a08a65' };
const hasSidewalk = (c: RoadClass) => c >= RoadClass.Primary && c <= RoadClass.Residential;

// building palettes
const PALETTE: Record<number, string[]> = {
  [BuildingKind.House]: ['#c9b49a', '#d8cbb5', '#b7856a', '#e6dfd2', '#a8a29a', '#c8a27c', '#d9d3c3'],
  [BuildingKind.Terrace]: ['#b06f53', '#c58b67', '#d7c4a8', '#9d6b55', '#e1d6c2'],
  [BuildingKind.Apartments]: ['#c7b8a3', '#b9a189', '#d6d0c4', '#a9978a', '#cdbfa8', '#9e8f84', '#e0dacd'],
  [BuildingKind.Office]: ['#9aa6b2', '#b8c0c8', '#8794a0', '#c9cdd0', '#a7aeb5', '#7d8a96'],
  [BuildingKind.Retail]: ['#d9cfc0', '#c9b9a3', '#e3ddd2', '#b9a892', '#d3c2a8'],
  [BuildingKind.Industrial]: ['#a8acb0', '#9aa3a8', '#b4b0a6', '#8f969b', '#a7a092'],
  [BuildingKind.Civic]: ['#d6c39c', '#c9b48c', '#bfae94', '#d9ccb0'],
  [BuildingKind.Religious]: ['#c8b28a', '#8f8a86', '#bda988'],
  [BuildingKind.Transport]: ['#c9b48c', '#b9a17a'],
  [BuildingKind.Shed]: ['#9ea3a6', '#8d8f8c', '#b0aca3'],
  [BuildingKind.Stadium]: ['#d8d6d0', '#c8c6c0'],
  [BuildingKind.Hotel]: ['#c3c9cf', '#b0b9c2', '#d4cbbd'],
  [BuildingKind.Generic]: ['#c2b8aa', '#b3aaa0', '#cfc6b8', '#a59d94', '#bbb2a4'],
};
const ROOF_FLAT = ['#7a7770', '#8a867e', '#6f6d69', '#94908a'];
const ROOF_PITCHED = ['#8a4b3c', '#6f5f57', '#9b5a43', '#5b5f66', '#7d6a5c', '#a0a29f'];

function facadeStyle(kind: BuildingKind, h: number): number {
  switch (kind) {
    case BuildingKind.House: case BuildingKind.Terrace: return 5;
    case BuildingKind.Apartments: case BuildingKind.Hotel: return 1;
    case BuildingKind.Office: return h > 18 ? 2 : 3;
    case BuildingKind.Retail: return 3;
    case BuildingKind.Industrial: return 4;
    case BuildingKind.Shed: return 0;
    case BuildingKind.Stadium: return 4;
    case BuildingKind.Civic: case BuildingKind.Religious: case BuildingKind.Transport: return 1;
    default: return h > 24 ? 2 : h > 9 ? 1 : 3;
  }
}

// ---------------------------------------------------------------- helpers
export function chunkHeightSampler(c: ChunkData, size: number) {
  const step = size / (HGRID - 1);
  return (x: number, y: number) => {
    const fx = Math.max(0, Math.min(HGRID - 1.0001, (x - c.ox) / step));
    const fy = Math.max(0, Math.min(HGRID - 1.0001, (y - c.oy) / step));
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const h = c.heights;
    const a = h[iy * HGRID + ix], b = h[iy * HGRID + ix + 1], cc = h[(iy + 1) * HGRID + ix], d = h[(iy + 1) * HGRID + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty;
  };
}

class GeoBuf {
  pos: number[] = [];
  col: number[] = [];
  fac: number[] | null;
  idx: number[] = [];
  constructor(facade = false) { this.fac = facade ? [] : null; }
  vert(x: number, y: number, z: number, c: THREE.Color, f?: [number, number, number, number]): number {
    this.pos.push(x, y, z);
    this.col.push(c.r, c.g, c.b);
    if (this.fac) this.fac.push(...(f ?? [0, 0, 0, 0]));
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) { this.idx.push(a, b, c); }
  build(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    if (this.fac) g.setAttribute('aFacade', new THREE.Float32BufferAttribute(this.fac, 4));
    g.setIndex(this.pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

const tmpCol = new THREE.Color();
function colorFrom(list: string[], seed: number, out = tmpCol): THREE.Color {
  return out.set(list[Math.floor(seed * list.length) % list.length]);
}

// ---------------------------------------------------------------- ground texture
function paintGround(c: ChunkData, o: ChunkBuildOptions): THREE.Texture {
  const S = o.texSize;
  const size = o.chunkSize;
  const canvas: HTMLCanvasElement | OffscreenCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(S, S) : Object.assign(document.createElement('canvas'), { width: S, height: S });
  const g = canvas.getContext('2d') as CanvasRenderingContext2D;
  const k = S / size;
  const X = (x: number) => (x - c.ox) * k;
  const Y = (y: number) => (c.oy + size - y) * k;
  // base: suburban ground
  g.fillStyle = '#9aa486';
  g.fillRect(0, 0, S, S);
  // subtle noise for texture
  for (let i = 0; i < 220; i++) {
    const r = hash01(c.cx * 977 + i, c.cy * 131);
    const r2 = hash01(c.cy * 733 + i, c.cx * 37);
    g.fillStyle = r > 0.5 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
    g.fillRect(r2 * S, hash01(i, c.cx, c.cy) * S, 3 + r * 8 * k, 3 + r2 * 8 * k);
  }
  const poly = (pts: Float32Array) => {
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      if (i === 0) g.moveTo(X(pts[i]), Y(pts[i + 1]));
      else g.lineTo(X(pts[i]), Y(pts[i + 1]));
    }
    g.closePath();
  };
  const line = (pts: Float32Array) => {
    g.beginPath();
    for (let i = 0; i < pts.length; i += 2) {
      if (i === 0) g.moveTo(X(pts[i]), Y(pts[i + 1]));
      else g.lineTo(X(pts[i]), Y(pts[i + 1]));
    }
  };
  for (const cls of AREA_ORDER) {
    const col = AREA_COLOR[cls];
    if (!col) continue;
    g.fillStyle = col;
    for (const a of c.areas) if (a.cls === cls) { poly(a.pts); g.fill(); }
  }
  // pitch markings
  g.strokeStyle = 'rgba(255,255,255,0.55)';
  g.lineWidth = Math.max(1, 0.25 * k);
  for (const a of c.areas) if (a.cls === AreaClass.Pitch) { poly(a.pts); g.stroke(); }
  // water cells
  g.fillStyle = '#36677f';
  const cell = size / 64;
  for (let j = 0; j < 64; j++) for (let i = 0; i < 64; i++) {
    if (waterBit(c.waterMask, i, j)) g.fillRect(i * cell * k, (63 - j) * cell * k, cell * k + 0.6, cell * k + 0.6);
  }
  // building footprint shadows (fake ambient occlusion)
  g.fillStyle = 'rgba(40,40,38,0.35)';
  g.strokeStyle = 'rgba(40,40,38,0.18)';
  g.lineWidth = 2.2 * k;
  g.lineJoin = 'round';
  for (const b of c.buildings) { poly(b.pts); g.fill(); g.stroke(); }
  // roads: sidewalks, then surfaces, then markings
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const roads = c.roads.filter((r) => !r.tunnel && !r.bridge);
  g.strokeStyle = '#c5bfb3';
  for (const r of roads) if (hasSidewalk(r.cls)) { g.lineWidth = (roadWidth(r) + 5.5) * k; line(r.pts); g.stroke(); }
  const order = [RoadClass.Track, RoadClass.Footway, RoadClass.Pedestrian, RoadClass.Service, RoadClass.Residential, RoadClass.Tertiary, RoadClass.Secondary, RoadClass.Primary, RoadClass.Trunk, RoadClass.Motorway];
  for (const cls of order) {
    g.strokeStyle = ROAD_COLOR[cls];
    for (const r of roads) if (r.cls === cls) { g.lineWidth = Math.max(1, roadWidth(r) * k); line(r.pts); g.stroke(); }
  }
  // rails (ballast + tracks); trams run on the road surface
  for (const rl of c.rails) {
    if (rl.tunnel || rl.bridge) continue;
    if (rl.cls !== RailClass.Tram) {
      g.strokeStyle = '#8b8174';
      g.lineWidth = 4 * k;
      line(rl.pts); g.stroke();
    }
    g.strokeStyle = rl.cls === RailClass.Tram ? 'rgba(45,45,45,0.9)' : '#4a4038';
    g.lineWidth = Math.max(1, (rl.cls === RailClass.Tram ? 1.9 : 2.0) * k);
    line(rl.pts); g.stroke();
    g.strokeStyle = rl.cls === RailClass.Tram ? ROAD_COLOR[5] : '#8b8174';
    g.lineWidth = Math.max(0.5, 1.2 * k);
    line(rl.pts); g.stroke();
  }
  // lane markings
  if (S >= 256) {
    g.setLineDash([3 * k, 6 * k]);
    g.strokeStyle = 'rgba(240,240,230,0.75)';
    g.lineWidth = Math.max(1, 0.2 * k);
    for (const r of roads) {
      if (r.cls > RoadClass.Residential || r.lanes < 2) continue;
      line(r.pts); g.stroke();
    }
    g.setLineDash([]);
  }
  const tex = new THREE.CanvasTexture(canvas as HTMLCanvasElement);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  return tex;
}

// ---------------------------------------------------------------- terrain
function buildTerrain(c: ChunkData, o: ChunkBuildOptions, tex: THREE.Texture): THREE.Mesh {
  const n = HGRID;
  const step = o.chunkSize / (n - 1);
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i;
    pos[k * 3] = c.ox + i * step;
    pos[k * 3 + 1] = c.heights[k];
    pos[k * 3 + 2] = -(c.oy + j * step);
    uv[k * 2] = i / (n - 1);
    uv[k * 2 + 1] = j / (n - 1);
  }
  const idx: number[] = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, cc = a + n, d = cc + 1;
    // CCW from above in three (z = -y): a(i,j) b(i+1,j) d(i+1,j+1) c(i,j+1)
    idx.push(a, b, d, a, d, cc);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mat = (o.materials.ground as THREE.MeshLambertMaterial).clone();
  mat.map = tex;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  return mesh;
}

// ---------------------------------------------------------------- buildings
function buildBuildings(c: ChunkData, o: ChunkBuildOptions, heightAt: (x: number, y: number) => number): THREE.Mesh | null {
  const buf = new GeoBuf(true);
  const wallCol = new THREE.Color(), roofCol = new THREE.Color();
  c.buildings.forEach((b, bi) => {
    const n = b.pts.length / 2;
    if (n < 3) return;
    const seed = hash01(c.cx * 7919 + bi, c.cy * 104729, Math.round(b.pts[0] * 10));
    let gMin = Infinity, gMax = -Infinity, area = 0;
    for (let i = 0; i < n; i++) {
      const h = heightAt(b.pts[i * 2], b.pts[i * 2 + 1]);
      gMin = Math.min(gMin, h); gMax = Math.max(gMax, h);
      const j = (i + 1) % n;
      area += b.pts[i * 2] * b.pts[j * 2 + 1] - b.pts[j * 2] * b.pts[i * 2 + 1];
    }
    area /= 2;
    const base = b.minHeight > 0 ? gMin + b.minHeight : gMin - 0.4;
    const top = (gMin + gMax) / 2 + b.height;
    if (top - base < 1) return;
    if (b.tint > 0 && o.tints[b.tint - 1]) wallCol.set(o.tints[b.tint - 1]).offsetHSL(0, 0, (seed - 0.5) * 0.06);
    else colorFrom(PALETTE[b.kind] ?? PALETTE[0], seed, wallCol).offsetHSL(0, 0, (seed - 0.5) * 0.08);
    const pitched = b.roof === 1 || b.roof === 2;
    colorFrom(pitched ? ROOF_PITCHED : ROOF_FLAT, hash01(bi, c.cx, c.cy), roofCol);
    const style = facadeStyle(b.kind, b.height);
    // walls (ring is CCW in map xy -> faces outward with this winding, see notes)
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = b.pts[i * 2], ay = b.pts[i * 2 + 1], bx = b.pts[j * 2], by = b.pts[j * 2 + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.01) continue;
      const h = top - base;
      const v0 = base - gMin; // so floors line up with the ground
      const a0 = buf.vert(ax, base, -ay, wallCol, [u, v0, style, seed]);
      const b0 = buf.vert(bx, base, -by, wallCol, [u + len, v0, style, seed]);
      const b1 = buf.vert(bx, top, -by, wallCol, [u + len, v0 + h, style, seed]);
      const a1 = buf.vert(ax, top, -ay, wallCol, [u, v0 + h, style, seed]);
      buf.tri(a0, b0, b1);
      buf.tri(a0, b1, a1);
      u += len;
    }
    // roof
    const contour: THREE.Vector2[] = [];
    for (let i = 0; i < n; i++) contour.push(new THREE.Vector2(b.pts[i * 2], b.pts[i * 2 + 1]));
    if (pitched && n <= 12 && Math.abs(area) < 900) {
      let cx = 0, cy = 0;
      for (const p of contour) { cx += p.x; cy += p.y; }
      cx /= n; cy /= n;
      const rise = Math.min(3.2, 0.32 * Math.sqrt(Math.abs(area)));
      const s = 0.35;
      const inner = contour.map((p) => new THREE.Vector2(cx + (p.x - cx) * s, cy + (p.y - cy) * s));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const a = buf.vert(contour[i].x, top, -contour[i].y, roofCol);
        const bb = buf.vert(contour[j].x, top, -contour[j].y, roofCol);
        const ci = buf.vert(inner[j].x, top + rise, -inner[j].y, roofCol);
        const d = buf.vert(inner[i].x, top + rise, -inner[i].y, roofCol);
        buf.tri(a, bb, ci);
        buf.tri(a, ci, d);
      }
      capPolygon(buf, inner, top + rise, roofCol);
    } else {
      capPolygon(buf, contour, top, roofCol);
    }
  });
  const geo = buf.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, o.materials.building);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.name = 'buildings';
  return mesh;
}

function capPolygon(buf: GeoBuf, contour: THREE.Vector2[], y: number, col: THREE.Color) {
  let tris: number[][];
  try {
    tris = THREE.ShapeUtils.triangulateShape(contour, []);
  } catch {
    return;
  }
  const base = contour.map((p) => buf.vert(p.x, y, -p.y, col));
  for (const t of tris) {
    const [a, b, c] = t;
    const cross = (contour[b].x - contour[a].x) * (contour[c].y - contour[a].y) - (contour[b].y - contour[a].y) * (contour[c].x - contour[a].x);
    if (cross > 0) buf.tri(base[a], base[b], base[c]);
    else buf.tri(base[a], base[c], base[b]);
  }
}

// ---------------------------------------------------------------- bridges
function buildBridges(c: ChunkData, o: ChunkBuildOptions, heightAt: (x: number, y: number) => number, decks: number[]): THREE.Mesh | null {
  const buf = new GeoBuf(false);
  const top = new THREE.Color('#5d5e62'), side = new THREE.Color('#a9a59c'), pier = new THREE.Color('#9b968c'), walk = new THREE.Color('#bdb6a8');
  // structure (sides, underside, piers) only for carriageways and heavy rail: footpaths, cycleways and
  // tram tracks mapped as separate ways on the same bridge would otherwise stack up as stripes
  const items: { pts: Float32Array; z: Float32Array; hw: number; col: THREE.Color; structure: boolean }[] = [];
  for (const r of c.roads) if (r.bridge && r.z) items.push({ pts: r.pts, z: r.z, hw: roadWidth(r) / 2 + (hasSidewalk(r.cls) ? 2 : 0.3), col: r.cls >= RoadClass.Pedestrian ? walk : top, structure: r.cls <= RoadClass.Service });
  for (const r of c.rails) if (r.bridge && r.z && r.cls !== RailClass.Tram) items.push({ pts: r.pts, z: r.z, hw: 2.4, col: new THREE.Color('#6e655c'), structure: true });
  for (const it of items) {
    const n = it.pts.length / 2;
    for (let i = 0; i < n - 1; i++) {
      const ax = it.pts[i * 2], ay = it.pts[i * 2 + 1], bx = it.pts[i * 2 + 2], by = it.pts[i * 2 + 3];
      const lift = it.structure ? 0.05 : 0.09;
      const az = it.z[i] + lift, bz = it.z[i + 1] + lift;
      const dx = bx - ax, dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len < 0.05) continue;
      const nx = (-dy / len) * it.hw, ny = (dx / len) * it.hw;
      decks.push(ax, ay, az, bx, by, bz, it.hw);
      // deck top (left = +n)
      const p = [
        buf.vert(ax + nx, az, -(ay + ny), it.col), buf.vert(ax - nx, az, -(ay - ny), it.col),
        buf.vert(bx - nx, bz, -(by - ny), it.col), buf.vert(bx + nx, bz, -(by + ny), it.col),
      ];
      buf.tri(p[1], p[2], p[3]);
      buf.tri(p[1], p[3], p[0]);
      if (!it.structure) continue;
      // sides + underside (1.2 m thick)
      const t = 1.2;
      for (const sgn of [1, -1]) {
        const s0 = buf.vert(ax + nx * sgn, az, -(ay + ny * sgn), side), s1 = buf.vert(bx + nx * sgn, bz, -(by + ny * sgn), side);
        const s2 = buf.vert(bx + nx * sgn, bz - t, -(by + ny * sgn), side), s3 = buf.vert(ax + nx * sgn, az - t, -(ay + ny * sgn), side);
        if (sgn > 0) { buf.tri(s0, s1, s2); buf.tri(s0, s2, s3); } else { buf.tri(s0, s2, s1); buf.tri(s0, s3, s2); }
      }
      const u = [
        buf.vert(ax + nx, az - t, -(ay + ny), side), buf.vert(ax - nx, az - t, -(ay - ny), side),
        buf.vert(bx - nx, bz - t, -(by - ny), side), buf.vert(bx + nx, bz - t, -(by + ny), side),
      ];
      buf.tri(u[1], u[3], u[2]);
      buf.tri(u[1], u[0], u[3]);
      // piers roughly every 40 m where the deck is well above ground
      if (i % 4 === 0 && !o.noPier.some((z) => Math.hypot(ax - z.x, ay - z.y) < z.r)) {
        const g = heightAt(ax, ay);
        if (az - g > 4) addBox(buf, ax, ay, g - 1, az - t, 1.2, pier);
      }
    }
  }
  const geo = buf.build();
  if (!geo) return null;
  const m = new THREE.Mesh(geo, o.materials.vcolor);
  m.castShadow = true;
  m.receiveShadow = true;
  m.name = 'bridges';
  return m;
}

function addBox(buf: GeoBuf, x: number, y: number, z0: number, z1: number, hw: number, col: THREE.Color) {
  const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => [x + sx * hw, y + sy * hw]);
  for (let i = 0; i < 4; i++) {
    const a = c[i], b = c[(i + 1) % 4];
    const v0 = buf.vert(a[0], z0, -a[1], col), v1 = buf.vert(b[0], z0, -b[1], col);
    const v2 = buf.vert(b[0], z1, -b[1], col), v3 = buf.vert(a[0], z1, -a[1], col);
    buf.tri(v0, v1, v2);
    buf.tri(v0, v2, v3);
  }
}

// ---------------------------------------------------------------- water
function buildWater(c: ChunkData, o: ChunkBuildOptions): THREE.Mesh | null {
  const pos: number[] = [];
  const idx: number[] = [];
  for (const r of c.water) {
    if (o.hasSea && r.level <= 0.6) continue; // the global sea plane covers it
    const b = pos.length / 3;
    const y = r.level;
    pos.push(r.x0, y, -r.y0, r.x1, y, -r.y0, r.x1, y, -r.y1, r.x0, y, -r.y1);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  if (!idx.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, o.materials.water);
  m.name = 'water';
  m.receiveShadow = true;
  return m;
}

// ---------------------------------------------------------------- trees
let treeProto: { trunk: THREE.BufferGeometry; crown: THREE.BufferGeometry[] } | null = null;
function treeGeos() {
  if (!treeProto) {
    const trunk = new THREE.CylinderGeometry(0.14, 0.2, 1, 5).translate(0, 0.5, 0);
    const crown = [
      new THREE.IcosahedronGeometry(1, 0),
      new THREE.ConeGeometry(0.85, 2, 6).translate(0, 0.4, 0),
      new THREE.DodecahedronGeometry(1, 0),
    ];
    const flat = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);
    treeProto = { trunk: flat(trunk), crown: crown.map(flat) };
  }
  return treeProto;
}

function buildTrees(c: ChunkData, o: ChunkBuildOptions, heightAt: (x: number, y: number) => number, circles: number[]): THREE.Mesh | null {
  const pts: number[] = [];
  for (let i = 0; i < c.trees.length; i += 2) pts.push(c.trees[i], c.trees[i + 1], 0);
  // procedural trees in parks / woods
  if (o.treeDensity > 0) {
    for (const a of c.areas) {
      const dens = a.cls === AreaClass.Wood ? 1 / 70 : a.cls === AreaClass.Park ? 1 / 380 : a.cls === AreaClass.Cemetery || a.cls === AreaClass.Golf ? 1 / 600 : a.cls === AreaClass.Campus ? 1 / 900 : 0;
      if (!dens) continue;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (let i = 0; i < a.pts.length; i += 2) {
        minX = Math.min(minX, a.pts[i]); maxX = Math.max(maxX, a.pts[i]);
        minY = Math.min(minY, a.pts[i + 1]); maxY = Math.max(maxY, a.pts[i + 1]);
      }
      const count = Math.min(400, Math.floor((maxX - minX) * (maxY - minY) * dens * o.treeDensity));
      for (let k = 0; k < count; k++) {
        const x = minX + hash01(c.cx * 31 + k, c.cy * 17, a.cls) * (maxX - minX);
        const y = minY + hash01(c.cy * 29 + k, c.cx * 13, a.cls + 7) * (maxY - minY);
        if (!pointInPoly(x, y, a.pts)) continue;
        const wi = Math.floor((x - c.ox) / (o.chunkSize / 64)), wj = Math.floor((y - c.oy) / (o.chunkSize / 64));
        if (wi >= 0 && wj >= 0 && wi < 64 && wj < 64 && waterBit(c.waterMask, wi, wj)) continue;
        if (c.buildings.some((b) => pointInPoly(x, y, b.pts))) continue;
        pts.push(x, y, 1);
      }
    }
  }
  if (!pts.length) return null;
  const { trunk, crown } = treeGeos();
  const tp = trunk.getAttribute('position') as THREE.BufferAttribute;
  const pos: number[] = [];
  const col: number[] = [];
  const trunkCol = new THREE.Color('#6b4f3a');
  const greens = ['#4f7f3a', '#5e8f45', '#3f6e35', '#6f9a4a', '#58803f', '#7a9550'].map((h) => new THREE.Color(h));
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i], y = pts[i + 1];
    const r = hash01(Math.round(x * 10), Math.round(y * 10));
    const gnd = heightAt(x, y);
    const height = 4 + r * 7;
    const crownR = 1.6 + r * 2.2;
    circles.push(x, y, 0.3);
    // trunk
    m4.compose(t.set(x, gnd, -y), q.identity(), s.set(1 + r * 0.6, height * 0.55, 1 + r * 0.6));
    for (let k = 0; k < tp.count; k++) {
      v.fromBufferAttribute(tp, k).applyMatrix4(m4);
      pos.push(v.x, v.y, v.z);
      col.push(trunkCol.r, trunkCol.g, trunkCol.b);
    }
    // crown
    const cg = crown[Math.floor(r * 2.999 * (pts[i + 2] ? 1 : 0.66))];
    const cp = cg.getAttribute('position') as THREE.BufferAttribute;
    const gc = greens[Math.floor(hash01(Math.round(y * 7), Math.round(x * 3)) * greens.length)];
    q.setFromAxisAngle(v.set(0, 1, 0), r * 6.28);
    m4.compose(t.set(x, gnd + height * 0.62, -y), q, s.set(crownR, crownR * (0.8 + r * 0.4), crownR));
    for (let k = 0; k < cp.count; k++) {
      v.fromBufferAttribute(cp, k).applyMatrix4(m4);
      pos.push(v.x, v.y, v.z);
      const shade = 0.85 + 0.3 * ((k / 3) % 3) / 3;
      col.push(gc.r * shade, gc.g * shade, gc.b * shade);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, o.materials.vcolor);
  mesh.castShadow = true;
  mesh.name = 'trees';
  return mesh;
}

export function pointInPoly(x: number, y: number, pts: Float32Array): boolean {
  let inside = false;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = pts[i * 2], yi = pts[i * 2 + 1], xj = pts[j * 2], yj = pts[j * 2 + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// ---------------------------------------------------------------- entrances, street furniture
function polyArea(pts: Float32Array): number {
  let a = 0;
  const n = pts.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += pts[j * 2] * pts[i * 2 + 1] - pts[i * 2] * pts[j * 2 + 1];
  return a / 2;
}

function nearestRoadPoint(c: ChunkData, x: number, y: number): [number, number] | null {
  let best: [number, number] | null = null, bd = 80;
  for (const r of c.roads) {
    if (r.tunnel || r.bridge || r.cls > RoadClass.Pedestrian) continue;
    for (let i = 0; i < r.pts.length - 2; i += 2) {
      const ax = r.pts[i], ay = r.pts[i + 1], bx = r.pts[i + 2], by = r.pts[i + 3];
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
      const px = ax + t * dx, py = ay + t * dy;
      const d = Math.hypot(px - x, py - y);
      if (d < bd) { bd = d; best = [px, py]; }
    }
  }
  return best;
}

function findEntrances(c: ChunkData, o: ChunkBuildOptions): Entrance[] {
  const out: Entrance[] = [];
  c.buildings.forEach((b, bi) => {
    const n = b.pts.length / 2;
    if (n < 3 || b.minHeight > 2) return;
    const area = Math.abs(polyArea(b.pts));
    const poiKind = o.shops.get(bi);
    let kind: EntranceKind | null = null;
    if (poiKind && MALL_KINDS.has(poiKind)) kind = 'mall';
    else if (poiKind && SHOP_KINDS.has(poiKind)) kind = 'shop'; // ground-floor shop, even under a tower
    else if (b.height >= 28 && area > 250 && (b.kind === BuildingKind.Office || b.kind === BuildingKind.Generic || b.kind === BuildingKind.Hotel || b.kind === BuildingKind.Retail || b.kind === BuildingKind.Apartments)) kind = b.kind === BuildingKind.Apartments ? 'house' : 'office';
    else if ((b.kind === BuildingKind.House || b.kind === BuildingKind.Terrace || b.kind === BuildingKind.Apartments) && area > 35) kind = 'house';
    // most OSM buildings are just building=yes: small/low ones are homes, mid-size low-rise ones apartment blocks
    else if (b.kind === BuildingKind.Generic && area > 35 && area < 3000 && b.height < 24) kind = 'house';
    else if (b.kind === BuildingKind.Retail && area > 80) { kind = 'shop'; }
    if (!kind) return;
    let cx = 0, cy = 0;
    for (let i = 0; i < n; i++) { cx += b.pts[i * 2]; cy += b.pts[i * 2 + 1]; }
    cx /= n; cy /= n;
    const road = nearestRoadPoint(c, cx, cy);
    let best = -1, bestScore = Infinity, bx = 0, by = 0, face = 0;
    const minLen = kind === 'house' ? 2.4 : 3.5;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = b.pts[i * 2], ay = b.pts[i * 2 + 1], ex = b.pts[j * 2], ey = b.pts[j * 2 + 1];
      const len = Math.hypot(ex - ax, ey - ay);
      if (len < minLen) continue;
      const nx = (ey - ay) / len, ny = -(ex - ax) / len; // outward (CCW ring)
      let t = 0.5;
      if (road) t = Math.max(1.2 / len, Math.min(1 - 1.2 / len, ((road[0] - ax) * (ex - ax) + (road[1] - ay) * (ey - ay)) / (len * len)));
      const px = ax + (ex - ax) * t, py = ay + (ey - ay) * t;
      let score = road ? Math.hypot(road[0] - px, road[1] - py) : -len;
      if (road && (road[0] - px) * nx + (road[1] - py) * ny < 0) score += 200; // facing away from the street
      if (score < bestScore) { bestScore = score; best = i; bx = px; by = py; face = Math.atan2(ny, nx); }
    }
    if (best < 0) return;
    out.push({ key: `${c.cx}_${c.cy}:${bi}`, b: bi, x: bx + Math.cos(face) * 1.1, y: by + Math.sin(face) * 1.1, face, kind, poiKind, height: b.height, buildingKind: b.kind, area });
  });
  return out;
}

function quad(buf: GeoBuf, ax: number, ay: number, bx: number, by: number, z0: number, z1: number, col: THREE.Color) {
  const a0 = buf.vert(ax, z0, -ay, col), b0 = buf.vert(bx, z0, -by, col), b1 = buf.vert(bx, z1, -by, col), a1 = buf.vert(ax, z1, -ay, col);
  buf.tri(a0, b0, b1);
  buf.tri(a0, b1, a1);
}

/** Oriented box: centre (x, y), along-axis angle, half sizes, z range. */
function obox(buf: GeoBuf, x: number, y: number, ang: number, hl: number, hw: number, z0: number, z1: number, col: THREE.Color, top = true) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const P = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
  for (let i = 0; i < 4; i++) quad(buf, P[i][0], P[i][1], P[(i + 1) % 4][0], P[(i + 1) % 4][1], z0, z1, col);
  if (top) {
    const t = P.map((p) => buf.vert(p[0], z1, -p[1], col));
    buf.tri(t[0], t[1], t[2]);
    buf.tri(t[0], t[2], t[3]);
  }
}

function buildDetails(c: ChunkData, o: ChunkBuildOptions, heightAt: (x: number, y: number) => number, entrances: Entrance[], parked: number[]): { details: THREE.Mesh | null; lamps: THREE.Mesh | null } {
  const buf = new GeoBuf(false);
  const lampBuf = new GeoBuf(false);
  const C = (h: string) => new THREE.Color(h);
  const glass = C('#26384a'), frame = C('#3a3d42'), wood = C('#6b4a2f'), step = C('#9a958c'), sign = C('#f4f1e6');
  // doors, awnings, signs
  for (const e of entrances) {
    const g = heightAt(e.x, e.y);
    const dx = e.x - Math.cos(e.face) * 1.04, dy = e.y - Math.sin(e.face) * 1.04; // on the wall
    const along = e.face + Math.PI / 2;
    if (e.kind === 'house') {
      obox(buf, dx, dy, along, 0.55, 0.05, g - 0.2, g + 2.15, wood);
      obox(buf, dx + Math.cos(e.face) * 0.5, dy + Math.sin(e.face) * 0.5, along, 0.8, 0.45, g - 0.3, g + 0.12, step);
    } else {
      const big = e.kind !== 'shop';
      const hw = big ? 2.2 : 1.25, hh = big ? 3.4 : 2.6;
      obox(buf, dx, dy, along, hw + 0.15, 0.06, g - 0.2, g + hh + 0.15, frame);
      obox(buf, dx + Math.cos(e.face) * 0.03, dy + Math.sin(e.face) * 0.03, along, hw, 0.06, g, g + hh, glass);
      const ac = C(AWNING[e.poiKind ?? (e.kind === 'office' ? 'mall' : '')] ?? '#455a64');
      const ox = dx + Math.cos(e.face) * 0.9, oy = dy + Math.sin(e.face) * 0.9;
      obox(buf, ox, oy, along, hw + 1.2, 0.95, g + hh + 0.25, g + hh + 0.55, ac);
      if (e.kind !== 'office') obox(buf, dx + Math.cos(e.face) * 0.1, dy + Math.sin(e.face) * 0.1, along, hw + 0.6, 0.05, g + hh + 0.7, g + hh + 1.5, sign);
    }
  }
  if (o.streetFurniture) {
    const pole = C('#4b5055'), head = C('#fff4d8');
    c.roads.forEach((r, ri) => {
      if (r.tunnel || r.bridge || r.cls < RoadClass.Primary || r.cls > RoadClass.Residential) return;
      const hw = roadWidth(r) / 2;
      let acc = hash01(ri, c.cx, c.cy) * 20;
      for (let i = 0; i < r.pts.length - 2; i += 2) {
        const ax = r.pts[i], ay = r.pts[i + 1], bx = r.pts[i + 2], by = r.pts[i + 3];
        const len = Math.hypot(bx - ax, by - ay);
        if (len < 0.5) continue;
        const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy, ny = ux;
        const ang = Math.atan2(uy, ux);
        for (let d = 0; d < len; d += 1) {
          acc += 1;
          const px = ax + ux * d, py = ay + uy * d;
          // street lamp every ~32 m on the left footpath
          if (acc % 32 < 1) {
            const lx = px + nx * (hw + 2.4), ly = py + ny * (hw + 2.4);
            const gz = heightAt(lx, ly);
            obox(buf, lx, ly, ang, 0.08, 0.08, gz, gz + 6.2, pole);
            obox(buf, lx - nx * 0.7, ly - ny * 0.7, ang + Math.PI / 2, 0.75, 0.06, gz + 6.1, gz + 6.25, pole);
            obox(lampBuf, lx - nx * 1.35, ly - ny * 1.35, ang, 0.32, 0.18, gz + 5.95, gz + 6.15, head);
          }
          // parked cars along residential / tertiary streets
          if ((r.cls === RoadClass.Residential || r.cls === RoadClass.Tertiary) && acc % 8 < 1 && d > 10 && d < len - 10) {
            for (const side of [-1, 1]) {
              if (hash01(Math.round(px * 3), Math.round(py * 3), side + 5) > 0.45) continue;
              const cx2 = px + nx * side * (hw - 1.15), cy2 = py + ny * side * (hw - 1.15);
              // parked cars face the direction of travel on their side (we drive on the left)
              parked.push(cx2, cy2, heightAt(cx2, cy2), side > 0 ? ang : ang + Math.PI, hash01(Math.round(cx2 * 7), Math.round(cy2 * 7)));
            }
          }
        }
      }
    });
    // rooftop plant + cornices
    const plant = C('#9ea4a8'), tank = C('#b9b6ad');
    c.buildings.forEach((b, bi) => {
      if (b.roof !== 0 || b.height < 8) return;
      const n = b.pts.length / 2;
      let gmin = Infinity, gmax = -Infinity, cx = 0, cy = 0;
      for (let i = 0; i < n; i++) {
        const h = heightAt(b.pts[i * 2], b.pts[i * 2 + 1]);
        gmin = Math.min(gmin, h); gmax = Math.max(gmax, h);
        cx += b.pts[i * 2]; cy += b.pts[i * 2 + 1];
      }
      cx /= n; cy /= n;
      const top = (gmin + gmax) / 2 + b.height;
      const corn = C('#d8d2c6').lerp(C('#8a8680'), hash01(bi, c.cx));
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const ax = b.pts[i * 2], ay = b.pts[i * 2 + 1], ex = b.pts[j * 2], ey = b.pts[j * 2 + 1];
        const len = Math.hypot(ex - ax, ey - ay);
        if (len < 0.5) continue;
        const nx = (ey - ay) / len * 0.14, ny = -(ex - ax) / len * 0.14;
        quad(buf, ax + nx, ay + ny, ex + nx, ey + ny, top - 0.45, top + 0.3, corn);
      }
      if (!pointInPoly(cx, cy, b.pts)) return;
      const k = 1 + Math.floor(hash01(bi, c.cy, 3) * 3);
      for (let q = 0; q < k; q++) {
        const ox = cx + (hash01(bi, q, 1) - 0.5) * 6, oy = cy + (hash01(bi, q, 2) - 0.5) * 6;
        if (!pointInPoly(ox, oy, b.pts)) continue;
        if (q === 0 && b.height < 30) obox(buf, ox, oy, 0, 0.9, 0.9, top, top + 2.2, tank);
        else obox(buf, ox, oy, hash01(bi, q) * 3, 1.4, 1.0, top, top + 1.2, plant);
      }
    });
  }
  const g1 = buf.build(), g2 = lampBuf.build();
  const details = g1 ? new THREE.Mesh(g1, o.materials.vcolor) : null;
  if (details) { details.castShadow = true; details.receiveShadow = true; details.name = 'details'; }
  const lamps = g2 ? new THREE.Mesh(g2, o.materials.lamp) : null;
  if (lamps) lamps.name = 'lamps';
  return { details, lamps };
}

// ---------------------------------------------------------------- entry
export function buildChunk(c: ChunkData, o: ChunkBuildOptions): BuiltChunk {
  const group = new THREE.Group();
  group.name = `chunk ${c.cx}_${c.cy}`;
  const heightAt = chunkHeightSampler(c, o.chunkSize);
  const tex = paintGround(c, o);
  const terrain = buildTerrain(c, o, tex);
  group.add(terrain);
  const b = buildBuildings(c, o, heightAt);
  if (b) group.add(b);
  const decks: number[] = [];
  const br = buildBridges(c, o, heightAt, decks);
  if (br) group.add(br);
  const w = buildWater(c, o);
  if (w) group.add(w);
  const circles: number[] = [];
  const t = buildTrees(c, o, heightAt, circles);
  if (t) group.add(t);
  const entrances = findEntrances(c, o);
  const parked: number[] = [];
  const { details, lamps } = buildDetails(c, o, heightAt, entrances, parked);
  if (details) group.add(details);
  if (lamps) group.add(lamps);
  const cams: number[] = [];
  const cm = buildSpeedCameras(c, heightAt, cams);
  if (cm) group.add(cm);
  return {
    group,
    entrances,
    cameras: new Float32Array(cams),
    parked: new Float32Array(parked),
    decks: new Float32Array(decks),
    treeCircles: new Float32Array(circles),
    dispose() {
      group.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      tex.dispose();
      (terrain.material as THREE.Material).dispose();
    },
  };
}

// ---------------------------------------------------------------- speed cameras
let cameraMat: THREE.MeshLambertMaterial | null = null;

/** Fixed speed cameras on arterial roads (deterministic per chunk, at most one): a pole with a box on the left kerb. */
function buildSpeedCameras(c: ChunkData, heightAt: (x: number, y: number) => number, out: number[]): THREE.Mesh | null {
  for (let ri = 0; ri < c.roads.length && !out.length; ri++) {
    const r = c.roads[ri];
    if (r.cls > RoadClass.Secondary || r.bridge || r.tunnel) continue;
    for (let i = 0; i < r.pts.length - 2; i += 2) {
      const ax = r.pts[i], ay = r.pts[i + 1], bx = r.pts[i + 2], by = r.pts[i + 3];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 50 || hash01(c.cx * 131 + ri, c.cy * 71 + i, 977) > 0.03) continue;
      const ang = Math.atan2(by - ay, bx - ax);
      const off = roadWidth(r) / 2 + 1.8;
      out.push((ax + bx) / 2 - Math.sin(ang) * off, (ay + by) / 2 + Math.cos(ang) * off, ang, r.speed || 60);
      break;
    }
  }
  if (!out.length) return null;
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const box = (w: number, h: number, d: number, m: THREE.Matrix4, color: THREE.Color) => {
    const g = new THREE.BoxGeometry(w, h, d).applyMatrix4(m).toNonIndexed();
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (let k = 0; k < g.attributes.position.count; k++) col.push(color.r, color.g, color.b);
    g.dispose();
  };
  const grey = new THREE.Color('#8a8f94'), dark = new THREE.Color('#2b2f33'), yellow = new THREE.Color('#e8c21a');
  for (let k = 0; k < out.length; k += 4) {
    const x = out[k], y = out[k + 1], ang = out[k + 2], z = heightAt(x, y);
    const base = new THREE.Matrix4().makeTranslation(x, z, -y).multiply(new THREE.Matrix4().makeRotationY(ang));
    box(0.16, 4.4, 0.16, base.clone().multiply(new THREE.Matrix4().makeTranslation(0, 2.2, 0)), grey);
    box(0.7, 0.55, 0.5, base.clone().multiply(new THREE.Matrix4().makeTranslation(0.1, 4.3, 0)), dark);
    box(0.72, 0.12, 0.52, base.clone().multiply(new THREE.Matrix4().makeTranslation(0.1, 3.98, 0)), yellow);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  cameraMat ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  const mesh = new THREE.Mesh(geo, cameraMat);
  mesh.name = 'speed cameras';
  return mesh;
}
