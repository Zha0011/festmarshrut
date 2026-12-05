/* Context layer of the district: every OpenStreetMap building that is not an
   interactive key building, the street network by class, and land-use areas.
   Everything is merged into a handful of meshes (one per material) so the whole
   neighbourhood costs only a few draw calls. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Bucket } from './builders.js';
import { patchCityMaterial } from './sky.js';

const CAR = new Set(['primary', 'secondary', 'tertiary', 'primary_link', 'secondary_link', 'tertiary_link', 'residential', 'unclassified', 'living_street', 'service', 'busway', 'track']);
const MAJOR = new Set(['primary', 'secondary', 'tertiary']);

/** flat polyline ribbon with mitred joints (world xz from plan points) */
function polyRibbon(world, pts, w, y) {
  const P = pts.map(([x, yy]) => world.toW(x, yy));
  if (P.length < 2) return null;
  const pos = [], idx = [];
  const hw = w / 2;
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], b = P[i], c = P[Math.min(P.length - 1, i + 1)];
    let d1x = b.x - a.x, d1z = b.z - a.z, d2x = c.x - b.x, d2z = c.z - b.z;
    const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1;
    d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
    if (i === 0) { d1x = d2x; d1z = d2z; }
    if (i === P.length - 1) { d2x = d1x; d2z = d1z; }
    let nx = -(d1z + d2z), nz = d1x + d2x;
    const nl = Math.hypot(nx, nz) || 1;
    nx /= nl; nz /= nl;
    const cos = Math.max(0.35, nx * -d1z + nz * d1x); // miter length limit
    const m = hw / cos;
    pos.push(b.x + nx * m, y, b.z + nz * m, b.x - nx * m, y, b.z - nz * m);
    if (i < P.length - 1) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
/** dashed centre line */
function dashes(world, pts, y, dash = 3, gap = 6, w = 0.18) {
  const out = [];
  const P = pts.map(([x, yy]) => world.toW(x, yy));
  let carry = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i], L = Math.hypot(b.x - a.x, b.z - a.z);
    const ux = (b.x - a.x) / (L || 1), uz = (b.z - a.z) / (L || 1);
    for (let t = carry; t < L; t += dash + gap) {
      const t2 = Math.min(L, t + dash);
      out.push(polyRibbon(world, [world.toPlan(a.x + ux * t, a.z + uz * t), world.toPlan(a.x + ux * t2, a.z + uz * t2)].map((p) => [p.x, p.y]), w, y));
    }
    carry = Math.max(0, ((Math.ceil((L - carry) / (dash + gap)) * (dash + gap) + carry) - L));
  }
  return out.filter(Boolean);
}
function flatPoly(world, poly, y) {
  const sh = new THREE.Shape(poly.map(([x, yy]) => { const q = world.toW(x, yy); return new THREE.Vector2(q.x, -q.z); }));
  const g = new THREE.ShapeGeometry(sh);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

/* Flat ground layers (land use < streets < markings) share one height. They do not write
   depth: each one is painted over the previous in a fixed render order (bottom-up), so
   coincident layers can never z-fight, at any zoom. The ground plane sits a few cm below
   them (builders.js, GROUND_Y) and anything standing on the ground (slabs, interiors,
   kerbs) is drawn after them and covers them normally. No depth bias (polygonOffset):
   it used to punch layers through low geometry at grazing angles. */
const layer = (m, L) => { m.depthWrite = false; m.userData.layer = L; return m; };
const GY = 0.02; // all flat layers lie at this height above the ground plane

const hexC = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? new THREE.Color(v) : new THREE.Color(d));

