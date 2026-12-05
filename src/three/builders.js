/* Procedural scene construction. Everything is generated from event data:
   terrain from node heights, paths from graph edges (surface, width, lighting,
   benches), buildings and floors from footprints, connectors from vertical edges,
   place models from place categories, scenery from free space.

   Static geometry is merged per material and repeated objects are instanced to keep
   draw calls low; objects that must be picked or highlighted stay separate. */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FLOOR_H, TYPES, typeOf, kindOf, VERTICAL, inRect, rectCorners, outlineAt, levelHeight, levelSpan } from '../core/model.js';
import { rng, hashStr } from '../core/util.js';
import { buildDecor } from './decor.js';
import { buildContext } from './districtBuilders.js';

/* ---------- palette ---------- */
const PAL = {
  light: {
    sky: 0xeef1f3, fog: 0xeef1f3, ground: 0xb9d19b, groundFar: 0xc7d8ae, lawn: 0xa8c886, plaza: 0xeee8de, road: 0xf2ede5, smooth: 0xf6f2ec, tile: 0xdcb9a0, gravel: 0xdccaa8, grass: 0xc9dcae,
    corridor: 0xffffff, water: 0x8cc3de, sand: 0xeedcae, parking: 0xbcb9b3, trunk: 0x8b6b52, crown: 0x79ad5f, crown2: 0x5d9550, pine: 0x467f57, bush: 0x6ea25a,
    wall: 0xf3efe9, glass: 0xc5dfee, slab: 0xe7e1d8, slabTop: 0xf8f5f0, roof: 0xdcd5ca, frame: 0x8f8a84, dark: 0x3b3a3d, metal: 0x9aa1a8, white: 0xffffff,
    fabric: 0xf7f1e7, lampHead: 0xfff2d6, lampOn: 0x000000, stairs: 0xd8d2c8, rail: 0x6f747a, screen: 0x23252b, concrete: 0xcfc9c0, hemiSky: 0xffffff, hemiGround: 0xb7a98f, sun: 0xffffff, sunI: 2.1, hemiI: 1.25,
  },
  dark: {
    sky: 0x141a22, fog: 0x141a22, ground: 0x2a3a2c, groundFar: 0x223024, lawn: 0x30432f, plaza: 0x4a4540, road: 0x56514a, smooth: 0x5d5851, tile: 0x6a5244, gravel: 0x5e5444, grass: 0x3a4a34,
    corridor: 0x6a655e, water: 0x22445e, sand: 0x5d5440, parking: 0x3b3a38, trunk: 0x4d3c30, crown: 0x355a35, crown2: 0x2c4c30, pine: 0x24452f, bush: 0x30532f,
    wall: 0x5b5753, glass: 0x7aa6c4, slab: 0x4a4641, slabTop: 0x5a554f, roof: 0x45413d, frame: 0x2a2826, dark: 0x1e1e21, metal: 0x6d737a, white: 0xd8d4cf,
    fabric: 0x8a8378, lampHead: 0xffd58a, lampOn: 0xffb84d, stairs: 0x6a655e, rail: 0x9aa0a6, screen: 0x111216, concrete: 0x55504a, hemiSky: 0x8ea4c8, hemiGround: 0x2a2620, sun: 0xa9bfff, sunI: 0.9, hemiI: 0.75,
  },
};
export const palette = (theme) => PAL[theme === 'dark' ? 'dark' : 'light'];

export function makeMaterials(theme) {
  const p = palette(theme), dark = theme === 'dark';
  const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, ...o });
  const m = {
    ground: std(p.ground), lawn: std(p.lawn), plaza: std(p.plaza), road: std(p.road), smooth: std(p.smooth), tile: std(p.tile), gravel: std(p.gravel), grass: std(p.grass),
    corridor: std(p.corridor, { roughness: 0.7 }), water: std(p.water, { roughness: 0.18, metalness: 0.1 }), sand: std(p.sand), parking: std(p.parking),
    trunk: std(p.trunk), crown: std(p.crown, { flatShading: true }), crown2: std(p.crown2, { flatShading: true }), pine: std(p.pine, { flatShading: true }), bush: std(p.bush, { flatShading: true }),
    wall: std(p.wall), glass: new THREE.MeshStandardMaterial({ color: p.glass, roughness: 0.08, metalness: 0.15, transparent: true, opacity: dark ? 0.24 : 0.3, depthWrite: false }),
    slab: std(p.slab), slabTop: std(p.slabTop, { roughness: 0.6 }), roof: std(p.roof), roofGlass: new THREE.MeshStandardMaterial({ color: p.glass, roughness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }),
    frame: std(p.frame, { roughness: 0.5, metalness: 0.4 }), dark: std(p.dark, { roughness: 0.6 }), metal: std(p.metal, { roughness: 0.4, metalness: 0.6 }), white: std(p.white),
    fabric: std(p.fabric, { side: THREE.DoubleSide }), stairs: std(p.stairs), rail: std(p.rail, { metalness: 0.5, roughness: 0.4 }), concrete: std(p.concrete),
    screen: new THREE.MeshStandardMaterial({ color: p.screen, emissive: dark ? 0x3a4a8a : 0x1d2340, emissiveIntensity: dark ? 1.4 : 0.6, roughness: 0.3 }),
    lampHead: new THREE.MeshStandardMaterial({ color: p.lampHead, emissive: p.lampOn, emissiveIntensity: dark ? 2.2 : 0, roughness: 0.4 }),
    shaft: new THREE.MeshStandardMaterial({ color: p.glass, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.35, depthWrite: false }),
    roomFill: new THREE.MeshStandardMaterial({ color: dark ? 0x3a3d44 : 0xd9dde3, roughness: 0.9 }),
    sphereGlass: new THREE.MeshPhysicalMaterial({ color: dark ? 0x7fa6c8 : 0xa9cbe6, roughness: 0.05, metalness: 0.7, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true, opacity: dark ? 0.55 : 0.48, depthWrite: false, envMapIntensity: 1.5, emissive: 0x000000 }),
    strut: new THREE.MeshStandardMaterial({ color: dark ? 0x8d9aa8 : 0x5d6875, roughness: 0.35, metalness: 0.75, emissive: 0x000000 }),
    led: new THREE.MeshStandardMaterial({ color: 0xdfe9ff, emissive: 0xbfd6ff, emissiveIntensity: 0, roughness: 0.4 }),
    lampPool: new THREE.MeshBasicMaterial({ color: 0xff9a3c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }),
  };
  /* emissive windows for the night preset: building glass keeps its daylight colour and gains a warm glow */
  m.glass.emissive = new THREE.Color(0xffc27a);
  m.glass.emissiveIntensity = 0;
  /* night preset (env.js): emissive intensity = night × userData.nightE */
  m.glass.emissive.set(0xffc98a); m.glass.userData.nightE = 1.3; // warm lit interiors behind the curtain walls
  m.lampHead.emissive.set(0xffc27a); m.lampHead.userData.nightE = 2.6; m.lampHead.userData.dayE = m.lampHead.emissiveIntensity;
  m.sphereGlass.emissive.set(0x2d5aa8); m.sphereGlass.userData.nightE = 1.15;
  m.led.userData.nightE = 2.6;
  m.strut.emissive.set(0x9cc0ff); m.strut.userData.nightE = 1.1;
  m.ground.userData.snow = 0.92; m.lawn.userData.snow = 0.9; m.grass.userData.snow = 0.9; m.roof.userData.snow = 0.85;
  m.crown.userData.snow = 0.55; m.crown2.userData.snow = 0.55; m.pine.userData.snow = 0.45; m.bush.userData.snow = 0.6;
  m.slabTop.userData.snow = 0.4; m.plaza.userData.snow = 0.55;
  m._type = {};
  for (const k in TYPES) {
    m._type[k] = std(new THREE.Color(TYPES[k].color), { roughness: 0.7 });
    m._type[k + ':soft'] = std(new THREE.Color(TYPES[k].color).lerp(new THREE.Color(dark ? 0x222222 : 0xffffff), dark ? 0.45 : 0.72), { roughness: 0.85 });
    m._type[k + ':room'] = std(new THREE.Color(TYPES[k].color).lerp(new THREE.Color(dark ? 0x1d1f23 : 0xffffff), dark ? 0.35 : 0.5), { roughness: 0.85 });
  }
  return m;
}

/* district ground plane height: just below the flat layers (y 0.02) and slab tops (y 0) */
export const GROUND_Y = -0.05;

/** posts that close the corners of an outline built from straight wall boxes (thickness 0.25):
    one per vertex where the direction turns by more than ~8°, wide enough to cover the notch
    and the overlap of the two box ends (grows for sharp corners) */
