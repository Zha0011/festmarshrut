/* Walk mode: exploration on foot, third or first person (same scene, same character).
   • W A S D / arrows — move relative to the camera, Shift — run, Space — jump,
     mouse — look around (drag; in first person on desktop the pointer is captured),
     wheel — camera distance, V — first / third person, E / Q — change floor,
     Esc — release the pointer / pause menu (continue, view, exit)
   • phones: virtual joystick (left), drag on the right half to look, exit button
   • the character turns towards where it walks (walk / run / idle / turn animation)
   • collisions: walls of every building (doors only where the graph enters a key
     building), furnished DEMO rooms, trees, streetlights, water, the map edge
   • the camera is pulled in when a wall taller than its line of sight is in the way
   • with an active route: arrow to the next route point, remaining distance and time */

import * as THREE from 'three';
import { kindOf, floorName, VERTICAL, TYPES, levelSpan } from '../core/model.js';
import { esc } from '../core/util.js';
import { Character } from './character.js';
import { SegGrid, sweep, rayBlock } from './collide.js';
import { contextWalls } from './districtBuilders.js';
import { routeStops } from '../nav/legs.js';

const icon = (id) => `<svg class="ico" aria-hidden="true"><use href="#i-${id}"/></svg>`;
const WALK = 2.1, RUN = 5.6, RADIUS = 0.38, HEAD = 1.55, EYE = 1.62;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const m2 = (m) => (m >= 1000 ? (m / 1000).toFixed(1).replace('.', ',') + ' км' : Math.round(m) + ' м');

export class WalkController {
  constructor(view, opts = {}) {
    try {
      this.init(view, opts);
    } catch (e) {
      this.dispose(); // a half-built controller must not leave a HUD or listeners behind
      throw e;
    }
  }
  init(view, opts) {
    this.v = view;
    this.world = view.world;
    this.ev = view.ev;
    this.prevFloor = view.floor;
    if (view.projection !== 'persp') view.setProjection('persp');
    view.setExplode(false);
    this.world.explode = 0;
    const N = {};
    this.ev.nodes.forEach((n) => (N[n.id] = n));
    this.N = N;
    this.level = 0;
    this.yaw = 0;
    if (opts.spawn) {
      this.pos = new THREE.Vector3(opts.spawn.x, this.world.terrain(opts.spawn.x, opts.spawn.z) + 0.02, opts.spawn.z);
      this.yaw = opts.spawn.yaw || 0;
    } else {
      const start = (opts.start && N[opts.start]) || this.ev.nodes.find((n) => n.k === 'gate') || this.ev.nodes[0];
      const p = this.world.nodePos(start);
      this.pos = new THREE.Vector3(p.x, p.y, p.z);
      this.level = start.floor || 0;
      const nb = this.ev.edges.find((e) => e.a === start.id || e.b === start.id);
      if (nb) {
        const o = this.world.nodePos(N[nb.a === start.id ? nb.b : nb.a]);
        this.yaw = Math.atan2(o.x - p.x, o.z - p.z);
        if (start.k === 'gate') {
          const L = Math.hypot(o.x - p.x, o.z - p.z), f = Math.min(12, L * 0.6) / (L || 1);
          this.pos.x += (o.x - p.x) * f;
          this.pos.z += (o.z - p.z) * f;
          this.pos.y = this.world.terrain(this.pos.x, this.pos.z) + 0.02;
        }
      }
    }
    this.face = this.yaw;
    this.vel = new THREE.Vector2();
    this.vy = 0;
    this.air = false;
    /* third-person framing: a wider lens than the map view (40°) and a shallow pitch, so
       the horizon sits in the upper half and tall buildings around stay in frame */
    this.pitch = 0.2;
    this.dist = 5.4;
    this._fov = this.v.persp.fov;
    this.v.persp.fov = 62;
    this.v.persp.updateProjectionMatrix();
    this.camDist = this.dist;
    this.keys = new Set();
    this.joy = { x: 0, y: 0 };
    this.trans = null;
    this.camPos = new THREE.Vector3();
    /* scratch vectors: nothing is allocated per frame */
    this._head = new THREE.Vector3();
    this._dir = new THREE.Vector3();
    this._want = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this.touch = matchMedia('(pointer: coarse)').matches;
    /* view: 'third' (character in frame) or 'first' (camera at eye level, character hidden);
       fpK blends between them so a switch is a short camera move, not a cut */
    this.mode = opts.mode === 'first' ? 'first' : 'third';
    this.fpK = this.mode === 'first' ? 1 : 0;
    this.fpPitch = 0;
    this.paused = false;
    this.indexGraph();
    this.grids = new Map();
    this.ri = 0; // progress along the route (index of the last passed route node)
    this.char = new Character();
    this.char.setWinter((view.envCur?.snow || 0) > 0.5);
    view.scene.add(this.char.root);
    this.makeMarker();
    this.makeHUD();
    this.bind();
    /* rooms furnished while walking: add their walls to the existing grid (no full rebuild) */
    this.onInterior = (e) => {
      if (this.disposed) return;
      const g = this.grids.get(e.level), b = this.world.B[e.b];
      if (!g || !b) return;
      const y0 = this.world.floorY(b, e.level);
      (e.segs || []).forEach((s) => g.add({ ...s, h: y0 + 3.2, y0 }));
    };
    view.on('interior', this.onInterior);
    this.applyLevel(true);
    this.setMode(this.mode, true);
    this.update(0, true);
    this.hint(this.touch ? 'Джойстик слева — идти, проведите справа — осмотреться' : 'W A S D — идти · Shift — бег · мышь — осмотреться · V — вид от первого лица', 4000);
  }
  /** connectors and places by level, computed once (the HUD used to scan every edge and node 6× a second) */
  indexGraph() {
    this.vert = [];
    this.places = new Map();
    this.ev.edges.forEach((e) => {
      const A = this.N[e.a], B = this.N[e.b];
      if (!A || !B) return;
      const kind = kindOf(e, A, B);
      if (!VERTICAL.has(kind)) return;
      if ((A.floor || 0) === (B.floor || 0) && kind !== 'ramp') return;
      this.vert.push({ e, kind, A, B, pa: this.world.nodePos(A), pb: this.world.nodePos(B) });
    });
    this.ev.nodes.forEach((n) => {
      if (n.k !== 'place') return;
      const l = n.floor || 0;
      if (!this.places.has(l)) this.places.set(l, []);
      this.places.get(l).push({ n, p: this.world.nodePos(n) });
    });
  }

