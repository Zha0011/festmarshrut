/* Walk-mode physics helpers — pure functions on plain {x, z} data, unit-tested.

   • SegGrid: a uniform grid over wall segments (and round obstacles) so a query
     touches only the few cells around the walker instead of thousands of walls.
   • collide(): pushes a circle (the walker) out of walls and obstacles.
   • rayBlock(): how far the third-person camera can stay behind the walker before
     a wall taller than the camera ray gets in the way.
   • spawnPoints(): start positions next to real entrances, checked to be outside
     every footprint. */
import { inRect } from '../core/model.js';

export class SegGrid {
  constructor(cell = 10) {
    this.cell = cell;
    this.map = new Map();
    this.count = 0;
  }
  key(i, j) { return i * 73856093 ^ j * 19349663; }
  cellsOf(x0, z0, x1, z1, fn) {
    const c = this.cell;
    for (let i = Math.floor(Math.min(x0, x1) / c); i <= Math.floor(Math.max(x0, x1) / c); i++)
      for (let j = Math.floor(Math.min(z0, z1) / c); j <= Math.floor(Math.max(z0, z1) / c); j++) fn(this.key(i, j));
  }
  /** wall segment {a:{x,z}, b:{x,z}, r?, h?, y0?}: h = top height (m, absolute), y0 = bottom */
  add(s) {
    this.count++;
    this.cellsOf(s.a.x, s.a.z, s.b.x, s.b.z, (k) => { if (!this.map.has(k)) this.map.set(k, []); this.map.get(k).push(s); });
    return this;
  }
  /** round obstacle {x, z, r} */
  addCircle(o) {
    this.count++;
    this.cellsOf(o.x - o.r, o.z - o.r, o.x + o.r, o.z + o.r, (k) => { if (!this.map.has(k)) this.map.set(k, []); this.map.get(k).push(o); });
    return this;
  }
  /** everything in the cells overlapping the box (deduplicated) */
  query(x0, z0, x1, z1) {
    const out = new Set();
    this.cellsOf(x0, z0, x1, z1, (k) => { const l = this.map.get(k); if (l) l.forEach((s) => out.add(s)); });
    return out;
  }
}

/** circle (x, z, r) pushed out of every wall / obstacle in the grid; two passes settle corners */
export function collide(x, z, r, grid) {
  for (let pass = 0; pass < 2; pass++) {
    const near = grid.query(x - r - 1, z - r - 1, x + r + 1, z + r + 1);
    let moved = false;
    for (const s of near) {
      if (s.a) {
        const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, l2 = dx * dx + dz * dz || 1e-9;
        const t = Math.max(0, Math.min(1, ((x - s.a.x) * dx + (z - s.a.z) * dz) / l2));
        const cx = s.a.x + dx * t, cz = s.a.z + dz * t, ex = x - cx, ez = z - cz, d = Math.hypot(ex, ez), rr = r + (s.r ?? 0.15);
        if (d < rr) {
          if (d > 1e-6) { x = cx + (ex / d) * rr; z = cz + (ez / d) * rr; }
          else { x = cx - (dz / Math.sqrt(l2)) * rr; z = cz + (dx / Math.sqrt(l2)) * rr; } // exactly on the wall: push along its normal
          moved = true;
        }
      } else {
        const ex = x - s.x, ez = z - s.z, d = Math.hypot(ex, ez), rr = r + s.r;
        if (d < rr && d > 1e-6) { x = s.x + (ex / d) * rr; z = s.z + (ez / d) * rr; moved = true; }
      }
    }
    if (!moved) break;
  }
  return { x, z };
}

/** moves from (x,z) by (dx,dz) in sub-steps no longer than r, colliding at each */
export function sweep(x, z, dx, dz, r, grid) {
  const L = Math.hypot(dx, dz), n = Math.max(1, Math.ceil(L / (r * 0.8)));
  for (let i = 0; i < n; i++) ({ x, z } = collide(x + dx / n, z + dz / n, r, grid));
  return { x, z };
}

