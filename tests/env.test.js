/* Environment presets: data shape and interpolation (no WebGL needed). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, mixPreset, envName, DEFAULT_ENV } from '../src/three/env.js';

test('every preset has the fields the renderer reads', () => {
  for (const [k, p] of Object.entries(PRESETS)) {
    assert.ok(p.label, k);
    for (const f of ['sky.top', 'sky.horizon', 'fog.color', 'sun.color', 'hemi.sky', 'hemi.ground']) {
      const v = f.split('.').reduce((o, x) => o[x], p);
      assert.match(v, /^#[0-9a-f]{6}$/i, `${k}.${f}`);
    }
    assert.equal(p.sun.dir.length, 3);
    ['snow', 'snowfall', 'night', 'exposure', 'envI'].forEach((f) => assert.equal(typeof p[f], 'number', `${k}.${f}`));
    /* night is never black: ambient ≥ 0.3 (checked on screenshots with snow-lit ground) */
    assert.ok(p.hemi.i >= 0.3 && p.exposure >= 0.8, `${k}: ambient light keeps the city readable`);
  }
});

test('mixPreset: endpoints equal the presets, the midpoint lies between', () => {
  const { day, night } = PRESETS;
  const a = mixPreset(day, night, 0), b = mixPreset(day, night, 1), m = mixPreset(day, night, 0.5);
  assert.equal(a.sky.top.toLowerCase(), day.sky.top.toLowerCase());
  assert.equal(b.sky.top.toLowerCase(), night.sky.top.toLowerCase());
  assert.equal(a.snow, 0);
  assert.equal(b.night, 1);
  assert.ok(m.snow > 0 && m.snow < 1);
  assert.ok(m.sun.i < day.sun.i && m.sun.i > night.sun.i);
  m.sun.dir.forEach((x, i) => assert.ok(Math.abs(x - (day.sun.dir[i] + night.sun.dir[i]) / 2) < 1e-9));
});

test('unknown preset names fall back to the default', () => {
  assert.equal(envName('nope'), DEFAULT_ENV);
  assert.equal(envName('night'), 'night');
});