export function cornerPosts(segs) {
  const out = [], key = (p) => p.x.toFixed(2) + ':' + p.z.toFixed(2), ends = new Map();
  segs.forEach((s) => [s.a, s.b].forEach((p) => {
    const k = key(p);
    if (!ends.has(k)) ends.set(k, { p, dirs: [] });
    const o = p === s.a ? s.b : s.a, L = Math.hypot(o.x - p.x, o.z - p.z) || 1;
    ends.get(k).dirs.push([(o.x - p.x) / L, (o.z - p.z) / L]);
  }));
  ends.forEach(({ p, dirs }) => {
    if (dirs.length < 2) return out.push({ x: p.x, z: p.z, r: 0.19 }); // open end (door gap)
    const [u, v] = dirs, inner = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))); // angle between the two walls
    if (inner > Math.PI - 0.14) return; // nearly straight: the boxes meet flush
    out.push({ x: p.x, z: p.z, r: Math.min(0.6, Math.max(0.19, 0.13 / Math.sin(inner / 2))) });
  });
  return out;
}

/* ---------- geometry helpers ---------- */
function norm(g) {
  const n = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(n.attributes)) if (!['position', 'normal', 'uv'].includes(k)) n.deleteAttribute(k);
  if (!n.attributes.uv) n.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((n.attributes.position.count * 2)), 2));
  if (!n.attributes.normal) n.computeVertexNormals();
  return n;
}
const M4 = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), S1 = new THREE.Vector3(1, 1, 1), EUL = new THREE.Euler();
export function box(w, h, d, x, y, z, ry = 0, rx = 0, rz = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  EUL.set(rx, ry, rz);
  g.applyMatrix4(M4.compose(V.set(x, y, z), Q.setFromEuler(EUL), S1));
  return g;
}
function cyl(rt, rb, h, x, y, z, seg = 10) {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  g.translate(x, y, z);
  return g;
}

/** vertical prism over a plan polygon, from y0 to y1 (world metres) */
export function prism(world, poly, y0, y1) {
  const sh = new THREE.Shape(poly.map(([x, y]) => { const q = world.toW(x, y); return new THREE.Vector2(q.x, -q.z); }));
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.01, y1 - y0), bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  return g;
}

/** collects geometries per material and merges them into as few meshes as possible */
export class Bucket {
  constructor() {
    this.map = new Map();
  }
  add(mat, geo) {
    if (!geo) return;
    if (!this.map.has(mat)) this.map.set(mat, []);
    this.map.get(mat).push(norm(geo));
  }
  flush(parent, { shadows = true, receive = true, userData } = {}) {
    const out = [];
    for (const [mat, gs] of this.map) {
      const g = gs.length === 1 ? gs[0] : mergeGeometries(gs, false);
      gs.forEach((x) => x !== g && x.dispose());
      if (!g) continue;
      const mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = shadows && !mat.transparent;
      mesh.receiveShadow = receive;
      if (userData) mesh.userData = { ...userData };
      parent.add(mesh);
      out.push(mesh);
    }
    this.map.clear();
    return out;
  }
}

/** flat ribbon that follows the terrain: from a→b (world xz), width w */
function ribbon(world, a, b, w, yOff, flat) {
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz);
  if (L < 0.05) return null;
  const n = flat ? 1 : Math.max(1, Math.ceil(L / 4));
  const px = (-dz / L) * (w / 2), pz = (dx / L) * (w / 2);
  const pos = [], uv = [], idx = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = a.x + dx * t, z = a.z + dz * t;
    const y = flat ? flat + yOff : world.terrain(x, z) + yOff, y1 = flat ? y : world.terrain(x + px, z + pz) + yOff, y2 = flat ? y : world.terrain(x - px, z - pz) + yOff;
    pos.push(x + px, Math.max(y, y1), z + pz, x - px, Math.max(y, y2), z - pz);
    uv.push(0, (t * L) / w, 1, (t * L) / w);
    if (i < n) {
      const k = i * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function disc(world, c, r, yOff, flatY) {
  const g = new THREE.CircleGeometry(r, 18);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + c.x, z = p.getZ(i) + c.z;
    p.setXYZ(i, x, (flatY != null ? flatY : world.terrain(x, z)) + yOff, z);
  }
  g.computeVertexNormals();
  return g;
}
/** rectangle / ellipse lying on the terrain (plan-space rect r) */
function patch(world, r, yOff) {
  const sc = world.sc, w = r.w * sc, h = r.h * sc, c = world.toW(r.x, r.y);
  let g;
  if (r.round) {
    g = new THREE.CircleGeometry(0.5, 40);
    g.scale(w, h, 1);
  } else {
    g = new THREE.PlaneGeometry(w, h, Math.max(1, Math.ceil(w / 6)), Math.max(1, Math.ceil(h / 6)));
  }
  g.rotateX(-Math.PI / 2);
  g.rotateY(-((r.rot || 0) * Math.PI) / 180);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + c.x, z = p.getZ(i) + c.z;
    p.setXYZ(i, x, world.terrain(x, z) + yOff, z);
  }
  g.computeVertexNormals();
  return g;
}

export const pathWidth = (e, kind, world) => {
  const base = kind === 'road' ? 7 : kind === 'corridor' ? 2.6 : kind === 'ramp' ? 2.4 : e.narrow ? 1.6 : 3.2;
  return base * Math.max(0.7, Math.min(1.6, world.W / 400));
};

