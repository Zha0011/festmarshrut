/* «Культурная прогулка за один час»: its own event with a 3D «Дом культуры».
   The task stays the same (three halls, 5-minute corridors, 1 hour); the halls now sit in
   a building with themed interiors. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { clean, BUILTIN } from '../src/core/model.js';
import { RouteEngine } from '../src/nav/engine.js';

const ev = clean(BUILTIN.find((b) => b.id === 'kult-progulka'), 'kult-progulka');
const N = Object.fromEntries(ev.nodes.map((n) => [n.id, n]));
const state = (extra) => ({
  sel: ['D', 'O', 'P'], vis: { D: 20, O: 30, P: 15 }, start: ev.start, limit: 60, ret: false, closed: new Set(), off: new Set(), mode: 'fast',
  age: 30, h: 170, w: 70, mob: 'free', rest: false, stepFree: false, ...extra,
});

test('the three halls are rooms of the «Дом культуры» building, each with its own decor', () => {
  const dk = ev.buildings.find((b) => b.id === 'dk');
  assert.ok(dk, 'building dk');
  assert.deepEqual(['D', 'O', 'P'].map((id) => [N[id].b, N[id].decor, N[id].fp.length]), [['dk', 'dombra', 4], ['dk', 'ornament', 4], ['dk', 'gallery', 4]]);
  assert.equal(N.H.b, 'dk', 'the foyer is inside');
  assert.ok(!N.G.b, 'the entrance is outside');
  assert.ok(ev.zones.length > 0 && ev.props.length > 0, 'the house has a square and a garden around it');
});

test('the task is unchanged: halls, minutes and 5-minute corridors', () => {
  assert.deepEqual(['D', 'O', 'P'].map((id) => [N[id].n, N[id].v]), [['Зал домбры', 20], ['Мастерская орнамента', 30], ['Фотогалерея', 15]]);
  assert.deepEqual(ev.edges.map((e) => [e.a, e.b, e.len]), [['G', 'H', 32], ['H', 'D', 160], ['H', 'O', 160], ['H', 'P', 160]]);
  assert.equal(ev.limit, 60);
  const eng = new RouteEngine(ev, state());
  eng.compute();
  const r = eng.cur.r;
  assert.ok(r.over, 'all three do not fit into one hour');
  assert.ok(r.sug && r.sug.drop.length === 1, 'the assistant suggests dropping one hall');
});

test('decor is kept only for known themes', () => {
  const raw = { nodes: [{ id: 'a', k: 'place', decor: 'dombra' }, { id: 'b', k: 'place', decor: '<script>' }], edges: [] };
  const c = clean(raw, 'x');
  assert.equal(c.nodes[0].decor, 'dombra');
  assert.equal(c.nodes[1].decor, undefined);
});