export function buildContext(ctx, world, mats, opts = {}) {
  const dark = opts.theme === 'dark';
  const group = new THREE.Group();
  group.name = 'context';
  const M = mats._ctx || (mats._ctx = {
    asphalt: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x2f3236 : 0xa9adb2, roughness: 0.95 }), 4),
    walk: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x56524c : 0xf1ece4, roughness: 0.9 }), 5),
    cycle: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x5a3f3a : 0xd9b6a6, roughness: 0.9 }), 5),
    mark: layer(new THREE.MeshBasicMaterial({ color: dark ? 0x9a9a92 : 0xffffff }), 7),
    park: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x2b3d2c : 0xa9c98c, roughness: 1 }), 2),
    grass: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x2f402f : 0xb6d09a, roughness: 1 }), 1),
    pitch: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x2c4a33 : 0x8fbf7a, roughness: 1 }), 2),
    plaza: layer(new THREE.MeshStandardMaterial({ color: dark ? 0x4a4641 : 0xebe4d8, roughness: 0.9 }), 3),
    water: layer(mats.water.clone(), 2),
    parking: layer(mats.parking.clone(), 3),
    sand: layer(mats.sand.clone(), 2),
    kerb: new THREE.MeshStandardMaterial({ color: dark ? 0x6b6760 : 0xd7d2c9, roughness: 0.85 }),
    building: patchCityMaterial(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.05 })),
    canopy: new THREE.MeshStandardMaterial({ color: dark ? 0x6f8fa8 : 0xc4dbea, roughness: 0.08, metalness: 0.4, transparent: true, opacity: 0.45, depthWrite: false }),
    edge: new THREE.LineBasicMaterial({ color: dark ? 0x0d0f12 : 0x7b818a, transparent: true, opacity: dark ? 0.5 : 0.35 }),
  });
  /* materials the environment presets may tint with snow (see env.js) */
  M.park.userData.snow = M.grass.userData.snow = M.pitch.userData.snow = 0.9;
  M.plaza.userData.snow = M.walk.userData.snow = M.cycle.userData.snow = M.parking.userData.snow = M.sand.userData.snow = 0.55;
  M.asphalt.userData.snow = 0.18;
  M.kerb.userData.snow = 0.7;
  const b = new Bucket();
  /* land use */
  ctx.areas.forEach((a) => b.add(M[a.k] || M.grass, flatPoly(world, a.poly, GY)));
  /* streets: carriageways first, then walkways above them */
  ctx.roads.forEach((r) => {
    if (r.cls === 'steps' || r.cls === 'corridor' || r.cls === 'proposed' || r.cls === 'construction') return;
    const car = CAR.has(r.cls);
    const mat = car ? M.asphalt : r.cls === 'cycleway' ? M.cycle : M.walk;
    b.add(mat, polyRibbon(world, r.pts, r.w, GY));
    /* kerbs: a thin raised edge along both sides of the main carriageways */
    if (MAJOR.has(r.cls) && !opts.lite) [-1, 1].forEach((sd) => b.add(M.kerb, kerbStrip(world, r.pts, r.w / 2 * sd, 0.35, 0.14)));
    if (r.crossing) {
      /* zebra: short bars across the crossing */
      const P = r.pts.map(([x, yy]) => world.toW(x, yy));
      for (let i = 1; i < P.length; i++) {
        const a = P[i - 1], c = P[i], L = Math.hypot(c.x - a.x, c.z - a.z);
        for (let t = 0.6; t < L - 0.3; t += 1.1) {
          const p = world.toPlan(a.x + ((c.x - a.x) * t) / L, a.z + ((c.z - a.z) * t) / L), q = world.toPlan(a.x + ((c.x - a.x) * (t + 0.5)) / L, a.z + ((c.z - a.z) * (t + 0.5)) / L);
          b.add(M.mark, polyRibbon(world, [[p.x, p.y], [q.x, q.y]], 3.2, GY));
        }
      }
    }
    if (MAJOR.has(r.cls) && !opts.lite) dashes(world, r.pts, GY).forEach((g) => b.add(M.mark, g));
  });
  b.flush(group, { shadows: false }).forEach((m) => {
    m.userData.context = true;
    m.renderOrder = m.material.userData.layer != null ? -10 + m.material.userData.layer : 0; // ground layers draw first, bottom-up
  });

  /* buildings: one merged mesh with per-vertex colour + crisp edges */
  const geos = [];
  const roofs = [];
  ctx.blds.forEach((ob) => {
    if (ob.kind === 'roof' || (ob.part && ob.minHeight)) {
      /* canopy on columns (e.g. the glass roof around the sphere base) */
      const y0 = ob.minHeight || 4, y1 = (ob.height || y0 + 0.4) + 0.3;
      roofs.push(prismLocal(world, ob.poly, y0, Math.max(y0 + 0.4, y1)));
      return;
    }
    const h = ob.height || (ob.levels ? ob.levels * 3.3 + 1 : ob.kind === 'apartments' || ob.kind === 'residential' ? 27 : ob.kind === 'construction' ? 6 : 8);
    const y0 = ob.minHeight || 0;
    const g = prismLocal(world, ob.poly, y0, Math.max(y0 + 2, h));
    const glass = ob.material === 'glass';
    const base = hexC(ob.colour, glass ? (dark ? '#4d6478' : '#9fb8cc') : ob.kind === 'apartments' || ob.kind === 'residential' ? (dark ? '#6a6259' : '#e8dfd1') : ob.kind === 'construction' ? (dark ? '#5a5650' : '#d6d1c8') : dark ? '#5e5b57' : '#e3e1dd');
    if (dark && ob.colour) base.multiplyScalar(0.6);
    const top = base.clone().multiplyScalar(0.9);
    const n = g.attributes.normal, cols = new Float32Array(n.count * 3);
    for (let i = 0; i < n.count; i++) {
      const c = n.getY(i) > 0.5 ? top : base;
      cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geos.push(g);
  });
  if (geos.length) {
    const merged = mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)), false);
    geos.forEach((g) => g.dispose());
    const mesh = new THREE.Mesh(merged, M.building);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.context = true;
    group.add(mesh);
    if (!opts.lite) {
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(merged, 30), M.edge);
      edges.userData.edges = true; // faded/hidden with distance by MapView
      edges.userData.context = true;
      group.add(edges);
    }
  }
  if (roofs.length) {
    const m = new THREE.Mesh(mergeGeometries(roofs.map((g) => (g.index ? g.toNonIndexed() : g)), false), M.canopy);
    m.userData.context = true;
    m.renderOrder = 3; // transparent: after opaque interiors
    group.add(m);
  }
  return group;
}

