/* Route engine tests: run with `npm test` (Node's built-in test runner, no dependencies). */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clean, evCheck, BUILTIN, exportJSON } from '../src/core/model.js';
import { RouteEngine, buildModel, makeCtx } from '../src/nav/engine.js';

const ev = (id) => clean(BUILTIN.find((b) => b.id === id), id);
const state = (e, extra = {}) => ({
  sel: [], vis: Object.fromEntries(e.nodes.filter((n) => n.k === 'place').map((n) => [n.id, n.v])),
  start: e.start, limit: 600, ret: true, closed: new Set(), off: new Set(), mode: 'fast',
  age: 30, h: 170, w: 70, mob: 'free', rest: false, stepFree: false, ...extra,
});

test('all built-in events are valid and publishable', () => {
  for (const b of BUILTIN) {
    const e = clean(b, b.id);
    const c = evCheck(e);
    assert.ok(c.ok, b.id + ': ' + JSON.stringify(c.out.filter((x) => x[0] === 'bad')));
  }
});

test('demo: route to an upper floor uses the vertical connections of the graph', () => {
  const e = ev('horizon-fest-2026');
  const M = buildModel(e);
  const fast = makeCtx(M, false, new Set(), 'fast').sp('G1', 'CONF1');
  assert.ok(fast, 'path exists');
  const kinds = fast.edges.map((id) => M.EB[id].kind);
  assert.ok(kinds.includes('stairs') || kinds.includes('elevator'), 'climbs a floor: ' + kinds.join(','));
  assert.equal(M.NODES[fast.nodes.at(-1)].floor, 1);
});

test('demo: step-free route never uses stairs and reaches every floor', () => {
  const e = ev('horizon-fest-2026');
  const M = buildModel(e);
  const ctx = makeCtx(M, true, new Set(), 'nostairs');
  for (const target of ['CONF1', 'GAL', 'VR', 'STAGE', 'TERR1']) {
    const r = ctx.sp('G1', target);
    assert.ok(r, 'reachable without stairs: ' + target);
    assert.ok(r.edges.every((id) => !M.EB[id].st), 'no stairs to ' + target);
  }
  const g = ctx.sp('G1', 'GAL');
  const k = g.edges.map((id) => M.EB[id].kind);
  assert.ok(k.includes('ramp') || k.includes('elevator'), 'underground via ramp or elevator');
});

test('demo: accessible route to the hill stage is longer than the stairs shortcut', () => {
  const e = ev('horizon-fest-2026');
  const M = buildModel(e);
  const a = makeCtx(M, false, new Set(), 'fast').sp('X4', 'STAGE');
  const b = makeCtx(M, true, new Set(), 'nostairs').sp('X4', 'STAGE');
  assert.ok(a.edges.some((id) => M.EB[id].st));
  assert.ok(b.d > a.d, `step-free ${b.d} m > stairs ${a.d} m`);
});

test('optimizer finds the best order and respects fixed start times', () => {
  const e = ev('horizon-fest-2026');
  const S = state(e, { sel: ['STAGE2', 'CONF1', 'FOOD'], start: 780, limit: 300 });
  const eng = new RouteEngine(e, S);
  eng.compute();
  const r = eng.cur.r;
  assert.equal(r.tried, 6);
  assert.equal(r.res.order.length, 3);
  assert.equal(r.res.missed.length, 0, 'arrives before 14:00 and 16:00');
  assert.equal(r.res.legs.at(-1).to, 'G1', 'returns to the entrance');
});

test('closed edge forces a detour; closed place is excluded', () => {
  const e = ev('horizon-fest-2026');
  const M = buildModel(e);
  const idx = M.EDGES.find((x) => x.a === 'X1' && x.b === 'P').id;
  const S = state(e, { sel: ['HALL0', 'INFO'], closed: new Set([idx]), off: new Set(['INFO']) });
  const eng = new RouteEngine(e, S);
  eng.compute();
  assert.deepEqual(eng.cur.r.unr, ['INFO']);
  assert.ok(eng.cur.r.res.legs[0].edges.every((id) => id !== idx));
});

