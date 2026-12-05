import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tierOf, DynamicResolution } from '../src/three/quality.js';

test('tierOf: software GL and phones are low, integrated mid, discrete high', () => {
  assert.equal(tierOf({ gpu: 'Google SwiftShader' }), 'low');
  assert.equal(tierOf({ coarse: true, gpu: 'Apple GPU' }), 'low');
  assert.equal(tierOf({ cores: 4 }), 'low');
  assert.equal(tierOf({ cores: 8, gpu: 'Intel(R) Iris(R) Xe' }), 'medium');
  assert.equal(tierOf({ cores: 10, gpu: 'Apple M5' }), 'high');
});

test('DynamicResolution: steps down on slow frames, never below min, recovers with headroom', () => {
  const d = new DynamicResolution(2, 1, 16.7);
  const feed = (ms, n) => { let r = null; for (let i = 0; i < n; i++) r = d.sample(ms) ?? r; return r; };
  assert.equal(feed(16.7, 300), null, 'on budget: no change');
  assert.equal(feed(30, 45), 1.75);
  feed(30, 2000);
  assert.equal(d.dpr, 1, 'clamped at min');
  feed(16.6, 45 * 100);
  assert.equal(d.dpr, 2, 'recovered to max');
});

test('DynamicResolution: ignores pauses and backs off after a failed step up', () => {
  const d = new DynamicResolution(2, 1, 16.7);
  assert.equal(d.sample(5000), null);
  for (let i = 0; i < 45 * 3; i++) d.sample(30); // → 1.75
  for (let i = 0; i < 45 * 6; i++) d.sample(16.7); // → back to 2
  const need = d.need;
  for (let i = 0; i < 45 * 2; i++) d.sample(30); // immediately slow again
  assert.ok(d.need > need);
});
