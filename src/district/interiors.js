/* Indoor layouts (DEMO). One generic generator places a corridor spine along the
   main axis of any footprint polygon, rooms on both sides, a stair + lift core and
   doors to the nearest outdoor footway. A building only needs a room list, so new
   buildings are added by data, not by code.

   Room NAMES that come from public sources are noted in `t`; their POSITIONS on the
   floor are not known and are always generated (node.demo = 1). */
import { inRect } from '../core/model.js';

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** principal axis of a polygon (unit vector) via 2×2 covariance */
function axisOf(poly) {
  const n = poly.length;
  const mx = poly.reduce((s, p) => s + p[0], 0) / n, my = poly.reduce((s, p) => s + p[1], 0) / n;
  let xx = 0, xy = 0, yy = 0;
  poly.forEach(([x, y]) => { xx += (x - mx) ** 2; xy += (x - mx) * (y - my); yy += (y - my) ** 2; });
  const a = 0.5 * Math.atan2(2 * xy, xx - yy);
  return [Math.cos(a), Math.sin(a)];
}
/** distance from a point to the polygon boundary */
function edgeDist(poly, x, y) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % poly.length];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    d = Math.min(d, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return d;
}

/**
 * @param b      building (plan units, poly)
 * @param spec   { rooms:[{id, name, floor, type, s, t, v, side}], margin }
 * @param center a point inside the footprint (label point)
 * @param outdoor outdoor graph nodes [{id,x,y}] to attach doors to
 * @returns {nodes, edges, doors}
 */
export function genInterior(b, spec, center, outdoor) {
  const poly = b.poly, inside = (x, y, m) => inRect({ poly }, x, y) && edgeDist(poly, x, y) >= m;
  const [ux, uy] = axisOf(poly), vx = -uy, vy = ux;
  const M = spec.margin ?? 7;
  /* spine extent along the axis through the centre */
  let t0 = 0, t1 = 0;
  while (inside(center[0] + ux * (t1 + 2), center[1] + uy * (t1 + 2), M) && t1 < 400) t1 += 2;
  while (inside(center[0] - ux * (-t0 + 2), center[1] - uy * (-t0 + 2), M) && t0 > -400) t0 -= 2;
  const span = t1 - t0, step = Math.max(9, Math.min(16, span / 5));
  const ts = [];
  for (let t = t0; t <= t1 + 0.01; t += span / Math.max(1, Math.round(span / step))) ts.push(t);
  const nodes = [], edges = [], doors = [], fill = [];
  const pre = b.id;
  const lv = (l) => `${pre}-L${l}`;
  /* room slots: both sides of each spine node, as far out as fits (≥ 5 units) */
  const slots = [];
  ts.forEach((t, i) => {
    const sx = center[0] + ux * t, sy = center[1] + uy * t;
    [1, -1].forEach((side) => {
      let o = 0;
      while (inside(sx + vx * side * (o + 1), sy + vy * side * (o + 1), 3) && o < 40) o += 1;
      if (o >= 5) { const dep = Math.min(o, 24) - 1.5; slots.push({ i, side, x: sx + vx * side * (1.5 + dep / 2), y: sy + vy * side * (1.5 + dep / 2), depth: dep, ox: sx, oy: sy }); }
    });
  });
  slots.sort((a, b) => a.i - b.i || a.side - b.side);
  const cell = (span / Math.max(1, ts.length - 1)) * 0.86; // room length along the corridor
  const mid = ts.reduce((bi, t, i) => (Math.abs(t) < Math.abs(ts[bi]) ? i : bi), 0);
  for (let l = b.levels[0]; l <= b.levels[1]; l++) {
    ts.forEach((t, i) => nodes.push({ id: `${lv(l)}-s${i}`, k: 'cross', x: center[0] + ux * t, y: center[1] + uy * t, b: b.id, floor: l }));
    for (let i = 1; i < ts.length; i++) edges.push({ a: `${lv(l)}-s${i - 1}`, b: `${lv(l)}-s${i}`, name: 'Коридор', kind: 'corridor' });
    /* core next to the middle spine node: stairs (offset per level) and a lift */
    const cx = center[0] + ux * ts[mid], cy = center[1] + uy * ts[mid];
    const sOff = ((l - b.levels[0]) % 2) * 3.2;
    nodes.push({ id: `${lv(l)}-st`, k: 'cross', x: cx + ux * (4 + sOff) - vx * 3, y: cy + uy * (4 + sOff) - vy * 3, b: b.id, floor: l, type: 'stairs' });
    nodes.push({ id: `${lv(l)}-el`, k: 'cross', x: cx - ux * 4 - vx * 3, y: cy - uy * 4 - vy * 3, b: b.id, floor: l, type: 'elevator' });
    edges.push({ a: `${lv(l)}-st`, b: `${lv(l)}-s${mid}`, name: 'К лестнице', kind: 'corridor' }, { a: `${lv(l)}-el`, b: `${lv(l)}-s${mid}`, name: 'К лифту', kind: 'corridor' });
    if (l > b.levels[0]) {
      edges.push({ a: `${lv(l - 1)}-st`, b: `${lv(l)}-st`, name: `Лестница: ${l} → ${l + 1} этаж`, kind: 'stairs', st: 1 });
      edges.push({ a: `${lv(l - 1)}-el`, b: `${lv(l)}-el`, name: 'Лифт', kind: 'elevator' });
    }
    /* rooms on this level */
    const rooms = spec.rooms.filter((r) => (r.floor ?? 0) === l);
    const free = slots.filter((s) => !(s.i === mid && s.side === -1)); // the core sits there
    const fpOf = (s) => { const hl = cell / 2, d0 = 1.5, d1 = 1.5 + s.depth; return [[-hl, d0], [hl, d0], [hl, d1], [-hl, d1]].map(([a, c]) => [s.ox + ux * a + vx * s.side * c, s.oy + uy * a + vy * s.side * c]); };
    const usedSlots = new Set();
    rooms.forEach((r, k) => usedSlots.add(free[Math.min(free.length - 1, Math.floor(((k + 0.5) * free.length) / Math.max(rooms.length, 1)))]));
    /* the other slots get neutral blocks (unnamed DEMO rooms), so the floor reads as a plan */
    free.forEach((s) => { if (!usedSlots.has(s)) fill.push({ b: b.id, level: l, fp: fpOf(s) }); });
    rooms.forEach((r, k) => {
      /* spread the rooms evenly along the whole corridor */
      const s = free[Math.min(free.length - 1, Math.floor(((k + 0.5) * free.length) / Math.max(rooms.length, 1)))];
      if (!s) return;
      const dup = rooms.length > free.length ? Math.floor(k / free.length) : 0;
      const fp = dup ? null : fpOf(s);
      nodes.push({
        id: r.id, k: 'place', x: s.x + ux * dup * 4, y: s.y + uy * dup * 4, b: b.id, floor: l, ...(fp ? { fp } : {}),
        n: r.name, s: r.s || '', t: r.t || '', type: r.type || 'other', v: r.v || 15, demo: 1, ...(r.hours ? { hours: r.hours } : {}),
      });
      edges.push({ a: `${lv(l)}-s${s.i}`, b: r.id, name: 'Проход', kind: 'corridor' });
    });
  }
  /* doors on the ground level: the outdoor footway node nearest to each spine end and the middle */
  const lo = b.levels[0];
  const want = spec.doors ?? 2;
  const ends = [0, ts.length - 1, mid].slice(0, Math.max(1, want));
  const used = new Set();
  ends.forEach((i) => {
    const sx = center[0] + ux * ts[i], sy = center[1] + uy * ts[i];
    let best = null, bd = Infinity;
    outdoor.forEach((o) => {
      if (used.has(o.id) || inRect({ poly }, o.x, o.y, 1.5)) return;
      const d = dist([sx, sy], [o.x, o.y]);
      if (d < bd && d < (spec.doorReach ?? 70)) { bd = d; best = o; }
    });
    if (!best) return;
    used.add(best.id);
    edges.push({ a: best.id, b: `${lv(lo)}-s${i}`, name: `Вход: ${b.short || b.name}`, kind: 'path' });
    doors.push(best.id);
  });
  return { nodes, edges, doors, fill };
}

