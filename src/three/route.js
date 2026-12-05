/* Route visualisation. Geometry is generated from the legs the engine returned
   (node ids + edge ids), so the drawn line is exactly the computed path —
   including the vertical segments where the visitor changes floor. */

import * as THREE from 'three';

const VS = /* glsl */ `
  varying vec2 vUv; varying vec3 vN;
  void main(){ vUv = uv; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const FS_TUBE = /* glsl */ `
  uniform vec3 uColor; uniform float uTime, uOffset, uLen, uDone, uDim, uFlow;
  varying vec2 vUv; varying vec3 vN;
  void main(){
    float d = uOffset + vUv.x * uLen;
    float s = fract(d / 7.0 - uTime * 0.9 * uFlow);
    float stripe = smoothstep(0.0, 0.12, s) * (1.0 - smoothstep(0.42, 0.55, s));
    float rim = pow(1.0 - abs(vN.z), 2.0);
    vec3 c = mix(uColor, vec3(1.0), stripe * 0.55) + rim * 0.25;
    float done = step(d, uDone);
    c = mix(c, vec3(0.62, 0.62, 0.64), done * 0.8);
    gl_FragColor = vec4(c, uDim * (done > 0.5 ? 0.55 : 1.0));
  }`;
const FS_GLOW = /* glsl */ `
  uniform vec3 uColor; uniform float uDim, uTime;
  varying vec2 vUv;
  void main(){
    float e = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float a = pow(e, 2.2) * 0.55 * uDim * (0.85 + 0.15 * sin(uTime * 2.4));
    gl_FragColor = vec4(uColor, a);
  }`;
const FS_BEAM = /* glsl */ `
  uniform vec3 uColor; uniform float uTime;
  varying vec2 vUv;
  void main(){ float a = (1.0 - vUv.y) * 0.55 * (0.8 + 0.2 * sin(uTime * 3.0 + vUv.y * 6.0)); gl_FragColor = vec4(uColor, a); }`;

function glowRibbon(pts, w) {
  const pos = [], uv = [], idx = [];
  let acc = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[Math.min(pts.length - 1, i + 1)], o = pts[Math.max(0, i - 1)];
    let dx = q.x - o.x, dz = q.z - o.z;
    const L = Math.hypot(dx, dz) || 1;
    dx /= L; dz /= L;
    if (i) acc += pts[i].distanceTo(pts[i - 1]);
    pos.push(p.x - dz * w, p.y - 0.35, p.z + dx * w, p.x + dz * w, p.y - 0.35, p.z - dx * w);
    uv.push(acc, 0, acc, 1);
    if (i < pts.length - 1) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/**
 * @param world  spatial model (world.js)
 * @param M      graph model (engine.buildModel)
 * @param legs   engine legs with segs (legGeo)
 * @param o      {color, k (scale), doneLeg, doneAlong, order}
 */
export function buildRoute(world, M, legs, o = {}) {
  const group = new THREE.Group();
  group.name = 'route';
  group.renderOrder = 5;
  const color = new THREE.Color(o.color || '#ff5a2a');
  const k = o.k || 1, lift = 0.9 * k;
  const pieces = [], labels = [], beams = [], uniforms = [];
  const time = { value: 0 };
  const arrowGeo = new THREE.ConeGeometry(0.9 * k, 2.2 * k, 3);
  arrowGeo.rotateZ(-Math.PI / 2);
  arrowGeo.scale(1, 0.35, 1);
  const arrowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, depthWrite: false });
  let num = 0;

  legs.forEach((g, li) => {
    if (!g.segs || !g.segs.length) return;
    /* split the leg into pieces: runs on one floor, and vertical connections */
    const runs = [];
    let cur = null;
    g.segs.forEach((s, si) => {
      const e = s.eid != null ? M.EB[s.eid] : null;
      const vertical = !!(e && e.vertical && (s.a.floor !== s.b.floor || e.kind === 'ramp'));
      const floor = vertical ? null : s.b.floor || 0;
      if (!cur || cur.vertical || vertical || cur.floor !== floor) {
        cur = { vertical, floor, levels: vertical ? [s.a.floor || 0, s.b.floor || 0] : [floor], segs: [], kind: e && e.kind, from: s.a, to: s.b, si };
        runs.push(cur);
      }
      cur.segs.push(s);
      cur.to = s.b;
    });
    /* done distance along this leg (graph metres → convert per segment to 3D metres) */
    const legDone = o.doneLeg == null ? 0 : li < o.doneLeg ? Infinity : li > o.doneLeg ? 0 : o.doneAlong || 0;
    let off3 = 0, graphAcc = 0, done3 = legDone === Infinity ? Infinity : 0;
    runs.forEach((r) => {
      const pts = [];
      r.segs.forEach((s, i) => {
        const a = world.nodePos(s.a), b = world.nodePos(s.b);
        const outdoorFlat = !s.a.b && !s.b.b && !r.vertical;
        const n = outdoorFlat ? Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 5)) : 1;
        for (let j = i ? 1 : 0; j <= n; j++) {
          const t = j / n, x = a.x + (b.x - a.x) * t, z = a.z + (b.z - a.z) * t;
          const y = outdoorFlat ? world.terrain(x, z) : a.y + (b.y - a.y) * t;
          const p = new THREE.Vector3(x, y + lift, z);
          if (!pts.length || pts[pts.length - 1].distanceToSquared(p) > 0.01) pts.push(p);
        }
        /* map walked graph distance to 3D distance */
        const L3 = a.x === b.x && a.z === b.z && a.y === b.y ? 0 : Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
        if (legDone !== Infinity && legDone > graphAcc) done3 += Math.min(1, (legDone - graphAcc) / (s.len || 1)) * L3;
        graphAcc += s.len || 0;
      });
      if (pts.length < 2) {
        if (pts.length === 1) pts.push(pts[0].clone().add(new THREE.Vector3(0.01, 0.01, 0)));
        else return;
      }
      const path = new THREE.CurvePath();
      for (let i = 1; i < pts.length; i++) path.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
      const len = path.getLength();
      const segs = Math.min(600, Math.max(8, Math.ceil(len / 1.5)));
      const tube = new THREE.TubeGeometry(path, segs, (r.vertical ? 0.75 : 0.62) * k, 8, false);
      const u = { uColor: { value: color }, uTime: time, uOffset: { value: off3 }, uLen: { value: len }, uDone: { value: done3 }, uDim: { value: 1 }, uFlow: { value: 1 } };
      uniforms.push(u);
      const mesh = new THREE.Mesh(tube, new THREE.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS_TUBE, transparent: true, depthWrite: true }));
      mesh.renderOrder = 6;
      const piece = new THREE.Group();
      piece.add(mesh);
      if (!r.vertical) {
        const gu = { uColor: { value: color }, uDim: u.uDim, uTime: time };
        const glow = new THREE.Mesh(glowRibbon(pts, 3.2 * k), new THREE.ShaderMaterial({ uniforms: gu, vertexShader: VS, fragmentShader: FS_GLOW, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        glow.renderOrder = 4;
        piece.add(glow);
        /* direction chevrons */
        const step = 16 * k, count = Math.floor(len / step);
        if (count > 0) {
          const im = new THREE.InstancedMesh(arrowGeo, arrowMat, count);
          const m = new THREE.Matrix4(), q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
          for (let i = 0; i < count; i++) {
            const t = ((i + 0.5) * step) / len, p = path.getPointAt(t), tg = path.getTangentAt(t);
            tg.y = 0;
            tg.normalize();
            q.setFromUnitVectors(X, tg);
            m.compose(p.clone().add(new THREE.Vector3(0, 0.75 * k, 0)), q, new THREE.Vector3(1, 1, 1));
            im.setMatrixAt(i, m);
          }
          im.renderOrder = 7;
          piece.add(im);
        }
      } else {
        const what = r.kind === 'elevator' ? 'Лифт' : r.kind === 'ramp' ? 'Пандус' : 'Лестница';
        const up = (r.to.floor || 0) > (r.from.floor || 0);
        const pTop = world.nodePos(up ? r.to : r.from);
        labels.push({ id: 'rv:' + li + ':' + r.si, kind: 'transition', icon: r.kind, text: `${what} ${up ? '↑' : '↓'} ${o.floorLabel ? o.floorLabel(r.to.floor || 0) : r.to.floor}`, levels: r.levels, b: r.to.b || r.from.b, pos: () => { const p = world.nodePos(up ? r.to : r.from); return { x: p.x, y: p.y + 4.5 * k, z: p.z }; }, prio: 8, _p: pTop });
      }
      piece.userData = { levels: r.levels, vertical: r.vertical, uniforms: u, b: r.from.b || r.to.b };
      group.add(piece);
      pieces.push(piece);
      off3 += len;
    });
    /* checkpoint */
    if (!g.exit) {
      num++;
      const n = M.NODES[g.to], p = world.nodePos(n);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.9 * k, 2.4 * k, 22 * k, 16, 1, true), new THREE.ShaderMaterial({ uniforms: { uColor: { value: color }, uTime: time }, vertexShader: VS, fragmentShader: FS_BEAM, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      beam.position.set(p.x, p.y + 11 * k, p.z);
      beam.userData = { levels: [n.floor || 0], b: n.b, node: n.id };
      beam.renderOrder = 8;
      group.add(beam);
      beams.push(beam);
      labels.push({ id: 'r:' + g.to, kind: 'checkpoint', num, node: g.to, done: o.doneLeg != null && li < o.doneLeg, levels: [n.floor || 0], b: n.b, pos: () => { const q = world.nodePos(n); return { x: q.x, y: q.y + 1.5, z: q.z }; }, prio: 10 });
    }
  });
  /* start & finish */
  const first = legs.find((g) => g.segs && g.segs.length);
  if (first) {
    const s = first.segs[0].a, p = world.nodePos(s);
    const ring = new THREE.Mesh(new THREE.RingGeometry(2.4 * k, 3.4 * k, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x2fa36b, transparent: true, opacity: 0.95, depthWrite: false }));
    ring.position.set(p.x, p.y + 0.25, p.z);
    ring.renderOrder = 6;
    group.add(ring);
    labels.push({ id: 'r:start', kind: 'start', text: 'Старт', levels: [s.floor || 0], pos: () => ({ x: p.x, y: p.y + 1.4, z: p.z }), prio: 9 });
  }
  const lastLeg = legs[legs.length - 1];
  if (lastLeg && lastLeg.exit && lastLeg.segs.length) {
    const e = lastLeg.segs[lastLeg.segs.length - 1].b, p = world.nodePos(e);
    labels.push({ id: 'r:finish', kind: 'finish', text: 'Финиш', levels: [e.floor || 0], pos: () => ({ x: p.x, y: p.y + 1.4, z: p.z }), prio: 9 });
  }
  return {
    group, pieces, labels, beams,
    tick(t) { time.value = t; },
    setFlow(on) { uniforms.forEach((u) => (u.uFlow.value = on ? 1 : 0)); },
    dispose() {
      group.traverse((x) => {
        if (x.geometry && x.geometry !== arrowGeo) x.geometry.dispose();
        if (x.material && x.material !== arrowMat) x.material.dispose();
      });
      arrowGeo.dispose();
      arrowMat.dispose();
    },
  };
}