/* ---------- place models (local space, facing +z, ground at y=0) ---------- */
function placeModel(type, mats, k, indoor) {
  const b = new Bucket(), T = mats._type[type] || mats._type.other, Ts = mats._type[type + ':soft'] || mats._type['other:soft'];
  const s = indoor ? 0.55 : 1;
  const S = (w, h, d, x, y, z, ry, rx, rz) => box(w * s, h * s, d * s, x * s, y * s, z * s, ry, rx, rz);
  const C = (rt, rb, h, x, y, z, seg) => cyl(rt * s, rb * s, h * s, x * s, y * s, z * s, seg);
  let radius = 6;
  switch (type) {
    case 'stage':
      b.add(mats.dark, S(16, 1.2, 9, 0, 0.6, 0));
      b.add(mats.screen, S(15, 6.5, 0.5, 0, 4.5, -4.2));
      b.add(mats.metal, S(0.5, 8.6, 0.5, -8.2, 4.3, -4.2));
      b.add(mats.metal, S(0.5, 8.6, 0.5, 8.2, 4.3, -4.2));
      b.add(mats.metal, S(0.5, 8.6, 0.5, -8.2, 4.3, 3.8));
      b.add(mats.metal, S(0.5, 8.6, 0.5, 8.2, 4.3, 3.8));
      b.add(mats.metal, S(17, 0.6, 0.6, 0, 8.6, -4.2));
      b.add(mats.metal, S(17, 0.6, 0.6, 0, 8.6, 3.8));
      b.add(mats.metal, S(0.6, 0.6, 8.6, -8.2, 8.6, -0.2));
      b.add(mats.metal, S(0.6, 0.6, 8.6, 8.2, 8.6, -0.2));
      b.add(T, S(17.4, 0.9, 0.7, 0, 9.3, 3.8));
      b.add(mats.dark, S(1.4, 3.2, 1.4, -9.8, 1.6, 3));
      b.add(mats.dark, S(1.4, 3.2, 1.4, 9.8, 1.6, 3));
      if (indoor) for (let r = 0; r < 4; r++) b.add(Ts, S(12, 0.6, 1, 0, 0.3, 8 + r * 2.2));
      else b.add(Ts, S(22, 0.06, 14, 0, 0.03, 13));
      radius = indoor ? 7 : 12;
      break;
    case 'food':
      for (let i = -1; i <= 1; i++) {
        const a = i * 0.5, x = Math.sin(a) * 7, z = -Math.cos(a) * 7 + 4;
        b.add(mats.white, S(3.4, 2.6, 2.6, x, 1.3, z, -a));
        b.add(T, S(3.8, 0.18, 1.8, x - Math.sin(-a) * 1.6, 2.75, z + Math.cos(a) * 1.6, -a, 0.35));
      }
      for (let i = 0; i < 5; i++) {
        const x = (i - 2) * 3.2, z = 6 + (i % 2) * 2.4;
        b.add(mats.white, C(0.7, 0.7, 0.08, x, 0.78, z, 12));
        b.add(mats.frame, C(0.07, 0.07, 0.78, x, 0.39, z, 6));
        if (!indoor) {
          b.add(Ts, C(0.02, 1.6, 0.5, x, 2.4, z, 8));
          b.add(mats.frame, C(0.04, 0.04, 2.3, x, 1.15, z, 5));
        }
      }
      radius = 10;
      break;
    case 'rest':
      [[-3.5, -2.5], [3.5, -2.5], [-3.5, 2.5], [3.5, 2.5]].forEach(([x, z]) => b.add(mats.frame, S(0.25, 3, 0.25, x, 1.5, z)));
      b.add(Ts, S(8.4, 0.2, 6.4, 0, 3.05, 0));
      for (let i = -1; i <= 1; i++) {
        b.add(T, S(1.9, 0.35, 0.6, i * 2.4, 0.45, -1.4));
        b.add(mats.trunk, S(1.9, 0.6, 0.1, i * 2.4, 0.8, -1.7, 0, -0.2));
        b.add(Ts, S(0.8, 0.25, 2, i * 2.4, 0.35, 1.5, 0, 0.12));
      }
      radius = 6;
      break;
    case 'wc':
      for (let i = -1; i <= 1; i++) {
        b.add(T, S(1.4, 2.4, 1.4, i * 1.55, 1.2, 0));
        b.add(mats.white, S(0.8, 1.8, 0.05, i * 1.55, 1, 0.71));
      }
      b.add(mats.white, S(4.8, 0.12, 1.7, 0, 2.46, 0));
      radius = 3.5;
      break;
    case 'medical':
      b.add(mats.white, S(5.5, 3, 4.2, 0, 1.5, 0));
      b.add(T, S(2.2, 0.6, 0.1, 0, 2, 2.16));
      b.add(T, S(0.6, 2.2, 0.1, 0, 2, 2.16));
      b.add(T, S(2.6, 0.1, 0.7, 0, 3.06, 0));
      b.add(T, S(0.7, 0.1, 2.6, 0, 3.06, 0));
      radius = 4.5;
      break;
    case 'info':
      b.add(mats.white, C(1.9, 2.1, 1.1, 0, 0.55, 0, 20));
      b.add(T, C(1.95, 1.95, 0.25, 0, 1.2, 0, 20));
      b.add(mats.frame, C(0.12, 0.12, 3.2, 0, 2.4, 0, 6));
      b.add(T, C(2.3, 2.3, 0.18, 0, 3.6, 0, 20));
      b.add(mats.white, S(0.35, 1.2, 0.35, 0, 4.5, 0));
      radius = 3.5;
      break;
    case 'kids':
      b.add(Ts, C(7, 7, 0.1, 0, 0.05, 0, 28));
      [[-3, -2, 1.6], [2.5, -2.5, 1.2], [0, 2.6, 1.4]].forEach(([x, z, r], i) => {
        const g = new THREE.SphereGeometry(r * s, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
        g.translate(x * s, 0.1, z * s);
        b.add(i === 1 ? mats._type.food : i === 2 ? mats._type.expo : T, g);
      });
      b.add(T, S(0.8, 0.12, 4.5, 4.6, 1.3, 2, 0, 0.5));
      b.add(mats.white, S(1.4, 2.6, 1.4, 4.6, 1.3, -0.4));
      radius = 7;
      break;
    case 'shop':
      for (let i = -1; i <= 1; i++) {
        b.add(mats.fabric, S(3.6, 2.2, 3.6, i * 4.3, 1.1, 0));
        const c = new THREE.ConeGeometry(2.9 * s, 2 * s, 4);
        c.rotateY(Math.PI / 4);
        c.translate(i * 4.3 * s, 3.2 * s, 0);
        b.add(i === 0 ? T : Ts, c);
      }
      radius = 7;
      break;
    case 'dome': {
      const g = new THREE.SphereGeometry(7 * s, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2);
      b.add(mats.white, g);
      b.add(T, C(7.3, 7.3, 0.6, 0, 0.3, 0, 32));
      b.add(mats.dark, S(2.4, 2.6, 2, 0, 1.3, 6.4));
      radius = 8;
      break;
    }
    case 'photo':
      b.add(T, S(0.6, 4, 0.6, -2.4, 2, 0));
      b.add(T, S(0.6, 4, 0.6, 2.4, 2, 0));
      b.add(T, S(5.4, 0.6, 0.6, 0, 4.1, 0));
      b.add(Ts, S(6, 0.2, 4, 0, 0.1, 0));
      radius = 4;
      break;
    case 'sculpture':
      for (let i = 0; i < 11; i++) {
        const x = (i - 5) * 0.9, h = 2.5 + Math.sin(i * 0.7) * 1.6 + 1.6;
        b.add(i % 2 ? T : Ts, C(0.22, 0.22, h, x, h / 2, Math.cos(i * 0.6) * 1.2, 8));
      }
      b.add(mats.concrete, C(6, 6.2, 0.3, 0, 0.15, 0, 24));
      radius = 6;
      break;
    case 'expo':
    case 'other':
    default:
      if (indoor) {
        for (let i = -1; i <= 1; i++) {
          b.add(i ? Ts : T, S(3.2, 2.4, 0.2, i * 3.6, 1.2, -1.6));
          b.add(mats.white, S(2.6, 1, 0.9, i * 3.6, 0.5, 0));
        }
        radius = 6;
      } else {
        b.add(mats.fabric, S(9, 3.2, 7, 0, 1.6, 0));
        const c = new THREE.ConeGeometry(6.9 * s, 3 * s, 4);
        c.rotateY(Math.PI / 4);
        c.scale(1, 1, 0.78);
        c.translate(0, 4.7 * s, 0);
        b.add(T, c);
        b.add(mats.dark, S(2.6, 2.4, 0.1, 0, 1.2, 3.52));
        radius = 7;
      }
  }
  if (indoor) {
    const pad = new THREE.PlaneGeometry(13 * s * 1.2, 11 * s * 1.2);
    pad.rotateX(-Math.PI / 2);
    pad.translate(0, 0.04, 0);
    b.add(Ts, pad);
  }
  return { bucket: b, radius: radius * s * k };
}

/* ---------- the whole scene ---------- */
export function buildScene(ev, world, mats, opts = {}) {
  const root = new THREE.Group();
  const outdoor = new THREE.Group();
  outdoor.name = 'outdoor';
  root.add(outdoor);
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  const pal = palette(opts.theme);
  const R = rng(hashStr(ev.id || 'x'));
  const pickables = [];
  const labels = [];
  const places = new Map();
  const levelGroups = new Map();
  const connectors = [];
  const buildings = new Map();
  const colliders = []; // {x,z,r} circles for walk mode

  /* ground */
  const { x0, z0, gw, gd } = world.bounds;
  const gseg = world.hasRelief ? 120 : 1;
  const gg = new THREE.PlaneGeometry(gw, gd, gseg, Math.max(1, Math.round((gseg * gd) / gw)));
  gg.rotateX(-Math.PI / 2);
  gg.translate(x0 + gw / 2, 0, z0 + gd / 2);
  if (world.hasRelief) {
    const p = gg.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, world.terrain(p.getX(i), p.getZ(i)));
    gg.computeVertexNormals();
  }
  const groundMat = mats.ground.clone();
  const ground = new THREE.Mesh(gg, groundMat);
  if (ev.context) {
    /* district: the ground is drawn first and sits below the flat layers and the ground-floor
       slabs (whose top is y = 0), so no surface ever shares its plane (was: slab/ground flicker) */
    ground.position.y = GROUND_Y;
    ground.renderOrder = -20;
  }
  ground.receiveShadow = true;
  ground.userData.ground = true;
  root.add(ground);
  const far = new THREE.Mesh(new THREE.CircleGeometry(Math.max(gw, gd) * 3, 48).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: pal.groundFar, roughness: 1 }));
  far.material.userData.snow = 0.85;
  far.position.y = -0.4;
  far.receiveShadow = false;
  outdoor.add(far);

  /* zones */
  const zb = new Bucket();
  ev.zones.forEach((z) => {
    const mat = mats[z.k] || mats.plaza;
    zb.add(mat, patch(world, z, z.k === 'water' ? 0.03 : z.k === 'lawn' ? 0.015 : 0.035));
    if (z.k === 'water') {
      const c = world.toW(z.x, z.y);
      colliders.push({ x: c.x, z: c.z, rx: (z.w * world.sc) / 2, rz: (z.h * world.sc) / 2, ellipse: true });
    }
  });
  zb.flush(outdoor, { shadows: false });

  /* outdoor paths */
  const pb = new Bucket();
  const nodeDiscs = new Map();
  const edgeInfo = [];
  ev.edges.forEach((e, i) => {
    const A = N[e.a], B = N[e.b];
    if (!A || !B) return;
    const kind = kindOf(e, A, B);
    edgeInfo.push({ e, i, A, B, kind });
    if (VERTICAL.has(kind) && ((A.floor || 0) !== (B.floor || 0) || A.b || B.b)) return; // connectors handle these
    if (A.b && B.b) return; // indoor corridors are drawn with their floor
    if (ev.context && !A.b && !B.b) return; // district: streets come from OpenStreetMap, the graph stays invisible
    const a = world.toW(A.x, A.y), b = world.toW(B.x, B.y);
    const w = pathWidth(e, kind === 'corridor' ? 'path' : kind, world);
    if (kind === 'stairs') {
      stairsOutdoor(world, pb, mats, A, B, w);
      return;
    }
    const mat = kind === 'road' ? mats.road : mats[e.surf] || mats.smooth;
    pb.add(mat, ribbon(world, a, b, w, kind === 'road' ? 0.06 : 0.08));
    [A, B].forEach((n) => {
      if (n.b) return;
      const r = Math.max(nodeDiscs.get(n.id)?.r || 0, w / 2);
      nodeDiscs.set(n.id, { n, r, mat: kind === 'road' ? mats.road : nodeDiscs.get(n.id)?.mat || mat });
    });
  });
  if (!ev.context) nodeDiscs.forEach(({ n, r, mat }) => pb.add(mat, disc(world, world.toW(n.x, n.y), r * 1.05, 0.075)));
  pb.flush(outdoor, { shadows: false });

  /* buildings */
  ev.buildings.forEach((b) => {
    const rec = { b, levels: new Map(), roof: null };
    buildings.set(b.id, rec);
    const base = world.buildingBase(b);
    const c = world.toW(b.x, b.y), rot = -((b.rot || 0) * Math.PI) / 180;
    const w = b.w * world.sc, d = b.h * world.sc;
    const wallAt = (level) => levelSpan(b, level) - 0.45;
    const wallH = wallAt(b.levels[1]);
    const shaped = !!(b.poly || b.sphere);
    for (let level = b.levels[0]; level <= b.levels[1]; level++) {
      const g = new THREE.Group();
      g.userData = { b: b.id, level, rawY: base + levelHeight(b, level) };
      g.position.y = g.userData.rawY;
      const lb = new Bucket();
      const under = level < 0;
      const wallH = wallAt(level);
      /* slab: local y=0 is the walking surface */
      let slab;
      if (shaped) {
        slab = prism(world, outlineAt(b, level, world.sc), -0.4, 0);
        lb.add(level === 0 || under ? mats.slabTop : mats.slab, slab);
        slab = null;
      } else if (b.kind === 'sphere') {
        slab = new THREE.CylinderGeometry(0.5, 0.5, 0.4, 48);
        slab.scale(w + 0.6, 1, d + 0.6);
        slab.translate(0, -0.2, 0);
      } else slab = box(w + 0.6, 0.4, d + 0.6, 0, -0.2, 0);
      if (slab) {
        slab.rotateY(rot);
        slab.translate(c.x, 0, c.z);
        lb.add(level === 0 || under ? mats.slabTop : mats.slab, slab);
      }
      /* walls (separate group so the cutaway view can lower them) */
      const wg = new THREE.Group();
      wg.userData.walls = true;
      const wb = new Bucket();
      const segs = (world.walls[b.id] || {})[level] || [];
      const glassy = b.kind === 'hall' || b.kind === 'sphere';
      const wallMat = under ? mats.concrete : glassy ? mats.glass : b.kind === 'tent' ? mats.fabric : mats.wall;
      if (b.kind !== 'sphere') segs.forEach((s) => {
        const L = Math.hypot(s.b.x - s.a.x, s.b.z - s.a.z), ang = Math.atan2(s.b.z - s.a.z, s.b.x - s.a.x);
        const mx = (s.a.x + s.b.x) / 2, mz = (s.a.z + s.b.z) / 2;
        /* each wall box ends exactly at its vertices: no overlapping ends (two glass panes in the
           same place flickered); the corners are closed by a post (below) */
        wb.add(wallMat, box(L, wallH, 0.25, mx, wallH / 2, mz, -ang));
        if (glassy && !under) {
          wb.add(mats.frame, box(L, 0.18, 0.32, mx, wallH, mz, -ang));
          wb.add(mats.frame, box(L, 0.12, 0.34, mx, 0.06, mz, -ang)); // a bit deeper than the mullions: no shared faces
          /* curtain-wall mullions every ~3 m */
          if (b.poly) for (let m = 1.5; m < L; m += 3) wb.add(mats.frame, box(0.12, wallH, 0.3, s.a.x + ((s.b.x - s.a.x) * m) / L, wallH / 2, s.a.z + ((s.b.z - s.a.z) * m) / L, -ang));
        }
      });
      if (shaped && b.kind !== 'sphere') cornerPosts(segs).forEach(({ x, z, r }) => {
        const post = new THREE.CylinderGeometry(r, r, wallH, 8);
        post.translate(x, wallH / 2, z);
        wb.add(glassy && !under ? mats.frame : wallMat, post);
      });
      if (b.kind === 'hall' && !under && !b.poly) {
        rectCorners(b).forEach(([px, py]) => {
          const q = world.toW(px, py);
          wb.add(mats.frame, box(0.4, wallH, 0.4, q.x, wallH / 2, q.z));
        });
      }
      wb.flush(wg, { shadows: true });
      g.add(wg);
      /* interior content (rooms, corridors, furniture) lives in its own group: the
         district hides it unless the floor is opened, which saves ~250 draw calls */
      const ig = new THREE.Group();
      ig.userData.interior = true;
      ig.userData.ig = true;
      g.add(ig);
      const ib = new Bucket();
      /* room footprints (generated DEMO interiors): tinted floor + low partitions */
      const rooms = ev.nodes.filter((n) => n.fp && n.b === b.id && (n.floor || 0) === level).map((n) => ({ fp: n.fp, mat: mats._type[(n.type || 'other') + ':room'] || mats._type['other:room'] }));
      (ev.context?.fill || []).forEach((f) => { if (f.b === b.id && f.level === level) rooms.push({ fp: f.fp, mat: mats.roomFill }); });
      if (ev.context) rooms.length = 0; // district: rooms are built lazily by interiorBuilders.js
      rooms.forEach((n) => {
        lb.add(n.mat, prism(world, n.fp, 0.005, 0.06));
        const P = n.fp.map(([x, y]) => world.toW(x, y));
        P.forEach((a, i) => {
          const c = P[(i + 1) % P.length], L = Math.hypot(c.x - a.x, c.z - a.z);
          if (i === 0) return; // the side facing the corridor stays open (door)
          lb.add(mats.wall, box(L, 1.1, 0.16, (a.x + c.x) / 2, 0.55, (a.z + c.z) / 2, -Math.atan2(c.z - a.z, c.x - a.x)));
        });
      });
      /* indoor corridors on this level */
      ev.edges.forEach((e) => {
        const A = N[e.a], B = N[e.b];
        if (!A || !B) return;
        const kind = kindOf(e, A, B);
        if (VERTICAL.has(kind)) return;
        const inA = A.b === b.id && (A.floor || 0) === level, inB = B.b === b.id && (B.floor || 0) === level;
        if (!inA && !inB) return;
        const a = world.toW(A.x, A.y), bb = world.toW(B.x, B.y);
        /* door corridors run from the outside node: clip at the wall by drawing the full segment flat */
        const r = ribbon(world, a, bb, pathWidth(e, 'corridor', world), 0.03, 0.0001);
        ib.add(mats.corridor, r);
        [inA ? a : null, inB ? bb : null].forEach((p) => p && ib.add(mats.corridor, disc(world, p, pathWidth(e, 'corridor', world) / 2, 0.03, 0.0001)));
      });
      lb.flush(g, { shadows: true });
      ib.flush(ig, { shadows: false });
      root.add(g);
      levelGroups.set(b.id + ':' + level, g);
      rec.levels.set(level, g);
    }
    /* roof above the top level */
    const top = b.levels[1];
    const rg = new THREE.Group();
    rg.userData = { roof: true, b: b.id, level: top, rawY: base + levelHeight(b, top) + wallH + 0.05 };
    rg.position.y = rg.userData.rawY;
    const rb = new Bucket();
    if (b.sphere) {
      sphereShell(world, b, rb, rg, mats, base, opts);
    } else if (shaped && b.kind !== 'sphere') {
      const out = rectCorners(b);
      /* real outlines (district): an opaque roof with a parapet and a few rooftop plant units;
         festival halls keep their glass roof */
      rb.add(b.kind === 'hall' && !ev.context ? mats.roofGlass : mats.roof, prism(world, out, 0, 0.45));
      if (b.kind === 'hall') {
        out.forEach(([px, py], i, arr) => {
          const q = world.toW(px, py), q2 = world.toW(arr[(i + 1) % arr.length][0], arr[(i + 1) % arr.length][1]);
          const L = Math.hypot(q2.x - q.x, q2.z - q.z), ang = Math.atan2(q2.z - q.z, q2.x - q.x);
          rb.add(mats.frame, box(L + 0.45, ev.context ? 1.1 : 0.7, 0.45, (q.x + q2.x) / 2, ev.context ? 0.75 : 0.55, (q.z + q2.z) / 2, -ang));
        });
      }
      if (ev.context && b.poly) rooftopUnits(world, b, rb, mats);
    } else if (b.kind === 'sphere') {
      /* glass sphere whose equator-ish section at ground level equals the footprint */
      const rf = Math.max(w, d) / 2, R = rf / 0.82, cy = base + R * 0.57 - rg.userData.rawY;
      const shell = new THREE.SphereGeometry(R, 48, 32, 0, Math.PI * 2, 0, Math.acos(-0.57));
      shell.translate(c.x, cy, c.z);
      rb.add(mats.roofGlass, shell);
      const ribs = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.SphereGeometry(R * 1.002, 18, 12, 0, Math.PI * 2, 0, Math.acos(-0.57)), 1),
        new THREE.LineBasicMaterial({ color: mats.frame.color, transparent: true, opacity: 0.55, depthWrite: false })
      );
      ribs.position.set(c.x, cy, c.z);
      ribs.userData.noPick = true;
      rg.add(ribs);
    } else if (b.kind === 'tent') {
      const cone = new THREE.ConeGeometry(Math.hypot(w, d) / 2, Math.min(w, d) * 0.45, 4);
      cone.rotateY(Math.PI / 4);
      cone.scale(w / Math.hypot(w, d) * 1.414, 1, d / Math.hypot(w, d) * 1.414);
      cone.translate(0, Math.min(w, d) * 0.225, 0);
      cone.rotateY(rot);
      cone.translate(c.x, 0, c.z);
      rb.add(mats._type.food, cone);
    } else {
      const roof = box(w + 0.8, 0.45, d + 0.8, 0, 0.22, 0);
      roof.rotateY(rot);
      roof.translate(c.x, 0, c.z);
      rb.add(b.kind === 'hall' ? mats.roofGlass : mats.roof, roof);
      if (b.kind !== 'hall') {
        const p1 = box(w * 0.18, 1.2, d * 0.2, w * 0.22, 0.9, -d * 0.15);
        p1.rotateY(rot);
        p1.translate(c.x, 0, c.z);
        rb.add(mats.metal, p1);
      } else {
        rectCorners(b).forEach(([px, py], i, arr) => {
          const q = world.toW(px, py), q2 = world.toW(arr[(i + 1) % 4][0], arr[(i + 1) % 4][1]);
          const L = Math.hypot(q2.x - q.x, q2.z - q.z), ang = Math.atan2(q2.z - q.z, q2.x - q.x);
          rb.add(mats.frame, box(L, 0.55, 0.5, (q.x + q2.x) / 2, 0.3, (q.z + q2.z) / 2, -ang));
        });
      }
    }
    rb.flush(rg, { shadows: true }).forEach((m) => { if (m.material.transparent) m.renderOrder = 3; });
    rg.traverse((o) => { if (o.isMesh) o.userData.pick = { kind: 'building', id: b.id }; });
    root.add(rg);
    rec.roof = rg;
    /* building pick volume (invisible), label */
    const totalH = b.sphere ? b.sphere.h + b.sphere.R : levelHeight(b, top) + levelSpan(b, top);
    const hit = shaped
      ? new THREE.Mesh(b.sphere ? new THREE.SphereGeometry(b.sphere.R, 20, 14).translate(world.toW(b.sphere.cx, b.sphere.cy).x, base + b.sphere.h, world.toW(b.sphere.cx, b.sphere.cy).z) : prism(world, rectCorners(b), base + levelHeight(b, b.levels[0]), base + totalH), new THREE.MeshBasicMaterial({ visible: false }))
      : new THREE.Mesh(new THREE.BoxGeometry(w, (top - b.levels[0] + 1) * FLOOR_H, d), new THREE.MeshBasicMaterial({ visible: false }));
    if (!shaped) {
      hit.rotation.y = rot;
      hit.position.set(c.x, base + (b.levels[0] + (top - b.levels[0] + 1) / 2) * FLOOR_H, c.z);
    }
    hit.userData.pick = { kind: 'building', id: b.id };
    hit.userData.isHit = true;
    rec.hit = hit;
    root.add(hit);
    pickables.push(hit);
    const lc = b.sphere ? world.toW(b.sphere.cx, b.sphere.cy) : b.poly ? world.toW(...polyLabelPoint(b.poly)) : c;
    labels.push({ id: 'b:' + b.id, kind: 'building', text: b.short || b.name, b: b.id, level: top, pos: () => ({ x: lc.x, y: b.sphere ? world.buildingBase(b) + b.sphere.h + b.sphere.R + 4 : world.floorY(b, top) + wallH + 1.5, z: lc.z }), prio: ev.context ? 8 : 3, click: !!ev.context });
  });

  /* vertical connectors (stairs / elevators / ramps between floors) */
  edgeInfo.forEach(({ e, i, A, B, kind }) => {
    if (!VERTICAL.has(kind)) return;
    if ((A.floor || 0) === (B.floor || 0) && !A.b && !B.b) return;
    const lo = world.nodePos(A).y <= world.nodePos(B).y ? A : B, hi = lo === A ? B : A;
    const pa = world.nodePos(lo), pbv = world.nodePos(hi);
    const dz = pbv.y - pa.y;
    if (dz < 0.2 && kind !== 'ramp') return;
    const g = new THREE.Group();
    g.userData = { connector: true, edge: i, kind, lo: lo.id, hi: hi.id, levels: [lo.floor || 0, hi.floor || 0], b: lo.b || hi.b, rawDz: Math.max(0.01, dz) };
    const cb = new Bucket();
    const dx = pbv.x - pa.x, dzz = pbv.z - pa.z, run = Math.hypot(dx, dzz), ang = Math.atan2(dzz, dx);
    if (kind === 'elevator') {
      cb.add(mats.shaft, box(2.6, dz + 3.4, 2.6, pa.x, (dz + 3.4) / 2, pa.z));
      [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]].forEach(([ox, oz]) => cb.add(mats.frame, box(0.16, dz + 3.4, 0.16, pa.x + ox, (dz + 3.4) / 2, pa.z + oz)));
      cb.add(mats._type.info, box(2.1, 2.4, 2.1, pa.x, 1.2 + dz * 0.5, pa.z));
    } else if (kind === 'stairs') {
      const steps = Math.max(4, Math.min(30, Math.round(dz / 0.17)));
      const a2 = run < 0.5 ? 0 : ang, L = Math.max(run, dz * 1.4), sw = 2.2, cx = Math.cos(a2), cz = Math.sin(a2);
      for (let s = 0; s < steps; s++) {
        const t = (s + 0.5) / steps;
        cb.add(mats.stairs, box(L / steps + 0.02, 0.18, sw, pa.x + cx * L * t, (dz * (s + 1)) / steps - 0.09, pa.z + cz * L * t, -a2));
      }
      const mid = { x: pa.x + (cx * L) / 2, z: pa.z + (cz * L) / 2 }, slope = Math.atan2(dz, L);
      [-1, 1].forEach((sd) => cb.add(mats.rail, box(Math.hypot(L, dz), 0.08, 0.08, mid.x - cz * sd * (sw / 2), dz / 2 + 0.95, mid.z + cx * sd * (sw / 2), -a2, 0, slope)));
    } else {
      const L = Math.hypot(run, dz), slope = Math.atan2(dz, run || 1), mid = { x: (pa.x + pbv.x) / 2, z: (pa.z + pbv.z) / 2 };
      cb.add(mats.slabTop, box(L, 0.3, 2.6, mid.x, dz / 2 - 0.1, mid.z, -ang, 0, slope));
      [-1, 1].forEach((sd) => cb.add(mats.rail, box(L, 0.07, 0.07, mid.x - Math.sin(ang) * sd * 1.3, dz / 2 + 0.9, mid.z + Math.cos(ang) * sd * 1.3, -ang, 0, slope)));
    }
    /* geometry is built with the lower end at y=0 → stretch with scale.y in exploded view */
    cb.flush(g, { shadows: true });
    g.position.y = pa.y;
    g.traverse((o) => { if (o.isMesh) o.userData.pick = { kind: 'node', id: lo.id }; });
    root.add(g);
    connectors.push(g);
    const label = kind === 'elevator' ? 'Лифт' : kind === 'ramp' ? 'Пандус' : 'Лестница';
    labels.push({ id: 'c:' + i, kind: 'conn', icon: kind, text: label, level: hi.floor || 0, b: hi.b, conn: g, pos: () => { const p = world.nodePos(hi); return { x: p.x, y: p.y + 3, z: p.z }; }, prio: 4 });
  });

  /* places */
  const adjAngle = (n) => {
    const e = ev.edges.find((e) => e.a === n.id || e.b === n.id);
    if (!e) return 0;
    const o = N[e.a === n.id ? e.b : e.a];
    const p = world.toW(n.x, n.y), q = world.toW(o.x, o.y);
    return Math.atan2(q.x - p.x, q.z - p.z);
  };
  const k = Math.max(0.6, Math.min(1.5, world.W / 400));
  ev.nodes.forEach((n) => {
    if (n.k !== 'place') return;
    const type = typeOf(n), indoor = !!n.b;
    const decor = indoor && !ev.context && n.decor && n.fp; // themed halls (Дом культуры): furniture comes from decor.js
    const furnished = (indoor && ev.context && n.fp) || decor; // district rooms: furniture comes from interiorBuilders.js
    const { bucket, radius } = placeModel(type, mats, k, indoor);
    const g = new THREE.Group();
    if (furnished) bucket.map.forEach((gs) => gs.forEach((x) => x.dispose()));
    const meshes = furnished ? [] : bucket.flush(g, { shadows: true });
    meshes.forEach((m) => (m.userData.pick = { kind: 'node', id: n.id }));
    if (indoor) g.userData.interior = true;
    g.scale.setScalar(indoor ? 1 : k);
    g.rotation.y = adjAngle(n);
    const pos = world.nodePos(n);
    const parent = indoor ? levelGroups.get(n.b + ':' + (n.floor || 0)) : outdoor;
    if (parent) {
      if (indoor) g.position.set(pos.x, 0.02, pos.z);
      else g.position.set(pos.x, pos.y, pos.z);
      parent.add(g);
      if (decor) {
        const dg = buildDecor(n.decor, n.fp.map(([x, y]) => world.toW(x, y)));
        dg.userData.interior = true;
        dg.traverse((m) => { if (m.isMesh) m.userData.pick = { kind: 'node', id: n.id }; });
        parent.add(dg);
      }
    }
    /* status ring (selected / in route / closed) */
    const ring = new THREE.Mesh(new THREE.RingGeometry(radius * 1.02, radius * 1.02 + Math.max(0.6, radius * 0.1), 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xe0582f, transparent: true, opacity: 0.9, depthWrite: false }));
    ring.position.y = 0.12;
    ring.visible = false;
    ring.renderOrder = 2;
    g.add(ring);
    ring.scale.setScalar(1 / (indoor ? 1 : k));
    const hit = new THREE.Mesh(new THREE.CylinderGeometry(radius / (indoor ? 1 : k), radius / (indoor ? 1 : k), 6, 12), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = 3;
    hit.userData.pick = { kind: 'node', id: n.id };
    hit.userData.isHit = true;
    g.add(hit);
    pickables.push(hit);
    if (!indoor) colliders.push({ x: pos.x, z: pos.z, r: radius * 0.55 });
    places.set(n.id, { n, group: g, ring, radius, type });
    labels.push({ id: 'n:' + n.id, kind: 'place', node: n.id, text: n.s && n.n.length > 26 ? n.s : n.n, type, level: n.floor || 0, b: n.b, pos: () => { const p = world.nodePos(n); return { x: p.x, y: p.y + (indoor ? 3.2 : type === 'stage' ? 11 * k : 6 * k), z: p.z }; }, prio: 5 });
  });

  /* district context: OSM buildings, streets, areas */
  if (ev.context) outdoor.add(buildContext(ev.context, world, mats, opts));

  /* gates */
  const gateB = new Bucket();
  ev.nodes.forEach((n) => {
    if (n.k !== 'gate') return;
    if (ev.context) {
      /* bus stop: a small glass shelter */
      const p = world.nodePos(n), a = adjAngle(n);
      const add = (geo) => { geo.rotateY(a); geo.translate(p.x, p.y, p.z); return geo; };
      gateB.add(mats.dark, add(box(0.12, 2.6, 0.12, -1.8, 1.3, -0.7)));
      gateB.add(mats.dark, add(box(0.12, 2.6, 0.12, 1.8, 1.3, -0.7)));
      gateB.add(mats.shaft, add(box(3.8, 2.2, 0.06, 0, 1.3, -0.75)));
      gateB.add(mats._type.info, add(box(4.2, 0.18, 1.8, 0, 2.65, -0.1)));
      const hit = new THREE.Mesh(new THREE.BoxGeometry(5, 4, 3), new THREE.MeshBasicMaterial({ visible: false }));
      hit.position.set(p.x, p.y + 2, p.z);
      hit.userData.pick = { kind: 'node', id: n.id };
      hit.userData.isHit = true;
      outdoor.add(hit);
      pickables.push(hit);
      labels.push({ id: 'n:' + n.id, kind: 'gate', node: n.id, text: n.n || 'Остановка', level: 0, pos: () => ({ x: p.x, y: p.y + 4, z: p.z }), prio: 1, stop: true });
      return;
    }
    const p = world.nodePos(n), a = adjAngle(n), s = k; // local +z faces the path, so the arch spans local x
    const add = (geo) => {
      geo.rotateY(a);
      geo.translate(p.x, p.y, p.z);
      return geo;
    };
    gateB.add(mats.dark, add(box(1.1 * s, 5.6 * s, 1.1 * s, -5 * s, 2.8 * s, 0)));
    gateB.add(mats.dark, add(box(1.1 * s, 5.6 * s, 1.1 * s, 5 * s, 2.8 * s, 0)));
    gateB.add(mats._type.stage, add(box(11.6 * s, 1.3 * s, 1.2 * s, 0, 6 * s, 0)));
    const hit = new THREE.Mesh(new THREE.BoxGeometry(12 * s, 7 * s, 3 * s), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(p.x, p.y + 3.5 * s, p.z);
    hit.rotation.y = a;
    hit.userData.pick = { kind: 'node', id: n.id };
    hit.userData.isHit = true;
    outdoor.add(hit);
    pickables.push(hit);
    labels.push({ id: 'n:' + n.id, kind: 'gate', node: n.id, text: n.n || 'Вход', level: 0, pos: () => ({ x: p.x, y: p.y + 9 * s, z: p.z }), prio: 6 });
  });
  gateB.flush(outdoor, { shadows: true });

  /* scenery: lamps & benches from edge properties, trees in free space, explicit props */
  const inst = { trunk: [], crown: [], crown2: [], pine: [], bush: [], lampPost: [], lampHead: [], bench: [], dPost: [], dHead: [] };
  const T4 = (x, y, z, ry = 0, s = 1, sy) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(s, sy ?? s, s));
  const addTree = (x, z, s, kind) => {
    const y = world.terrain(x, z);
    if (kind === 'pine') {
      inst.trunk.push(T4(x, y, z, 0, s * 0.8));
      inst.pine.push(T4(x, y, z, R() * 6, s));
    } else if (kind === 'bush') inst.bush.push(T4(x, y, z, R() * 6, s));
    else {
      inst.trunk.push(T4(x, y, z, 0, s));
      (R() < 0.5 ? inst.crown : inst.crown2).push(T4(x, y, z, R() * 6, s));
    }
    colliders.push({ x, z, r: kind === 'bush' ? 0.8 * s : 0.5 * s });
  };
  const outdoorEdges = ev.context ? [] : edgeInfo.filter(({ A, B, kind }) => !A.b && !B.b && !(VERTICAL.has(kind) && (A.floor || 0) !== (B.floor || 0)));
  const pools = [];
  if (ev.context) {
    /* decorative streetlights, kept off building footprints */
    const inBld = (x, z) => {
      const p = world.toPlan(x, z);
      if (ev.buildings.some((b) => inRect(b, p.x, p.y, 1))) return true;
      return ev.context.blds.some((ob) => ob.bb[0] - 1 < p.x && p.x < ob.bb[2] + 1 && ob.bb[1] - 1 < p.y && p.y < ob.bb[3] + 1 && inRect({ poly: ob.poly }, p.x, p.y, 1));
    };
    districtLamps(ev.context, world).forEach((l) => {
      if (inBld(l.x, l.z)) return;
      inst.dPost.push(T4(l.x, 0, l.z, l.ry));
      inst.dHead.push(T4(l.x, 0, l.z, l.ry));
      pools.push(T4(l.x + Math.sin(l.ry) * 1.1, 0.05, l.z + Math.cos(l.ry) * 1.1, 0, 1));
      colliders.push({ x: l.x, z: l.z, r: 0.2 });
    });
  }
  if (ev.context) (ev.context.trees || []).forEach(([x, y, pine], i) => { const q = world.toW(x, y); addTree(q.x, q.z, 0.9 + ((i * 37) % 10) / 22, pine ? 'pine' : 'tree'); });
  outdoorEdges.forEach(({ e, A, B, kind }) => {
    const a = world.toW(A.x, A.y), b = world.toW(B.x, B.y), L = Math.hypot(b.x - a.x, b.z - a.z);
    if (L < 6 || kind === 'stairs') return;
    const ux = (b.x - a.x) / L, uz = (b.z - a.z) / L, w = pathWidth(e, kind, world) / 2;
    if (e.lit) {
      const step = 24 * k;
      for (let d = step / 2, s = 1; d < L - 4; d += step, s = -s) {
        const x = a.x + ux * d - uz * (w + 0.9) * s, z = a.z + uz * d + ux * (w + 0.9) * s, y = world.terrain(x, z);
        inst.lampPost.push(T4(x, y, z));
        inst.lampHead.push(T4(x, y, z));
      }
    }
    if (e.bench) {
      const step = 30 * k;
      for (let d = step * 0.66; d < L - 5; d += step) {
        const x = a.x + ux * d + uz * (w + 1.2), z = a.z + uz * d - ux * (w + 1.2), y = world.terrain(x, z);
        inst.bench.push(T4(x, y, z, Math.atan2(ux, uz) + Math.PI / 2));
      }
    }
  });
  ev.props.forEach((p) => {
    const q = world.toW(p.x, p.y), y = world.terrain(q.x, q.z);
    if (p.k === 'tree' || p.k === 'pine' || p.k === 'bush') addTree(q.x, q.z, p.s, p.k);
    else if (p.k === 'lamp') { inst.lampPost.push(T4(q.x, y, q.z)); inst.lampHead.push(T4(q.x, y, q.z)); }
    else if (p.k === 'bench') inst.bench.push(T4(q.x, y, q.z, ((p.rot || 0) * Math.PI) / 180));
    else {
      const b = new Bucket(), s = p.s * k;
      if (p.k === 'fountain') {
        b.add(mats.concrete, cyl(5 * s, 5.4 * s, 0.7 * s, 0, 0.35 * s, 0, 28));
        b.add(mats.water, cyl(4.5 * s, 4.5 * s, 0.1, 0, 0.66 * s, 0, 28));
        b.add(mats.concrete, cyl(0.6 * s, 0.9 * s, 2 * s, 0, 1 * s, 0, 12));
        b.add(mats.water, cyl(1.6 * s, 1.6 * s, 0.2 * s, 0, 2 * s, 0, 16));
        colliders.push({ x: q.x, z: q.z, r: 5.4 * s });
      } else if (p.k === 'sculpture') {
        b.add(mats.concrete, box(2.4 * s, 0.6 * s, 2.4 * s, 0, 0.3 * s, 0));
        b.add(mats._type.sculpture, box(1 * s, 4.5 * s, 1 * s, 0, 2.8 * s, 0, 0.6, 0.25, 0.2));
        colliders.push({ x: q.x, z: q.z, r: 1.6 * s });
      } else if (p.k === 'flag') {
        b.add(mats.metal, cyl(0.08 * s, 0.1 * s, 8 * s, 0, 4 * s, 0, 6));
        b.add(mats._type.stage, box(2.4 * s, 1.4 * s, 0.05, 1.25 * s, 7.1 * s, 0));
      }
      const g = new THREE.Group();
      b.flush(g, { shadows: true });
      g.position.set(q.x, y, q.z);
      g.rotation.y = ((p.rot || 0) * Math.PI) / 180;
      outdoor.add(g);
    }
  });
  /* procedural trees, avoiding everything walkable or built */
  if (opts.autoTrees !== false && !ev.context) {
    const area = world.W * world.D;
    const count = Math.round(Math.max(40, Math.min(opts.lite ? 160 : 380, area / 700)));
    const sc = world.sc;
    const segs = outdoorEdges.map(({ e, A, B, kind }) => ({ a: world.toW(A.x, A.y), b: world.toW(B.x, B.y), w: pathWidth(e, kind, world) / 2 + 2.2 }));
    const near = (x, z) => {
      for (const s of segs) {
        const dx = s.b.x - s.a.x, dz = s.b.z - s.a.z, l2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - s.a.x) * dx + (z - s.a.z) * dz) / l2));
        if (Math.hypot(s.a.x + dx * t - x, s.a.z + dz * t - z) < s.w) return true;
      }
      return false;
    };
    let tries = 0, placed = 0;
    while (placed < count && tries++ < count * 6) {
      const px = 15 + R() * 970, py = 15 + R() * 590;
      const q = world.toW(px, py);
      if (ev.buildings.some((b) => inRect(b, px, py, 8 / sc))) continue;
      if (ev.zones.some((z) => z.k !== 'lawn' && inRect(z, px, py, 3 / sc))) continue;
      if ([...places.values()].some((p) => !p.n.b && Math.hypot(world.toW(p.n.x, p.n.y).x - q.x, world.toW(p.n.x, p.n.y).z - q.z) < p.radius + 3)) continue;
      if (ev.nodes.some((n) => n.k === 'gate' && Math.hypot(world.toW(n.x, n.y).x - q.x, world.toW(n.x, n.y).z - q.z) < 10 * k)) continue;
      if (near(q.x, q.z)) continue;
      const r = R();
      addTree(q.x, q.z, (0.75 + R() * 0.6) * k, r < 0.22 ? 'pine' : r < 0.34 ? 'bush' : 'tree');
      placed++;
    }
  }
  const geos = {
    trunk: cyl(0.22, 0.32, 2.4, 0, 1.2, 0, 6),
    crown: (() => { const g = new THREE.IcosahedronGeometry(2.3, 0); g.translate(0, 3.9, 0); return g; })(),
    crown2: (() => { const g = new THREE.DodecahedronGeometry(2.1, 0); g.scale(1, 1.25, 1); g.translate(0, 4.2, 0); return g; })(),
    pine: (() => { const a = new THREE.ConeGeometry(2.2, 3.6, 7); a.translate(0, 3.2, 0); const b = new THREE.ConeGeometry(1.6, 3, 7); b.translate(0, 5.2, 0); return mergeGeometries([norm(a), norm(b)]); })(),
    bush: (() => { const g = new THREE.IcosahedronGeometry(1.1, 0); g.scale(1.2, 0.8, 1.2); g.translate(0, 0.7, 0); return g; })(),
    lampPost: cyl(0.07, 0.1, 4.2, 0, 2.1, 0, 6),
    lampHead: (() => { const g = new THREE.SphereGeometry(0.32, 10, 8); g.translate(0, 4.3, 0); return g; })(),
    /* district streetlight: 7 m pole with an arm (local +z is the arm direction) */
    dPost: mergeGeometries([norm(cyl(0.08, 0.13, 7, 0, 3.5, 0, 6)), norm(box(0.08, 0.08, 1.3, 0, 6.95, 0.6))]),
    dHead: box(0.32, 0.12, 0.7, 0, 6.88, 1.15),
    bench: mergeGeometries([norm(box(1.9, 0.12, 0.55, 0, 0.45, 0)), norm(box(1.9, 0.5, 0.08, 0, 0.75, -0.26)), norm(box(0.08, 0.45, 0.5, -0.85, 0.22, 0)), norm(box(0.08, 0.45, 0.5, 0.85, 0.22, 0))]),
  };
  const instMat = { trunk: mats.trunk, crown: mats.crown, crown2: mats.crown2, pine: mats.pine, bush: mats.bush, lampPost: mats.rail, lampHead: mats.lampHead, bench: mats.trunk, dPost: mats.rail, dHead: mats.lampHead };
  const instanced = [];
  for (const key in inst) {
    const list = inst[key];
    if (!list.length) { geos[key].dispose(); continue; }
    const im = new THREE.InstancedMesh(geos[key], instMat[key], list.length);
    list.forEach((m, i) => im.setMatrixAt(i, m));
    im.castShadow = key !== 'lampHead' && key !== 'dHead' && key !== 'dPost';
    im.receiveShadow = false;
    im.computeBoundingSphere();
    im.userData.inst = key;
    outdoor.add(im);
    instanced.push(im);
  }
  /* light pools under the streetlights: invisible by day, faded in by the night preset */
  let lampPools = null;
  if (pools.length) {
    const pg = new THREE.CircleGeometry(4.2, 20).rotateX(-Math.PI / 2);
    lampPools = new THREE.InstancedMesh(pg, mats.lampPool, pools.length);
    pools.forEach((m, i) => lampPools.setMatrixAt(i, m));
    lampPools.computeBoundingSphere();
    lampPools.renderOrder = 2;
    lampPools.visible = false;
    lampPools.userData.pools = true;
    outdoor.add(lampPools);
  }

  return { root, outdoor, ground, groundMat, levelGroups, connectors, places, buildings, pickables, labels, colliders, instanced, lampPools };
}

