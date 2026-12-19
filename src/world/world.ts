// The streamed real-world city: manifest, chunks around the player, far terrain + skyline,
// landmarks, and physics queries (ground height, bridge decks, building collision, water).
import * as THREE from 'three';
import { decodeChunk, decodeFar, decodeSkyline, waterBit, HGRID, type ChunkData, type Manifest, type Poi } from './mapdata/format';
import { loadMapFile, loadMapJson } from './mapdata/loader';
import { buildChunk, type BuiltChunk, type Entrance, pointInPoly } from './chunkMesh';
import { makeBuildingMaterial, makeGroundMaterial, makeWaterMaterial, vertexColorLambert, makeLampMaterial } from '../render/materials';
import { RoadClass } from './mapdata/format';
import type { Walkway } from '../game/crowd';
import { buildLandmark } from './landmarks/landmarks';
import type { QualitySettings } from '../boot/quality';

interface LoadedChunk {
  key: string;
  data: ChunkData;
  built: BuiltChunk | null;
  edges: Float32Array; // building edges x0,y0,x1,y1,base,top
  grid: Map<number, number[]>; // 16 m cells -> edge indices
  walkways: Walkway[];
}

export class World {
  manifest!: Manifest;
  readonly near = new THREE.Group();
  readonly far = new THREE.Group();
  private chunks = new Map<string, LoadedChunk>();
  private loading = new Set<string>();
  private buildQueue: string[] = [];
  private materials;
  private skyline: THREE.InstancedMesh | null = null;
  private skylineIndex = new Map<string, number[]>();
  private seaNear: THREE.Mesh | null = null;
  private cityId = '';
  private failures = new Map<string, number>();
  private landmarks: { obj: THREE.Object3D; x: number; y: number; water: boolean; settled: boolean }[] = [];
  private farGrid: { n: number; size: number; h: Float32Array } | null = null;
  private shopIndex = new Map<string, Map<number, string>>();
  /** parked cars that were stolen / moved: key "x,y" (decimetres) */
  removedParked = new Set<string>();
  /** bumps whenever the set of loaded parked cars changes (renderer rebuilds instances) */
  parkedVersion = 0;

  constructor(public quality: QualitySettings) {
    this.materials = {
      ground: makeGroundMaterial(),
      building: makeBuildingMaterial(quality.windows),
      water: makeWaterMaterial(),
      vcolor: vertexColorLambert(),
      lamp: makeLampMaterial(),
    };
  }

  get chunkSize() { return this.manifest.chunkSize; }
  get half() { return this.manifest.half; }

  async load(cityId: string, onProgress?: (p: number) => void): Promise<void> {
    this.cityId = cityId;
    this.manifest = await loadMapJson<Manifest>(`${cityId}/manifest.json`);
    // building -> business kind, so entrances know what's inside (first POI wins, malls win)
    for (const p of this.manifest.pois) {
      if (!p.c || p.b == null) continue;
      let m = this.shopIndex.get(p.c);
      if (!m) this.shopIndex.set(p.c, (m = new Map()));
      const cur = m.get(p.b);
      const rank = (k?: string) => (k === 'mall' ? 5 : k === 'department_store' ? 4 : k === 'supermarket' ? 3 : k && ['fast_food', 'cafe', 'clothes', 'pharmacy', 'convenience', 'bakery', 'restaurant', 'pub', 'fuel', 'sports'].includes(k) ? 2 : k ? 1 : 0);
      if (rank(p.k) > rank(cur)) m.set(p.b, p.k);
    }
    onProgress?.(0.3);
    const [farBuf, skyBuf] = await Promise.all([loadMapFile(`${cityId}/far.bin`), loadMapFile(`${cityId}/skyline.bin`)]);
    this.buildFar(farBuf);
    this.buildSkyline(skyBuf);
    if (this.manifest.hasSea) this.buildSea();
    for (const lm of this.manifest.landmarks) {
      const obj = buildLandmark(lm, (x, y) => this.farHeightAt(x, y));
      if (!obj) continue;
      this.far.add(obj);
      this.landmarks.push({ obj, x: lm.x, y: lm.y, water: obj.position.y === 0, settled: false });
    }
    onProgress?.(0.5);
  }

