/* The EXPO district base map: real OpenStreetMap geometry (osm-expo.json, built by
   scripts/osm-import.mjs) + the interactive key buildings + DEMO interiors.

   The result is a regular schema-v2 event object (nodes/edges/buildings…) with an
   extra `context` (non-interactive buildings, roads, areas) so the whole existing
   engine — routing, 3D scene, walk mode — works on it unchanged.

   Accuracy labels: acc 'real' (OSM geometry), 'approx' (height, floor count, sphere
   proportions), 'demo' (interiors, room positions). */
import OSM from './osm-expo.json' with { type: 'json' };
import { clean, inRect, levelHeight } from '../core/model.js';
import { genInterior, genSphere } from './interiors.js';

export const DISTRICT_ID = 'expo-district';
export const OSM_META = OSM.meta;
const SC = OSM.meta.widthM / 1000; // metres per plan unit

import { KEY, ROOMS, FLOORS8 } from './places.js';
export { KEY };

/* ---------- geometry helpers ---------- */
const centroidOf = (poly) => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
function labelPoint(poly) {
  const c = centroidOf(poly);
  if (inRect({ poly }, c[0], c[1])) return c;
  /* concave (petal): walk from the centroid towards the farthest vertex until inside */
  let best = c, bd = -1;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  for (let i = 1; i < 16; i++) for (let j = 1; j < 16; j++) {
    const x = Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 16, y = Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 16;
    if (!inRect({ poly }, x, y)) continue;
    let d = Infinity;
    for (let k = 0; k < poly.length; k++) {
      const [ax, ay] = poly[k], [bx, by] = poly[(k + 1) % poly.length], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(x - ax - dx * t, y - ay - dy * t));
    }
    if (d > bd) { bd = d; best = [x, y]; }
  }
  return best;
}

/** trees: jittered grid inside park/grass areas, away from roads and buildings */
function plantTrees(ctx) {
  const R = (() => { let s = 1234567; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
  const cell = 12; // plan units, spatial hash for road segments
  const grid = new Map();
  const put = (x, y, seg) => { const k = Math.floor(x / cell) + ':' + Math.floor(y / cell); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(seg); };
  ctx.roads.forEach((r) => {
    const hw = r.w / SC / 2 + 2.2;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const seg = { a, b, hw };
      for (let t = 0; t <= L; t += cell / 2) put(a[0] + ((b[0] - a[0]) * t) / (L || 1), a[1] + ((b[1] - a[1]) * t) / (L || 1), seg);
      put(b[0], b[1], seg);
    }
  });
  const nearRoad = (x, y) => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of grid.get(cx + i + ':' + (cy + j)) || []) {
      const dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy || 1e-9, t = Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (y - s.a[1]) * dy) / l2));
      if (Math.hypot(x - s.a[0] - dx * t, y - s.a[1] - dy * t) < s.hw) return true;
    }
    return false;
  };
  const out = [];
  ctx.areas.filter((a) => a.k === 'park' || a.k === 'grass').forEach((a) => {
    const xs = a.poly.map((p) => p[0]), ys = a.poly.map((p) => p[1]);
    const step = a.k === 'park' ? 7 : 9.5;
    for (let x = Math.min(...xs); x < Math.max(...xs); x += step) for (let y = Math.min(...ys); y < Math.max(...ys); y += step) {
      const px = x + (R() - 0.5) * step * 0.8, py = y + (R() - 0.5) * step * 0.8;
      if (px < -150 || px > 1150 || py < -150 || py > 770) continue;
      if (R() < 0.35 || !inRect({ poly: a.poly }, px, py) || nearRoad(px, py)) continue;
      if (ctx.blds.some((b) => b.bb[0] - 3 < px && px < b.bb[2] + 3 && b.bb[1] - 3 < py && py < b.bb[3] + 3 && inRect({ poly: b.poly }, px, py, 3))) continue;
      out.push([Math.round(px * 10) / 10, Math.round(py * 10) / 10, R() < 0.2 ? 1 : 0]);
    }
  });
  OSM.trees.forEach(([x, y]) => out.push([x, y, 0]));
  return out;
}

