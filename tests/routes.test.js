import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveLegacy } from '../src/core/routes.js';

const D = ['itfest-2026', 'demo-alem-talk'];

test('visitors: festival list, calendar and festival maps are open again (W&D)', () => {
  assert.equal(resolveLegacy('events', false, D), null);
  assert.equal(resolveLegacy('calendar', false, D), null);
  assert.equal(resolveLegacy('ev-kult-progulka', false, D), null);
  assert.equal(resolveLegacy('ev-kult-progulka/3d', false, D), null);
  assert.equal(resolveLegacy('event-stepnoy-zvuk', false, D), null);
  assert.equal(resolveLegacy('archive', false, D), '#events');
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
