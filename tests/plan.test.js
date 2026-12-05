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
