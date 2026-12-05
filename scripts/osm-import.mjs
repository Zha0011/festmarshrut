#!/usr/bin/env node
/* OpenStreetMap snapshot of the EXPO district (Astana) for the 3D map.

   Run:  node scripts/osm-import.mjs            (downloads from the Overpass API)
         node scripts/osm-import.mjs --raw f.json (re-processes a saved Overpass response)

   Output: src/district/osm-expo.json — projected to the app's plan coordinates
   (0..1000 × 0..620 units, widthM = 1600 → 1 unit = 1.6 m), simplified, with the
   pedestrian graph already built. The app never calls OSM at runtime.

   Data © OpenStreetMap contributors, available under the Open Database License (ODbL).
   https://www.openstreetmap.org/copyright */
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(ROOT, 'src/district/osm-expo.json');

/* ---------- projection: local equirectangular around the EXPO site ---------- */
export const LAT0 = 51.0895, LON0 = 71.4175;
export const WIDTH_M = 1600, PLAN_W = 1000, PLAN_H = 620;
const SC = WIDTH_M / PLAN_W; // metres per plan unit
const KX = 111320 * Math.cos((LAT0 * Math.PI) / 180), KY = 110574;
const YC = 56; // metres south of LAT0 at the plan centre (fits МВЦ in the north and the bus stops in the south)
export const toPlan = (lat, lon) => [PLAN_W / 2 + ((lon - LON0) * KX) / SC, PLAN_H / 2 + (-(lat - LAT0) * KY - YC) / SC];
export const toLatLon = (x, y) => [LAT0 - ((y - PLAN_H / 2) * SC + YC) / KY, LON0 + ((x - PLAN_W / 2) * SC) / KX];
const MARGIN = 260 / SC; // fetch context beyond the plan, in plan units
const r1 = (v) => Math.round(v * 10) / 10;

/* ---------- geometry ---------- */
function dp(pts, tol) {
  if (pts.length < 3) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], L = Math.hypot(bx - ax, by - ay) || 1e-9;
    let md = -1, mi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((bx - ax) * (ay - pts[i][1]) - (ax - pts[i][0]) * (by - ay)) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
const plen = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
const centroid = (pts) => {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n], f = x0 * y1 - x1 * y0;
    a += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f;
  }
  if (Math.abs(a) < 1e-9) return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
  return [cx / (3 * a), cy / (3 * a)];
};
const inPlan = ([x, y], m = 0) => x >= m && x <= PLAN_W - m && y >= m && y <= PLAN_H - m;
const inFetch = ([x, y]) => x >= -MARGIN && x <= PLAN_W + MARGIN && y >= -MARGIN && y <= PLAN_H + MARGIN;
function closeRing(pts) {
  const p = pts.slice();
  if (p.length > 2 && p[0][0] === p[p.length - 1][0] && p[0][1] === p[p.length - 1][1]) p.pop();
  return p;
}
/** stitch multipolygon member ways into closed rings */
function rings(members) {
  const segs = members.filter((m) => m.geometry && (m.role === 'outer' || m.role === '')).map((m) => m.geometry.map((g) => [g.lat, g.lon]));
  const out = [];
  while (segs.length) {
    let ring = segs.shift();
    let grew = true;
    while (grew && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) {
      grew = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i], end = ring[ring.length - 1];
        const eq = (a, b) => a[0] === b[0] && a[1] === b[1];
        if (eq(s[0], end)) ring = ring.concat(s.slice(1));
        else if (eq(s[s.length - 1], end)) ring = ring.concat(s.slice(0, -1).reverse());
        else continue;
        segs.splice(i, 1);
        grew = true;
        break;
      }
    }
    out.push(ring);
  }
  return out;
}

/* ---------- download ---------- */
async function download() {
  const [s, w] = toLatLon(-MARGIN, PLAN_H + MARGIN), [n, e] = toLatLon(PLAN_W + MARGIN, -MARGIN);
  const bb = `${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)}`;
  const q = `[out:json][timeout:120];(
    way["building"](${bb}); relation["building"](${bb}); way["building:part"](${bb});
    way["highway"](${bb}); way["area:highway"](${bb});
    way["landuse"](${bb}); way["leisure"](${bb}); way["natural"](${bb}); way["amenity"="parking"](${bb});
    node["highway"="bus_stop"](${bb}); node["public_transport"="platform"](${bb});
    node["entrance"](${bb}); node["natural"="tree"](${bb});
  );out geom;`;
  const mirrors = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
  for (let attempt = 0; attempt < 6; attempt++) {
    const url = mirrors[attempt % mirrors.length];
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'festmarshrut-osm-import/1.0' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (res.ok) return res.json();
      console.warn(url, 'HTTP', res.status);
    } catch (e) {
      console.warn(url, e.message);
    }
    await new Promise((r) => setTimeout(r, 4000));
  }
  throw new Error('Overpass is unavailable, try again later');
}

