/* «Мой план» on the district map: engine options (prebuilt model, plan windows,
   my order, auto time) and the plan model that turns sessions into stops. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { getDistrict } from '../src/district/district.js';
import { makeNav } from '../src/nav/directions.js';
import { RouteEngine } from '../src/nav/engine.js';

const ev = getDistrict();
const nav = makeNav(ev);
const START = nav.nearest(442, 330).id;
const state = (extra = {}) => ({
  sel: [], vis: {}, start: 600, limit: 600, ret: false, closed: new Set(), off: new Set(), mode: 'fast',
  ord: 'auto', auto: false, win: {}, age: 30, h: 170, w: 70, mob: 'free', rest: false, stepFree: false, gate: START, ...extra,
});
const engine = (extra) => new RouteEngine(ev, state(extra), nav.M);
const THREE = ['aitu-353', 'mvc-hall1', 'aitu-hall'];

test('engine reuses a prebuilt model and starts from any node', () => {
  const eng = engine();
  assert.equal(eng.M, nav.M);
  assert.equal(eng.S.gate, START);
  assert.ok(!nav.M.GATES.includes(START), 'the start is an ordinary path node, not a gate');
});

test('session windows come from the plan, not the shared model', () => {
  const eng = engine({ sel: ['mvc-arena'], vis: { 'mvc-arena': 30 }, win: { 'mvc-arena': { fx: 900 } } });
  eng.compute();
  const g = eng.cur.r.res.legs.find((l) => l.to === 'mvc-arena');
  assert.ok(g.wait > 0, 'waits for the start');
  assert.ok(Math.abs(g.arr + g.wait - 900) < 0.01);
  assert.equal(nav.M.NODES['mvc-arena'].fx ?? null, null, 'the shared model keeps no fixed start');
});

test('a window after closing marks the stop missed', () => {
  const eng = engine({ sel: ['aitu-hall'], vis: { 'aitu-hall': 20 }, win: { 'aitu-hall': { open: 540, close: 560 } } });
  eng.compute();
  assert.ok(eng.cur.r.res.missed.includes('aitu-hall'));
});

test('my order is kept as given', () => {
  const vis = Object.fromEntries(THREE.map((p) => [p, 20]));
  const mine = engine({ sel: THREE.slice(), vis, ord: 'mine' });
  mine.compute();
  assert.deepEqual(mine.cur.r.res.order, THREE);
  assert.equal(mine.cur.r.tried, 1);
  const auto = engine({ sel: THREE.slice(), vis: { ...vis } });
  auto.compute();
  assert.ok(auto.cur.r.res.end <= mine.cur.r.res.end + 1e-6);
});

test('re-planning in my order keeps the user order of the remaining stops', () => {
  /* the fastest order would group the AITU rooms: aitu-hall, aitu-353, … */
  const order = ['aitu-hall', 'mvc-hall1', 'aitu-353', 'mvc-arena'];
  const eng = engine({ sel: order.slice(), vis: Object.fromEntries(order.map((p) => [p, 20])), ord: 'mine' });
  assert.ok(eng.startWalk(0.5));
  for (let i = 0; i < 8; i++) eng.tick(0.25);
  const c = eng.replanCalc(eng.L.vp, null, true);
  assert.deepEqual(c.plan.order, order);
});

test('auto time fills the limit', () => {
  const eng = engine({ sel: THREE.slice(), vis: {}, limit: 180, auto: true });
  eng.compute();
  const r = eng.cur.r.res;
  assert.ok(r.total <= 180.01 && r.total >= 170, 'total ' + r.total);
  THREE.forEach((p) => assert.ok(eng.S.vis[p] >= 5));
});

test('auto time with an impossible limit stays at the floor', () => {
  const eng = engine({ sel: THREE.slice(), vis: {}, limit: 5, auto: true });
  eng.compute();
  THREE.forEach((p) => assert.ok(Number.isInteger(eng.S.vis[p]) && eng.S.vis[p] >= 5, p + ' ' + eng.S.vis[p]));
});

/* ---------- plan model (src/nav/plan.js) ---------- */
import { emptyPlan, addStop, removeStop, moveStop, defaultStart, engineState, restorePlan } from '../src/nav/plan.js';

const IT = 'itfest-2026'; // 2026-12-04: 1 = «Церемония открытия» 09:00–10:00 (mvc-arena), 2 = «Доклады» (mvc-arena), 3 = «Робо-полигон» 10:30–20:00
const D1 = new Date(2026, 11, 1); // a day before IT Fest: dates are the event's own
const PROFILE = { age: 30, h: 170, w: 70, mob: 'free', stepFree: false, rest: false };