test('legacy v1 events keep working (no floors, single gate)', () => {
  const e = ev('stepnoy-zvuk');
  const S = state(e, { sel: ['D', 'S', 'L'], limit: 180 });
  const eng = new RouteEngine(e, S);
  eng.compute();
  assert.equal(eng.cur.r.res.order.length, 3);
  assert.equal(e.floors.length, 1);
});

test('walk simulation runs to completion', () => {
  const e = ev('kult-progulka');
  const S = state(e, { sel: ['D', 'O', 'P'], limit: 60 });
  const eng = new RouteEngine(e, S);
  assert.ok(eng.startWalk(1));
  for (let i = 0; i < 2000 && eng.L.ph !== 'done'; i++) eng.tick(0.5);
  assert.equal(eng.L.ph, 'done');
  assert.equal(eng.L.done.length, 3);
});

test('export → import round-trip preserves the 3D environment', () => {
  const e = ev('horizon-fest-2026');
  const j = JSON.parse(exportJSON(e));
  assert.equal(j.version, 2);
  const back = clean(j.event, 'x');
  assert.equal(back.buildings.length, e.buildings.length);
  assert.equal(back.floors.length, 3);
  assert.equal(back.nodes.length, e.nodes.length);
  assert.deepEqual(back.edges.map((x) => x.kind || ''), e.edges.map((x) => x.kind || ''));
});

test('validation catches disconnected floors and bad links', () => {
  const e = ev('horizon-fest-2026');
  e.edges = e.edges.filter((x) => !['stairs', 'elevator'].includes(x.kind) || !(x.a.startsWith('ST0') || x.b === 'ST1' || x.b === 'EL1'));
  const c = evCheck(e);
  assert.equal(c.ok, false);
  assert.ok(c.out.some(([k, t]) => k === 'bad' && /Верхняя галерея/.test(t)));
});

test('EXPO district: from the bus stop to CTF on the 3rd floor of AITU C1.1', () => {
  const e = ev('itfest-2026');
  const M = buildModel(e);
  const r = makeCtx(M, false, new Set(), 'fast').sp('G_BUS', 'IF_CTF');
  assert.ok(r, 'path exists');
  assert.equal(M.NODES[r.nodes.at(-1)].floor, 2);
  assert.ok(r.nodes.some((id) => M.NODES[id].b === 'c11'), 'goes through C1.1');
  const sf = makeCtx(M, true, new Set(), 'nostairs').sp('G_BUS', 'IF_CTF');
  assert.ok(sf && sf.edges.every((id) => !M.EB[id].st), 'step-free route uses the lift');
});

test('EXPO district: AITU ↔ МВЦ, every place reachable without stairs', () => {
  for (const id of ['itfest-2026', 'expo-navigator', 'aitu-open-day-2026', 'hub-demo-day-2026', 'aitu-game-jam-2026']) {
    const e = ev(id);
    const M = buildModel(e);
    const ctx = makeCtx(M, true, new Set(), 'nostairs');
    e.nodes.filter((n) => n.k === 'place').forEach((p) => assert.ok(ctx.sp('G_WEST', p.id), id + ': ' + p.id));
  }
  const e = ev('itfest-2026');
  const M = buildModel(e);
  const r = makeCtx(M, false, new Set(), 'fast').sp('IF_CP', 'IF_OPEN');
  assert.ok(r && M.NODES[r.nodes.at(-1)].b === 'mvc', 'from CP CUP (2nd floor AITU) to the МВЦ arena');
});

