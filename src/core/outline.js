// A room drawn from typed walls: lengths and the corner angle between each wall and the one before, as you'd measure
// them in the room (90° an ordinary corner, 270° an inside corner of an L, 135° a cut corner). The first wall runs
// along +X from the origin (or at dir degrees from +X, for a drawn room); the last wall is added to close the shape.
// Plan points are [x, z] in metres.
// Plain numbers in and out.

const D2R = Math.PI / 180;

/* corners from walls [{ len, ang }] (ang ignored on the first). Shifted so the least x and z are 0. err says why the
   walls don't make a room; then pts is null */
export function shapeCorners(walls) {
  if (!Array.isArray(walls) || walls.length < 2) return { pts: null, err: 'Add at least two walls.' };
  let x = 0,
    z = 0,
    h = +walls[0].dir || 0;
  const pts = [[0, 0]];
  walls.forEach((w, i) => {
    if (i) h += 180 - (+w.ang || 0);
    x += (+w.len || 0) * Math.cos(h * D2R);
    z += (+w.len || 0) * Math.sin(h * D2R);
    pts.push([x, z]);
  });
  const close = Math.hypot(x, z);
  if (close < 0.1) pts.pop();
  if (pts.length < 3) return { pts: null, err: 'The walls need to enclose a space.' };
  if (selfCrossing(pts)) return { pts: null, err: 'Two walls cross: check the lengths and corner angles.' };
  if (Math.abs(area(pts)) < 1) return { pts: null, err: 'The walls enclose less than 1 m² of floor.' };
  const mx = Math.min(...pts.map((p) => p[0])),
    mz = Math.min(...pts.map((p) => p[1]));
  return { pts: pts.map(([a, b]) => [r3(a - mx), r3(b - mz)]), err: null, close: close < 0.1 ? 0 : close };
}
const r3 = (v) => Math.round(v * 1000) / 1000 + 0;
/* signed area: positive when the corners run counter-clockwise in (x, z) */
export function area(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i],
      [x1, z1] = pts[(i + 1) % pts.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}
/* the shape's width (x) and length (z) */
export function bounds(pts) {
  return { W: Math.max(...pts.map((p) => p[0])), L: Math.max(...pts.map((p) => p[1])) };
}
/* each wall as { a, b, n }: its ends and the unit normal pointing into the room */
export function edges(pts) {
  const s = area(pts) > 0 ? 1 : -1;
  return pts.map((a, i) => {
    const b = pts[(i + 1) % pts.length],
      dx = b[0] - a[0],
      dz = b[1] - a[1],
      l = Math.hypot(dx, dz) || 1;
    return { a, b, n: [(-dz / l) * s, (dx / l) * s] };
  });
}
/* is (x, z) inside the shape (even-odd) */
export function inShape(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i],
      [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
/* (x, z) itself when inside, else the nearest point on the outline */
export function clampToShape(pts, x, z) {
  if (inShape(pts, x, z)) return [x, z];
  let best = null,
    bd = Infinity;
  for (const { a, b } of edges(pts)) {
    const dx = b[0] - a[0],
      dz = b[1] - a[1],
      t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1))),
      px = a[0] + t * dx,
      pz = a[1] + t * dz,
      d = (px - x) ** 2 + (pz - z) ** 2;
    if (d < bd) {
      bd = d;
      best = [px, pz];
    }
  }
  return best;
}
/* where the plan segment p→q first crosses segment a→b: the fraction along p→q, or null */
function cross(p, q, a, b) {
  const rx = q[0] - p[0],
    rz = q[1] - p[1],
    sx = b[0] - a[0],
    sz = b[1] - a[1],
    d = rx * sz - rz * sx;
  if (Math.abs(d) < 1e-12) return null;
  const t = ((a[0] - p[0]) * sz - (a[1] - p[1]) * sx) / d,
    u = ((a[0] - p[0]) * rz - (a[1] - p[1]) * rx) / d;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
function selfCrossing(pts) {
  const n = pts.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const t = cross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]);
      if (t != null) return true;
    }
  return false;
}
/* the distance from (x, z) along the unit direction (dx, dz) to the first wall, and that wall's index; null if none */
export function castPlan(pts, x, z, dx, dz) {
  let best = null;
  edges(pts).forEach(({ a, b }, i) => {
    const t = cross([x, z], [x + dx * 1e4, z + dz * 1e4], a, b);
    if (t != null && t > 1e-9 && (!best || t * 1e4 < best.d)) best = { d: t * 1e4, i };
  });
  return best;
}
/* the parts of the plan segment p→q inside the shape, as [[p0, q0], ...]: for floor grid lines */
export function clipToShape(pts, p, q) {
  const ts = [0, 1];
  for (const { a, b } of edges(pts)) {
    const t = cross(p, q, a, b);
    if (t != null) ts.push(t);
  }
  ts.sort((m, n) => m - n);
  const at = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
  const out = [];
  for (let i = 0; i + 1 < ts.length; i++) {
    if (ts[i + 1] - ts[i] < 1e-9) continue;
    const m = at((ts[i] + ts[i + 1]) / 2);
    if (inShape(pts, m[0], m[1])) out.push([at(ts[i]), at(ts[i + 1])]);
  }
  return out;
}
/* a wall test for drags, as boxHit: (a, b) → the fraction of a→b where a point would come within clr of a wall, or
   null. Each wall is moved clr into the room; only moves heading out through it count. A start outside the room (an old
   plan) moves freely */
export function shapeHit(pts, clr) {
  const E = edges(pts).map(({ a, b, n }) => ({
    a: [a[0] + n[0] * clr, a[1] + n[1] * clr],
    b: [b[0] + n[0] * clr, b[1] + n[1] * clr],
    n,
  }));
  return (a, b) => {
    if (!inShape(pts, a.x, a.z)) return null;
    let t = null;
    for (const e of E) {
      if ((b.x - a.x) * e.n[0] + (b.z - a.z) * e.n[1] >= 0) continue;
      const s = cross([a.x, a.z], [b.x, b.z], e.a, e.b);
      if (s != null && (t == null || s < t)) t = s;
    }
    return t;
  };
}
/* the typed walls for drawn corners [[x, z], ...] (as shapeCorners reads them): each wall's length and the corner
   angle before it, going round so that ordinary corners read 90°; the first wall keeps its direction (dir) and the
   last, closing wall is left out */
export function cornersToWalls(pts) {
  const P = area(pts) < 0 ? [pts[0], ...pts.slice(1).reverse()] : pts;
  const head = (i) => {
    const [a, b] = [P[i], P[(i + 1) % P.length]];
    return Math.atan2(b[1] - a[1], b[0] - a[0]) / D2R;
  };
  return P.slice(0, -1).map((a, i) => {
    const b = P[i + 1],
      len = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) * 1e6) / 1e6;
    if (!i) {
      const dir = Math.round(head(0) * 10) / 10 + 0;
      return dir ? { len, dir } : { len };
    }
    const turn = ((((head(i) - head(i - 1)) % 360) + 540) % 360) - 180;
    return { len, ang: Math.round((180 - turn) * 10) / 10 + 0 };
  });
}