function segHit(ax, az, bx, bz, s) {
  const rx = bx - ax, rz = bz - az, sx = s.b.x - s.a.x, sz = s.b.z - s.a.z;
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = s.a.x - ax, qz = s.a.z - az;
  const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}

/** fraction 0..1 of the camera ray a→b (with heights ay, by) that is free of walls taller than the ray */
export function rayBlock(grid, ax, az, ay, bx, bz, by) {
  let best = 1;
  for (const s of grid.query(ax, az, bx, bz)) {
    if (!s.a || s.h == null) continue;
    const t = segHit(ax, az, bx, bz, s);
    if (t == null || t >= best) continue;
    const y = ay + (by - ay) * t;
    if (y < s.h && y > (s.y0 ?? -1e9)) best = t;
  }
  return best;
}

/** start positions for the «Прогуляться» menu: in front of real entrances, outside every footprint */
export function spawnPoints(ev, world) {
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  const blds = [...ev.buildings.map((b) => ({ poly: b.poly, b })), ...(ev.context?.blds || []).filter((o) => !o.minHeight && o.kind !== 'roof').map((o) => ({ poly: o.poly }))];
  const inside = (x, y) => blds.some((o) => o.poly && inRect({ poly: o.poly }, x, y, 3 / world.sc));
  const out = [];
  /** the outdoor end of a door edge of building bid, moved a few metres away from the wall */
  const doorOf = (bid) => {
    for (const e of ev.edges) {
      const A = N[e.a], B = N[e.b];
      if (!A || !B) continue;
      const [inn, o] = A.b === bid && !B.b ? [A, B] : B.b === bid && !A.b ? [B, A] : [null, null];
      if (!inn || (inn.floor || 0) !== 0) continue;
      const L = Math.hypot(o.x - inn.x, o.y - inn.y) || 1;
      for (const m of [3, 6, 10, 15]) {
        const x = o.x + ((o.x - inn.x) / L) * (m / world.sc), y = o.y + ((o.y - inn.y) / L) * (m / world.sc);
        if (!inside(x, y)) return { x, y, face: Math.atan2(inn.x - o.x, inn.y - o.y) };
      }
    }
    return null;
  };
  const add = (id, label, p) => {
    if (!p) return;
    const q = world.toW(p.x, p.y);
    out.push({ id, label, x: q.x, z: q.z, yaw: p.face ?? 0 });
  };
  [['aitu', 'У входа в AITU'], ['alem', 'У сферы Нур Алем'], ['mvc', 'У входа в МВЦ EXPO']].forEach(([bid, label]) => { if (ev.buildings.some((b) => b.id === bid)) add(bid, label, doorOf(bid)); });
  /* central plaza: the outdoor node closest to the point between the sphere and the C pavilions */
  const alem = ev.buildings.find((b) => b.sphere);
  if (alem) {
    const R = alem.sphere.R / world.sc;
    let best = null, bd = Infinity;
    ev.nodes.forEach((n) => {
      if (n.b || n.k === 'place') return;
      const d = Math.hypot(n.x - alem.sphere.cx, n.y - (alem.sphere.cy + R * 1.6));
      if (d < bd && !inside(n.x, n.y)) { bd = d; best = n; }
    });
    if (best) add('plaza', 'Центральная площадь', { x: best.x, y: best.y, face: Math.atan2(alem.sphere.cx - best.x, alem.sphere.cy - best.y) });
  }
  return out;
}

/** is a world point inside any building footprint (key or context) */
export function insideFootprint(ev, world, X, Z, padM = 0) {
  const p = world.toPlan(X, Z), pad = padM / world.sc;
  return ev.buildings.some((b) => inRect(b, p.x, p.y, pad)) || (ev.context?.blds || []).some((o) => !o.minHeight && o.kind !== 'roof' && inRect({ poly: o.poly }, p.x, p.y, pad));
}