/* ---------- processing ---------- */
const PED = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'living_street', 'service', 'residential', 'unclassified', 'track', 'corridor']);
const ROAD_W = { primary: 18, secondary: 15, tertiary: 11, primary_link: 8, secondary_link: 8, tertiary_link: 7, residential: 7, unclassified: 7, living_street: 6, service: 5, busway: 7, pedestrian: 6, footway: 2.6, path: 2, cycleway: 2.2, steps: 2.4, track: 3 };
const AREA = (t) => {
  if (t.natural === 'water' || t.water || t.landuse === 'reservoir' || t.landuse === 'basin') return 'water';
  if (t.amenity === 'parking' || t.landuse === 'garages') return 'parking';
  if (t['area:highway'] || (t.highway === 'pedestrian' && t.area === 'yes') || t.place === 'square') return 'plaza';
  if (t.leisure === 'pitch' || t.leisure === 'track') return 'pitch';
  if (t.leisure === 'playground') return 'sand';
  if (['park', 'garden', 'dog_park'].includes(t.leisure)) return 'park';
  if (['grass', 'meadow', 'village_green', 'recreation_ground', 'flowerbed', 'forest'].includes(t.landuse) || ['scrub', 'grassland', 'wood'].includes(t.natural)) return 'grass';
  return null;
};