  /* ---------- view mode ---------- */
  setMode(mode, first) {
    this.mode = mode === 'first' ? 'first' : 'third';
    if (this.mode === 'first') {
      this.fpPitch = first ? 0 : Math.max(-1.2, Math.min(1.2, -(this.pitch - 0.2) * 1.2));
      this.face = this.yaw; // look and walk the same way
    } else if (document.pointerLockElement === this.v.renderer.domElement) document.exitPointerLock?.();
    if (first) this.fpK = this.mode === 'first' ? 1 : 0;
    const b = this.hud?.querySelector('[data-wview]');
    if (b) {
      b.innerHTML = this.mode === 'first' ? `${icon('user')}<span>От третьего лица</span>` : `${icon('eye')}<span>От первого лица</span>`;
      b.setAttribute('aria-label', this.mode === 'first' ? 'Переключить на вид от третьего лица (V)' : 'Переключить на вид от первого лица (V)');
    }
    this.hud?.classList.toggle('fp', this.mode === 'first');
    this.v.emit('walkview', this.mode);
  }
  toggleMode() {
    this.setMode(this.mode === 'first' ? 'third' : 'first');
    this.hint(this.mode === 'first' ? (this.touch ? 'Вид от первого лица' : 'Вид от первого лица · щёлкните по карте, чтобы управлять мышью') : 'Вид от третьего лица', 2200);
  }
  lockPointer() {
    const el = this.v.renderer.domElement;
    if (this.touch || this.mode !== 'first' || this.paused || document.pointerLockElement === el || !el.requestPointerLock) return;
    try { const r = el.requestPointerLock(); if (r && r.catch) r.catch(() => {}); } catch { /* not allowed here */ }
  }
  setPaused(on) {
    this.paused = !!on;
    this.keys.clear();
    this.vel.set(0, 0);
    this.$('[data-pause]').hidden = !this.paused;
    if (this.paused) {
      if (document.pointerLockElement) document.exitPointerLock?.();
      this.$('[data-pause] [data-resume]')?.focus();
    } else this.v.renderer.domElement.focus?.({ preventScroll: true });
  }