/* outdoor stairs on a slope: a run of steps following the edge */
function stairsOutdoor(world, bucket, mats, A, B, w) {
  const a = world.nodePos(A), b = world.nodePos(B);
  const dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz), ang = Math.atan2(dz, dx);
  const steps = Math.max(6, Math.min(60, Math.round(L / 0.9)));
  for (let s = 0; s < steps; s++) {
    const t = (s + 0.5) / steps, x = a.x + dx * t, z = a.z + dz * t, y = world.terrain(x, z);
    bucket.add(mats.stairs, box(L / steps + 0.05, 0.35, w, x, y + 0.05, z, -ang));
  }
}

export function disposeScene(sc, mats) {
  if (!sc) return;
  const shared = new Set(mats ? [...Object.values(mats), ...Object.values(mats._type || {})] : []);
  const seen = new Set();
  sc.root.traverse((o) => {
    if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
    const ms = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    ms.forEach((m) => { if (!shared.has(m) && !seen.has(m)) { seen.add(m); m.dispose(); } });
  });
}

/** a point well inside a polygon for labels (centroid, or the best interior grid point if the centroid falls outside) */
export function polyLabelPoint(poly) {
  let cx = 0, cy = 0;
  poly.forEach(([x, y]) => { cx += x; cy += y; });
  cx /= poly.length; cy /= poly.length;
  const inside = (x, y) => inRect({ poly }, x, y);
  if (inside(cx, cy)) return [cx, cy];
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  let best = [cx, cy], bd = -1;
  for (let i = 1; i < 12; i++) for (let j = 1; j < 12; j++) {
    const x = Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 12, y = Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 12;
    if (!inside(x, y)) continue;
    let d = Infinity;
    for (let k = 0; k < poly.length; k++) { const [ax, ay] = poly[k], [bx, by] = poly[(k + 1) % poly.length]; const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1))); d = Math.min(d, Math.hypot(x - ax - dx * t, y - ay - dy * t)); }
    if (d > bd) { bd = d; best = [x, y]; }
  }
  return best;
}