/** the sphere: a central core and a ring corridor on every level */
export function genSphere(b, spec, outdoor, sc, ringR) {
  const S = b.sphere, nodes = [], edges = [], doors = [];
  const pre = b.id;
  for (let l = b.levels[0]; l <= b.levels[1]; l++) {
    const r = ringR(l);
    const ring = [];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      ring.push(`${pre}-L${l}-r${i}`);
      nodes.push({ id: ring[i], k: 'cross', x: S.cx + Math.cos(a) * r, y: S.cy + Math.sin(a) * r, b: b.id, floor: l });
    }
    ring.forEach((id, i) => edges.push({ a: id, b: ring[(i + 1) % 8], name: 'Кольцевой коридор', kind: 'corridor' }));
    nodes.push({ id: `${pre}-L${l}-st`, k: 'cross', x: S.cx - 3 + ((l % 2) * 2.5), y: S.cy - 2.5, b: b.id, floor: l, type: 'stairs' });
    nodes.push({ id: `${pre}-L${l}-el`, k: 'cross', x: S.cx + 3, y: S.cy + 2.5, b: b.id, floor: l, type: 'elevator' });
    edges.push({ a: `${pre}-L${l}-st`, b: ring[4], name: 'К лестнице', kind: 'corridor' }, { a: `${pre}-L${l}-el`, b: ring[0], name: 'К лифту', kind: 'corridor' });
    if (l > b.levels[0]) {
      edges.push({ a: `${pre}-L${l - 1}-st`, b: `${pre}-L${l}-st`, name: `Лестница: ${l} → ${l + 1} уровень`, kind: 'stairs', st: 1 });
      edges.push({ a: `${pre}-L${l - 1}-el`, b: `${pre}-L${l}-el`, name: 'Лифт', kind: 'elevator' });
    }
    spec.rooms.filter((x) => (x.floor ?? 0) === l).forEach((room, k) => {
      const i = (2 + k * 3) % 8, a = (i / 8) * Math.PI * 2 + Math.PI / 8, rr = r * 0.6;
      nodes.push({ id: room.id, k: 'place', x: S.cx + Math.cos(a) * rr, y: S.cy + Math.sin(a) * rr, b: b.id, floor: l, n: room.name, s: room.s || '', t: room.t || '', type: room.type || 'other', v: room.v || 15, demo: 1 });
      edges.push({ a: ring[i], b: room.id, name: 'Проход', kind: 'corridor' });
    });
  }
  /* doors: nearest footway nodes in 3 directions */
  const lo = b.levels[0];
  [0, 3, 5].forEach((i) => {
    const id = `${pre}-L${lo}-r${i}`, n = nodes.find((x) => x.id === id);
    let best = null, bd = Infinity;
    outdoor.forEach((o) => {
      if (doors.includes(o.id) || inRect(b, o.x, o.y, 2)) return;
      const d = Math.hypot(o.x - n.x, o.y - n.y);
      if (d < bd && d < 60) { bd = d; best = o; }
    });
    if (best) {
      edges.push({ a: best.id, b: id, name: `Вход: ${b.short || b.name}`, kind: 'path' });
      doors.push(best.id);
    }
  });
  return { nodes, edges, doors };
}
