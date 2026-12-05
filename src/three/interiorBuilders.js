/* Furnished DEMO interiors for the district's key buildings.

   Built lazily, one building level at a time, the first time that level is opened
   (floor rail, «Войти внутрь», walking in). Room positions come from the generated
   DEMO layout (src/district/interiors.js): this file only makes them readable —
   full-height walls with a door towards the corridor, glass partitions for open
   rooms, a sign above every door, furniture by room type, ceiling lights.

   All repeated objects (desks, chairs, monitors, plants…) are instanced: one draw
   call per furniture item for the whole level. Wall segments are returned for
   walk-mode collisions, so what you see is what blocks you. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { levelSpan, TYPES, outlineAt } from '../core/model.js';

const DOOR = 1.7; // door opening, m
const T = 0.14; // wall thickness

/* room type → wall style and furniture layout */
const STYLE = {
  stage: { walls: 'solid', kit: 'lecture' },
  expo: { walls: 'glass', kit: 'classroom' },
  rest: { walls: 'glass', kit: 'cowork' },
  info: { walls: 'glass', kit: 'reception' },
  food: { walls: 'glass', kit: 'cafe' },
  wc: { walls: 'solid', kit: 'none' },
  medical: { walls: 'solid', kit: 'office' },
  other: { walls: 'solid', kit: 'open' },
  dome: { walls: 'none', kit: 'cowork' },
};

let KIT = null;
/** shared geometries (local: +z = towards the room's far wall, y = floor) */
function kit() {
  if (KIT) return KIT;
  const B = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z).toNonIndexed();
  const C = (rt, rb, h, x = 0, y = 0, z = 0, s = 10) => new THREE.CylinderGeometry(rt, rb, h, s).translate(x, y, z).toNonIndexed();
  const M = (...g) => { const m = mergeGeometries(g, false); g.forEach((x) => x.dispose()); return m; };
  KIT = {
    desk: M(B(1.5, 0.05, 0.62, 0, 0.74, 0), B(0.05, 0.72, 0.56, -0.7, 0.36, 0), B(0.05, 0.72, 0.56, 0.7, 0.36, 0)),
    chair: M(B(0.46, 0.05, 0.46, 0, 0.46, 0), B(0.46, 0.45, 0.05, 0, 0.7, -0.22), C(0.03, 0.03, 0.44, 0, 0.22, 0, 5)),
    monitor: M(B(0.56, 0.34, 0.03, 0, 1.0, 0.12), B(0.05, 0.2, 0.05, 0, 0.84, 0.14)),
    screen: B(3.2, 1.8, 0.06, 0, 1.9, 0),
    lectern: M(B(0.6, 1.05, 0.45, 0, 0.52, 0), B(0.7, 0.04, 0.55, 0, 1.07, 0)),
    bench: M(B(2.6, 0.06, 0.8, 0, 0.92, 0), B(2.4, 0.86, 0.7, 0, 0.43, 0)),
    round: M(C(0.6, 0.6, 0.04, 0, 0.74, 0, 16), C(0.05, 0.05, 0.72, 0, 0.36, 0, 6)),
    pot: C(0.22, 0.17, 0.42, 0, 0.21, 0, 8),
    leaves: new THREE.IcosahedronGeometry(0.42, 0).translate(0, 0.78, 0), // polyhedra are already non-indexed
    counter: M(B(3, 1.1, 0.7, 0, 0.55, 0), B(3.1, 0.05, 0.8, 0, 1.12, 0)),
    stand: M(B(2.2, 2.3, 0.08, 0, 1.15, 0), B(1.4, 0.9, 0.5, 0, 0.45, 0.5)),
    longTable: M(B(4.4, 0.05, 1.3, 0, 0.75, 0), B(0.08, 0.72, 1.1, -2, 0.36, 0), B(0.08, 0.72, 1.1, 2, 0.36, 0)),
    sofa: M(B(1.9, 0.42, 0.8, 0, 0.21, 0), B(1.9, 0.5, 0.18, 0, 0.6, -0.32)),
    panel: B(1.2, 0.04, 0.5, 0, 0, 0),
  };
  return KIT;
}

