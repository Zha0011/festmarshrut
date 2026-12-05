import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLegacy } from '../src/core/routes.js';

const D = ['itfest-2026', 'demo-alem-talk'];

test('visitors: archived festival pages go to the homepage or the district map', () => {
  assert.equal(resolveLegacy('events', false, D), '#');
  assert.equal(resolveLegacy('calendar', false, D), '#');
  assert.equal(resolveLegacy('archive', false, D), '#');
  assert.equal(resolveLegacy('ev-horizon-fest-2026', false, D), '#explore');
  assert.equal(resolveLegacy('ev-horizon-fest-2026/walk', false, D), '#explore');
  assert.equal(resolveLegacy('event-expo-navigator', false, D), '#explore');
});

test('district events open on the map for everyone', () => {
  assert.equal(resolveLegacy('ev-itfest-2026', false, D), '#explore/ev-itfest-2026');
  assert.equal(resolveLegacy('ev-itfest-2026/3d', true, D), '#explore/ev-itfest-2026');
  assert.equal(resolveLegacy('event-demo-alem-talk', false, D), '#explore/ev-demo-alem-talk');
});

test('organizers keep the archive; current routes are untouched', () => {
  assert.equal(resolveLegacy('events', true, D), null);
  assert.equal(resolveLegacy('ev-horizon-fest-2026', true, D), null);
  assert.equal(resolveLegacy('archive', true, D), null);
  for (const h of ['', 'explore', 'explore/events', 'explore/ev-itfest-2026', 'org', 'login', 'account', 'edit-abc', 'live-abc'])
    assert.equal(resolveLegacy(h, false, D), null, h);
});