  /** Load + build every chunk within `radius` of (x, y) before returning (used at spawn). */
  async preload(x: number, y: number, radius: number, onProgress?: (p: number) => void): Promise<void> {
    const keys = this.keysAround(x, y, radius);
    let done = 0;
    await Promise.all(keys.map(async (k) => {
      await this.fetchChunk(k);
      done++;
      onProgress?.(done / keys.length);
    }));
    for (const k of keys) this.buildNow(k);
    this.refreshSkyline();
  }

  private keysAround(x: number, y: number, radius: number): string[] {
    const cs = this.chunkSize;
    const out: { k: string; d: number }[] = [];
    const lim = this.half / cs;
    const r = Math.ceil(radius / cs);
    const cx0 = Math.floor(x / cs), cy0 = Math.floor(y / cs);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      const cx = cx0 + dx, cy = cy0 + dy;
      if (cx < -lim || cy < -lim || cx >= lim || cy >= lim) continue;
      const mx = Math.max(cx * cs, Math.min(x, (cx + 1) * cs)), my = Math.max(cy * cs, Math.min(y, (cy + 1) * cs));
      const d = Math.hypot(mx - x, my - y);
      if (d <= radius) out.push({ k: `${cx}_${cy}`, d });
    }
    return out.sort((a, b) => a.d - b.d).map((o) => o.k);
  }

  private async fetchChunk(key: string): Promise<void> {
    if (this.chunks.has(key) || this.loading.has(key)) return;
    this.loading.add(key);
    try {
      const buf = await loadMapFile(`${this.cityId}/c/${key}.bin`);
      const data = decodeChunk(buf, this.chunkSize);
      const { edges, grid } = this.indexEdges(data);
      this.chunks.set(key, { key, data, built: null, edges, grid, walkways: walkwaysOf(data, key) });
      this.buildQueue.push(key);
    } catch (e) {
      this.failures.set(key, (this.failures.get(key) ?? 0) + 1);
      console.warn('chunk load failed', key, e);
    } finally {
      this.loading.delete(key);
    }
  }

  private buildNow(key: string) {
    const c = this.chunks.get(key);
    if (!c || c.built) return;
    c.built = buildChunk(c.data, {
      chunkSize: this.chunkSize,
      texSize: this.quality.groundTexture,
      treeDensity: this.quality.treeDensity,
      hasSea: this.manifest.hasSea,
      tints: this.manifest.tints,
      shops: this.shopIndex.get(key) ?? new Map(),
      streetFurniture: true,
      noPier: this.manifest.landmarks.filter((l) => l.kind === 'archBridge').map((l) => ({ x: l.x, y: l.y, r: Number(l.params.span ?? 500) / 2 + 40 })),
      materials: this.materials,
    });
    this.near.add(c.built.group);
    this.parkedVersion++;
    const i = this.buildQueue.indexOf(key);
    if (i >= 0) this.buildQueue.splice(i, 1);
  }

  /** Stream chunks around the focus point; builds at most `budgetMs` per frame. */
  update(x: number, y: number, budgetMs = 6) {
    const want = this.keysAround(x, y, this.quality.viewDistance);
    const wantSet = new Set(want);
    for (const k of want) if (!this.chunks.has(k) && !this.loading.has(k) && (this.failures.get(k) ?? 0) < 3) void this.fetchChunk(k);
    // unload far chunks (with hysteresis)
    const keep = new Set(this.keysAround(x, y, this.quality.viewDistance + 260));
    let changed = false;
    for (const [k, c] of this.chunks) {
      if (keep.has(k)) continue;
      if (c.built) { this.near.remove(c.built.group); c.built.dispose(); this.parkedVersion++; }
      this.chunks.delete(k);
      changed = true;
    }
    // build nearest first within the frame budget
    const t0 = performance.now();
    this.buildQueue.sort((a, b) => (wantSet.has(a) ? 0 : 1) - (wantSet.has(b) ? 0 : 1) || this.distKey(a, x, y) - this.distKey(b, x, y));
    while (this.buildQueue.length && performance.now() - t0 < budgetMs) {
      const k = this.buildQueue[0];
      if (!this.chunks.has(k)) { this.buildQueue.shift(); continue; }
      this.buildNow(k);
      changed = true;
    }
    if (changed) this.refreshSkyline();
    if (this.seaNear) this.seaNear.position.set(x, 0, -y);
    this.updateLandmarks(x, y);
  }

  /** Landmarks live in the near scene when close (correct occlusion), else in the far scene. */
  private updateLandmarks(x: number, y: number) {
    for (const l of this.landmarks) {
      if (!l.settled && !l.water && this.isLoadedAt(l.x, l.y)) {
        l.obj.position.y = this.heightAt(l.x, l.y);
        l.obj.updateMatrix();
        l.settled = true;
      }
      const near = Math.hypot(l.x - x, l.y - y) < this.quality.viewDistance * 0.85;
      const parent = near ? this.near : this.far;
      if (l.obj.parent !== parent) parent.add(l.obj);
    }
  }

  farHeightAt(x: number, y: number): number {
    const f = this.farGrid;
    if (!f) return 0;
    const step = f.size / (f.n - 1);
    const fx = Math.max(0, Math.min(f.n - 1.001, (x + f.size / 2) / step));
    const fy = Math.max(0, Math.min(f.n - 1.001, (y + f.size / 2) / step));
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const g = (i: number, j: number) => { const v = f.h[j * f.n + i]; return Number.isNaN(v) ? 0 : v; };
    return (g(ix, iy) * (1 - tx) + g(ix + 1, iy) * tx) * (1 - ty) + (g(ix, iy + 1) * (1 - tx) + g(ix + 1, iy + 1) * tx) * ty;
  }

  private distKey(k: string, x: number, y: number) {
    const [cx, cy] = k.split('_').map(Number);
    const cs = this.chunkSize;
    return Math.hypot((cx + 0.5) * cs - x, (cy + 0.5) * cs - y);
  }

  get pendingBuilds() { return this.buildQueue.length + this.loading.size; }
  get loadedCount() { return this.chunks.size; }

  // ---------------------------------------------------------------- far scene
  private buildFar(buf: ArrayBuffer) {
    const far = decodeFar(buf);
    this.farGrid = { n: far.n, size: far.size, h: far.heights };
    const n = far.n, step = far.size / (n - 1), h0 = far.size / 2;
    const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3);
    const c = new THREE.Color();
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const k = j * n + i;
      const hv = far.heights[k];
      const sea = Number.isNaN(hv);
      const h = sea ? -2 : hv - 1.5;
      pos[k * 3] = -h0 + i * step;
      pos[k * 3 + 1] = h;
      pos[k * 3 + 2] = -(-h0 + j * step);
      if (sea) c.set('#2c6e8f');
      else if (hv > 600) c.set('#6d7f5c').lerp(new THREE.Color('#8b8f86'), Math.min(1, (hv - 600) / 600));
      else c.set('#7f9465').lerp(new THREE.Color('#5f7a4a'), Math.min(1, hv / 400));
      col.set([c.r, c.g, c.b], k * 3);
    }
    const idx: number[] = [];
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, cc = a + n, d = cc + 1;
      idx.push(a, b, d, a, d, cc);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }));
    mesh.name = 'farTerrain';
    this.far.add(mesh);
    if (this.manifest.hasSea) {
      const sea = new THREE.Mesh(new THREE.PlaneGeometry(90000, 90000).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x2c6e8f }));
      sea.position.y = -0.6;
      sea.name = 'farSea';
      this.far.add(sea);
    }
  }

  private buildSea() {
    const size = (this.quality.viewDistance + 400) * 2;
    this.seaNear = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), this.materials.water);
    this.seaNear.name = 'sea';
    this.near.add(this.seaNear);
  }

  private buildSkyline(buf: ArrayBuffer) {
    const boxes = decodeSkyline(buf);
    if (!boxes.length) return;
    const geo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const inst = new THREE.InstancedMesh(geo, mat, boxes.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), t = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    const c = new THREE.Color();
    const cs = this.manifest.chunkSize;
    boxes.forEach((b, i) => {
      q.setFromAxisAngle(up, b.angle);
      m4.compose(t.set(b.x, b.base - 0.5, -b.y), q, s.set(b.w, b.h + 0.5, b.l));
      inst.setMatrixAt(i, m4);
      const tint = b.tint > 0 ? this.manifest.tints[b.tint - 1] : null;
      c.set(tint ?? (b.kind === 4 || b.h > 40 ? '#9aa8b5' : '#b9ad9c'));
      inst.setColorAt(i, c);
      const key = `${Math.floor(b.x / cs)}_${Math.floor(b.y / cs)}`;
      let arr = this.skylineIndex.get(key);
      if (!arr) this.skylineIndex.set(key, (arr = []));
      arr.push(i);
    });
    inst.userData.m = Float32Array.from(inst.instanceMatrix.array as Float32Array);
    inst.name = 'skyline';
    this.skyline = inst;
    this.far.add(inst);
  }

  /** Hide skyline boxes whose real chunk is loaded in the near scene. */
  private refreshSkyline() {
    const inst = this.skyline;
    if (!inst) return;
    const orig = inst.userData.m as Float32Array;
    const arr = inst.instanceMatrix.array as Float32Array;
    arr.set(orig);
    for (const [k, c] of this.chunks) {
      if (!c.built) continue;
      const ids = this.skylineIndex.get(k);
      if (!ids) continue;
      for (const i of ids) for (let e = 0; e < 16; e++) arr[i * 16 + e] = 0;
    }
    inst.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- queries
  private chunkAt(x: number, y: number): LoadedChunk | undefined {
    const cs = this.chunkSize;
    return this.chunks.get(`${Math.floor(x / cs)}_${Math.floor(y / cs)}`);
  }

  isLoadedAt(x: number, y: number): boolean { return !!this.chunkAt(x, y)?.built; }

  heightAt(x: number, y: number): number {
    const c = this.chunkAt(x, y);
    if (!c) return 0;
    const step = this.chunkSize / (HGRID - 1);
    const fx = Math.max(0, Math.min(HGRID - 1.0001, (x - c.data.ox) / step));
    const fy = Math.max(0, Math.min(HGRID - 1.0001, (y - c.data.oy) / step));
    const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
    const h = c.data.heights;
    const a = h[iy * HGRID + ix], b = h[iy * HGRID + ix + 1], cc = h[(iy + 1) * HGRID + ix], d = h[(iy + 1) * HGRID + ix + 1];
    return (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty;
  }

  /** Water surface level at a point, or null on land. */
  waterAt(x: number, y: number): number | null {
    const c = this.chunkAt(x, y);
    if (!c) return null;
    const cell = this.chunkSize / 64;
    const i = Math.floor((x - c.data.ox) / cell), j = Math.floor((y - c.data.oy) / cell);
    if (!waterBit(c.data.waterMask, i, j)) return null;
    for (const r of c.data.water) if (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1) return r.level;
    return 0;
  }

  /** Walkable surface under (x, y) for something currently at height z (terrain or bridge deck). */
  groundAt(x: number, y: number, z: number): number {
    let g = this.heightAt(x, y);
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const c = this.chunks.get(`${cx + dx}_${cy + dy}`);
      const decks = c?.built?.decks;
      if (!decks) continue;
      for (let i = 0; i < decks.length; i += 7) {
        const ax = decks[i], ay = decks[i + 1], az = decks[i + 2], bx = decks[i + 3], by = decks[i + 4], bz = decks[i + 5], hw = decks[i + 6];
        const ddx = bx - ax, ddy = by - ay;
        const l2 = ddx * ddx + ddy * ddy;
        if (l2 < 1e-6) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * ddx + (y - ay) * ddy) / l2));
        const px = ax + t * ddx - x, py = ay + t * ddy - y;
        if (px * px + py * py > hw * hw) continue;
        const dz = az + (bz - az) * t;
        if (dz > g && dz <= z + 1.6) g = dz;
      }
    }
    return g;
  }

  private indexEdges(c: ChunkData) {
    const edges: number[] = [];
    const grid = new Map<number, number[]>();
    const cell = 16;
    for (const b of c.buildings) {
      const n = b.pts.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const x0 = b.pts[i * 2], y0 = b.pts[i * 2 + 1], x1 = b.pts[j * 2], y1 = b.pts[j * 2 + 1];
        const e = edges.length / 6;
        edges.push(x0, y0, x1, y1, b.minHeight, b.height);
        const gx0 = Math.floor(Math.min(x0, x1) / cell), gx1 = Math.floor(Math.max(x0, x1) / cell);
        const gy0 = Math.floor(Math.min(y0, y1) / cell), gy1 = Math.floor(Math.max(y0, y1) / cell);
        for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
          const key = gx * 100000 + gy;
          let list = grid.get(key);
          if (!list) grid.set(key, (list = []));
          list.push(e);
        }
      }
    }
    return { edges: new Float32Array(edges), grid };
  }

  /**
   * Push a circle (x, y, r) out of building walls and tree trunks. `zAboveGround` lets you walk
   * under elevated parts. Returns the corrected position.
   */
  collide(x: number, y: number, r: number, zAboveGround = 0): [number, number] {
    const cell = 16;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;
      const gx0 = Math.floor((x - r) / cell), gx1 = Math.floor((x + r) / cell);
      const gy0 = Math.floor((y - r) / cell), gy1 = Math.floor((y + r) / cell);
      const seen = new Set<string>();
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        for (const c of this.chunks.values()) {
          const list = c.grid.get(gx * 100000 + gy);
          if (!list) continue;
          for (const e of list) {
            const tag = c.key + ':' + e;
            if (seen.has(tag)) continue;
            seen.add(tag);
            const E = c.edges;
            const o = e * 6;
            if (E[o + 4] > zAboveGround + 1.8) continue; // elevated part: walk under it
            const ax = E[o], ay = E[o + 1], bx = E[o + 2], by = E[o + 3];
            const dx = bx - ax, dy = by - ay;
            const l2 = dx * dx + dy * dy;
            if (l2 < 1e-8) continue;
            const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
            const px = ax + t * dx, py = ay + t * dy;
            let ox = x - px, oy = y - py;
            const d = Math.hypot(ox, oy);
            if (d >= r) continue;
            if (d < 1e-6) { ox = dy; oy = -dx; }
            const len = Math.hypot(ox, oy) || 1;
            x = px + (ox / len) * r;
            y = py + (oy / len) * r;
            moved = true;
          }
        }
      }
      // parked cars (two circles each)
      const pc = this.chunkAt(x, y)?.built?.parked;
      if (pc) {
        for (let i = 0; i < pc.length; i += 5) {
          if (Math.abs(pc[i] - x) > 4 || Math.abs(pc[i + 1] - y) > 4) continue;
          if (this.removedParked.has(World.parkedKey(pc[i], pc[i + 1]))) continue;
          for (const s of [-1.15, 1.15]) {
            const ox = pc[i] + Math.cos(pc[i + 3]) * s, oy = pc[i + 1] + Math.sin(pc[i + 3]) * s;
            const dx = x - ox, dy = y - oy, rr = 0.85 + r;
            const d2 = dx * dx + dy * dy;
            if (d2 < rr * rr && d2 > 1e-8) { const d = Math.sqrt(d2); x = ox + (dx / d) * rr; y = oy + (dy / d) * rr; moved = true; }
          }
        }
      }
      // trunks
      const c = this.chunkAt(x, y);
      const tc = c?.built?.treeCircles;
      if (tc) {
        for (let i = 0; i < tc.length; i += 3) {
          const dx = x - tc[i], dy = y - tc[i + 1], rr = tc[i + 2] + r;
          const d2 = dx * dx + dy * dy;
          if (d2 < rr * rr && d2 > 1e-8) {
            const d = Math.sqrt(d2);
            x = tc[i] + (dx / d) * rr;
            y = tc[i + 1] + (dy / d) * rr;
            moved = true;
          }
        }
      }
      if (!moved) break;
    }
    // escape hatch: never stay embedded inside a footprint
    const c = this.chunkAt(x, y);
    if (c && zAboveGround < 1) {
      for (const b of c.data.buildings) {
        if (b.minHeight > 1.8) continue;
        if (pointInPoly(x, y, b.pts)) return [x, y]; // caller keeps last valid position
      }
    }
    return [x, y];
  }

  /** True if (x, y) is inside a building footprint at ground level. */
  insideBuilding(x: number, y: number): boolean {
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const c = this.chunks.get(`${cx + dx}_${cy + dy}`);
      if (!c) continue;
      for (const b of c.data.buildings) if (b.minHeight < 1.8 && pointInPoly(x, y, b.pts)) return true;
    }
    return false;
  }

  /** Raycast along the ground plane against building walls; returns distance fraction 0..1. */
  rayBlocked(x0: number, y0: number, x1: number, y1: number, zAboveGround: number): number {
    let best = 1;
    const cell = 16;
    const gx0 = Math.floor(Math.min(x0, x1) / cell), gx1 = Math.floor(Math.max(x0, x1) / cell);
    const gy0 = Math.floor(Math.min(y0, y1) / cell), gy1 = Math.floor(Math.max(y0, y1) / cell);
    const dx = x1 - x0, dy = y1 - y0;
    for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
      for (const c of this.chunks.values()) {
        const list = c.grid.get(gx * 100000 + gy);
        if (!list) continue;
        for (const e of list) {
          const E = c.edges, o = e * 6;
          if (E[o + 5] < zAboveGround) continue;
          const ex = E[o + 2] - E[o], ey = E[o + 3] - E[o + 1];
          const den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-9) continue;
          const t = ((E[o] - x0) * ey - (E[o + 1] - y0) * ex) / den;
          const u = ((E[o] - x0) * dy - (E[o + 1] - y0) * dx) / den;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && t < best) best = t;
        }
      }
    }
    return best;
  }

  static parkedKey(x: number, y: number) { return `${Math.round(x * 10)},${Math.round(y * 10)}`; }

  /** Parked cars in loaded chunks: [x, y, z, angle, seed] each, minus stolen ones. */
  parkedAll(): number[][] {
    const out: number[][] = [];
    for (const c of this.chunks.values()) {
      const p = c.built?.parked;
      if (!p) continue;
      for (let i = 0; i < p.length; i += 5) if (!this.removedParked.has(World.parkedKey(p[i], p[i + 1]))) out.push([p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4]]);
    }
    return out;
  }

  parkedNear(x: number, y: number, r: number): number[] | null {
    let best: number[] | null = null, bd = r;
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const p = this.chunks.get(`${cx + dx}_${cy + dy}`)?.built?.parked;
      if (!p) continue;
      for (let i = 0; i < p.length; i += 5) {
        const d = Math.hypot(p[i] - x, p[i + 1] - y);
        if (d < bd && !this.removedParked.has(World.parkedKey(p[i], p[i + 1]))) { bd = d; best = [p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4]]; }
      }
    }
    return best;
  }

  /** Speed cameras within r metres: [x, y, roadAngle, limit][]. */
  camerasNear(x: number, y: number, r: number): number[][] {
    const out: number[][] = [];
    const cs = this.chunkSize, n = Math.ceil(r / cs);
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    for (let dx = -n; dx <= n; dx++) for (let dy = -n; dy <= n; dy++) {
      const p = this.chunks.get(`${cx + dx}_${cy + dy}`)?.built?.cameras;
      if (!p) continue;
      for (let i = 0; i < p.length; i += 4) if (Math.hypot(p[i] - x, p[i + 1] - y) < r) out.push([p[i], p[i + 1], p[i + 2], p[i + 3]]);
    }
    return out;
  }

  /** Streets cars can drive on, from loaded chunks. */
  drivableNear(x: number, y: number, r: number): DriveRoad[] {
    const out: DriveRoad[] = [];
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    const k = Math.ceil(r / cs);
    for (let dx = -k; dx <= k; dx++) for (let dy = -k; dy <= k; dy++) {
      const c = this.chunks.get(`${cx + dx}_${cy + dy}`);
      if (!c?.built) continue;
      c.data.roads.forEach((rd, i) => {
        if (rd.tunnel || rd.cls > RoadClass.Service || rd.pts.length < 4) return;
        out.push({ id: `${c.key}:${i}`, pts: rd.pts, z: rd.z, oneway: rd.oneway, lanes: rd.lanes, speed: rd.speed, cls: rd.cls });
      });
    }
    return out;
  }

  /** Speed limit (km/h) of the street at (x, y), from OSM maxspeed. */
  speedLimitAt(x: number, y: number): number | null {
    const c = this.chunkAt(x, y);
    if (!c) return null;
    let best: number | null = null, bd = 14;
    for (const r of c.data.roads) {
      if (r.cls > RoadClass.Service || r.tunnel) continue;
      for (let i = 0; i < r.pts.length - 2; i += 2) {
        const ax = r.pts[i], ay = r.pts[i + 1], bx = r.pts[i + 2], by = r.pts[i + 3];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
        if (d < bd) { bd = d; best = r.speed; }
      }
    }
    return best;
  }

  entrancesNear(x: number, y: number, r: number): Entrance[] {
    const out: Entrance[] = [];
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    const k = Math.ceil(r / cs);
    for (let dx = -k; dx <= k; dx++) for (let dy = -k; dy <= k; dy++) {
      const c = this.chunks.get(`${cx + dx}_${cy + dy}`);
      for (const e of c?.built?.entrances ?? []) if (Math.abs(e.x - x) < r && Math.abs(e.y - y) < r) out.push(e);
    }
    return out;
  }

  homesNear(x: number, y: number, r: number): { x: number; y: number }[] {
    return this.entrancesNear(x, y, r).filter((e) => e.kind === 'house').map((e) => ({ x: e.x, y: e.y }));
  }

  entranceByKey(key: string): Entrance | null {
    const c = this.chunks.get(key.split(':')[0]);
    return c?.built?.entrances.find((e) => e.key === key) ?? null;
  }

  walkwaysNear(x: number, y: number, r: number): Walkway[] {
    const out: Walkway[] = [];
    const cs = this.chunkSize;
    const cx = Math.floor(x / cs), cy = Math.floor(y / cs);
    const k = Math.ceil(r / cs);
    for (let dx = -k; dx <= k; dx++) for (let dy = -k; dy <= k; dy++) {
      const c = this.chunks.get(`${cx + dx}_${cy + dy}`);
      if (c?.built) out.push(...c.walkways);
    }
    return out;
  }

  poisOf(kinds: string[]): Poi[] {
    return this.manifest.pois.filter((p) => kinds.includes(p.k));
  }

  streetName(x: number, y: number): string | null {
    const c = this.chunkAt(x, y);
    if (!c) return null;
    let best: string | null = null, bd = 30;
    for (const r of c.data.roads) {
      if (r.name === 0xffff || r.cls > 7) continue;
      for (let i = 0; i < r.pts.length - 2; i += 2) {
        const ax = r.pts[i], ay = r.pts[i + 1], bx = r.pts[i + 2], by = r.pts[i + 3];
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        const d = Math.hypot(ax + t * dx - x, ay + t * dy - y);
        if (d < bd) { bd = d; best = this.manifest.streets[r.name]; }
      }
    }
    return best;
  }

  suburbName(x: number, y: number): string | null {
    let best: string | null = null, bd = Infinity;
    for (const p of this.manifest.places) {
      if (p.k !== 'suburb') continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = p.n; }
    }
    return best;
  }

  /** All chunk data currently loaded (for the minimap). */
  loadedData(): ChunkData[] { return [...this.chunks.values()].map((c) => c.data); }

  dispose() {
    for (const c of this.chunks.values()) c.built?.dispose();
    this.chunks.clear();
  }
}