/* Nur Alem / Alem.ai: a glass sphere on a conical glass base, with a geodesic frame.
   Geometry is relative to the roof group (whose y = top level + wall height). */
function sphereShell(world, b, rb, rg, mats, base, opts) {
  const S = b.sphere, c = world.toW(S.cx, S.cy), R = S.R;
  const cyAbs = base + S.h, cy = cyAbs - rg.userData.rawY;
  const lite = opts.lite;
  /* glass */
  const shell = new THREE.SphereGeometry(R, lite ? 40 : 72, lite ? 28 : 48);
  shell.translate(c.x, cy, c.z);
  rb.add(mats.sphereGlass || mats.roofGlass, shell);
  /* geodesic frame: a fine line lattice plus (desktop) real steel tubes along the
     main icosphere edges, one instanced draw call */
  const ico = new THREE.IcosahedronGeometry(R * 1.003, 4);
  const edges = new THREE.EdgesGeometry(ico, 1);
  ico.dispose();
  const lines = new THREE.LineSegments(edges, new THREE.LineBasicMaterial({ color: opts.theme === 'dark' ? 0x9fb3c8 : 0x4f5d6b, transparent: true, opacity: opts.theme === 'dark' ? 0.4 : 0.45, depthWrite: false }));
  lines.position.set(c.x, cy, c.z);
  lines.userData.frame = true;
  lines.renderOrder = 4;
  rg.add(lines);
  if (!lite) {
    const coarse = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(R * 1.012, 3), 1);
    const P = coarse.attributes.position, n = P.count / 2;
    const tube = new THREE.CylinderGeometry(0.2, 0.2, 1, 5, 1, true);
    tube.translate(0, 0.5, 0);
    const im = new THREE.InstancedMesh(tube, mats.strut, n);
    const a = new THREE.Vector3(), b2 = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), sc = new THREE.Vector3(), mtx = new THREE.Matrix4();
    for (let i = 0; i < n; i++) {
      a.fromBufferAttribute(P, i * 2);
      b2.fromBufferAttribute(P, i * 2 + 1);
      const d = b2.clone().sub(a), L = d.length();
      q.setFromUnitVectors(up, d.normalize());
      mtx.compose(a.clone().add(new THREE.Vector3(c.x, cy, c.z)), q, sc.set(1, L, 1));
      im.setMatrixAt(i, mtx);
    }
    coarse.dispose();
    im.castShadow = true;
    im.computeBoundingSphere();
    im.userData.frame = true;
    rg.add(im);
  }
  /* LED belts inside the glass: dark by day, lit by the night preset (env.js) */
  [-0.62, -0.25, 0.12, 0.48, 0.8].forEach((f) => {
    const ring = new THREE.TorusGeometry(Math.sqrt(1 - f * f) * R * 0.985, 0.16, 4, lite ? 48 : 96);
    ring.rotateX(Math.PI / 2);
    ring.translate(c.x, cy + f * R, c.z);
    rb.add(mats.led, ring);
  });
  /* equator and tropic rings (structural belts) */
  [0, 0.42, -0.42].forEach((f) => {
    const rr = Math.sqrt(1 - f * f) * R;
    const ring = new THREE.TorusGeometry(rr * 1.004, f ? 0.25 : 0.45, 6, lite ? 64 : 120);
    ring.rotateX(Math.PI / 2);
    ring.translate(c.x, cy + f * R, c.z);
    rb.add(mats.frame, ring);
  });
  /* conical glass base from the ground to the underside of the sphere */
  const bottom = cy - R * 0.94;
  const baseH = bottom - (base - rg.userData.rawY);
  if (baseH > 1) {
    const cone = new THREE.CylinderGeometry(R * 0.32, R * 0.62, baseH, 48, 1, true);
    cone.translate(c.x, base - rg.userData.rawY + baseH / 2, c.z);
    rb.add(mats.sphereGlass || mats.roofGlass, cone);
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const x0 = c.x + Math.cos(a) * R * 0.62, z0 = c.z + Math.sin(a) * R * 0.62, x1 = c.x + Math.cos(a) * R * 0.32, z1 = c.z + Math.sin(a) * R * 0.32;
      const L = Math.hypot(x1 - x0, baseH, z1 - z0);
      const strut = new THREE.CylinderGeometry(0.22, 0.22, L, 5);
      const dir = new THREE.Vector3(x1 - x0, baseH, z1 - z0).normalize();
      strut.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
      strut.translate((x0 + x1) / 2, base - rg.userData.rawY + baseH / 2, (z0 + z1) / 2);
      rb.add(mats.frame, strut);
    }
  }
}