test('a short session must be reached by its start', () => {
  const p = emptyPlan();
  assert.ok(addStop(p, nav, { ev: IT, i: 1 }, D1).ok);
  assert.equal(p.stops[0].node, 'mvc-arena');
  assert.deepEqual(p.stops[0].win, { fx: 540 });
  assert.equal(p.stops[0].min, 60);
  assert.equal(p.date, '2026-12-04');
});

test('a long session is a window with 30 minutes', () => {
  const p = emptyPlan();
  addStop(p, nav, { ev: IT, i: 3 }, D1);
  assert.deepEqual(p.stops[0].win, { open: 630, close: 1200 });
  assert.equal(p.stops[0].min, 30);
});

test('same room: the second session replaces the first', () => {
  const p = emptyPlan();
  addStop(p, nav, { ev: IT, i: 1 }, D1);
  const r = addStop(p, nav, { ev: IT, i: 2 }, D1);
  assert.equal(r.ok, true);
  assert.equal(p.stops.length, 1);
  assert.equal(r.replaced, 'Церемония открытия');
  assert.equal(p.stops[0].i, 2);
});

test('a session of another day is refused', () => {
  const p = emptyPlan();
  addStop(p, nav, { ev: IT, i: 1 }, D1);
  const r = addStop(p, nav, { ev: 'demo-alem-talk', i: 0 }, D1);
  assert.equal(r.ok, false);
  assert.match(r.msg, /4 декабря/);
  assert.equal(p.stops.length, 1);
});

test('the ninth stop is refused', () => {
  const p = emptyPlan();
  const rooms = nav.M.PLACES.slice(0, 9);
  rooms.slice(0, 8).forEach((node) => assert.ok(addStop(p, nav, { node }).ok));
  assert.equal(addStop(p, nav, { node: rooms[8] }).ok, false);
  assert.equal(p.stops.length, 8);
});

test('rooms and buildings get their default minutes; remove and move work', () => {
  const p = emptyPlan();
  addStop(p, nav, { node: 'mvc-arena' });
  addStop(p, nav, { b: ev.buildings[0].id });
  assert.equal(p.stops[0].min, 60); // node.v of the arena
  assert.equal(p.stops[1].min, 20);
  assert.equal(p.stops[1].win, undefined);
  moveStop(p, p.stops[1].node, -1);
  assert.equal(p.stops[0].min, 20);
  removeStop(p, 'mvc-arena');
  assert.equal(p.stops.length, 1);
});

test('default start time', () => {
  const p = emptyPlan();
  assert.equal(defaultStart(p, new Date(2026, 11, 4, 10, 7)), 600);
  addStop(p, nav, { ev: IT, i: 1 }, D1);
  assert.equal(defaultStart(p, new Date(2026, 11, 4, 10, 7)), 610);
  assert.equal(defaultStart(p, new Date(2026, 11, 1, 10, 7)), 520);
});

test('engine state follows the plan', () => {
  const p = emptyPlan();
  addStop(p, nav, { ev: IT, i: 3 }, D1);
  addStop(p, nav, { ev: IT, i: 1 }, D1);
  p.from = { x: 442, y: 330 };
  p.ord = 'mine';
  const { S, err } = engineState(p, PROFILE, nav, new Date(2026, 11, 1));
  assert.equal(err, undefined);
  assert.deepEqual(S.sel, ['mvc-hall1', 'mvc-arena']);
  assert.deepEqual(S.win['mvc-arena'], { fx: 540 });
  assert.equal(S.vis['mvc-hall1'], 30);
  assert.equal(S.gate, START);
  assert.equal(S.ord, 'mine');
  assert.equal(S.ret, false);
  assert.equal(S.age, 30);
});

test('a start far from every path is an error', () => {
  const p = emptyPlan();
  addStop(p, nav, { node: 'mvc-arena' });
  p.from = { x: -5000, y: -5000 };
  assert.ok(engineState(p, PROFILE, nav).err);
});

test('restore drops stops whose place is gone', () => {
  const p = restorePlan({ ...emptyPlan(), stops: [{ node: 'mvc-arena', title: 'Арена', min: 60 }, { node: 'no-such-node', title: 'x', min: 20 }] }, nav);
  assert.equal(p.stops.length, 1);
  assert.equal(restorePlan(null, nav).stops.length, 0);
});

test('a building entrance (not a room) can be a stop', () => {
  const bn = nav.buildingNode(ev.buildings[0].id, 500, 310);
  assert.ok(bn && !nav.M.PLACES.includes(bn));
  const eng = engine({ sel: [bn, 'mvc-arena'], vis: { [bn]: 20, 'mvc-arena': 20 } });
  eng.compute();
  assert.deepEqual(eng.cur.r.res.order.slice().sort(), [bn, 'mvc-arena'].sort());
});

