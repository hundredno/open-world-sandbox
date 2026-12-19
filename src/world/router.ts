// Street routing for waypoints: A* over the city-wide street graph baked into routes.bin.
// Junctions are shared nodes; edges carry their road geometry so the route follows the streets.

export interface RouteGraph {
  nx: Float32Array; // node x
  ny: Float32Array; // node y
  adj: Int32Array[]; // node -> edge ids
  ea: Int32Array; // edge start node
  eb: Int32Array; // edge end node
  elen: Float32Array; // edge length (m)
  ecost: Float32Array; // weighted length (prefers proper roads)
  epts: Float32Array[]; // intermediate points (x,y pairs)
  grid: Map<number, number[]>; // 64 m cells -> edge ids (for snapping)
  /** edges in the main connected street network (snapping prefers these over isolated stubs) */
  main: Uint8Array;
}

const CELL = 64;
const gkey = (x: number, y: number) => Math.floor(x / CELL) * 100000 + Math.floor(y / CELL);

export function decodeRoutes(buf: ArrayBuffer): RouteGraph {
  const dv = new DataView(buf);
  let o = 4;
  const n = dv.getUint32(o, true); o += 4;
  const nx = new Float32Array(n), ny = new Float32Array(n);
  for (let i = 0; i < n; i++) { nx[i] = dv.getInt16(o, true) / 10; ny[i] = dv.getInt16(o + 2, true) / 10; o += 4; }
  const m = dv.getUint32(o, true); o += 4;
  const ea = new Int32Array(m), eb = new Int32Array(m), elen = new Float32Array(m), ecost = new Float32Array(m);
  const epts: Float32Array[] = [];
  const adjL: number[][] = Array.from({ length: n }, () => []);
  const grid = new Map<number, number[]>();
  for (let e = 0; e < m; e++) {
    const a = dv.getUint32(o, true), b = dv.getUint32(o + 4, true), cls = dv.getUint8(o + 8), np = dv.getUint16(o + 10, true);
    o += 12;
    const pts = new Float32Array(np * 2);
    for (let i = 0; i < np; i++) { pts[i * 2] = dv.getInt16(o, true) / 10; pts[i * 2 + 1] = dv.getInt16(o + 2, true) / 10; o += 4; }
    ea[e] = a; eb[e] = b; epts.push(pts);
    let len = 0, px = nx[a], py = ny[a];
    const visit = (x: number, y: number) => {
      len += Math.hypot(x - px, y - py);
      // index every ~32 m along the edge for snapping
      const k = gkey(x, y);
      let list = grid.get(k);
      if (!list) grid.set(k, (list = []));
      if (list[list.length - 1] !== e) list.push(e);
      px = x; py = y;
    };
    visit(nx[a], ny[a]);
    for (let i = 0; i < np; i++) visit(pts[i * 2], pts[i * 2 + 1]);
    visit(nx[b], ny[b]);
    elen[e] = len;
    // footpath-y classes cost a bit more so routes stick to streets you can see
    ecost[e] = len * (cls <= 5 ? 1 : cls === 6 ? 1.15 : 1.3);
    adjL[a].push(e);
    adjL[b].push(e);
  }
  // connected components: keep routes on the main network, not on isolated service-lane stubs
  const comp = new Int32Array(n).fill(-1);
  const sizes: number[] = [];
  for (let i = 0; i < n; i++) {
    if (comp[i] >= 0) continue;
    const c = sizes.length;
    let sz = 0;
    const st = [i];
    comp[i] = c;
    while (st.length) {
      const u = st.pop()!;
      sz++;
      for (const e of adjL[u]) { const v = ea[e] === u ? eb[e] : ea[e]; if (comp[v] < 0) { comp[v] = c; st.push(v); } }
    }
    sizes.push(sz);
  }
  const big = sizes.indexOf(Math.max(...sizes));
  const main = new Uint8Array(m);
  for (let e = 0; e < m; e++) main[e] = comp[ea[e]] === big ? 1 : 0;
  return { nx, ny, adj: adjL.map((l) => Int32Array.from(l)), ea, eb, elen, ecost, epts, grid, main };
}