/** offset strip along a polyline (kerb): side offset `off` (m), width w, height h */
function kerbStrip(world, pts, off, w, h) {
  const P = pts.map(([x, yy]) => world.toW(x, yy));
  if (P.length < 2) return null;
  const geos = [];
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], c = P[i], L = Math.hypot(c.x - a.x, c.z - a.z);
    if (L < 0.5) continue;
    const ux = (c.x - a.x) / L, uz = (c.z - a.z) / L, nx = -uz, nz = ux;
    const g = new THREE.BoxGeometry(L + 0.3, h, w);
    g.rotateY(-Math.atan2(uz, ux));
    g.translate((a.x + c.x) / 2 + nx * off, h / 2, (a.z + c.z) / 2 + nz * off);
    geos.push(g);
  }
  if (!geos.length) return null;
  const m = mergeGeometries(geos.map((g) => (g.index ? g.toNonIndexed() : g)), false);
  geos.forEach((g) => g.dispose());
  return m;
}

function prismLocal(world, poly, y0, y1) {
  const sh = new THREE.Shape(poly.map(([x, y]) => { const q = world.toW(x, y); return new THREE.Vector2(q.x, -q.z); }));
  const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.05, y1 - y0), bevelEnabled: false, curveSegments: 1 });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y0, 0);
  g.deleteAttribute('uv');
  return g;
}

/** context building outlines as wall segments for walk-mode collisions and the camera ray
    (h = roof height, so the camera can look over low buildings) */
export function contextWalls(ctx, world) {
  const segs = [];
  ctx.blds.forEach((ob) => {
    if (ob.kind === 'roof' || ob.minHeight) return;
    const h = ob.height || (ob.levels ? ob.levels * 3.3 + 1 : ob.kind === 'apartments' || ob.kind === 'residential' ? 27 : ob.kind === 'construction' ? 6 : 8);
    for (let i = 0; i < ob.poly.length; i++) {
      const a = world.toW(...ob.poly[i]), c = world.toW(...ob.poly[(i + 1) % ob.poly.length]);
      segs.push({ a, b: c, r: 0.15, h: Math.max(2, h), y0: -1 });
    }
  });
  return segs;
}