/** Sidewalks (offset both sides of streets) and footpaths, as walkable polylines. */
function walkwaysOf(c: ChunkData, key: string): Walkway[] {
  const out: Walkway[] = [];
  for (const r of c.roads) {
    if (r.tunnel || r.bridge) continue;
    if (r.cls === RoadClass.Footway || r.cls === RoadClass.Pedestrian) { out.push({ pts: r.pts, key }); continue; }
    if (r.cls < RoadClass.Primary || r.cls > RoadClass.Residential) continue;
    const off = Math.max(2, r.lanes) * 1.65 + 2.2;
    for (const side of [-1, 1]) {
      const n = r.pts.length / 2;
      const pts = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        const dx = r.pts[b * 2] - r.pts[a * 2], dy = r.pts[b * 2 + 1] - r.pts[a * 2 + 1];
        const len = Math.hypot(dx, dy) || 1;
        pts[i * 2] = r.pts[i * 2] + (-dy / len) * off * side;
        pts[i * 2 + 1] = r.pts[i * 2 + 1] + (dx / len) * off * side;
      }
      out.push({ pts, key });
    }
  }
  return out;
}

export interface DriveRoad {
  id: string;
  pts: Float32Array;
  z: Float32Array | null;
  oneway: boolean;
  lanes: number;
  speed: number;
  cls: number;
}
