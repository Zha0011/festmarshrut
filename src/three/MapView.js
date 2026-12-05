/* MapView — the interactive 3D festival map.
   One instance per visible map (planner, event page preview, editor).
   Rendering is on demand: frames are drawn while the camera moves, while an
   animation runs (route flow, floor transitions, walking) and paused when the map
   is off-screen or the tab is hidden. */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { makeWorld } from './world.js';
import { buildScene, makeMaterials, palette, disposeScene, box } from './builders.js';
import { buildRoute } from './route.js';
import { buildInterior, disposeInterior } from './interiorBuilders.js';
import { PRESETS, mixPreset, envName } from './env.js';
import { makeSkyDome, makeSnowfall } from './sky.js';
import { LabelLayer } from './labels.js';
import { detectTier, TIER, DynamicResolution } from './quality.js';
import { floorName, rectCorners, FLOOR_H } from '../core/model.js';

const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function webglSupported() {
  try {
    const c = document.createElement('canvas');
    return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
  } catch (e) {
    return false;
  }
}

export class MapView {
  constructor(container, opts = {}) {
    this.container = container;
    this.opts = opts;
    this.theme = opts.theme || 'light';
    this.handlers = {};
    this.floor = null;
    this.cutaway = false;
    this.explodeTarget = 0;
    this.projection = 'persp';
    this.dirty = true;
    this.running = true;
    this.visible = true;
    this.states = new Map();
    if (import.meta.env?.DEV) window.__mv = this; // dev-only handle for debugging
    this.closed = new Set();
    this.envName = envName(opts.env || (this.theme === 'dark' ? 'night' : 'day'));

    const canvas = document.createElement('canvas');
    canvas.className = 'map3d-canvas';
    container.appendChild(canvas);
    /* device tier (decided once): 'low' keeps the old lite path (fewer details, no shadows) */
    const probe = document.createElement('canvas');
    let tier = 'high';
    try {
      const gl = probe.getContext('webgl');
      tier = detectTier({ getContext: () => gl });
      gl?.getExtension('WEBGL_lose_context')?.loseContext(); // free the probe context right away
    } catch { /* keep high */ }
    if (opts.lite === true) tier = 'low';
    else if (opts.lite === false && tier === 'low') tier = 'medium';
    this.tier = tier;
    this.Q = TIER[tier];
    this.lite = tier === 'low';
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.lite, powerPreference: 'high-performance', alpha: false });
    this.dres = new DynamicResolution(Math.min(window.devicePixelRatio || 1, this.Q.maxDpr), 1, this.lite ? 1000 / 32 : 1000 / 60);
    this.renderer.setPixelRatio(this.dres.dpr);
    this.renderer.shadowMap.enabled = this.Q.shadows && !opts.noShadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.scene = new THREE.Scene();
    /* soft studio reflections for glass (generated, no asset download) */
    try {
      const pm = new THREE.PMREMGenerator(this.renderer);
      this.envTex = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose();
    } catch (e) { /* reflections are optional */ }
    this.persp = new THREE.PerspectiveCamera(40, 1, 0.5, 6000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -2000, 6000);
    this.camera = this.persp;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x999999, 1.2);
    this.sun = new THREE.DirectionalLight(0xffffff, 2);
    this.sun.castShadow = this.renderer.shadowMap.enabled;
    this.sun.shadow.mapSize.set(this.Q.shadowMap, this.Q.shadowMap);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.6;
    this.scene.add(this.hemi, this.sun, this.sun.target);
    this.labels = new LabelLayer(container, (p) => this.emit('pick', p));
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.makeControls();
    this.bindPointer();
    if (!opts.preview && !opts.editable) this.bindMapKeys(); // the editor uses the arrows to nudge objects
    if (opts.preview) {
      /* embedded previews must not trap page scrolling: zoom only with Ctrl/⌘ (pinch on trackpads sets ctrlKey) */
      canvas.addEventListener('wheel', (e) => { this.controls.enableZoom = e.ctrlKey || e.metaKey; }, { capture: true, passive: true });
    }

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.io = new IntersectionObserver((es) => {
      this.visible = es.some((e) => e.isIntersecting);
      if (this.visible) this.dirty = true;
    });
    this.io.observe(container);
    this.onVis = () => { this.dirty = true; };
    document.addEventListener('visibilitychange', this.onVis);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.disposed) return;
      this.emit('contextlost');
    });
    this.resize();
    this.loop = this.loop.bind(this);
    this.last = 0;
    requestAnimationFrame(this.loop);
  }

  /* ---------- events ---------- */
  on(evt, fn) {
    (this.handlers[evt] = this.handlers[evt] || []).push(fn);
    return this;
  }
  emit(evt, ...a) {
    (this.handlers[evt] || []).forEach((f) => f(...a));
  }

  /* ---------- controls & cameras ---------- */
  makeControls() {
    const prev = this.controls;
    const c = new OrbitControls(this.camera, this.renderer.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.screenSpacePanning = false;
    c.maxPolarAngle = 1.42;
    c.minPolarAngle = 0.05;
    c.zoomToCursor = true;
    c.rotateSpeed = 0.7;
    /* mouse: left drag pans the map (a click without movement still selects), right drag rotates,
       wheel / middle zooms; Shift/Ctrl/⌘ + left drag also rotates (trackpads). Touch keeps the defaults */
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    if (prev) {
      c.target.copy(prev.target);
      prev.dispose();
    }
    c.addEventListener('change', () => (this.dirty = true));
    c.addEventListener('start', () => {
      this.tween = null;
      this.emit('interact');
    });
    this.controls = c;
    if (this.opts.autoRotate) {
      c.autoRotate = true;
      c.autoRotateSpeed = 0.6;
    }
  }
  /** map keyboard: W A S D / arrows pan, Q / E rotate. Off while walking (the walk controller owns the keys) */
  bindMapKeys() {
    this.keysMap = new Set();
    const MAP = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
    this.onMapKey = (e) => {
      if (e.type === 'keyup') { this.keysMap.delete(e.code); return; }
      if (!MAP.has(e.code) || this.walking || this._walkStart || !this.controls.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!this.container.isConnected || !this.visible || document.hidden) return;
      const t = e.target, ae = document.activeElement;
      if (t && t.closest && (t.closest('input,textarea,select,[contenteditable],[role="dialog"],dialog') || t.isContentEditable)) return;
      /* arrows also scroll lists: only take them when nothing else has focus (or the map has it) */
      if (e.code.startsWith('Arrow') && ae && ae !== document.body && !this.container.contains(ae)) return;
      this.keysMap.add(e.code);
      this.tween = null;
      if (e.code.startsWith('Arrow')) e.preventDefault();
      this.dirty = true;
    };
    this.onMapBlur = () => this.keysMap.clear();
    window.addEventListener('keydown', this.onMapKey);
    window.addEventListener('keyup', this.onMapKey);
    window.addEventListener('blur', this.onMapBlur);
    this._kv = new THREE.Vector3();
    this._kf = new THREE.Vector3();
  }
  /** continuous keyboard motion, frame-rate independent */
  keyMotion(dt) {
    const K = this.keysMap;
    if (!K || !K.size || this.walking || !this.controls.enabled) return false;
    const c = this.controls, cam = this.camera;
    let f = 0, s = 0, r = 0;
    if (K.has('KeyW') || K.has('ArrowUp')) f += 1;
    if (K.has('KeyS') || K.has('ArrowDown')) f -= 1;
    if (K.has('KeyD') || K.has('ArrowRight')) s += 1;
    if (K.has('KeyA') || K.has('ArrowLeft')) s -= 1;
    if (K.has('KeyE')) r += 1;
    if (K.has('KeyQ')) r -= 1;
    if (!f && !s && !r) return false;
    const fw = this._kf.subVectors(c.target, cam.position);
    fw.y = 0;
    if (fw.lengthSq() < 1e-6) fw.set(0, 0, -1);
    fw.normalize();
    if (f || s) {
      /* speed follows the zoom: about half the view distance per second */
      const dist = this.camera === this.persp ? cam.position.distanceTo(c.target) : 600 / cam.zoom;
      const sp = Math.max(8, dist * 0.5) * dt, l = Math.hypot(f, s);
      const v = this._kv.set(fw.x * f - fw.z * s, 0, fw.z * f + fw.x * s).multiplyScalar(sp / l);
      const B = Math.max(this.world.W, this.world.D) * 0.75; // stay over the map
      v.x = Math.max(-B, Math.min(B, c.target.x + v.x)) - c.target.x;
      v.z = Math.max(-B, Math.min(B, c.target.z + v.z)) - c.target.z;
      c.target.add(v);
      cam.position.add(v);
    }
    if (r) {
      const a = r * 1.6 * dt, ox = cam.position.x - c.target.x, oz = cam.position.z - c.target.z;
      const ca = Math.cos(a), sa = Math.sin(a);
      cam.position.x = c.target.x + ox * ca - oz * sa;
      cam.position.z = c.target.z + ox * sa + oz * ca;
    }
    return true;
  }
  setProjection(p) {
    if (p === this.projection || !this.world) return;
    const pos = this.camera.position.clone(), target = this.controls.target.clone();
    this.projection = p;
    if (p === 'iso') {
      this.camera = this.ortho;
      const d = Math.max(this.world.W, this.world.D) * 1.4;
      this.camera.position.copy(target).add(new THREE.Vector3(1, 1.15, 1).normalize().multiplyScalar(d));
      this.ortho.zoom = 1;
    } else {
      this.camera = this.persp;
      this.camera.position.copy(pos);
    }
    this.makeControls();
    this.controls.target.copy(target);
    if (p === 'iso') this.controls.maxPolarAngle = 1.2;
    this.resize();
    this.controls.update();
    this.dirty = true;
  }
  homePose() {
    if (this.ev && this.ev.home) {
      /* district: a fixed oblique view over the given plan point */
      const t = this.world.toW(this.ev.home.x, this.ev.home.y), d = this.ev.home.d || 620, az = this.ev.home.az ?? -0.5, pol = this.ev.home.pol ?? 0.95;
      const target = new THREE.Vector3(t.x, 0, t.z);
      return { target, pos: target.clone().add(new THREE.Vector3(Math.sin(az) * Math.sin(pol) * d, Math.cos(pol) * d, Math.cos(az) * Math.sin(pol) * d)) };
    }
    const W = this.world.W, D = this.world.D, d = Math.max(W, D * 1.4) * (this.opts.preview ? 0.78 : 0.92);
    const az = -0.62, pol = this.opts.preview ? 0.92 : 0.86;
    return { target: new THREE.Vector3(0, 0, D * 0.04), pos: new THREE.Vector3(Math.sin(az) * Math.sin(pol) * d, Math.cos(pol) * d, Math.cos(az) * Math.sin(pol) * d) };
  }
  resetView(instant) {
    if (!this.world) return;
    const h = this.homePose();
    if (this.projection === 'iso') {
      h.pos = h.target.clone().add(new THREE.Vector3(1, 1.15, 1).normalize().multiplyScalar(Math.max(this.world.W, this.world.D) * 1.4));
      this.ortho.zoom = 1;
      this.ortho.updateProjectionMatrix();
    }
    this.flyTo(h.target, h.pos, instant ? 0 : 900);
  }
  flyTo(target, pos, dur = 800) {
    if (!dur) {
      this.controls.target.copy(target);
      this.camera.position.copy(pos);
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.tween = { t0: performance.now(), dur, ft: this.controls.target.clone(), fp: this.camera.position.clone(), tt: target.clone(), tp: pos.clone() };
  }
  focusPoint(p, dist) {
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    if (dir.y < 0.35) {
      dir.y = 0.55;
      dir.normalize();
    }
    const t = new THREE.Vector3(p.x, p.y, p.z);
    if (this.projection === 'iso') {
      this.flyTo(t, t.clone().add(dir.multiplyScalar(Math.max(this.world.W, this.world.D) * 1.4)));
      this.ortho.zoom = Math.max(this.ortho.zoom, 2.2);
      this.ortho.updateProjectionMatrix();
    } else this.flyTo(t, t.clone().add(dir.multiplyScalar((dist || 90 * this.k) * Math.max(1, 0.9 / this.persp.aspect)))); // portrait screens: back off so the width fits
  }
  /** frame a ground box (world x/z) whole: bounding-circle fit for the current lens, seen from fairly high up */
  fitBox(x0, z0, x1, z1) {
    if (this.projection === 'iso') return this.focusPoint({ x: (x0 + x1) / 2, y: 0, z: (z0 + z1) / 2 });
    const r = Math.max(30, Math.hypot(x1 - x0, z1 - z0) / 2);
    const v = (this.persp.fov * Math.PI) / 180, h = 2 * Math.atan(Math.tan(v / 2) * this.persp.aspect);
    const d = (r / Math.sin(Math.min(v, h) / 2)) * 1.08;
    const dir = this.camera.position.clone().sub(this.controls.target);
    dir.y = 0;
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize().multiplyScalar(Math.cos(1.0)).setY(Math.sin(1.0)); // ~57° above the horizon
    const t = new THREE.Vector3((x0 + x1) / 2, 0, (z0 + z1) / 2);
    this.flyTo(t, t.clone().addScaledVector(dir, d));
  }
  focusNode(id) {
    const n = this.M?.NODES[id] || this.ev?.nodes.find((x) => x.id === id);
    if (!n || !this.world) return;
    if (n.b && this.floor !== (n.floor || 0) && this.floor !== null) this.setFloor(n.floor || 0);
    if (n.b && this.floor === null && (n.floor || 0) !== 0) this.setFloor(n.floor || 0);
    this.focusPoint(this.world.nodePos(n), n.b ? 70 * this.k : 95 * this.k);
  }
  /** frame the indoor points of an upper/lower floor (big districts: the floor would otherwise be a speck) */
  focusFloor(level, bid) {
    if (!this.world || level == null || (level === 0 && !bid)) return false;
    const ns = this.ev.nodes.filter((n) => (n.floor || 0) === level && n.b && (!bid || n.b === bid));
    if (!ns.length) return false;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y = 0;
    ns.forEach((n) => {
      const p = this.world.nodePos(n);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); y = p.y;
    });
    const ext = Math.max(x1 - x0, z1 - z0, 40);
    if (ext > Math.max(this.world.W, this.world.D) * 0.7) return false; // the floor already spans the map
    this.focusPoint({ x: (x0 + x1) / 2, y, z: (z0 + z1) / 2 }, ext * (bid ? 0.95 : 1.25) + 30);
    return true;
  }
  focusBuilding(id) {
    const b = this.world?.B[id];
    if (!b) return;
    if (b.sphere) {
      const c = this.world.toW(b.sphere.cx, b.sphere.cy);
      return this.focusPoint({ x: c.x, y: this.world.buildingBase(b) + b.sphere.h * 0.8, z: c.z }, b.sphere.R * 5.2);
    }
    const c = this.world.toW(b.x, b.y);
    this.focusPoint({ x: c.x, y: this.world.buildingBase(b), z: c.z }, Math.max(b.w, b.h) * this.world.sc * 1.9);
  }

  /* ---------- scene ---------- */
  setEvent(ev, M) {
    this.ev = ev;
    this.M = M;
    const first = !this.world;
    this.world = makeWorld(ev);
    this.world.explode = this.world?.explode || 0;
    this.k = Math.max(0.6, Math.min(1.5, this.world.W / 400));
    this.levels = [...new Set([0, ...ev.nodes.map((n) => n.floor || 0), ...ev.buildings.flatMap((b) => [b.levels[0], b.levels[1]])])].sort((a, b) => a - b);
    if (this.floor != null && !this.levels.includes(this.floor)) this.floor = null;
    this.build();
    if (first) this.resetView(true);
  }
  build() {
    if (this.sc) {
      this.scene.remove(this.sc.root);
      this.interiors?.forEach((g) => { g.parent?.remove(g); disposeInterior(g); });
      disposeScene(this.sc, this.mats);
    }
    if (!this.mats || this.mats._theme !== this.theme) {
      this.mats = makeMaterials(this.theme);
      this.mats._theme = this.theme;
    }
    const pal = palette(this.theme);
    /* the district (real OSM city) gets filmic tone mapping and reflections; festival maps keep their flat look */
    const real = !!this.ev.context;
    this.renderer.toneMapping = real ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    this.renderer.toneMappingExposure = real ? 1.1 : 1;
    this.scene.environment = real ? this.envTex || null : null;
    this.scene.environmentIntensity = 0.6;
    this.scene.background = new THREE.Color(pal.sky);
    this.scene.fog = new THREE.Fog(pal.fog, this.world.W * 1.3, this.world.W * 4.2);
    if (real && !this.sky) {
      this.sky = makeSkyDome(this.world.W * 2.4);
      this.snow = makeSnowfall(this.Q.snow);
      this.scene.add(this.sky, this.snow);
    }
    if (this.sky) this.sky.visible = this.snow.visible = real;
    this.hemi.color.set(pal.hemiSky);
    this.hemi.groundColor.set(pal.hemiGround);
    this.hemi.intensity = pal.hemiI;
    this.sun.color.set(pal.sun);
    this.sun.intensity = pal.sunI;
    const W = this.world.W, D = this.world.D;
    this.sun.position.set(-W * 0.35, Math.max(W, D) * 0.7, -D * 0.6);
    const sc = this.sun.shadow.camera, r = Math.max(W, D) * 0.62;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = Math.max(W, D) * 2.5;
    sc.updateProjectionMatrix();
    this.persp.far = W * 6;
    this.persp.updateProjectionMatrix();
    this.controls.maxDistance = Math.max(W, D) * 2.4;
    this.controls.minDistance = 6;

    this.interiors = new Map(); // lazily furnished building levels (district)
    this.sc = buildScene(this.ev, this.world, this.mats, { theme: this.theme, lite: this.lite });
    this.scene.add(this.sc.root);
    this.ctxEdges = null;
    this.sc.outdoor.traverse((o) => { if (o.userData.edges) this.ctxEdges = o; });
    if (this.ctxEdges) this.ctxEdges.userData.op = this.ctxEdges.material.opacity;
    this._shadowKey = null;
    this.sunDir = new THREE.Vector3(-W * 0.35, Math.max(W, D) * 0.7, -D * 0.6).normalize();
    /* per-level material clones so floors can be ghosted independently */
    this.sc.levelGroups.forEach((g) => {
      g.traverse((o) => {
        if (!o.isMesh || o.userData.isHit) return;
        const m = o.material.clone(); // clone() deep-copies userData: keep the env flags (snow, nightE)
        Object.assign(m.userData, { op: m.opacity, tr: m.transparent, dw: m.depthWrite });
        if (m.userData.base != null) m.color.setHex(m.userData.base); // start from the day colour, not a snowed one
        o.material = m;
      });
    });
    /* building outlines for highlighting */
    this.outlines = new Map();
    this.ev.buildings.forEach((b) => {
      const pts = rectCorners(b).map(([x, y]) => this.world.toW(x, y));
      const base = this.world.buildingBase(b);
      const geo = new THREE.BufferGeometry().setFromPoints([...pts, pts[0]].map((p) => new THREE.Vector3(p.x, 0, p.z)));
      const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xe0582f, transparent: true, opacity: 0.95 }));
      line.userData = { base, b };
      line.visible = false;
      line.renderOrder = 9;
      this.sc.root.add(line);
      this.outlines.set(b.id, line);
    });
    this.labels.set('scene', this.sc.labels);
    this.status = new THREE.Group();
    this.sc.root.add(this.status);
    this.applyStates();
    this.applyClosed();
    if (this.routeLegs) this.setRoute(this.routeLegs, this.routeOpts);
    if (this.walkerData) this.setWalker(this.walkerData);
    this.applyFloors();
    if (real) {
      /* materials the environment drives: snow tint and night glow */
      this.envMats = new Set();
      this.sc.root.traverse((o) => {
        const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
        ms.forEach((m) => { if (m.userData && (m.userData.snow != null || m.userData.nightE != null || m.userData.uniforms)) this.envMats.add(m); });
      });
      this.envAnim = null;
      this.applyEnv(this.envCur || PRESETS[this.envName]);
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.dirty = true;
  }
  /* ---------- environment presets (district) ---------- */
  setEnvironment(name, dur = 1200) {
    name = envName(name);
    this.envName = name;
    if (!this.ev?.context) return;
    const from = this.envCur || PRESETS[name];
    if (!dur) { this.envAnim = null; this.applyEnv(PRESETS[name]); return; }
    this.envAnim = { t0: performance.now(), dur, from, to: PRESETS[name] };
    this.dirty = true;
  }
  applyEnv(e) {
    this.envCur = e;
    const W = this.world.W;
    const u = this.sky.userData.uniforms;
    u.uTop.value.set(e.sky.top);
    u.uHorizon.value.set(e.sky.horizon);
    u.uStars.value = e.sky.stars;
    u.uMoon.value = e.sky.moon;
    this.scene.background.set(e.sky.horizon);
    this.scene.fog.color.set(e.fog.color);
    this.scene.fog.near = W * e.fog.near;
    this.scene.fog.far = W * e.fog.far;
    this.hemi.color.set(e.hemi.sky);
    this.hemi.groundColor.set(e.hemi.ground);
    this.hemi.intensity = e.hemi.i;
    this.sun.color.set(e.sun.color);
    this.sun.intensity = e.sun.i;
    this.sunDir.set(...e.sun.dir).normalize();
    u.uMoonDir.value.copy(this.sunDir);
    this.renderer.toneMappingExposure = e.exposure;
    this.scene.environmentIntensity = e.envI;
    const white = this._white || (this._white = new THREE.Color(0xf4f7fb));
    this.envMats?.forEach((m) => {
      if (m.userData.snow != null && m.color) {
        if (m.userData.base == null) m.userData.base = m.color.getHex();
        m.color.setHex(m.userData.base).lerp(white, e.snow * m.userData.snow);
      }
      if (m.userData.nightE != null) m.emissiveIntensity = (m.userData.dayE || 0) * (1 - e.night) + m.userData.nightE * e.night;
      if (m.userData.uniforms?.uSnow) { m.userData.uniforms.uSnow.value = e.snow; m.userData.uniforms.uNight.value = e.night; }
    });
    if (this.sc.lampPools) {
      this.sc.lampPools.visible = e.night > 0.02;
      this.sc.lampPools.material.opacity = 0.28 * e.night;
    }
    this.snow.userData.uniforms.uOpacity.value = e.snowfall;
    this.snow.visible = e.snowfall > 0.01;
    this._shadowKey = null;
    this.dirty = true;
  }
  setTheme(t) {
    if (t === this.theme) return;
    this.theme = t;
    if (this.world) this.build();
  }

  /* ---------- floors ---------- */
  setFloor(level) {
    this.floor = level;
    this.applyFloors();
    this.emit('floor', level);
  }
  setExplode(on) {
    this.explodeTarget = on ? 1 : 0;
    this.exAnim = { t0: performance.now(), from: this.world.explode };
  }
  setCutaway(on) {
    this.cutaway = on;
    this.applyFloors();
  }
  ghost(g, a) {
    g.traverse((o) => {
      if (!o.isMesh || o.userData.isHit || !o.material.userData || o.material.userData.op == null) return;
      const m = o.material, u = m.userData;
      const tr = a < 0.999 || u.tr;
      if (m.transparent !== tr) {
        m.transparent = tr;
        m.needsUpdate = true;
      }
      m.opacity = u.op * a;
      m.depthWrite = a < 0.999 ? false : u.dw;
    });
  }
  applyFloors() {
    if (!this.sc) return;
    const F = this.floor, ex = this.world.explode, W = this.world;
    const district = !!this.ev.context;
    /* on foot the floor cut applies only to the building the walker is in: everything else stays
       whole and opaque (no ghosting → no transparent material switches and shader rebuilds) */
    const wb = this.walking ? this.walking.inside() : null;
    if (this.walking) this.interiorQueue = [];
    this.sc.levelGroups.forEach((g) => {
      const { level, rawY } = g.userData;
      g.position.y = rawY + W.levelOffset(level);
      let vis, a = 1;
      const own = !!wb && g.userData.b === wb.id;
      if (this.walking) vis = own ? level <= F && (F < 0 || level >= 0) : level >= 0;
      else if (F == null) vis = level >= 0 || ex > 0.02;
      else {
        vis = level <= F;
        a = level === F ? 1 : 0.22;
        if (F >= 0 && level < 0 && ex < 0.02) vis = false;
      }
      g.visible = vis;
      this.ghost(g, a);
      /* interiors: the district shows them only for the opened floor (or cutaway / walking / exploded) */
      /* district: furnish only what is looked at — the opened floor of the selected building, the
         top floor of each building in the cutaway overview, the street level while walking */
      const bTop = this.world.B[g.userData.b]?.levels[1];
      const sh = !district || ex > 0.02 || (this.walking ? level === (own ? F : 0) : F != null ? level === F && (!this.selB || g.userData.b === this.selB) : this.cutaway && level === bTop);
      g.children.forEach((c) => { if (c.userData.interior) c.visible = sh; });
      if (sh && vis && district) {
        /* walking: furnish lazily, nearest first, one building per frame (pumpInteriors) */
        if (this.walking && !this.interiors.has(g.userData.b + ':' + level)) this.interiorQueue.push({ b: g.userData.b, level, g });
        else this.ensureInterior(g.userData.b, level, g);
      }
      const walls = g.children.find((c) => c.userData.walls);
      if (walls) walls.scale.y = this.walking ? 1 : this.cutaway || (F != null && level === F) || ex > 0.02 ? 0.28 : 1;
    });
    this.sc.buildings.forEach((rec) => {
      if (!rec.roof) return;
      /* the sphere's shell is see-through: keep it in the cutaway, hide it only when a floor is opened */
      rec.roof.visible = this.walking ? rec.b.sphere || !wb || rec.b.id !== wb.id : rec.b.sphere ? F == null && ex < 0.02 : F == null && !this.cutaway && ex < 0.02;
      rec.roof.position.y = rec.roof.userData.rawY + W.levelOffset(rec.roof.userData.level);
      if (rec.hit) rec.hit.visible = false;
    });
    this.sc.connectors.forEach((c) => {
      const lo = this.M ? this.M.NODES[c.userData.lo] : this.ev.nodes.find((n) => n.id === c.userData.lo);
      const hi = this.M ? this.M.NODES[c.userData.hi] : this.ev.nodes.find((n) => n.id === c.userData.hi);
      const ya = W.nodePos(lo).y, yb = W.nodePos(hi).y;
      c.position.y = ya;
      c.scale.y = Math.max(0.05, (yb - ya) / c.userData.rawDz);
      const [l1, l2] = c.userData.levels;
      c.visible = F == null ? Math.max(l1, l2) >= 0 || ex > 0.02 : (l1 === F || l2 === F) && Math.min(l1, l2) <= F;
      if (district && F == null && !this.cutaway && ex < 0.02 && !this.walking) c.visible = false; // stairs/lifts are interior
    });
    this.interiors?.forEach((grp) => grp.children.forEach((c) => { if (c.userData.ceiling) c.visible = !!this.walking; }));
    const under = (F != null && F < 0) || ex > 0.02;
    const gm = this.sc.groundMat;
    const tr = under;
    if (gm.transparent !== tr) {
      gm.transparent = tr;
      gm.needsUpdate = true;
    }
    gm.opacity = under ? 0.28 : 1;
    gm.depthWrite = !under;
    this.sc.outdoor.visible = F == null || F >= 0;
    this.sc.outdoor.children.forEach((c) => {
      if (c.isInstancedMesh && !c.userData.pools) c.visible = !!this.walking || F == null || F === 0;
    });
    this.outlines?.forEach((l) => {
      const b = l.userData.b;
      l.position.y = W.buildingBase(b) + 0.3 + (F != null && F >= b.levels[0] && F <= b.levels[1] ? W.floorY(b, F) - W.buildingBase(b) : 0);
    });
    if (this.route) {
      this.route.pieces.forEach((p) => {
        const on = F == null || p.userData.levels.includes(F);
        p.userData.uniforms.uDim.value = on ? 1 : 0.16;
      });
      this.route.beams.forEach((b) => (b.visible = F == null || b.userData.levels.includes(F)));
    }
    this.renderer.shadowMap.needsUpdate = true;
    this.dirty = true;
  }
  /** furnish one building level the first time it is shown (district DEMO interiors) */
  ensureInterior(bid, level, g) {
    const key = bid + ':' + level;
    if (this.interiors.has(key)) return this.interiors.get(key);
    const b = this.world.B[bid];
    const ig = g.children.find((c) => c.userData.ig) || g;
    const grp = buildInterior(this.ev, this.world, this.mats, b, level, this.theme);
    ig.add(grp);
    this.interiors.set(key, grp);
    this.renderer.shadowMap.needsUpdate = true;
    this.emit('interior', { b: bid, level, segs: grp.userData.segs });
    return grp;
  }
  /** walking: furnish the nearest queued building level within reach (one per call, ≤ 4 per second) */
  pumpInteriors(now) {
    if (this._pumpIdle || now - (this._pumpT || 0) < 250 || !this.interiorQueue.length) return;
    this._pumpT = now;
    const p = this.walking.pos;
    let best = -1, bd = 90 * 90;
    this.interiorQueue.forEach((q, i) => {
      if (this.interiors.has(q.b + ':' + q.level)) return;
      const c = q.g.userData._c || (q.g.userData._c = new THREE.Box3().setFromObject(q.g));
      const dx = Math.max(c.min.x - p.x, 0, p.x - c.max.x), dz = Math.max(c.min.z - p.z, 0, p.z - c.max.z), d = dx * dx + dz * dz;
      if (d < bd) { bd = d; best = i; }
    });
    if (best < 0) return;
    const q = this.interiorQueue.splice(best, 1)[0];
    const build = () => {
      this._pumpIdle = false;
      if (this.disposed || !this.walking) return;
      this.ensureInterior(q.b, q.level, q.g);
      this.dirty = true;
    };
    /* the geometry is built in idle time (between frames), not inside a frame */
    if (window.requestIdleCallback) { this._pumpIdle = true; requestIdleCallback(build, { timeout: 600 }); }
    else build();
  }
  /** wall segments of furnished rooms on a level (walk-mode collisions) */
  interiorSegs(level) {
    const out = [];
    this.interiors?.forEach((grp) => { if (grp.userData.level === level) out.push(...grp.userData.segs); });
    return out;
  }
  /** district: the shadow camera follows the view (crisp shadows near the focus instead of one blurry 1.6 km map) */
  fitShadow() {
    if (!this.sun.castShadow || !this.ev?.context) return;
    const t = this.walking ? this.walking.pos : this.controls.target;
    const d = this.walking ? 40 : this.camera.position.distanceTo(this.controls.target);
    const r = d < 160 ? 110 : d < 420 ? 260 : d < 900 ? 520 : 900;
    const q = r / 4, cx = Math.round(t.x / q) * q, cz = Math.round(t.z / q) * q;
    const key = `${r}:${cx}:${cz}:${this.sunDir.x.toFixed(2)}:${this.sunDir.y.toFixed(2)}`;
    if (key === this._shadowKey) return;
    this._shadowKey = key;
    this.sun.target.position.set(cx, 0, cz);
    this.sun.position.set(cx, 0, cz).addScaledVector(this.sunDir, r * 2.2);
    this.sun.target.updateMatrixWorld();
    const sc = this.sun.shadow.camera;
    sc.left = -r; sc.right = r; sc.top = r; sc.bottom = -r; sc.near = 1; sc.far = r * 4.5;
    sc.updateProjectionMatrix();
    this.sun.shadow.normalBias = r > 400 ? 1.2 : 0.4;
    this.renderer.shadowMap.needsUpdate = true;
  }
  /** label visibility for the current floor focus: 0 hidden … 1 shown */
  labelVis(s) {
    const F = this.floor, ex = this.world.explode;
    if (this.walking && s.kind === 'building') return 0;
    if (this.walking) {
      /* on foot: only what is near and on this floor */
      if (s.cluster) return 0;
      const p = s.pos(), w = this.walking.pos, d = Math.hypot(p.x - w.x, p.z - w.z);
      if (d > (s.kind === 'gate' ? 80 : 40)) return 0;
      if (s.b && (s.level || 0) !== this.walking.level) return 0;
      return 1;
    }
    if (this.ev.context && !this.walking) {
      /* district level of detail: buildings and stops from afar, rooms only when close or when a floor is open */
      const d = this.camera.position.distanceTo(this.controls.target) / (this.camera.isOrthographicCamera ? 1 : 1);
      const inRoute = s.node && this._st && (this._st.order.includes(s.node) || this._st.focus === s.node);
      if (s.kind === 'gate') return d < 700 || inRoute ? 1 : 0;
      if (s.kind === 'event') return s.always ? (F == null ? 1 : 0) : s.cluster ? (F == null && d > 230 ? 1 : 0) : F != null ? (s.level === F ? 1 : 0) : d <= 230 ? 1 : 0;
      if (s.kind !== 'building' && (s.b || s.conn) && F == null && !inRoute && d > 230) return 0;
    }
    if (s.levels) return F == null || s.levels.includes(F) ? 1 : 0;
    if (s.kind === 'building') return F == null ? 1 : 0;
    if (s.conn) return s.conn.visible ? 1 : 0;
    const lv = s.level || 0;
    if (F == null) return lv < 0 && ex < 0.02 ? 0 : s.b && this.cutaway === false && ex < 0.02 && !this.route && lv > 0 ? 0.85 : 1;
    if (s.b) return lv === F ? 1 : 0;
    return F === 0 ? 1 : F > 0 ? 0.45 : 0;
  }

  /* ---------- states: selection, route order, closures ---------- */
  setStates({ sel = new Set(), off = new Set(), order = [], focus = null } = {}) {
    this._st = { sel, off, order, focus };
    this.applyStates();
  }
  applyStates() {
    if (!this.sc || !this._st) return;
    const { sel, off, order, focus } = this._st;
    const map = new Map();
    const hl = new Set();
    this.sc.places.forEach((p, id) => {
      const num = order.indexOf(id);
      const st = { sel: sel.has(id), num: num >= 0 ? num + 1 : null, off: off.has(id), focus: focus === id };
      map.set(id, st);
      const r = p.ring;
      r.visible = st.sel || st.off || st.focus || this.hover === id;
      r.material.color.set(st.off ? 0x9a9a9a : st.num != null ? 0xe0582f : st.focus ? 0x3d7bd9 : this.hover === id ? 0x8a8a8a : 0xe7a23a);
      r.material.opacity = this.hover === id && !st.sel ? 0.6 : 0.95;
      if ((st.num != null || st.focus) && p.n.b) hl.add(p.n.b);
    });
    if (this.selB) hl.add(this.selB);
    if (this.hoverB) hl.add(this.hoverB);
    this.outlines?.forEach((l, id) => (l.visible = hl.has(id)));
    this.labels.setNodeState(map);
    this.dirty = true;
  }
  /** outline a building (selection in the explore screen) */
  selectBuilding(id) {
    const changed = (this.selB || null) !== (id || null);
    this.selB = id || null;
    if (!this._st) this._st = { sel: new Set(), off: new Set(), order: [], focus: null };
    this.applyStates();
    if (changed && this.ev?.context) this.applyFloors();
  }
  setClosed(set) {
    this.closed = set || new Set();
    this.applyClosed();
  }
  applyClosed() {
    if (!this.status) return;
    this.status.children.slice().forEach((c) => {
      this.status.remove(c);
      c.geometry?.dispose();
    });
    if (!this.closed.size) return;
    const mat = this.barrierMat || (this.barrierMat = new THREE.MeshStandardMaterial({ color: 0xd83a4b, emissive: 0x5a0d14, roughness: 0.5 }));
    const white = this.barrierMat2 || (this.barrierMat2 = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.6 }));
    this.closed.forEach((i) => {
      const e = this.ev.edges[i];
      if (!e) return;
      const A = this.ev.nodes.find((n) => n.id === e.a), B = this.ev.nodes.find((n) => n.id === e.b);
      if (!A || !B) return;
      const a = this.world.nodePos(A), b = this.world.nodePos(B);
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }, ang = Math.atan2(b.z - a.z, b.x - a.x);
      const g1 = box(0.4, 1.1, 5 * this.k, 0, 0.55, 0);
      const g2 = box(0.42, 0.25, 5.02 * this.k, 0, 0.85, 0);
      [[g1, mat], [g2, white]].forEach(([g, mm]) => {
        const mesh = new THREE.Mesh(g, mm);
        mesh.position.set(m.x, m.y, m.z);
        mesh.rotation.y = -ang;
        this.status.add(mesh);
      });
    });
    this.renderer.shadowMap.needsUpdate = true;
    this.dirty = true;
  }

  /* ---------- route & walker ---------- */
  setRoute(legs, opts = {}) {
    this.routeLegs = legs;
    this.routeOpts = opts;
    if (this.route) {
      this.sc?.root.remove(this.route.group);
      this.route.dispose();
      this.route = null;
    }
    if (!legs || !legs.length || !this.sc || !this.M) {
      this.labels.set('route', []);
      this.dirty = true;
      return;
    }
    this.route = buildRoute(this.world, this.M, legs, { ...opts, k: this.walking ? 0.32 : this.ev.context ? 2.4 : this.k, color: getComputedStyle(document.documentElement).getPropertyValue('--route').trim() || '#ff5a2a', floorLabel: (l) => floorName(this.ev, l) });
    this.sc.root.add(this.route.group);
    this.labels.set('route', this.route.labels);
    this.applyFloors();
  }
  setWalker(w) {
    this.walkerData = w;
    if (!this.sc) return;
    if (!w) {
      if (this.walker) this.walker.visible = false;
      this.dirty = true;
      return;
    }
    if (!this.walker || this.walker.parent !== this.sc.root) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(1.5 * this.k, 20, 14), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x3d7bd9, emissiveIntensity: 0.55, roughness: 0.3 }));
      body.position.y = 2 * this.k;
      const halo = new THREE.Mesh(new THREE.RingGeometry(2.4 * this.k, 3.6 * this.k, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x3d7bd9, transparent: true, opacity: 0.6, depthWrite: false }));
      halo.position.y = 0.3;
      halo.userData.halo = true;
      g.add(body, halo);
      g.renderOrder = 10;
      this.sc.root.add(g);
      this.walker = g;
    }
    const a = this.world.nodePos(w.a), b = this.world.nodePos(w.b), f = w.f || 0;
    this.walker.position.set(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f, a.z + (b.z - a.z) * f);
    this.walker.visible = true;
    this.dirty = true;
  }
  followWalker(on) {
    this.follow = on;
  }

  /* ---------- picking ---------- */
  bindPointer() {
    const el = this.renderer.domElement;
    let down = null;
    const ray = (e) => {
      const r = el.getBoundingClientRect();
      this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      this.raycaster.setFromCamera(this.pointer, this.camera);
    };
    this.pickAt = (e) => {
      if (!this.sc) return null;
      ray(e);
      const objs = [];
      this.sc.pickables.forEach((m) => {
        let v = true;
        for (let o = m; o; o = o.parent) if (o !== m && !o.visible) v = false;
        if (v) objs.push(m);
      });
      const hits = this.raycaster.intersectObjects(objs, false);
      /* prefer nodes over building volumes */
      const node = hits.find((h) => h.object.userData.pick?.kind === 'node');
      if (node) return node.object.userData.pick;
      if (this.floor == null) {
        const bh = this.sc.buildings;
        for (const [id, rec] of bh) {
          rec.hit.visible = true;
          const h = this.raycaster.intersectObject(rec.hit, false);
          rec.hit.visible = false;
          if (h.length) return { kind: 'building', id };
        }
      }
      return null;
    };
    el.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, t: performance.now() };
      if (this.opts.editable && this.editSel && !this.walking) {
        const p = this.pickAt(e);
        if (p && p.kind === this.editSel.kind && p.id === this.editSel.id) {
          this.drag = { ...p, y: this.dragHeight(p) };
          this.controls.enabled = false;
          el.setPointerCapture(e.pointerId);
        }
      }
    });
    el.addEventListener('pointermove', (e) => {
      if (this.drag) {
        ray(e);
        const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.drag.y), hit = new THREE.Vector3();
        if (this.raycaster.ray.intersectPlane(pl, hit)) {
          const p = this.world.toPlan(hit.x, hit.z);
          this.emit('drag', { ...this.drag, x: p.x, y: p.y });
          this.dragMarker(hit);
        }
        return;
      }
      if (this.walking || e.pointerType === 'touch') return;
      if (this.hoverRaf) return;
      this.hoverRaf = requestAnimationFrame(() => {
        this.hoverRaf = 0;
        const p = this.pickAt(e);
        const id = p && p.kind === 'node' && this.sc?.places.has(p.id) ? p.id : null;
        el.style.cursor = p ? 'pointer' : '';
        if (id !== this.hover) {
          this.hover = id;
          this.applyStates();
          this.emit('hover', id);
        }
      });
    });
    el.addEventListener('pointerup', (e) => {
      if (this.drag) {
        this.controls.enabled = true;
        const d = this.drag;
        this.drag = null;
        this.dragMarker(null);
        this.emit('dragend', d);
        return;
      }
      if (!down || this.walking) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      if (moved < 6 && performance.now() - down.t < 600) {
        let p = this.pickAt(e);
        if (!p && this.ev?.context) {
          /* empty ground: report the plan point (for "route from a map point") */
          const t = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
          if (t) { const q = this.world.toPlan(t.x, t.z); p = { kind: 'ground', x: q.x, y: q.y }; }
        }
        this.emit('pick', p);
      }
      down = null;
    });
  }
  dragHeight(p) {
    if (p.kind === 'node') {
      const n = this.ev.nodes.find((x) => x.id === p.id);
      return n ? this.world.nodePos(n).y : 0;
    }
    const b = this.world.B[p.id];
    return b ? this.world.buildingBase(b) : 0;
  }
  dragMarker(p) {
    if (!p) {
      if (this.dm) this.dm.visible = false;
      this.dirty = true;
      return;
    }
    if (!this.dm || this.dm.parent !== this.scene) {
      this.dm = new THREE.Mesh(new THREE.CylinderGeometry(0.6 * this.k, 0.6 * this.k, 14 * this.k, 10), new THREE.MeshBasicMaterial({ color: 0x3d7bd9, transparent: true, opacity: 0.7 }));
      this.scene.add(this.dm);
    }
    this.dm.visible = true;
    this.dm.position.set(p.x, p.y + 7 * this.k, p.z);
    this.dirty = true;
  }
  setEditSelection(sel) {
    this.editSel = sel;
    this._st = this._st || { sel: new Set(), off: new Set(), order: [], focus: null };
    this._st.focus = sel && sel.kind === 'node' ? sel.id : null;
    this.applyStates();
    this.outlines?.forEach((l, id) => { if (sel && sel.kind === 'building' && sel.id === id) l.visible = true; });
    this.dirty = true;
  }

  /* ---------- walk mode ---------- */
  /**
   * Starts walk mode. Single-flight: while a start is in progress every further call
   * gets the same promise, so double clicks can never create two controllers.
   * Emits 'walkstate' ('loading' | 'on' | 'off' | 'error') for the UI.
   */
  enterWalk(opts = {}) {
    if (this.walking) return Promise.resolve(this.walking);
    if (this._walkStart) return this._walkStart;
    this._walkCancel = false;
    this.emit('walkstate', 'loading');
    this._walkStart = (async () => {
      try {
        if (!this.world || !this.sc || this.disposed) throw new Error('3D-карта ещё не готова');
        const { WalkController } = await import('./walk.js');
        if (this.disposed || this._walkCancel) { this.emit('walkstate', 'off'); return null; }
        const w = new WalkController(this, opts); // cleans up after itself if it throws
        this.walking = w;
        this.controls.enabled = false;
        this.keysMap?.clear();
        this.applyFloors(); // interiors + ceiling lights for walking
        if (this.routeLegs) this.setRoute(this.routeLegs, this.routeOpts); // human-scale route
        this.dirty = true;
        this.emit('walk', true);
        this.emit('walkstate', 'on');
        return w;
      } catch (e) {
        console.error('walk mode failed to start', e);
        this.emit('walkstate', 'error', e);
        throw e;
      } finally {
        this._walkStart = null;
      }
    })();
    return this._walkStart;
  }
  exitWalk() {
    if (this._walkStart) this._walkCancel = true; // a start still loading: drop it when it lands
    if (!this.walking) return;
    const at = this.walking.pos.clone();
    this.walking.dispose();
    this.walking = null;
    this.applyFloors();
    if (this.routeLegs) this.setRoute(this.routeLegs, this.routeOpts);
    this.controls.enabled = true;
    this.makeControls();
    /* stay where the walk ended (a short aerial view above it) instead of jumping to the whole district */
    this.focusPoint({ x: at.x, y: at.y, z: at.z }, 140);
    this.emit('walk', false);
    this.emit('walkstate', 'off');
  }

  /* ---------- frame loop ---------- */
  setInset(px) {
    if ((this.inset || 0) === px) return;
    this.inset = px;
    this.resize();
  }
  resize() {
    const r = this.container.getBoundingClientRect();
    const w = Math.max(1, r.width), h = Math.max(1, r.height);
    this.w = w;
    this.h = h;
    this.renderer.setSize(w, h, false);
    this.persp.aspect = w / h;
    /* bottom inset (a bottom sheet covers the canvas): shift the optical centre up so focused objects stay visible */
    const inset = Math.min(this.inset || 0, h * 0.7);
    if (inset > 0) this.persp.setViewOffset(w, h, 0, inset / 2, w, h);
    else this.persp.clearViewOffset();
    this.persp.updateProjectionMatrix();
    if (this.world) {
      const v = Math.max(this.world.W, this.world.D) * 0.62;
      this.ortho.left = (-v * w) / h;
      this.ortho.right = (v * w) / h;
      this.ortho.top = v;
      this.ortho.bottom = -v;
      this.ortho.updateProjectionMatrix();
    }
    this.dirty = true;
  }
  loop(now) {
    if (!this.running) return;
    requestAnimationFrame(this.loop);
    if (!this.visible || document.hidden || !this.world) return;
    const minDt = this.lite ? 1000 / 32 : 0;
    if (now - this.last < minDt) return;
    const dt = Math.min(0.1, (now - (this.last || now)) / 1000);
    this.last = now;
    let anim = false;
    if (this.tween) {
      const t = Math.min(1, (now - this.tween.t0) / this.tween.dur), e = ease(t);
      this.controls.target.lerpVectors(this.tween.ft, this.tween.tt, e);
      this.camera.position.lerpVectors(this.tween.fp, this.tween.tp, e);
      if (t >= 1) this.tween = null;
      anim = true;
    }
    if (this.exAnim) {
      const t = Math.min(1, (now - this.exAnim.t0) / 700), e = ease(t);
      this.world.explode = this.exAnim.from + (this.explodeTarget - this.exAnim.from) * e;
      if (t >= 1) this.exAnim = null;
      this.applyFloors();
      this.applyClosed();
      if (this.routeLegs) this.setRoute(this.routeLegs, this.routeOpts);
      if (this.walkerData) this.setWalker(this.walkerData);
      anim = true;
    }
    if (this.envAnim) {
      const t = Math.min(1, (now - this.envAnim.t0) / this.envAnim.dur);
      this.applyEnv(mixPreset(this.envAnim.from, this.envAnim.to, ease(t)));
      if (t >= 1) { this.envAnim = null; this.envCur = this.envCur && PRESETS[this.envName]; }
      anim = true;
    }
    if (this.walking) {
      this.walking.update(dt);
      anim = true;
    } else if (this.controls.enabled) {
      if (this.follow && this.walker?.visible) {
        this.controls.target.lerp(this.walker.position, 0.08);
        anim = true;
      }
      if (this.keyMotion(dt)) anim = true;
      this.controls.update();
    }
    if (this.route) {
      this.route.tick(now / 1000);
      anim = true;
    }
    if (this.walker?.visible) {
      const h = this.walker.children.find((c) => c.userData.halo);
      if (h) h.scale.setScalar(1 + 0.25 * Math.sin(now / 260));
      anim = true;
    }
    if (this.opts.autoRotate && !this.walking) anim = true;
    if (this.envCur && this.envCur.snowfall > 0.01 && this.camera === this.persp) anim = true; // falling snow
    if (!anim && !this.dirty) return;
    this.dirty = false;
    /* near plane follows the camera distance: keeps depth precision high so stacked
       ground layers (zones, paths, floors) never z-fight when zoomed out */
    if (this.camera === this.persp) {
      const dist = this.walking ? 0 : this.camera.position.distanceTo(this.controls.target);
      const near = this.walking ? 0.25 : Math.min(30, Math.max(0.3, dist * 0.02));
      if (Math.abs(near - this.persp.near) > near * 0.05) {
        this.persp.near = near;
        this.persp.updateProjectionMatrix();
      }
    }
    if (this.ev.context) {
      const persp = this.camera === this.persp;
      this.sky.visible = persp;
      this.sky.position.copy(this.camera.position);
      this.snow.visible = persp && (this.envCur?.snowfall || 0) > 0.01;
      if (this.snow.visible) {
        const su = this.snow.userData.uniforms;
        su.uTime.value = now / 1000;
        su.uCam.value.copy(this.walking ? this.camera.position : this.controls.target);
        su.uScale.value = this.h * 0.9;
      }
      this.fitShadow();
      if (this.ctxEdges) {
        const d = this.walking ? 0 : this.camera.position.distanceTo(this.controls.target);
        const f = Math.max(0, Math.min(1, 1 - (d - 700) / 700));
        this.ctxEdges.material.opacity = this.ctxEdges.userData.op * f;
        this.ctxEdges.visible = f > 0.02;
      }
    }
    if (this.walking && this.interiorQueue) this.pumpInteriors(now);
    this.renderer.render(this.scene, this.camera);
    /* dynamic resolution: only judged while frames run back to back (walking, snowfall) */
    const steady = !!this.walking || !!this.snow?.visible;
    if (steady && this._lastFrame) {
      const r = this.dres.sample(now - this._lastFrame);
      if (r) { this.renderer.setPixelRatio(r); this.resize(); }
    } else if (!steady) this.dres.reset();
    this._lastFrame = steady ? now : 0;
    if (this.labels.update(this.camera, this.w, this.h, (s) => this.labelVis(s))) this.dirty = true;
  }
  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/jpeg', 0.8);
  }
  dispose() {
    this.disposed = true;
    this.handlers = {};
    this.running = false;
    this.walking?.dispose();
    this.ro.disconnect();
    this.io.disconnect();
    document.removeEventListener('visibilitychange', this.onVis);
    if (this.onMapKey) {
      window.removeEventListener('keydown', this.onMapKey);
      window.removeEventListener('keyup', this.onMapKey);
      window.removeEventListener('blur', this.onMapBlur);
    }
    this.controls.dispose();
    if (this.route) this.route.dispose();
    if (this.sc) disposeScene(this.sc, this.mats);
    if (this.mats) {
      Object.values(this.mats).forEach((m) => m && m.dispose && m.dispose());
      Object.values(this.mats._type).forEach((m) => m.dispose());
    }
    [this.sky, this.snow].forEach((o) => { if (o) { o.geometry.dispose(); o.material.dispose(); } });
    this.interiors?.forEach((g) => disposeInterior(g));
    this.labels.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.renderer.domElement.remove();
  }
}