test('opening hours: arriving before a place opens means waiting, not visiting early', () => {
  const e = ev('itfest-2026');
  const eng = new RouteEngine(e, state(e, { sel: ['IF_CTF'], start: 480, gate: 'G_BUS' }));
  assert.equal(eng.M.NODES.IF_CTF.open, 630);
  eng.compute();
  const leg = eng.cur.r.res.legs[0];
  assert.equal(leg.to, 'IF_CTF');
  assert.ok(Math.abs(leg.arr + leg.wait - 630) < 0.01, 'visit starts at 10:30, got ' + (leg.arr + leg.wait));
  assert.equal(eng.cur.r.res.missed.length, 0);
});

/* ---------- W&D: route variants 1 / 2 / 3 ---------- */
test('up to three variants: distinct orders, the first is the best, sorted by finish time', () => {
  const e = ev('stepnoy-zvuk');
  const places = e.nodes.filter((n) => n.k === 'place' && n.fx == null).slice(0, 4).map((n) => n.id);
  const eng = new RouteEngine(e, state(e, { sel: places, ret: false }));
  eng.compute();
  const { alts, res } = eng.cur.r;
  assert.equal(alts.length, 3);
  assert.equal(alts[0], res, 'variant 1 is the chosen best route');
  assert.equal(new Set(alts.map((a) => a.order.join())).size, 3, 'three different orders');
  assert.ok(alts[0].end <= alts[1].end + 1e-6 && alts[1].end <= alts[2].end + 1e-6);
});

test('choosing variant 2 shows its order; my order has a single variant', () => {
  const e = ev('stepnoy-zvuk');
  const places = e.nodes.filter((n) => n.k === 'place' && n.fx == null).slice(0, 4).map((n) => n.id);
  const eng = new RouteEngine(e, state(e, { sel: places, ret: false, alt: 1 }));
  eng.compute();
  assert.equal(eng.cur.r.res, eng.cur.r.alts[1]);
  assert.equal(eng.cur.r.alt, 1);
  const mine = new RouteEngine(e, state(e, { sel: places, ret: false, ord: 'mine', alt: 2 }));
  mine.compute();
  assert.equal(mine.cur.r.alts.length, 1);
  assert.deepEqual(mine.cur.r.res.order, places);
});

test('a single stop has one variant', () => {
  const e = ev('kult-progulka');
  const eng = new RouteEngine(e, state(e, { sel: ['D'], alt: 2 }));
  eng.compute();
  assert.equal(eng.cur.r.alts.length, 1);
  assert.equal(eng.cur.r.alt, 0);
});

/* ---------- W&D: health and other situations slow the pace ---------- */
import { paceParts, COND } from '../src/nav/engine.js';
test('a situation multiplies the pace and is listed in the explanation', () => {
  const base = paceParts({ age: 30, h: 170, w: 70, mob: 'free' }).v;
  const p = paceParts({ age: 30, h: 170, w: 70, mob: 'free', cond: ['pregnant'] });
  assert.ok(Math.abs(p.v - base * COND.pregnant[1]) < 1e-9);
  assert.ok(p.parts.some((x) => x[0] === COND.pregnant[0]));
});

test('several situations add up but the pace never drops below 1.5 km/h', () => {
  const p = paceParts({ age: 80, h: 150, w: 120, mob: 'slow', cond: Object.keys(COND) });
  assert.ok(p.v >= 25, 'v ' + p.v);
  assert.ok(paceParts({ cond: ['nonsense'] }).parts.every((x) => x[0] !== undefined));
});

test('heart, breathing or pregnancy put rest stops into the route', () => {
  const e = ev('kult-progulka');
  const eng = new RouteEngine(e, state(e, { sel: ['D', 'O', 'P'], cond: ['heart'] }));
  eng.compute();
  assert.equal(eng.cur.o.rest, true);
  assert.ok(eng.cur.r.res.legs.some((g) => g.rest > 0), 'a rest stop is planned');
  const no = new RouteEngine(e, state(e, { sel: ['D', 'O', 'P'], cond: ['kids'] }));
  no.compute();
  assert.equal(!!no.cur.o.rest, false);
});
