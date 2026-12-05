/* District (OpenStreetMap EXPO area): projection, data, graph, directions, events. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getDistrict, KEY } from '../src/district/district.js';
import { toPlan, toLatLon } from '../src/district/geo.js';
import { inRect } from '../src/core/model.js';
import { makeNav } from '../src/nav/directions.js';
import { makeCtx } from '../src/nav/engine.js';
import { validate, canEditDistrict, matchWhen, listDistrictEvents } from '../src/district/events.js';

const ev = getDistrict();
const nav = makeNav(ev);
const N = (id) => ev.nodes.find((n) => n.id === id);

test('projection: plan ↔ lat/lon round trip and known anchors', () => {
  const [lat, lon] = toLatLon(441.9, 292.8);
  const [x, y] = toPlan(lat, lon);
  assert.ok(Math.abs(x - 441.9) < 1e-6 && Math.abs(y - 292.8) < 1e-6);
  /* the sphere (OSM way 454857501) is ≈ 51.0890 N, 71.4159 E */
  assert.ok(Math.abs(lat - 51.0890) < 0.002 && Math.abs(lon - 71.4159) < 0.002, `${lat} ${lon}`);
});

test('key buildings come from OSM polygons with honest accuracy labels', () => {
  const ids = Object.values(KEY).map((k) => k.id).sort();
  assert.deepEqual(ev.buildings.map((b) => b.id).sort(), ids);
  ev.buildings.forEach((b) => {
    assert.ok(Array.isArray(b.poly) && b.poly.length >= 4, b.id + ' has a polygon');
    assert.ok(['real', 'approx', 'demo'].includes(b.acc), b.id + ' acc');
    assert.match(b.osm, /^(way|relation)\/\d+$/);
  });
  const alem = ev.buildings.find((b) => b.id === 'alem');
  assert.equal(alem.acc, 'approx');
  assert.ok(inRect(alem, alem.sphere.cx, alem.sphere.cy), 'sphere centre inside its footprint');
});

test('every DEMO room is flagged and lies inside its building', () => {
  const rooms = ev.nodes.filter((n) => n.k === 'place' && n.b);
  assert.ok(rooms.length >= 30);
  rooms.forEach((n) => {
    assert.equal(n.demo, 1, n.id + ' is DEMO');
    const b = ev.buildings.find((x) => x.id === n.b);
    assert.ok(inRect(b, n.x, n.y, 2), n.id + ' inside ' + b.id);
  });
});

test('all key rooms are reachable from every bus stop', () => {
  const ctx = makeCtx(nav.M, false, new Set(), 'fast');
  const stops = ev.nodes.filter((n) => n.k === 'gate');
  assert.ok(stops.length >= 5);
  ['aitu-353', 'aitu-open', 'mvc-arena', 'alem-top', 'hub-c46', 'hub-c35', 'c2-lobby'].forEach((t) => {
    stops.forEach((s) => assert.ok(ctx.sp(s.id, t), `${s.n} → ${t}`));
  });
});

test('A* returns the Dijkstra optimum and never beats the straight line', () => {
  const ctx = makeCtx(nav.M, false, new Set(), 'fast');
  const stop = ev.nodes.find((n) => n.k === 'gate');
  ['aitu-353', 'mvc-arena', 'alem-top', 'hub-c46'].forEach((t) => {
    const a = nav.astar(stop.id, t), d = ctx.sp(stop.id, t);
    assert.equal(Math.round(a.dist), Math.round(d.d), t);
    const A = N(stop.id), B = N(t);
    assert.ok(a.dist >= Math.hypot(A.x - B.x, A.y - B.y) * nav.M.sc - 1, t + ' ≥ straight line');
  });
});

test('directions: floors, entering the building, step-free alternative', () => {
  const stop = ev.nodes.find((n) => n.k === 'gate');
  const r = nav.route({ node: stop.id }, { node: 'aitu-353' });
  assert.ok(!r.err);
  const icons = r.steps.map((s) => s.icon);
  assert.equal(icons[0], 'start');
  assert.equal(icons[icons.length - 1], 'finish');
  assert.ok(icons.includes('enter'), 'enters AITU');
  assert.ok(icons.includes('stairs') || icons.includes('elevator'), 'goes up to the 3rd floor');
  assert.ok(r.steps.every((s) => s.dist >= 0));
  const sf = nav.route({ node: stop.id }, { node: 'aitu-353' }, { stepFree: true });
  assert.ok(!sf.err);
  assert.ok(!sf.edges.some((id) => nav.M.EB[id].st), 'no stairs when step-free');
  assert.ok(sf.steps.some((s) => s.icon === 'elevator'));
});

test('directions from a map point and to a whole building', () => {
  const r = nav.route({ x: 300, y: 500 }, { b: 'mvc' });
  assert.ok(!r.err);
  assert.ok(r.off > 0 && r.total > r.dist);
  assert.equal(N(r.nodes[r.nodes.length - 1]).b, 'mvc');
});

test('events: validation, ownership, date filters', () => {
  const ok = { title: 'Встреча', cat: 'ai', date: '2026-12-04', start: 600, end: 660, sessions: [{ place: { node: 'aitu-hall' } }] };
  assert.equal(validate(ok), null);
  assert.ok(validate({ ...ok, end: 500 }));
  assert.ok(validate({ ...ok, sessions: [] }));
  assert.ok(validate({ ...ok, reg: 'javascript:alert(1)' }));
  const builtin = listDistrictEvents().find((e) => e.id === 'itfest-2026');
  assert.equal(canEditDistrict(builtin, { id: 'u1' }), false);
  assert.equal(canEditDistrict({ owner: 'u1' }, { id: 'u1' }), true);
  assert.equal(canEditDistrict({ owner: 'u2' }, { id: 'u1' }), false);
  assert.equal(canEditDistrict({ owner: 'u1' }, null), false);
  assert.ok(matchWhen(builtin, 'today', '2026-12-05'), 'multi-day event is on its second day');
  assert.ok(matchWhen(builtin, 'tomorrow', '2026-12-04'));
  assert.ok(!matchWhen(builtin, 'today', '2026-12-06'));
  /* every session of a built-in event points at an existing place */
  listDistrictEvents().filter((e) => e.builtin).forEach((e) => e.sessions.forEach((s) => assert.ok(N(s.place.node), `${e.id}: ${s.place.node}`)));
});

test('dedupeContext drops a building hidden inside a taller or equal copy, keeps parts that stick out', async () => {
  const { dedupeContext } = await import('../src/district/district.js');
  const sq = (x0, y0, s) => [[x0, y0], [x0 + s, y0], [x0 + s, y0 + s], [x0, y0 + s]];
  const mk = (id, poly, o = {}) => ({ id, poly, bb: [poly[0][0], poly[0][1], poly[2][0], poly[2][1]], kind: 'yes', ...o });
  const list = [
    mk('a', sq(0, 0, 10), { height: 20 }),
    mk('a-copy', sq(0, 0, 10), { height: 20 }),
    mk('inner-low', sq(2, 2, 3), { height: 10 }),
    mk('inner-tower', sq(2, 2, 3), { height: 40 }),
    mk('canopy', sq(1, 1, 5), { kind: 'roof', part: true, minHeight: 5, height: 6 }),
  ];
  assert.equal(dedupeContext(list), 2);
  assert.deepEqual(list.map((b) => b.id), ['a', 'inner-tower', 'canopy']);
});
