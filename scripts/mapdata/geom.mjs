// Geometry helpers for the map bake (plain JS, Node).
export const EARTH_R = 6378137;

/** Equirectangular projection around a city centre: x = metres east, y = metres north. */
export function makeProj(lat0, lon0) {
  const ky = (Math.PI / 180) * EARTH_R;
  const kx = Math.cos((lat0 * Math.PI) / 180) * ky;
  return {
    toXY: (lat, lon) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLL: (x, y) => [lat0 + y / ky, lon0 + x / kx],
  };
}

export function polygonArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  }
  return -a / 2; // positive when CCW (x east, y north)
}

export function centroid(pts) {
  let cx = 0, cy = 0, a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const f = pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    cx += (pts[j][0] + pts[i][0]) * f;
    cy += (pts[j][1] + pts[i][1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-9) {
    let sx = 0, sy = 0;
    for (const p of pts) { sx += p[0]; sy += p[1]; }
    return [sx / pts.length, sy / pts.length];
  }
  a *= 0.5;
  return [cx / (6 * a), cy / (6 * a)];
}

export function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function perpDist(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Douglas–Peucker polyline simplification. */
export function simplify(pts, tol) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    let maxD = 0, idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(pts[i], pts[s], pts[e]);
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (maxD > tol && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Simplify a closed ring (first point not repeated). */
export function simplifyRing(ring, tol) {
  if (ring.length < 4) return ring.slice();
  // split at the point furthest from the first to keep the shape stable
  let far = 0, fd = -1;
  for (let i = 1; i < ring.length; i++) {
    const d = Math.hypot(ring[i][0] - ring[0][0], ring[i][1] - ring[0][1]);
    if (d > fd) { fd = d; far = i; }
  }
  const a = simplify(ring.slice(0, far + 1), tol);
  const b = simplify(ring.slice(far).concat([ring[0]]), tol);
  const out = a.concat(b.slice(1, -1));
  return out.length >= 3 ? out : ring.slice();
}

export function dedupe(pts, eps = 0.05) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > eps || Math.abs(q[1] - p[1]) > eps) out.push(p);
  }
  if (out.length > 2) {
    const f = out[0], l = out[out.length - 1];
    if (Math.abs(f[0] - l[0]) <= eps && Math.abs(f[1] - l[1]) <= eps) out.pop();
  }
  return out;
}

/** Liang–Barsky clip of segment to rect; returns [x0,y0,x1,y1] or null. */
export function clipSegment(x0, y0, x1, y1, minX, minY, maxX, maxY) {
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dy = y1 - y0;
  const p = [-dx, dx, -dy, dy];
  const q = [x0 - minX, maxX - x0, y0 - minY, maxY - y0];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [x0 + t0 * dx, y0 + t0 * dy, x0 + t1 * dx, y0 + t1 * dy];
}

/** Split a polyline into pieces per chunk. Returns Map key "cx_cy" -> array of polylines. */
export function splitPolylineByChunk(pts, size) {
  const out = new Map();
  const push = (cx, cy, a, b) => {
    const key = cx + '_' + cy;
    let lines = out.get(key);
    if (!lines) out.set(key, (lines = []));
    const last = lines[lines.length - 1];
    if (last && Math.abs(last[last.length - 1][0] - a[0]) < 1e-6 && Math.abs(last[last.length - 1][1] - a[1]) < 1e-6) last.push(b);
    else lines.push([a, b]);
  };
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const minCx = Math.floor(Math.min(x0, x1) / size), maxCx = Math.floor(Math.max(x0, x1) / size);
    const minCy = Math.floor(Math.min(y0, y1) / size), maxCy = Math.floor(Math.max(y0, y1) / size);
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const c = clipSegment(x0, y0, x1, y1, cx * size, cy * size, (cx + 1) * size, (cy + 1) * size);
        if (!c) continue;
        if (Math.hypot(c[2] - c[0], c[3] - c[1]) < 0.01) continue;
        push(cx, cy, [c[0], c[1]], [c[2], c[3]]);
      }
    }
  }
  return out;
}

/** Sutherland–Hodgman polygon clip to an axis-aligned rect. */
export function clipPolygonRect(pts, minX, minY, maxX, maxY) {
  const edges = [
    (p) => p[0] >= minX, (p) => p[0] <= maxX, (p) => p[1] >= minY, (p) => p[1] <= maxY,
  ];
  const inter = [
    (a, b) => { const t = (minX - a[0]) / (b[0] - a[0]); return [minX, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (maxX - a[0]) / (b[0] - a[0]); return [maxX, a[1] + t * (b[1] - a[1])]; },
    (a, b) => { const t = (minY - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), minY]; },
    (a, b) => { const t = (maxY - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), maxY]; },
  ];
  let out = pts;
  for (let e = 0; e < 4 && out.length; e++) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i], prev = input[(i + input.length - 1) % input.length];
      const cin = edges[e](cur), pin = edges[e](prev);
      if (cin) {
        if (!pin) out.push(inter[e](prev, cur));
        out.push(cur);
      } else if (pin) out.push(inter[e](prev, cur));
    }
  }
  return out;
}

/** Join way geometries into closed rings (for multipolygons). Input: arrays of [x,y]. */
export function assembleRings(ways) {
  const rings = [];
  const open = [];
  for (const w of ways) {
    if (w.length < 2) continue;
    const f = w[0], l = w[w.length - 1];
    if (f[0] === l[0] && f[1] === l[1]) rings.push(w.slice(0, -1));
    else open.push(w.slice());
  }
  const same = (a, b) => Math.abs(a[0] - b[0]) < 1e-7 && Math.abs(a[1] - b[1]) < 1e-7;
  while (open.length) {
    let cur = open.pop();
    let progress = true;
    while (progress) {
      progress = false;
      if (same(cur[0], cur[cur.length - 1]) && cur.length > 3) break;
      for (let i = 0; i < open.length; i++) {
        const w = open[i];
        const end = cur[cur.length - 1];
        if (same(end, w[0])) cur = cur.concat(w.slice(1));
        else if (same(end, w[w.length - 1])) cur = cur.concat(w.slice(0, -1).reverse());
        else if (same(cur[0], w[w.length - 1])) cur = w.slice(0, -1).concat(cur);
        else if (same(cur[0], w[0])) cur = w.slice(1).reverse().concat(cur);
        else continue;
        open.splice(i, 1);
        progress = true;
        break;
      }
    }
    if (same(cur[0], cur[cur.length - 1]) && cur.length > 3) rings.push(cur.slice(0, -1));
  }
  return rings;
}

/** Minimum-area oriented bounding box via rotating edges. Returns {cx, cy, w, l, angle}. */
export function orientedBox(pts) {
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(-ang), s = Math.sin(-ang);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
      const x = p[0] * c - p[1] * s, y = p[0] * s + p[1] * c;
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const area = (maxX - minX) * (maxY - minY);
    if (!best || area < best.area) {
      const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
      const ci = Math.cos(ang), si = Math.sin(ang);
      best = { area, cx: mx * ci - my * si, cy: mx * si + my * ci, w: maxX - minX, l: maxY - minY, angle: ang };
    }
  }
  if (best && best.l > best.w) {
    // normalise so w is the long side, angle along the long side
    best = { ...best, w: best.l, l: best.w, angle: best.angle + Math.PI / 2 };
  }
  return best;
}