  /* ---------- scene bits ---------- */
  makeMarker() {
    /* a ground ring under the walker and a chevron towards the next route point */
    const g = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.72, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3d7bd9, transparent: true, opacity: 0.75, depthWrite: false }));
    ring.position.y = 0.04;
    const chev = new THREE.Mesh(new THREE.ConeGeometry(0.32, 0.8, 3).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff5a2a, transparent: true, opacity: 0.95, depthWrite: false }));
    chev.scale.y = 0.25;
    chev.position.y = 0.08;
    chev.visible = false;
    g.add(ring, chev);
    g.renderOrder = 6;
    this.marker = g;
    this.chev = chev;
    this.v.scene.add(g);
  }
  makeHUD() {
    const h = document.createElement('div');
    h.className = 'walk-hud';
    const touch = this.touch;
    h.innerHTML = `
      <div class="wh-top">
        <span class="wh-floor" data-wfloor></span>
        <span class="wh-near" data-near></span>
        <button class="btn sm sec wh-view" data-wview></button>
        <button class="btn sm wh-exit" data-exit>${icon('x')}Выйти</button>
      </div>
      <div class="wh-pause" data-pause hidden role="dialog" aria-modal="true" aria-label="Пауза">
        <div class="wh-pause-card">
          <b>Пауза</b>
          <button class="btn" data-resume>${icon('play')}Продолжить</button>
          <button class="btn sec" data-wview2>${icon('eye')}Сменить вид (V)</button>
          <button class="btn sec" data-exit>${icon('x')}Выйти из прогулки</button>
          <p class="wh-keys">${touch ? 'Джойстик — идти · проведите справа — осмотреться' : '<kbd>W A S D</kbd> идти · <kbd>Shift</kbd> бег · <kbd>Пробел</kbd> прыжок · мышь — обзор · <kbd>V</kbd> вид · <kbd>E</kbd>/<kbd>Q</kbd> этаж · <kbd>Esc</kbd> пауза'}</p>
        </div>
      </div>
      <div class="wh-demo" data-demo hidden>Планировка демонстрационная</div>
      <div class="wh-compass" data-compass hidden><span class="wh-arrow">${icon('nav')}</span><span class="wh-next"><b data-next></b><small data-eta></small></span></div>
      <div class="wh-hint" data-hint></div>
      <div class="wh-actions" data-actions></div>
      <div class="wh-help">${touch ? '' : '<kbd>W A S D</kbd> идти · <kbd>Shift</kbd> бег · мышь — обзор · <kbd>V</kbd> вид · <kbd>Esc</kbd> пауза'}</div>
      <div class="wh-joy" data-joy><i></i></div>
      ${touch ? '<button class="wh-jump" data-jump aria-label="Прыжок">↑</button>' : ''}`;
    this.v.container.appendChild(h);
    this.hud = h;
    this.$ = (s) => h.querySelector(s);
    h.addEventListener('click', (e) => {
      if (e.target.closest('[data-exit]')) return this.v.exitWalk();
      if (e.target.closest('[data-wview]')) return this.toggleMode();
      if (e.target.closest('[data-wview2]')) { this.setPaused(false); this.toggleMode(); return; }
      if (e.target.closest('[data-resume]')) { this.setPaused(false); this.lockPointer(); return; }
      const a = e.target.closest('[data-go]');
      if (a) this.go(+a.dataset.go);
      const n = e.target.closest('[data-info]');
      if (n) this.v.emit('pick', { kind: 'node', id: n.dataset.info });
      if (e.target.closest('[data-jump]')) this.jump();
    });
  }
  hint(text, ms = 2500) {
    this._hint = { text, until: performance.now() + ms };
  }
  bind() {
    const el = this.v.renderer.domElement;
    const MOVE = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'];
    this.onKey = (e) => {
      const t = e.target;
      if (t && t.closest && (t.closest('input,textarea,select,[contenteditable]') || t.isContentEditable)) return;
      const k = e.code;
      if (e.type === 'keydown') {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (k === 'Escape') { e.preventDefault(); return this.setPaused(!this.paused); }
        if (this.paused) return;
        if (e.repeat && !MOVE.includes(k)) return;
        if (k === 'KeyE' || (k === 'Enter' && !(t && t.closest && t.closest('button,a')))) return this.go(0);
        if (k === 'KeyQ') return this.go(1);
        if (k === 'Space') { e.preventDefault(); return this.jump(); }
        if (k === 'KeyV') return this.toggleMode();
        if (MOVE.includes(k)) { this.keys.add(k); e.preventDefault(); }
      } else this.keys.delete(k);
    };
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('keyup', this.onKey);
    this.onBlur = () => this.keys.clear();
    window.addEventListener('blur', this.onBlur);
    /* the pointer was released by the browser (Esc) → pause menu, so control never silently "breaks" */
    this.onLockChange = () => {
      const locked = document.pointerLockElement === el;
      this.hud?.classList.toggle('locked', locked);
      if (!locked && this._wasLocked && !this.paused && !this.disposed && this.mode === 'first') this.setPaused(true);
      this._wasLocked = locked;
    };
    document.addEventListener('pointerlockchange', this.onLockChange);
    let look = null;
    const turn = (dx, dy, k) => {
      this.yaw -= dx * 0.0055 * k;
      if (this.mode === 'first') this.fpPitch = Math.max(-1.2, Math.min(1.2, this.fpPitch - dy * 0.0045 * k));
      else this.pitch = Math.max(-0.25, Math.min(1.25, this.pitch + dy * 0.004 * k));
    };
    this.onDown = (e) => {
      if (this.paused) return;
      if (e.pointerType === 'touch' && e.clientX - el.getBoundingClientRect().left < el.clientWidth * 0.45) return;
      if (document.pointerLockElement === el) return;
      /* first person asks for the pointer; if the browser refuses (embedded frames), dragging still looks around */
      if (e.pointerType === 'mouse' && this.mode === 'first') this.lockPointer();
      look = { x: e.clientX, y: e.clientY, id: e.pointerId };
      try { el.setPointerCapture?.(e.pointerId); } catch { /* pointer already gone */ }
    };
    this.onMove = (e) => {
      if (document.pointerLockElement === el) return turn(e.movementX || 0, e.movementY || 0, 0.75);
      if (!look || look.id !== e.pointerId) return;
      turn(e.clientX - look.x, e.clientY - look.y, 1);
      look.x = e.clientX;
      look.y = e.clientY;
    };
    this.onUp = () => (look = null);
    this.onWheel = (e) => {
      e.preventDefault();
      if (this.mode === 'first') return;
      this.dist = Math.max(1.6, Math.min(22, this.dist * (e.deltaY > 0 ? 1.12 : 0.9)));
    };
    el.addEventListener('pointerdown', this.onDown);
    el.addEventListener('pointermove', this.onMove);
    el.addEventListener('pointerup', this.onUp);
    el.addEventListener('pointercancel', this.onUp);
    el.addEventListener('wheel', this.onWheel, { passive: false });
    /* joystick */
    const joy = this.$('[data-joy]'), knob = joy.querySelector('i');
    let jid = null, jc = null;
    const moveJ = (e) => {
      if (e.pointerId !== jid) return;
      let dx = (e.clientX - jc.x) / jc.r, dy = (e.clientY - jc.y) / jc.r;
      const l = Math.hypot(dx, dy);
      if (l > 1) { dx /= l; dy /= l; }
      this.joy = { x: dx, y: dy };
      knob.style.transform = `translate(${dx * 34}px,${dy * 34}px)`;
    };
    joy.addEventListener('pointerdown', (e) => {
      jid = e.pointerId;
      const r = joy.getBoundingClientRect();
      jc = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
      joy.setPointerCapture(e.pointerId);
      moveJ(e);
    });
    joy.addEventListener('pointermove', moveJ);
    const endJ = () => { jid = null; this.joy = { x: 0, y: 0 }; knob.style.transform = ''; };
    joy.addEventListener('pointerup', endJ);
    joy.addEventListener('pointercancel', endJ);
  }

  /* ---------- collision world ---------- */
  /** walls of one level as a spatial grid (built on demand, rebuilt when interiors appear) */
  grid(level) {
    if (this.grids.has(level)) return this.grids.get(level);
    const W = this.world, g = new SegGrid(8);
    this.ev.buildings.forEach((b) => {
      const segs = (W.walls[b.id] || {})[level];
      if (!segs) return;
      const y0 = W.floorY(b, level);
      /* from outside (level 0) a key building is as tall as its roof; inside, one storey */
      const top = level === b.levels[0] ? (b.sphere ? W.buildingBase(b) + levelSpan(b, 0) : W.floorY(b, b.levels[1]) + levelSpan(b, b.levels[1])) : y0 + levelSpan(b, level);
      segs.forEach((s) => g.add({ a: s.a, b: s.b, r: 0.15, h: top, y0: y0 - 0.5 }));
    });
    if (level === 0 && this.ev.context) {
      contextWalls(this.ev.context, W).forEach((s) => g.add(s));
      (this.ev.context.areas || []).filter((a) => a.k === 'water').forEach((a) => {
        const P = a.poly.map(([x, y]) => W.toW(x, y));
        P.forEach((p, i) => g.add({ a: p, b: P[(i + 1) % P.length], r: 0.4 }));
      });
    }
    if (level === 0) (this.v.sc.colliders || []).forEach((o) => {
      if (!o.ellipse) return g.addCircle({ x: o.x, z: o.z, r: o.r + 0.05 });
      /* water zones of festival maps: an ellipse as 20 wall segments */
      const P = Array.from({ length: 20 }, (_, i) => ({ x: o.x + Math.cos((i / 20) * Math.PI * 2) * o.rx * 1.03, z: o.z + Math.sin((i / 20) * Math.PI * 2) * o.rz * 1.03 }));
      P.forEach((p, i) => g.add({ a: p, b: P[(i + 1) % 20], r: 0.4 }));
    });
    /* furnished rooms built so far */
    this.v.interiors?.forEach((grp) => {
      if (grp.userData.level !== level) return;
      const b = W.B[grp.userData.b], y0 = W.floorY(b, level);
      grp.userData.segs.forEach((s) => g.add({ ...s, h: y0 + 3.2, y0 }));
    });
    this.grids.set(level, g);
    return g;
  }
  /* where am I */
  inside() {
    return this.world.buildingAtW(this.pos.x, this.pos.z, this.level);
  }
  groundY(x, z, level) {
    const b = this.world.buildingAtW(x, z, level);
    if (b) return this.world.floorY(b, level);
    return this.world.terrain(x, z);
  }
  applyLevel(force) {
    const b = this.inside();
    const want = b || this.level !== 0 ? this.level : null;
    if (force || this.v.floor !== want) this.v.setFloor(want);
    this.$('[data-wfloor]').innerHTML = `${icon('layers')}${esc(b ? (b.short || b.name) + ' · ' + floorName(this.ev, this.level) : 'Улица')}`;
    const demo = b && this.ev.nodes.some((n) => n.b === b.id && n.demo);
    this.$('[data-demo]').hidden = !demo;
    if (b && !this._wasIn) this.hint(`Вы внутри: ${b.short || b.name}`);
    this._wasIn = !!b;
  }
  /** vertical connections reachable from here (within 4.5 m of a connector node on this level) */
  options() {
    const out = [];
    for (const { e, kind, A, B, pa, pb } of this.vert) {
      for (const [from, to, p] of [[A, B, pa], [B, A, pb]]) {
        if ((from.floor || 0) !== this.level) continue;
        const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
        if (d < 4.5 && Math.abs(p.y - this.pos.y) < 2.5) out.push({ e, kind, from, to, d });
      }
    }
    /* with a route: the connector the route uses goes first */
    const want = this.routeNext();
    return out.sort((a, b) => (want && b.to.id === want.id) - (want && a.to.id === want.id) || (b.to.floor || 0) - (a.to.floor || 0));
  }
  go(i) {
    if (this.trans) return;
    const o = (this.opts || [])[i];
    if (!o) return;
    const a = this.world.nodePos(o.from), b = this.world.nodePos(o.to);
    this.trans = { t: 0, dur: o.kind === 'elevator' ? 2.2 : o.kind === 'ramp' ? 3 : 1.8, a: new THREE.Vector3(a.x, a.y, a.z), b: new THREE.Vector3(b.x, b.y, b.z), to: o.to, kind: o.kind };
    if (Math.hypot(b.x - a.x, b.z - a.z) > 0.5) this.face = Math.atan2(b.x - a.x, b.z - a.z);
  }
  jump() {
    if (this.air || this.trans) return;
    this.vy = 4.6;
    this.air = true;
  }

  /* ---------- route following ---------- */
  routeNodes() {
    const legs = this.v.routeLegs;
    if (!legs || !legs.length || !legs[0].nodes) return null;
    if (this._rn !== legs) {
      this._rn = legs;
      const rs = routeStops(legs);
      this._rnodes = rs.nodes.map((id) => this.N[id]);
      this._rstops = rs.stops;
      if (this._rnodes.some((n) => !n)) { this._rnodes = this._rnodes.filter(Boolean); this._rstops = [{ i: this._rnodes.length - 1, id: legs[legs.length - 1].to, n: 1 }]; }
      this.ri = 0;
      this.si = 0;
      this.arrived = false;
    }
    return this._rnodes;
  }
  routeNext() {
    const R = this.routeNodes();
    return R && R[Math.min(R.length - 1, this.ri + 1)];
  }
  trackRoute() {
    const R = this.routeNodes();
    if (!R || R.length < 2) return null;
    const W = this.world, P = (n) => W.nodePos(n);
    /* advance: the walker may cut corners, so look a few nodes ahead for the closest one on this floor */
    for (let j = Math.min(R.length - 1, this.ri + 6); j > this.ri; j--) {
      const n = R[j], p = P(n);
      if ((n.floor || 0) === this.level && Math.hypot(p.x - this.pos.x, p.z - this.pos.z) < (j === R.length - 1 ? 4 : 6)) { this.ri = j; break; }
    }
    if (this.ri >= R.length - 1) {
      if (!this.arrived) { this.arrived = true; this.hint('Вы на месте', 5000); }
      return { done: true, target: R[R.length - 1] };
    }
    /* a plan of several stops: count down to the next stop, and say so when one is reached */
    const ST = this._rstops;
    while (this.si < ST.length - 1 && ST[this.si].i <= this.ri) {
      const s = ST[this.si++];
      this.hint(`Остановка ${s.n}: ${s.title || this.N[s.id]?.n || 'на месте'}`, 4000);
    }
    const stop = ST[this.si], end = stop ? stop.i : R.length - 1;
    const next = R[this.ri + 1], np = P(next);
    let rem = Math.hypot(np.x - this.pos.x, np.z - this.pos.z);
    for (let j = this.ri + 1; j < end; j++) { const a = P(R[j]), b = P(R[j + 1]); rem += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z); }
    /* what happens at the next node */
    let note = '';
    const cur = R[this.ri];
    if (next.b && !cur.b) note = `Вход в ${W.B[next.b]?.short || 'здание'}`;
    else if (!next.b && cur.b) note = 'Выход на улицу';
    else if ((next.floor || 0) !== (cur.floor || 0)) note = `${(next.floor || 0) > (cur.floor || 0) ? 'Поднимитесь' : 'Спуститесь'}: ${floorName(this.ev, next.floor || 0)} — клавиша E`;
    return { next, np, rem, note, stop: ST.length > 1 ? { ...stop, of: ST.length } : null };
  }

  /* ---------- frame ---------- */
  update(dt, first) {
    const v = this.v, W = this.world;
    let moved = 0, turn = 0, speed = 0;
    if (this.trans) {
      const T = this.trans;
      T.t += dt / T.dur;
      const t = Math.min(1, T.t), e = t * t * (3 - 2 * t);
      const px = this.pos.x, py = this.pos.y, pz = this.pos.z;
      this.pos.lerpVectors(T.a, T.b, e);
      moved = T.kind === 'elevator' ? 0 : Math.hypot(this.pos.x - px, this.pos.y - py, this.pos.z - pz);
      speed = dt ? moved / dt : 0;
      if (t >= 1) {
        this.level = T.to.floor || 0;
        this.trans = null;
        this.applyLevel();
      }
    } else if (!first) {
      let f = 0, s = 0;
      if (this.paused) { this.keys.clear(); this.joy.x = this.joy.y = 0; }
      const K = this.keys;
      if (K.has('KeyW') || K.has('ArrowUp')) f += 1;
      if (K.has('KeyS') || K.has('ArrowDown')) f -= 1;
      if (K.has('KeyA') || K.has('ArrowLeft')) s += 1;
      if (K.has('KeyD') || K.has('ArrowRight')) s -= 1;
      f += -this.joy.y;
      s += -this.joy.x;
      let l = Math.hypot(f, s);
      if (l > 1) { f /= l; s /= l; l = 1; }
      const run = K.has('ShiftLeft') || K.has('ShiftRight') || l > 0.95 && this.touch && Math.hypot(this.joy.x, this.joy.y) > 0.97;
      /* wish direction relative to the camera */
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const wx = (fx * f + fz * s), wz = (fz * f - fx * s);
      const target = l > 0.05 ? (run ? RUN : WALK) * Math.min(1, l * 1.2) : 0;
      const k = Math.min(1, dt * (target > 0 ? 7 : 10));
      this.vel.x += (wx / (l || 1) * target - this.vel.x) * k;
      this.vel.y += (wz / (l || 1) * target - this.vel.y) * k;
      speed = this.vel.length();
      if (speed > 0.15) {
        /* turn the character towards its motion */
        /* third person: the body turns towards the motion; first person: it faces where you look */
        const want = this.mode === 'first' ? this.yaw : Math.atan2(this.vel.x, this.vel.y), d = wrap(want - this.face), rate = 11;
        const step = Math.max(-rate * dt, Math.min(rate * dt, d));
        this.face = wrap(this.face + step);
        turn = dt ? step / dt : 0;
        const g = this.grid(this.level);
        let { x: nx, z: nz } = sweep(this.pos.x, this.pos.z, this.vel.x * dt, this.vel.y * dt, RADIUS, g);
        nx = Math.max(-W.W / 2 - 40, Math.min(W.W / 2 + 40, nx));
        nz = Math.max(-W.D / 2 - 40, Math.min(W.D / 2 + 40, nz));
        /* upper floors: stay inside the building */
        if (this.level === 0 || W.buildingAtW(nx, nz, this.level)) {
          moved = Math.hypot(nx - this.pos.x, nz - this.pos.z);
          this.pos.x = nx;
          this.pos.z = nz;
        }
        speed = dt ? Math.min(speed, moved / dt) : speed;
      }
      /* vertical: ground follow + jump */
      const gy = this.groundY(this.pos.x, this.pos.z, this.level);
      if (this.air) {
        this.pos.y += this.vy * dt;
        this.vy -= 15 * dt;
        if (this.pos.y <= gy && this.vy < 0) { this.pos.y = gy; this.air = false; this.vy = 0; }
      } else this.pos.y += (gy - this.pos.y) * Math.min(1, dt * 14);
      const was = this._in;
      this._in = !!this.inside();
      if (was !== this._in) this.applyLevel();
    }
    /* character */
    const c = this.char;
    c.root.position.copy(this.pos);
    c.root.rotation.y = this.face;
    c.update(dt, moved, speed, turn, this.air);
    this.marker.position.set(this.pos.x, this.air ? this.groundY(this.pos.x, this.pos.z, this.level) : this.pos.y, this.pos.z);
    /* camera: third person orbits the head and is pulled in by walls taller than the line of
       sight; first person sits at eye level. fpK (0…1) blends the two over ~0.35 s */
    const cam = v.persp;
    const fpT = this.mode === 'first' ? 1 : 0;
    this.fpK = first ? fpT : this.fpK + Math.max(-dt * 3, Math.min(dt * 3, fpT - this.fpK));
    const k = this.fpK * this.fpK * (3 - 2 * this.fpK);
    const head = this._head.set(this.pos.x, this.pos.y + HEAD + (EYE - HEAD) * k, this.pos.z);
    let cd = this.dist;
    const cp = Math.cos(this.pitch), dir = this._dir.set(-Math.sin(this.yaw) * cp, Math.sin(this.pitch), -Math.cos(this.yaw) * cp);
    if (k < 1) {
      const w = this._want.copy(head).addScaledVector(dir, cd);
      const t = rayBlock(this.grid(this.level), head.x, head.z, head.y, w.x, w.z, w.y);
      if (t < 1) cd = Math.max(0.35, cd * t - 0.4);
    }
    /* snap in fast, ease back out slowly */
    this.camDist += (cd - this.camDist) * Math.min(1, dt * (cd < this.camDist ? 22 : 3));
    if (first) this.camDist = cd;
    const want = this._want.copy(head).addScaledVector(dir, this.camDist * (1 - k));
    /* first person follows the eye exactly (no lag = no swimming); third person is smoothed */
    if (first || k > 0.98) this.camPos.copy(want);
    else this.camPos.lerp(want, Math.min(1, dt * (12 + 40 * k)));
    const gy = this.groundY(this.camPos.x, this.camPos.z, this.level);
    if (this.camPos.y < gy + 0.3) this.camPos.y = gy + 0.3;
    const inB = this.inside();
    if (inB && !inB.sphere) {
      const ceil = W.floorY(inB, this.level) + levelSpan(inB, this.level) - 0.25; // below the ceiling slab
      if (this.camPos.y > ceil) this.camPos.y = ceil; // under the ceiling indoors
    }
    cam.position.copy(this.camPos);
    /* look target: above the head (third) → straight ahead along yaw / fpPitch (first) */
    const fc = Math.cos(this.fpPitch), L = this._look;
    L.set(head.x + Math.sin(this.yaw) * fc * 10, head.y + Math.sin(this.fpPitch) * 10, head.z + Math.cos(this.yaw) * fc * 10);
    L.x = head.x + (L.x - head.x) * k;
    L.y = head.y + 0.35 * (1 - k) + (L.y - head.y) * k;
    L.z = head.z + (L.z - head.z) * k;
    cam.lookAt(L);
    v.controls.target.copy(head);
    /* the body is hidden in first person (visibility, not transparency: no extra draw cost);
       in third person it fades only if a wall pushes the camera right up to it */
    c.root.visible = k < 0.6;
    const close = Math.max(0, Math.min(1, (this.camDist - 0.7) / 0.8));
    if (c.root.visible && Math.abs(close - (this._op ?? 1)) > 0.02) { this._op = close; c.setOpacity(close); }
    this.hudTick(dt);
  }
  hudTick() {
    const now = performance.now();
    /* route chevron follows every frame */
    const tr = this.trackRoute();
    if (tr && !tr.done && (tr.next.floor || 0) === this.level) {
      const ang = Math.atan2(tr.np.x - this.pos.x, tr.np.z - this.pos.z);
      this.chev.visible = true;
      this.chev.position.set(Math.sin(ang) * 1.25, 0.08, Math.cos(ang) * 1.25);
      this.chev.rotation.y = ang;
    } else this.chev.visible = false;
    if (this._hud && now - this._hud < 160) return;
    this._hud = now;
    /* floor changes */
    this.opts = this.trans ? [] : this.options();
    const keys = ['E', 'Q'];
    const acts = this.opts.slice(0, 2).map((o, i) => {
      const up = (o.to.floor || 0) > (o.from.floor || 0);
      const what = o.kind === 'elevator' ? 'Лифт' : o.kind === 'ramp' ? 'Пандус' : 'Лестница';
      return `<button class="btn wh-go" data-go="${i}">${icon(o.kind)}<span>${what} ${up ? 'вверх' : 'вниз'}: ${esc(floorName(this.ev, o.to.floor || 0))}</span><kbd>${keys[i]}</kbd></button>`;
    });
    const ah = acts.join('');
    if (this._acts !== ah) this.$('[data-actions]').innerHTML = this._acts = ah;
    /* nearest place */
    let best = null;
    for (const { n, p } of this.places.get(this.level) || []) {
      const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
      if (!best || d < best.d) best = { n, d };
    }
    const nh = best && best.d < 30 ? `<button class="chip" data-info="${esc(best.n.id)}">${icon(TYPES[best.n.type]?.icon || 'pin')}${esc(best.n.s || best.n.n)} · ${Math.round(best.d)} м${best.n.demo ? ' · DEMO' : ''}</button>` : '';
    if (this._near !== nh) this.$('[data-near]').innerHTML = this._near = nh;
    /* hints */
    let hint = '';
    if (this.trans) hint = this.trans.kind === 'elevator' ? 'Лифт едет…' : this.trans.kind === 'ramp' ? 'Идёте по пандусу…' : 'Идёте по лестнице…';
    else if (this._hint && now < this._hint.until) hint = this._hint.text;
    else if (tr && tr.note && !tr.done) hint = tr.note;
    else if (this.opts.length) hint = 'Здесь можно сменить этаж';
    else if (this.inside() && this.level !== 0) hint = 'На другие этажи ведут лестница и лифт';
    this.$('[data-hint]').textContent = hint;
    /* route compass */
    const cmp = this.$('[data-compass]');
    if (tr) {
      cmp.hidden = false;
      if (tr.done) {
        cmp.classList.add('done');
        this.$('[data-next]').textContent = 'Вы на месте';
        this.$('[data-eta]').textContent = tr.target.n || '';
      } else {
        cmp.classList.remove('done');
        const ang = Math.atan2(tr.np.x - this.pos.x, tr.np.z - this.pos.z) - this.yaw;
        cmp.querySelector('.wh-arrow').style.transform = `rotate(${(-ang * 180) / Math.PI}deg)`;
        const R = this._rnodes, dest = R[R.length - 1];
        const fl = (tr.next.floor || 0) !== this.level ? ` · ${floorName(this.ev, tr.next.floor || 0)}` : '';
        this.$('[data-next]').textContent = `${m2(tr.rem)} · ${Math.max(1, Math.round(tr.rem / 1.3 / 60))} мин`;
        const st = tr.stop, sn = st && !st.exit ? st.title || this.N[st.id]?.n : null;
        this.$('[data-eta]').textContent = st ? (st.exit ? `обратно к старту${fl}` : `до: ${sn || 'остановки'} · ${st.n} из ${st.of}${fl}`) : `до: ${dest.n || (dest.b && (this.world.B[dest.b]?.short || this.world.B[dest.b]?.name)) || 'точки на карте'}${fl}`;
      }
    } else cmp.hidden = true;
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    const v = this.v;
    if (!v) return;
    const hs = v.handlers.interior;
    if (hs && this.onInterior) v.handlers.interior = hs.filter((f) => f !== this.onInterior);
    if (this.onKey) {
      window.removeEventListener('keydown', this.onKey);
      window.removeEventListener('keyup', this.onKey);
    }
    if (this.onBlur) window.removeEventListener('blur', this.onBlur);
    if (this.onLockChange) document.removeEventListener('pointerlockchange', this.onLockChange);
    if (document.pointerLockElement === v.renderer?.domElement) document.exitPointerLock?.();
    const el = v.renderer.domElement;
    if (this.onDown) {
      el.removeEventListener('pointerdown', this.onDown);
      el.removeEventListener('pointermove', this.onMove);
      el.removeEventListener('pointerup', this.onUp);
      el.removeEventListener('pointercancel', this.onUp);
      el.removeEventListener('wheel', this.onWheel);
    }
    if (this.char) { v.scene.remove(this.char.root); this.char.dispose(); }
    if (this.marker) {
      v.scene.remove(this.marker);
      this.marker.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    }
    this.hud?.remove();
    if (this._fov != null) { v.persp.fov = this._fov; v.persp.updateProjectionMatrix(); }
    v.setFloor(this.prevFloor);
  }
}