/* rooftop plant units on a real (concave) outline: a few boxes at interior grid points far from the edges */
function rooftopUnits(world, b, rb, mats) {
  const poly = b.poly, xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const edgeDist = (x, y) => {
    let d = Infinity;
    for (let k = 0; k < poly.length; k++) {
      const [ax, ay] = poly[k], [bx, by] = poly[(k + 1) % poly.length], dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(x - ax - dx * t, y - ay - dy * t));
    }
    return d * world.sc;
  };
  const R = rng(hashStr(b.id));
  const picked = [];
  for (let i = 1; i < 10; i++) for (let j = 1; j < 10; j++) {
    const x = x0 + ((x1 - x0) * i) / 10, y = y0 + ((y1 - y0) * j) / 10;
    if (!inRect({ poly }, x, y) || edgeDist(x, y) < 7) continue;
    if (picked.some((p) => Math.hypot(p[0] - x, p[1] - y) * world.sc < 22)) continue;
    if (R() < 0.45) picked.push([x, y]);
  }
  picked.slice(0, 6).forEach(([x, y], i) => {
    const q = world.toW(x, y), w = 3 + R() * 3, d = 2.5 + R() * 2;
    rb.add(i % 3 === 2 ? mats.frame : mats.metal, box(w, 1.6, d, q.x, 1.25, q.z, R() * Math.PI));
  });
}

/** decorative streetlights along OSM streets (not real lamp positions: every ~35 m, alternating sides) */
export function districtLamps(ctx, world) {
  const out = [];
  const LIT = new Set(['primary', 'secondary', 'tertiary', 'residential', 'pedestrian', 'footway', 'living_street', 'unclassified']);
  ctx.roads.forEach((r) => {
    if (!LIT.has(r.cls) || r.crossing) return;
    const P = r.pts.map(([x, y]) => world.toW(x, y));
    const off = r.w / 2 + (r.cls === 'footway' || r.cls === 'pedestrian' ? 0.6 : 1.4);
    let carry = 17, side = 1;
    for (let i = 1; i < P.length; i++) {
      const a = P[i - 1], c = P[i], L = Math.hypot(c.x - a.x, c.z - a.z);
      if (L < 0.01) continue;
      const ux = (c.x - a.x) / L, uz = (c.z - a.z) / L;
      let t = carry;
      for (; t < L; t += 35) {
        out.push({ x: a.x + ux * t - uz * off * side, z: a.z + uz * t + ux * off * side, ry: Math.atan2(ux, uz) + (side > 0 ? Math.PI / 2 : -Math.PI / 2) });
        side = -side;
      }
      carry = t - L;
    }
  });
  return out;
}