export function processOSM(raw) {
  const els = raw.elements;
  const buildings = [], roads = [], areas = [], stops = [], trees = [], entrances = [];

  for (const x of els) {
    const t = x.tags || {};
    if (x.type === 'node') {
      const p = toPlan(x.lat, x.lon).map(r1);
      if (t.natural === 'tree' && inFetch(p)) trees.push(p);
      else if ((t.highway === 'bus_stop' || t.public_transport === 'platform') && inPlan(p, 2)) stops.push({ id: 'stop' + x.id, osm: 'node/' + x.id, name: t.name || '', x: p[0], y: p[1] });
      else if (t.entrance && inFetch(p)) entrances.push({ osm: 'node/' + x.id, x: p[0], y: p[1], ref: t.ref || '', kind: t.entrance });
      continue;
    }
    const isB = t.building || t['building:part'];
    let polys = [];
    if (x.type === 'way' && x.geometry) polys = [x.geometry.map((g) => [g.lat, g.lon])];
    else if (x.type === 'relation') polys = rings(x.members || []);

    if (isB) {
      polys.forEach((ring, ri) => {
        const pts = dp(closeRing(ring.map(([la, lo]) => toPlan(la, lo))), 0.25).map((p) => p.map(r1));
        if (pts.length < 3 || !inFetch(centroid(pts))) return;
        const lv = parseFloat(t['building:levels']), h = parseFloat(t.height), mh = parseFloat(t.min_height);
        buildings.push({
          id: (x.type === 'way' ? 'w' : 'r') + x.id + (ri ? '_' + ri : ''), osm: x.type + '/' + x.id,
          name: t['name:ru'] || t.name || '', nameKk: t['name:kk'] || '', kind: t.building || 'part', part: !!t['building:part'] || t.building === 'roof',
          levels: Number.isFinite(lv) ? lv : null, height: Number.isFinite(h) ? h : null, minHeight: Number.isFinite(mh) ? mh : null,
          colour: t['building:colour'] || '', material: t['building:material'] || '', roofColour: t['roof:colour'] || '', roofMaterial: t['roof:material'] || '',
          addr: [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', '),
          amenity: t.amenity || t.office || t.shop || '', website: t.website || '', poly: pts,
        });
      });
      continue;
    }
    const area = AREA(t);
    if (area && polys.length && (x.type === 'relation' || (x.geometry && x.geometry.length > 3 && x.geometry[0].lat === x.geometry.at(-1).lat && x.geometry[0].lon === x.geometry.at(-1).lon))) {
      polys.forEach((ring) => {
        const pts = dp(closeRing(ring.map(([la, lo]) => toPlan(la, lo))), 0.6).map((p) => p.map(r1));
        if (pts.length >= 3 && inFetch(centroid(pts))) areas.push({ k: area, poly: pts });
      });
      continue;
    }
    if (t.highway && x.geometry && !(t.area === 'yes')) {
      const pts = dp(x.geometry.map((g) => toPlan(g.lat, g.lon)), 0.4).map((p) => p.map(r1));
      if (!pts.some(inFetch)) continue;
      const cls = t.highway;
      roads.push({ cls, name: t['name:ru'] || t.name || '', w: ROAD_W[cls] || 4, crossing: t.footway === 'crossing' || t.crossing ? 1 : 0, bridge: t.bridge ? 1 : 0, pts });
    }
  }

  /* ---------- pedestrian graph from OSM nodes ---------- */
  const ways = els.filter((x) => x.type === 'way' && x.tags && PED.has(x.tags.highway) && x.tags.area !== 'yes' && x.tags.foot !== 'no' && x.tags.access !== 'private' && x.nodes && x.geometry);
  const use = new Map();
  ways.forEach((w) => w.nodes.forEach((id, i) => use.set(id, (use.get(id) || 0) + (i === 0 || i === w.nodes.length - 1 ? 2 : 1))));
  const G = new Map(); // osm node id -> {x,y}
  const E = [];
  const label = (t) => t.name ? t['name:ru'] || t.name : t.footway === 'crossing' || t.crossing ? 'Пешеходный переход' : t.highway === 'steps' ? 'Лестница' : t.highway === 'cycleway' ? 'Вело-пешеходная дорожка' : t.highway === 'footway' && t.footway === 'sidewalk' ? 'Тротуар' : ['service', 'residential', 'unclassified', 'living_street'].includes(t.highway) ? 'Проезд' : 'Пешеходная дорожка';
  ways.forEach((w) => {
    const t = w.tags;
    const P = w.geometry.map((g) => toPlan(g.lat, g.lon));
    /* split at junctions and at plan-boundary crossings */
    let run = [];
    const flush = () => {
      if (run.length >= 2) {
        const pts = run.map((r) => r.p);
        const lenM = plen(pts) * SC;
        const kept = dp(pts, 1.2 / SC);
        const ids = [];
        let k = 0;
        for (const r of run) if (k < kept.length && r.p === kept[k]) { ids.push(r.id); G.set(r.id, r.p); k++; }
        /* split the true length over the simplified pieces proportionally */
        const pieceLen = kept.slice(1).map((p, i) => Math.hypot(p[0] - kept[i][0], p[1] - kept[i][1]));
        const tot = pieceLen.reduce((a, b) => a + b, 0) || 1;
        for (let i = 1; i < ids.length; i++)
          if (ids[i] !== ids[i - 1]) E.push({ a: ids[i - 1], b: ids[i], len: Math.max(0.5, (lenM * pieceLen[i - 1]) / tot), name: label(t), st: t.highway === 'steps' ? 1 : 0, cross: t.footway === 'crossing' || t.crossing ? 1 : 0, lit: t.lit === 'no' ? 0 : 1, surf: ['unpaved', 'gravel', 'dirt', 'ground', 'compacted'].includes(t.surface) ? 'gravel' : t.surface === 'grass' ? 'grass' : t.surface === 'paving_stones' || t.surface === 'sett' ? 'tile' : 'smooth' });
      }
      run = [];
    };
    w.nodes.forEach((id, i) => {
      const p = P[i];
      if (!inPlan(p, 1.5)) { flush(); return; }
      run.push({ id, p });
      if (i > 0 && i < w.nodes.length - 1 && use.get(id) > 1) { flush(); run.push({ id, p }); }
    });
    flush();
  });
  /* keep the largest connected component */
  const adj = new Map();
  E.forEach((e, i) => { [e.a, e.b].forEach((n) => { if (!adj.has(n)) adj.set(n, []); }); adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); });
  const comp = new Map();
  let best = null, bestN = 0, ci = 0;
  for (const n of adj.keys()) {
    if (comp.has(n)) continue;
    const q = [n];
    comp.set(n, ci);
    let cnt = 0;
    while (q.length) {
      const u = q.pop();
      cnt++;
      for (const v of adj.get(u)) if (!comp.has(v)) { comp.set(v, ci); q.push(v); }
    }
    if (cnt > bestN) { bestN = cnt; best = ci; }
    ci++;
  }
  const seen = new Set();
  const gEdges = E.filter((e) => comp.get(e.a) === best && comp.get(e.b) === best).filter((e) => {
    const k = e.a < e.b ? e.a + ':' + e.b : e.b + ':' + e.a;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const gIds = new Set(gEdges.flatMap((e) => [e.a, e.b]));
  const gNodes = [...gIds].map((id) => ['n' + id, r1(G.get(id)[0]), r1(G.get(id)[1])]);
  const names = [...new Set(gEdges.map((e) => e.name))];
  const graph = {
    nodes: gNodes,
    names,
    /* [a, b, lenMetres, nameIndex, flags] flags: 1 steps, 2 crossing, 4 unlit; surf as 5th */
    edges: gEdges.map((e) => ['n' + e.a, 'n' + e.b, Math.round(e.len * 10) / 10, names.indexOf(e.name), (e.st ? 1 : 0) | (e.cross ? 2 : 0) | (e.lit ? 0 : 4), e.surf === 'smooth' ? 0 : e.surf]),
  };
  return {
    meta: {
      source: 'OpenStreetMap via Overpass API', license: 'ODbL 1.0 — © OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright',
      fetched: raw.osm3s?.timestamp_osm_base || new Date().toISOString(), lat0: LAT0, lon0: LON0, yc: YC, widthM: WIDTH_M,
    },
    buildings, roads, areas, stops, trees, entrances, graph,
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--raw');
  const raw = i > 0 ? JSON.parse(readFileSync(process.argv[i + 1], 'utf8')) : await download();
  const out = processOSM(raw);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`buildings ${out.buildings.length}, roads ${out.roads.length}, areas ${out.areas.length}, stops ${out.stops.length}, trees ${out.trees.length}, graph ${out.graph.nodes.length} nodes / ${out.graph.edges.length} edges → ${OUT}`);
}