test('during a multi-day event the plan is for today', () => {
  const p = emptyPlan();
  addStop(p, nav, { ev: IT, i: 1 }, new Date(2026, 11, 5, 9));
  assert.equal(p.date, '2026-12-05');
});

import { routeStops } from '../src/nav/legs.js';
test('the walk compass knows where each stop of a multi-leg route ends', () => {
  const legs = [{ to: 'b', nodes: ['a', 'x', 'b'] }, { to: 'c', nodes: ['b', 'y', 'z', 'c'] }, { to: 'a', exit: true, nodes: ['c', 'a'] }];
  const r = routeStops(legs);
  assert.deepEqual(r.nodes, ['a', 'x', 'b', 'y', 'z', 'c', 'a']);
  assert.deepEqual(r.stops, [{ i: 2, id: 'b', n: 1 }, { i: 5, id: 'c', n: 2 }, { i: 6, id: 'a', n: 3, exit: true }]);
  assert.deepEqual(routeStops([{ to: 'b', nodes: ['a', 'b'] }]).stops, [{ i: 1, id: 'b', n: 1 }]);
});

test('auto time never gives a stop more than its session lasts', () => {
  /* Тьюринг-арена 14:00–15:45: 105 minutes, however long the plan is */
  const sel = [...THREE, 'mvc-arena'];
  const eng = engine({ sel, vis: {}, start: 600, limit: 600, auto: true, win: { 'mvc-arena': { fx: 840 } }, cap: { 'mvc-arena': 105 } });
  eng.compute();
  assert.ok(eng.S.vis['mvc-arena'] <= 105, 'arena ' + eng.S.vis['mvc-arena']);
  ['aitu-353', 'mvc-hall1', 'aitu-hall'].forEach((p) => assert.ok(eng.S.vis[p] >= 60, 'the others fill the morning before 14:00: ' + p + ' ' + eng.S.vis[p]));
});

test('a session stop carries its length as the cap for auto time', () => {
  const p = emptyPlan();
  addStop(p, nav, { ev: IT, i: 5 }, D1); // Тьюринг-арена 14:00–15:45
  addStop(p, nav, { ev: IT, i: 3 }, D1); // Робо-полигон 10:30–20:00
  assert.equal(p.stops[0].cap, 105);
  assert.equal(p.stops[1].cap, 570);
  p.from = { x: 442, y: 330 };
  const { S } = engineState(p, PROFILE, nav, D1);
  assert.deepEqual(S.cap, { 'mvc-arena': 105, 'mvc-hall1': 570 });
});

test('restore fills the cap of a session saved without it', () => {
  const raw = { date: '2026-12-04', stops: [{ node: 'mvc-arena', title: 'Тьюринг-арена', ev: IT, i: 5, win: { fx: 840 }, min: 130 }] };
  assert.equal(restorePlan(raw, nav).stops[0].cap, 105);
});

/* ---------- W&D: choosing the sequence by tapping the 3D map ---------- */
import { tapStop } from '../src/nav/plan.js';
test('taps on the map build the sequence in my order; a second tap removes', () => {
  const p = emptyPlan();
  assert.ok(tapStop(p, nav, { node: 'aitu-353' }, D1).ok);
  assert.ok(tapStop(p, nav, { b: 'aitu' }, D1).ok);
  assert.ok(tapStop(p, nav, { ev: IT, i: 3 }, D1).ok);
  assert.equal(p.ord, 'mine');
  assert.deepEqual(p.stops.map((s) => s.node), ['aitu-353', nav.resolve({ b: 'aitu' }).id, 'mvc-hall1']);
  const r = tapStop(p, nav, { node: 'aitu-353' }, D1);
  assert.ok(r.ok && r.removed);
  assert.deepEqual(p.stops.map((s) => s.node), [nav.resolve({ b: 'aitu' }).id, 'mvc-hall1']);
});

test('a tap on an event marker picks its first session that has not ended', () => {
  const p = emptyPlan();
  tapStop(p, nav, { ev: IT }, new Date(2026, 11, 4, 12, 0)); // 12:00 on 4 Dec: registration and the opening are over
  assert.equal(p.stops.length, 1);
  assert.ok(p.stops[0].i >= 2, 'session ' + p.stops[0].i);
});

test('the plan keeps the chosen variant for the engine', () => {
  const p = emptyPlan();
  addStop(p, nav, { node: 'aitu-353' }, D1);
  p.alt = 2;
  p.from = { x: 442, y: 330 };
  assert.equal(engineState(p, PROFILE, nav, D1).S.alt, 2);
});