/* OSM sometimes maps one building twice (a relation and its outer way, or a building and a
   part with the same outline). Drawn twice, their coincident walls and roofs z-fight (flicker).
   Drop a context building that lies entirely inside another one and is not taller, i.e. it
   could never be seen anyway. Canopies (roof parts on columns) are left alone. */
const ctxHeight = (ob) => ob.height || (ob.levels ? ob.levels * 3.3 + 1 : ob.kind === 'apartments' || ob.kind === 'residential' ? 27 : ob.kind === 'construction' ? 6 : 8);
const isCanopy = (ob) => ob.kind === 'roof' || (ob.part && ob.minHeight);
const polyArea = (P) => Math.abs(P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
export function dedupeContext(list) {
  const order = list.map((ob, i) => ({ ob, i, a: polyArea(ob.poly) })).sort((x, y) => y.a - x.a || ctxHeight(y.ob) - ctxHeight(x.ob) || x.i - y.i); // the outer / taller copy wins
  const kept = [], drop = new Set();
  for (const { ob } of order) {
    if (isCanopy(ob)) continue;
    const [x0, y0, x1, y1] = ob.bb, h = ctxHeight(ob), m = ob.minHeight || 0;
    const dup = kept.some((k) => k.bb[0] - 0.5 <= x0 && k.bb[1] - 0.5 <= y0 && x1 <= k.bb[2] + 0.5 && y1 <= k.bb[3] + 0.5 &&
      h <= ctxHeight(k) + 0.01 && m >= (k.minHeight || 0) - 0.01 && ob.poly.every(([x, y]) => inRect({ poly: k.poly }, x, y, 0.5)));
    if (dup) drop.add(ob);
    else kept.push(ob);
  }
  for (let i = list.length - 1; i >= 0; i--) if (drop.has(list[i])) list.splice(i, 1);
  return drop.size;
}

let cache = null;
/** the district as a cleaned event object (memoised) */
export function getDistrict() {
  if (cache) return cache;
  const nodes = [], edges = [], buildings = [], fill = [];
  /* outdoor graph */
  OSM.graph.nodes.forEach(([id, x, y]) => nodes.push({ id, k: 'cross', x, y }));
  OSM.graph.edges.forEach(([a, b, len, ni, fl, surf]) => edges.push({ a, b, len, name: OSM.graph.names[ni] || '', st: fl & 1 ? 1 : 0, lit: fl & 4 ? 0 : 1, ...(surf ? { surf } : {}), ...(fl & 2 ? { xnl: 0 } : {}) }));
  const outdoor = nodes.slice();
  /* bus stops as gates, linked to the nearest footway node */
  OSM.stops.forEach((s) => {
    let best = null, bd = Infinity;
    outdoor.forEach((o) => { const d = Math.hypot(o.x - s.x, o.y - s.y); if (d < bd) { bd = d; best = o; } });
    if (!best || bd > 40) return;
    /* OSM has no name for many stops: describe where they are relative to the sphere instead */
    const dx = s.x - 442, dy = s.y - 293, dM = Math.round((Math.hypot(dx, dy) * SC) / 50) * 50;
    const dir = ['к востоку', 'к юго-востоку', 'к югу', 'к юго-западу', 'к западу', 'к северо-западу', 'к северу', 'к северо-востоку'][((Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) % 8) + 8) % 8];
    nodes.push({ id: s.id, k: 'gate', x: s.x, y: s.y, n: s.name ? `Остановка «${s.name}»` : `Остановка ≈${dM} м ${dir} от сферы`, s: 'Остановка', t: 'Остановка общественного транспорта (OpenStreetMap)' });
    edges.push({ a: s.id, b: best.id, name: 'К остановке', len: Math.max(1, bd * SC) });
  });
  /* key buildings + interiors */
  const ctxB = [];
  OSM.buildings.forEach((ob) => {
    const key = KEY[ob.id];
    if (!key) {
      const xs = ob.poly.map((p) => p[0]), ys = ob.poly.map((p) => p[1]);
      ctxB.push({ ...ob, bb: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] });
      return;
    }
    const b = { ...key, poly: ob.poly, osm: ob.osm, desc: key.info.slice(0, 300) };
    if (key.sphere) {
      const [cx, cy] = centroidOf(ob.poly);
      b.sphere = { cx, cy, ...key.sphere };
    }
    buildings.push(b);
  });
  /* OSM building:parts that duplicate a key building in 3D (e.g. the 100 m prism standing in for the sphere)
     are drawn by the key building itself: drop tall parts whose centre lies inside a key footprint */
  for (let i = ctxB.length - 1; i >= 0; i--) {
    const ob = ctxB[i], [mx, my] = centroidOf(ob.poly);
    if ((ob.height || 0) > 12 && buildings.some((b) => inRect({ poly: b.poly }, mx, my))) ctxB.splice(i, 1);
  }
  dedupeContext(ctxB);
  const cleanB = clean({ nodes: [], edges: [], buildings }, 'x').buildings; // normalised (bbox etc.)
  cleanB.forEach((b) => {
    const spec = ROOMS[b.id];
    if (!spec) return;
    const lp = labelPoint(b.poly);
    const r = b.sphere
      ? genSphere(b, spec, outdoor, SC, (l) => {
        if (l === b.levels[0]) return 14 / SC;
        const y = levelHeight(b, l) + 1.2, S = b.sphere;
        return (Math.max(8, Math.sqrt(Math.max(0, S.R * S.R - (y - S.h) ** 2)) - 1.5) * 0.62) / SC;
      })
      : genInterior(b, spec, lp, outdoor);
    /* absolute height for the routing engine (absZ = z + floor·FLOOR_H) */
    r.nodes.forEach((n) => { if (b.levelY) n.z = levelHeight(b, n.floor) - n.floor * 4.2; });
    nodes.push(...r.nodes);
    edges.push(...r.edges);
    if (r.fill) fill.push(...r.fill);
  });
  const raw = {
    id: DISTRICT_ID, schema: 2, city: 'Астана', name: 'Район EXPO · Астана', place: 'EXPO, пр. Мангилик Ел', widthM: OSM.meta.widthM,
    category: 'it', date: '', start: 480, endT: 1320, published: true, owner: 'builtin', floors: FLOORS8,
    buildings: buildings.map((b) => ({ ...b })), zones: [], props: [], nodes, edges,
  };
  const ev = clean(raw, DISTRICT_ID, { max: true });
  ev.context = { blds: ctxB, roads: OSM.roads, areas: OSM.areas, fill };
  ev.context.trees = plantTrees(ev.context);
  ev.home = { x: 505, y: 245, d: 980, az: -0.45, pol: 0.9 };
  ev.meta = OSM.meta;
  cache = ev;
  return ev;
}

