/* Spatial model shared by the renderer, the route layer and walk mode:
   plan ↔ world coordinates, procedural terrain, floor heights (with the animated
   "exploded" offset) and building walls with door openings.

   Walls are derived from data: wherever a graph edge crosses a building outline,
   a door opening is cut. The same wall segments are rendered and used for collisions
   in walk mode, so what you see is what blocks you. */

import { FLOOR_H, PLAN_W, PLAN_H, inRect, outlineAt, levelHeight } from '../core/model.js';

export const EXPLODE_GAP = 9; // extra metres between floors in exploded view
export const DOOR_W = 3.4; // metres

export function makeWorld(ev) {
  const sc = ev.widthM / 1000;
  const W = PLAN_W * sc, D = PLAN_H * sc;
  const toW = (x, y) => ({ x: (x - PLAN_W / 2) * sc, z: (y - PLAN_H / 2) * sc });
  const toPlan = (X, Z) => ({ x: X / sc + PLAN_W / 2, y: Z / sc + PLAN_H / 2 });
  const B = {};
  ev.buildings.forEach((b) => (B[b.id] = b));

  /* ---- terrain: inverse-distance weighting of outdoor node heights, baked into a grid ---- */
  const ctrl = ev.nodes.filter((n) => !n.b && !(n.floor || 0)).map((n) => ({ ...toW(n.x, n.y), h: n.z || 0 }));
  const hasRelief = ctrl.some((c) => c.h);
  const GX = 120, GZ = Math.round((120 * D) / W);
  const grid = new Float32Array((GX + 1) * (GZ + 1));
  const margin = 0.25;
  const x0 = -W / 2 - W * margin, z0 = -D / 2 - D * margin, gw = W * (1 + 2 * margin), gd = D * (1 + 2 * margin);
  if (hasRelief) {
    const fall = Math.max(W, D) * 0.12;
    for (let j = 0; j <= GZ; j++)
      for (let i = 0; i <= GX; i++) {
        const X = x0 + (gw * i) / GX, Z = z0 + (gd * j) / GZ;
        let s = 0, ws = 0, near = Infinity;
        for (const c of ctrl) {
          const d2 = (c.x - X) ** 2 + (c.z - Z) ** 2;
          near = Math.min(near, d2);
          const w = 1 / (d2 + 25) ** 1.4;
          s += w * c.h;
          ws += w;
        }
        // fade relief to 0 far from any node so the map edge stays flat
        const f = Math.max(0, 1 - Math.sqrt(near) / (fall * 2.5));
        grid[j * (GX + 1) + i] = ws ? (s / ws) * f : 0;
      }
  }
  const terrain = (X, Z) => {
    if (!hasRelief) return 0;
    const fx = Math.max(0, Math.min(GX, ((X - x0) / gw) * GX)), fz = Math.max(0, Math.min(GZ, ((Z - z0) / gd) * GZ));
    const i = Math.min(GX - 1, Math.floor(fx)), j = Math.min(GZ - 1, Math.floor(fz)), u = fx - i, v = fz - j;
    const g = (a, b) => grid[b * (GX + 1) + a];
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
  };

  const world = {
    ev, sc, W, D, toW, toPlan, terrain, hasRelief, B,
    explode: 0, // 0..1, animated
    bounds: { x0, z0, gw, gd },
    buildingBase(b) {
      const c = toW(b.x, b.y);
      return terrain(c.x, c.z);
    },
    levelOffset(level) {
      return level * EXPLODE_GAP * this.explode;
    },
    floorY(b, level) {
      return this.buildingBase(b) + levelHeight(b, level) + this.levelOffset(level);
    },
    /** world position of a graph node (y = walking surface) */
    nodePos(n) {
      if (n._lerp) {
        const a = this.nodePos(n._lerp.a), b = this.nodePos(n._lerp.b), f = n._lerp.f;
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f };
      }
      const p = toW(n.x, n.y), lv = n.floor || 0;
      const b = n.b && B[n.b];
      if (b) return { x: p.x, y: this.floorY(b, lv) + 0.02, z: p.z };
      if (lv) return { x: p.x, y: terrain(p.x, p.z) + lv * FLOOR_H + this.levelOffset(lv) + 0.02, z: p.z };
      return { x: p.x, y: terrain(p.x, p.z) + 0.02, z: p.z };
    },
    /** which building + level a world point is inside (for walk mode) */
    buildingAtW(X, Z, level) {
      const p = toPlan(X, Z);
      return ev.buildings.find((b) => level >= b.levels[0] && level <= b.levels[1] && inRect(b, p.x, p.y));
    },
  };
  world.walls = computeWalls(ev, world);
  return world;
}