function edgePoints(g: RouteGraph, e: number, forward: boolean): number[] {
  const out: number[] = [g.nx[g.ea[e]], g.ny[g.ea[e]]];
  const p = g.epts[e];
  for (let i = 0; i < p.length; i++) out.push(p[i]);
  out.push(g.nx[g.eb[e]], g.ny[g.eb[e]]);
  if (forward) return out;
  const rev: number[] = [];
  for (let i = out.length - 2; i >= 0; i -= 2) rev.push(out[i], out[i + 1]);
  return rev;
}

/** Closest point on any street to (x, y): edge id, the point, and the distance along the edge. */
export function snap(g: RouteGraph, x: number, y: number, maxR = 400): { e: number; px: number; py: number; along: number } | null {
  let best: { e: number; px: number; py: number; along: number } | null = null, bd = Infinity;
  for (let r = 0; r * CELL <= maxR && !best; r++) {
    const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      for (const e of g.grid.get((cx + dx) * 100000 + cy + dy) ?? []) {
        if (!g.main[e]) continue;
        const pts = edgePoints(g, e, true);
        let acc = 0;
        for (let i = 0; i < pts.length - 2; i += 2) {
          const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
          const sx = bx - ax, sy = by - ay, l2 = sx * sx + sy * sy || 1e-9, sl = Math.sqrt(l2);
          const t = Math.max(0, Math.min(1, ((x - ax) * sx + (y - ay) * sy) / l2));
          const qx = ax + t * sx, qy = ay + t * sy;
          const d = Math.hypot(qx - x, qy - y);
          if (d < bd) { bd = d; best = { e, px: qx, py: qy, along: acc + t * sl }; }
          acc += sl;
        }
      }
    }
    if (best && r > 0) break;
  }
  return best;
}

/** Street route from (x0,y0) to (x1,y1) as a polyline [x,y,...]; straight line if no route. */
export function route(g: RouteGraph, x0: number, y0: number, x1: number, y1: number): number[] {
  const s = snap(g, x0, y0), t = snap(g, x1, y1);
  if (!s || !t) return [x0, y0, x1, y1];
  if (s.e === t.e) {
    // same street: walk along it between the two snapped points
    const pts = edgePoints(g, s.e, true);
    const sub = slice(pts, Math.min(s.along, t.along), Math.max(s.along, t.along));
    if (s.along > t.along) reverse(sub);
    return [x0, y0, ...sub, x1, y1];
  }
  const n = g.nx.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prevEdge = new Int32Array(n).fill(-1);
  const heap = new MinHeap();
  const h = (i: number) => Math.hypot(g.nx[i] - t.px, g.ny[i] - t.py);
  // start: both ends of the snapped edge, costed by distance along it
  const sa = g.ea[s.e], sb = g.eb[s.e];
  dist[sa] = s.along; heap.push(sa, s.along + h(sa));
  const toB = g.elen[s.e] - s.along;
  if (toB < dist[sb]) { dist[sb] = toB; heap.push(sb, toB + h(sb)); }
  const ta = g.ea[t.e], tb = g.eb[t.e];
  const finishA = t.along, finishB = g.elen[t.e] - t.along;
  let bestEnd = -1, bestCost = Infinity;
  const closed = new Uint8Array(n);
  let guard = 0;
  while (heap.size && guard++ < 400000) {
    const [u, f] = heap.pop();
    if (closed[u]) continue;
    closed[u] = 1;
    if (f >= bestCost) break;
    if (u === ta && dist[u] + finishA < bestCost) { bestCost = dist[u] + finishA; bestEnd = u; }
    if (u === tb && dist[u] + finishB < bestCost) { bestCost = dist[u] + finishB; bestEnd = u; }
    for (const e of g.adj[u]) {
      const v = g.ea[e] === u ? g.eb[e] : g.ea[e];
      const nd = dist[u] + g.ecost[e];
      if (nd < dist[v]) { dist[v] = nd; prevEdge[v] = e; heap.push(v, nd + h(v)); }
    }
  }
  if (bestEnd < 0) return [x0, y0, x1, y1];
  // rebuild: target piece, then edges back to the start
  const chain: number[][] = [];
  const tpts = edgePoints(g, t.e, true);
  chain.unshift(bestEnd === ta ? slice(tpts, 0, t.along) : reverse(slice(tpts, t.along, g.elen[t.e])));
  let u = bestEnd;
  while (prevEdge[u] >= 0) {
    const e = prevEdge[u];
    const from = g.ea[e] === u ? g.eb[e] : g.ea[e];
    chain.unshift(edgePoints(g, e, g.ea[e] === from));
    u = from;
  }
  const spts = edgePoints(g, s.e, true);
  chain.unshift(u === sa ? reverse(slice(spts, 0, s.along)) : slice(spts, s.along, g.elen[s.e]));
  const out: number[] = [x0, y0];
  for (const c of chain) for (let i = 0; i < c.length; i += 2) {
    const lx = out[out.length - 2], ly = out[out.length - 1];
    if (Math.abs(lx - c[i]) > 0.05 || Math.abs(ly - c[i + 1]) > 0.05) out.push(c[i], c[i + 1]);
  }
  out.push(x1, y1);
  return out;
}