/** places & buildings for search (no 3D needed) */
export function searchIndex(ev = getDistrict()) {
  const out = [];
  ev.buildings.forEach((b) => out.push({ kind: 'building', id: b.id, title: b.name, sub: b.addr || '', text: [b.name, b.short, b.addr, ...(b.orgs || [])].join(' ').toLowerCase() }));
  ev.buildings.forEach((b) => (b.orgs || []).forEach((o) => out.push({ kind: 'org', id: b.id, title: o, sub: b.name, text: o.toLowerCase() })));
  ev.nodes.filter((n) => n.k === 'place' || n.k === 'gate').forEach((n) => {
    const b = ev.buildings.find((x) => x.id === n.b);
    out.push({ kind: n.k === 'gate' ? 'stop' : 'room', id: n.id, title: n.n, sub: b ? `${b.short || b.name} · ${n.floor + 1} этаж${n.demo ? ' · DEMO' : ''}` : 'Улица', text: [n.n, n.s, b && b.name].join(' ').toLowerCase() });
  });
  ev.context.blds.filter((b) => b.name).forEach((b) => out.push({ kind: 'ctx', id: b.id, title: b.name, sub: b.addr || 'OpenStreetMap', text: (b.name + ' ' + b.addr).toLowerCase(), x: (b.bb[0] + b.bb[2]) / 2, y: (b.bb[1] + b.bb[3]) / 2 }));
  return out;
}
