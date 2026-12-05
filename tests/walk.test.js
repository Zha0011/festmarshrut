/* Walk mode physics: collisions, camera ray, spawn points (pure helpers, no WebGL). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SegGrid, collide, sweep, rayBlock, spawnPoints, insideFootprint } from '../src/three/collide.js';
import { getDistrict } from '../src/district/district.js';
import { makeWorld } from '../src/three/world.js';

const wall = (x0, z0, x1, z1, h) => ({ a: { x: x0, z: z0 }, b: { x: x1, z: z1 }, r: 0.15, h, y0: -1 });

test('collide pushes the walker out of a wall and a round obstacle', () => {
  const g = new SegGrid(8).add(wall(0, -10, 0, 10, 10)).addCircle({ x: 5, z: 5, r: 1 });
  const p = collide(0.1, 0, 0.4, g);
  assert.ok(p.x >= 0.55 - 1e-9, `pushed to x=${p.x}`);
  const q = collide(5.5, 5, 0.4, g);
  assert.ok(Math.hypot(q.x - 5, q.z - 5) >= 1.4 - 1e-9);
});

test('sweep never tunnels through a thin wall, even at run speed', () => {
  const g = new SegGrid(8).add(wall(0, -10, 0, 10, 10));
  let x = -2, z = 0;
  for (let i = 0; i < 120; i++) ({ x, z } = sweep(x, z, 6 / 60 * 3, 0, 0.38, g)); // 3× run speed
  assert.ok(x < 0, `stayed on its side (x=${x.toFixed(2)})`);
});

test('camera ray: tall walls block it, low walls do not', () => {
  const g = new SegGrid(8).add(wall(-5, 3, 5, 3, 12)).add(wall(-5, -3, 5, -3, 1.2));
  assert.ok(rayBlock(g, 0, 0, 1.6, 0, 8, 4) < 0.5, 'the 12 m wall behind blocks');
  assert.equal(rayBlock(g, 0, 0, 1.6, 0, -8, 4), 1, 'a 1.2 m fence does not');
});

test('district spawn points exist next to AITU, the sphere, МВЦ and the plaza — never inside a building', () => {
  const ev = getDistrict(), world = makeWorld(ev);
  const sp = spawnPoints(ev, world);
  assert.deepEqual(sp.map((p) => p.id).sort(), ['aitu', 'alem', 'mvc', 'plaza']);
  sp.forEach((p) => assert.ok(!insideFootprint(ev, world, p.x, p.z, 1), p.id + ' is outside'));
});

test('key-building walls keep door openings where the graph enters', () => {
  const ev = getDistrict(), world = makeWorld(ev);
  const segs = world.walls.aitu[0];
  const g = new SegGrid(8);
  segs.forEach((s) => g.add({ ...s, r: 0.15 }));
  const N = Object.fromEntries(ev.nodes.map((n) => [n.id, n]));
  const door = ev.edges.find((e) => (N[e.a]?.b === 'aitu' && !N[e.b]?.b) || (N[e.b]?.b === 'aitu' && !N[e.a]?.b));
  const inn = N[door.a].b ? N[door.a] : N[door.b], out = N[door.a].b ? N[door.b] : N[door.a];
  const a = world.nodePos(out), b = world.nodePos(inn);
  let x = a.x, z = a.z;
  const L = Math.hypot(b.x - a.x, b.z - a.z), n = Math.ceil(L / 0.1);
  for (let i = 0; i < n; i++) ({ x, z } = sweep(x, z, (b.x - a.x) / n, (b.z - a.z) / n, 0.38, g));
  assert.ok(Math.hypot(x - b.x, z - b.z) < 0.5, 'walked through the door to the inner node');
});