/** Portion of a polyline between two distances along it. */
function slice(pts: number[], d0: number, d1: number): number[] {
  const out: number[] = [];
  let acc = 0;
  for (let i = 0; i < pts.length - 2; i += 2) {
    const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
    const l = Math.hypot(bx - ax, by - ay);
    const s0 = Math.max(d0, acc), s1 = Math.min(d1, acc + l);
    if (s1 >= s0 && l > 0) {
      const t0 = (s0 - acc) / l, t1 = (s1 - acc) / l;
      if (!out.length) out.push(ax + (bx - ax) * t0, ay + (by - ay) * t0);
      out.push(ax + (bx - ax) * t1, ay + (by - ay) * t1);
    }
    acc += l;
  }
  return out;
}

function reverse(p: number[]): number[] {
  const r: number[] = [];
  for (let i = p.length - 2; i >= 0; i -= 2) r.push(p[i], p[i + 1]);
  p.length = 0;
  p.push(...r);
  return p;
}

export function polylineLength(p: number[]): number {
  let l = 0;
  for (let i = 0; i < p.length - 2; i += 2) l += Math.hypot(p[i + 2] - p[i], p[i + 3] - p[i + 1]);
  return l;
}

class MinHeap {
  private k: number[] = [];
  private v: number[] = [];
  get size() { return this.k.length; }
  push(node: number, pri: number) {
    this.k.push(node); this.v.push(pri);
    let i = this.k.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.v[p] <= this.v[i]) break;
      [this.k[p], this.k[i]] = [this.k[i], this.k[p]];
      [this.v[p], this.v[i]] = [this.v[i], this.v[p]];
      i = p;
    }
  }
  pop(): [number, number] {
    const top: [number, number] = [this.k[0], this.v[0]];
    const lk = this.k.pop()!, lv = this.v.pop()!;
    if (this.k.length) {
      this.k[0] = lk; this.v[0] = lv;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < this.k.length && this.v[l] < this.v[m]) m = l;
        if (r < this.k.length && this.v[r] < this.v[m]) m = r;
        if (m === i) break;
        [this.k[m], this.k[i]] = [this.k[i], this.k[m]];
        [this.v[m], this.v[i]] = [this.v[i], this.v[m]];
        i = m;
      }
    }
    return top;
  }
}