let MATS = null;
function imats(theme) {
  if (MATS && MATS._theme === theme) return MATS;
  const dark = theme === 'dark';
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });
  MATS = {
    _theme: theme,
    wall: std(dark ? 0x6d6963 : 0xf4f1ec, { roughness: 0.9 }),
    glass: new THREE.MeshStandardMaterial({ color: dark ? 0x9cc0d8 : 0xcfe6f2, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
    frame: std(dark ? 0x2a2c30 : 0x50565e, { roughness: 0.4, metalness: 0.5 }),
    wood: std(dark ? 0x7a5b43 : 0xc9a27e),
    white: std(dark ? 0xb9b5ae : 0xfbfaf7),
    seat: std(dark ? 0x3c4a63 : 0x34495e),
    screen: new THREE.MeshStandardMaterial({ color: 0x15171c, emissive: 0x2a3b6a, emissiveIntensity: 0.8, roughness: 0.25 }),
    plant: std(dark ? 0x3a6a3a : 0x5c9a4c, { flatShading: true }),
    pot: std(dark ? 0x8a7d70 : 0xd8cbbb),
    light: new THREE.MeshBasicMaterial({ color: 0xfffaf0 }),
    fill: std(dark ? 0x4a4b50 : 0xe2e4e8, { roughness: 0.95 }),
    ceiling: std(dark ? 0x55524d : 0xeeebe6, { roughness: 0.95, side: THREE.DoubleSide }),
    floor: {},
    sign: {},
  };
  for (const k in TYPES) {
    const c = new THREE.Color(TYPES[k].color);
    MATS.floor[k] = std(c.clone().lerp(new THREE.Color(dark ? 0x26282c : 0xffffff), dark ? 0.55 : 0.78), { roughness: 0.85 });
    MATS.sign[k] = std(c, { emissive: c, emissiveIntensity: 0.25 });
  }
  return MATS;
}

/** local frame of a room footprint: corners 0→1 face the corridor, 1→2 runs into the room */
function frame(world, fp) {
  const P = fp.map(([x, y]) => world.toW(x, y));
  const u = new THREE.Vector2(P[1].x - P[0].x, P[1].z - P[0].z), wu = u.length();
  const v = new THREE.Vector2(P[2].x - P[1].x, P[2].z - P[1].z), wv = v.length();
  u.normalize();
  v.normalize();
  /** room-local (a along the corridor from the room centre, c into the room from the door wall) → world */
  const at = (a, c) => ({ x: (P[0].x + P[1].x) / 2 + u.x * a + v.x * c, z: (P[0].z + P[1].z) / 2 + u.y * a + v.y * c });
  const ry = Math.atan2(v.x, v.y); // rotation that maps local +z onto v
  return { P, wu, wv, at, ry };
}

export function buildInterior(ev, world, mats, b, level, theme) {
  const K = kit(), I = imats(theme);
  const group = new THREE.Group();
  group.name = `interior:${b.id}:${level}`;
  const segs = []; // wall segments for collisions
  const geo = new Map(); // material → [geometries]
  const add = (mat, g) => { if (!geo.has(mat)) geo.set(mat, []); geo.get(mat).push(g.index ? g.toNonIndexed() : g); };
  const inst = new Map(); // `${item}|${matKey}` → {g, m, list}
  const put = (item, mat, x, z, ry, y = 0) => {
    const key = item + '|' + mat.uuid;
    if (!inst.has(key)) inst.set(key, { g: K[item], m: mat, list: [] });
    inst.get(key).list.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ry), new THREE.Vector3(1, 1, 1)));
  };
  const span = levelSpan(b, level);
  const H = Math.max(2.6, Math.min(3.4, span - 0.7)); // wall height
  const HC = span - 0.5; // ceiling (walk mode)
  const wall = (a, c, mat, h = H) => {
    const L = Math.hypot(c.x - a.x, c.z - a.z);
    if (L < 0.2) return;
    add(mat, new THREE.BoxGeometry(L + T, h, T).rotateY(-Math.atan2(c.z - a.z, c.x - a.x)).translate((a.x + c.x) / 2, h / 2, (a.z + c.z) / 2));
    segs.push({ a: { x: a.x, z: a.z }, b: { x: c.x, z: c.z }, r: 0.12 });
    if (mat === I.glass) {
      /* mullions and a top rail make glass read as glass */
      add(I.frame, new THREE.BoxGeometry(L + T, 0.06, 0.08).rotateY(-Math.atan2(c.z - a.z, c.x - a.x)).translate((a.x + c.x) / 2, h, (a.z + c.z) / 2));
      for (let m = 1.2; m < L - 0.3; m += 1.2) add(I.frame, new THREE.BoxGeometry(0.05, h, 0.06).translate(a.x + ((c.x - a.x) * m) / L, h / 2, a.z + ((c.z - a.z) * m) / L));
    }
  };
  const lerp = (a, c, t) => ({ x: a.x + (c.x - a.x) * t, z: a.z + (c.z - a.z) * t });

  const rooms = ev.nodes.filter((n) => n.fp && n.b === b.id && (n.floor || 0) === level);
  rooms.forEach((n) => {
    const type = TYPES[n.type] ? n.type : 'other';
    const st = STYLE[type] || STYLE.other;
    const f = frame(world, n.fp), { P, wu, wv, at, ry } = f;
    /* floor */
    const sh = new THREE.Shape(P.map((p) => new THREE.Vector2(p.x, -p.z)));
    add(I.floor[type], new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(0, 0.035, 0));
    /* walls: the corridor side gets a door in the middle, the other three are closed */
    if (st.walls !== 'none') {
      const wm = st.walls === 'glass' ? I.glass : I.wall;
      const d0 = Math.max(0, 0.5 - DOOR / 2 / wu), d1 = Math.min(1, 0.5 + DOOR / 2 / wu);
      wall(P[0], lerp(P[0], P[1], d0), wm);
      wall(lerp(P[0], P[1], d1), P[1], wm);
      add(I.frame, new THREE.BoxGeometry(DOOR + 0.2, 0.12, T + 0.04).rotateY(-Math.atan2(P[1].z - P[0].z, P[1].x - P[0].x)).translate(...(() => { const m = lerp(P[0], P[1], 0.5); return [m.x, 2.2, m.z]; })()));
      for (let i = 1; i < 4; i++) wall(P[i], P[(i + 1) % 4], i === 2 ? I.wall : wm);
      /* sign above the door, on the corridor side */
      const s = at(0, -0.12);
      add(I.sign[type], new THREE.BoxGeometry(1.1, 0.32, 0.05).rotateY(ry).translate(s.x, 2.55, s.z));
    }
    /* furniture */
    const A = wu / 2 - 0.8, D = wv - 0.8; // usable half-width and depth
    const P_ = (a, c, item, mat, rot = 0, y = 0) => { const p = at(a, c); put(item, mat, p.x, p.z, ry + rot, y); };
    /** item at (a,c) whose local +z faces the room point (ta,tc) */
    const L_ = (a, c, ta, tc, item, mat) => { const p = at(a, c), t = at(ta, tc); put(item, mat, p.x, p.z, Math.atan2(t.x - p.x, t.z - p.z)); };
    switch (st.kit) {
      case 'lecture': // screen on the far wall, rows facing it, lectern
        P_(0, D, 'screen', I.screen, Math.PI);
        P_(A * 0.6, D - 1.2, 'lectern', I.wood, Math.PI);
        for (let c = 1.6; c < D - 2.6; c += 1.25) for (let a = -A + 0.8; a <= A - 0.8; a += 1.6) {
          P_(a, c, 'desk', I.white);
          P_(a, c - 0.55, 'chair', I.seat);
        }
        break;
      case 'classroom': // desks with monitors in rows, screen at the end
        P_(0, D, 'screen', I.screen, Math.PI);
        for (let c = 1.8; c < D - 1.6; c += 1.7) for (let a = -A + 0.8; a <= A - 0.8; a += 1.7) {
          P_(a, c, 'desk', I.white);
          P_(a, c, 'monitor', I.screen, Math.PI);
          P_(a, c - 0.6, 'chair', I.seat);
        }
        break;
      case 'cowork': // round tables with chairs, sofas, plants
        for (let c = 2; c < D - 1; c += 3) for (let a = -A + 1.2; a <= A - 1.2; a += 3) {
          P_(a, c, 'round', I.wood);
          [0, Math.PI / 2, Math.PI, -Math.PI / 2].forEach((r) => L_(a + Math.sin(r) * 0.95, c + Math.cos(r) * 0.95, a, c, 'chair', I.seat));
        }
        P_(-A + 0.3, D - 0.2, 'sofa', I.seat, Math.PI);
        [[-A, 0.6], [A, 0.6], [A, D - 0.3]].forEach(([a, c]) => { P_(a, c, 'pot', I.pot); P_(a, c, 'leaves', I.plant); });
        break;
      case 'reception':
        P_(0, Math.min(3, D * 0.45), 'counter', I.white, 0);
        P_(0, Math.min(3, D * 0.45) + 0.8, 'chair', I.seat, 0);
        P_(-A + 0.3, D - 0.3, 'sofa', I.seat, Math.PI);
        [[-A, 0.6], [A, 0.6]].forEach(([a, c]) => { P_(a, c, 'pot', I.pot); P_(a, c, 'leaves', I.plant); });
        break;
      case 'cafe':
        P_(0, D - 0.6, 'counter', I.wood, Math.PI);
        for (let c = 1.6; c < D - 2.2; c += 2.4) for (let a = -A + 1; a <= A - 1; a += 2.4) {
          P_(a, c, 'round', I.white);
          L_(a + 0.8, c, a, c, 'chair', I.seat);
          L_(a - 0.8, c, a, c, 'chair', I.seat);
        }
        break;
      case 'office':
        P_(0, D * 0.5, 'longTable', I.white);
        for (let a = -1.6; a <= 1.6; a += 1.1) { P_(a, D * 0.5 - 1, 'chair', I.seat); P_(a, D * 0.5 + 1, 'chair', I.seat, Math.PI); }
        break;
      case 'open': // exhibition stands / sports hall: free floor with stands along the walls
        for (let a = -A + 1.2; a <= A - 1.2; a += 3.2) P_(a, D - 0.3, 'stand', I.sign[type], Math.PI);
        break;
      default:
        break;
    }
  });
  /* filler blocks: closed DEMO service rooms */
  (ev.context?.fill || []).forEach((fl) => {
    if (fl.b !== b.id || fl.level !== level) return;
    const P = fl.fp.map(([x, y]) => world.toW(x, y));
    add(I.fill, new THREE.ShapeGeometry(new THREE.Shape(P.map((p) => new THREE.Vector2(p.x, -p.z)))).rotateX(-Math.PI / 2).translate(0, 0.03, 0));
    for (let i = 0; i < 4; i++) wall(P[i], P[(i + 1) % 4], I.wall);
  });
  /* ceiling light panels along the corridors (walk mode only) */
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  const lights = [];
  ev.edges.forEach((e) => {
    const A = N[e.a], B = N[e.b];
    if (!A || !B || A.b !== b.id || B.b !== b.id || (A.floor || 0) !== level || (B.floor || 0) !== level || A.k === 'place' || B.k === 'place') return;
    const a = world.toW(A.x, A.y), c = world.toW(B.x, B.y), L = Math.hypot(c.x - a.x, c.z - a.z), ang = Math.atan2(c.x - a.x, c.z - a.z);
    for (let t = 2; t < L - 1; t += 4) lights.push(new THREE.Matrix4().compose(new THREE.Vector3(a.x + ((c.x - a.x) * t) / L, HC - 0.03, a.z + ((c.z - a.z) * t) / L), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), ang + Math.PI / 2), new THREE.Vector3(1, 1, 1)));
  });

  /* flush */
  geo.forEach((gs, mat) => {
    const g = gs.length === 1 ? gs[0] : mergeGeometries(gs, false);
    if (gs.length > 1) gs.forEach((x) => x.dispose());
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    if (mat.transparent) mesh.renderOrder = 2;
    group.add(mesh);
  });
  inst.forEach(({ g, m, list }) => {
    const im = new THREE.InstancedMesh(g, m, list.length);
    list.forEach((x, i) => im.setMatrixAt(i, x));
    im.computeBoundingSphere();
    group.add(im);
  });
  /* ceiling slab, only while walking (the map view looks in from above) */
  if (!b.sphere) {
    const P = outlineAt(b, level, world.sc).map(([x, y]) => world.toW(x, y));
    const ceil = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(P.map((p) => new THREE.Vector2(p.x, -p.z)))).rotateX(-Math.PI / 2).translate(0, HC, 0), I.ceiling);
    ceil.userData.ceiling = true;
    ceil.visible = false;
    group.add(ceil);
  }
  if (lights.length) {
    const im = new THREE.InstancedMesh(K.panel, I.light, lights.length);
    lights.forEach((x, i) => im.setMatrixAt(i, x));
    im.computeBoundingSphere();
    im.userData.ceiling = true;
    im.visible = false;
    group.add(im);
  }
  group.userData = { interiorDetail: true, segs, b: b.id, level };
  return group;
}

/** frees the per-level geometry (shared kit geometries and materials stay) */
export function disposeInterior(group) {
  const kitGeos = new Set(Object.values(KIT || {}));
  group.traverse((o) => { if (o.geometry && !kitGeos.has(o.geometry)) o.geometry.dispose(); if (o.isInstancedMesh) o.dispose(); });
}