/* ---- walls with door openings ---- */
function segIntersect(p, p2, q, q2) {
  const r = [p2[0] - p[0], p2[1] - p[1]], s = [q2[0] - q[0], q2[1] - q[1]];
  const den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((q[0] - p[0]) * s[1] - (q[1] - p[1]) * s[0]) / den, u = ((q[0] - p[0]) * r[1] - (q[1] - p[1]) * r[0]) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? u : null; // u = position along the wall
}

/** walls[bid][level] = [{a:{x,z}, b:{x,z}}] in world metres (plan rotation applied) */
export function computeWalls(ev, world) {
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  const out = {};
  ev.buildings.forEach((b) => {
    if (b.kind === 'pavilion') return;
    out[b.id] = {};
    /* only edges with one end in this building can open a door */
    const mine = ev.edges.filter((e) => (N[e.a] && N[e.a].b === b.id) || (N[e.b] && N[e.b].b === b.id));
    for (let level = b.levels[0]; level <= b.levels[1]; level++) {
      const cs = outlineAt(b, level, world.sc);
      const segs = [];
      for (let k = 0; k < cs.length; k++) {
        const p = cs[k], p2 = cs[(k + 1) % cs.length];
        const lenPlan = Math.hypot(p2[0] - p[0], p2[1] - p[1]), len = lenPlan * world.sc;
        const gaps = [];
        mine.forEach((e) => {
          const A = N[e.a], Bn = N[e.b];
          if (!A || !Bn) return;
          const ain = A.b === b.id && (A.floor || 0) === level, bin = Bn.b === b.id && (Bn.floor || 0) === level;
          if (ain === bin) return; // both inside or both outside this level
          const u = segIntersect([A.x, A.y], [Bn.x, Bn.y], p, p2);
          if (u != null) gaps.push(u * len);
        });
        gaps.sort((a, c) => a - c);
        let s = 0;
        const dir = [(p2[0] - p[0]) / lenPlan, (p2[1] - p[1]) / lenPlan];
        const at = (m) => world.toW(p[0] + (dir[0] * m) / world.sc, p[1] + (dir[1] * m) / world.sc);
        gaps.forEach((g) => {
          const e0 = g - DOOR_W / 2;
          if (e0 > s + 0.3) segs.push({ a: at(s), b: at(e0) });
          s = Math.max(s, g + DOOR_W / 2);
        });
        if (len > s + 0.3) segs.push({ a: at(s), b: at(len) });
      }
      out[b.id][level] = segs;
    }
  });
  return out;
}

/** circle (walker) vs wall segment push-out, in world XZ */
export function collideCircle(px, pz, r, segs) {
  let x = px, z = pz;
  for (const s of segs) {
    const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - s.a.x) * dx + (z - s.a.z) * dz) / l2));
    const cx = s.a.x + dx * t, cz = s.a.z + dz * t, ddx = x - cx, ddz = z - cz, d = Math.hypot(ddx, ddz);
    const rr = r + (s.r || 0.15);
    if (d < rr && d > 1e-6) {
      x = cx + (ddx / d) * rr;
      z = cz + (ddz / d) * rr;
    }
  }
  return { x, z };
}
