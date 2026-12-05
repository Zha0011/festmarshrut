/* A stylised low-poly person (~1.75 m) built from three.js primitives, with
   joints (hips, knees, shoulders, elbows, neck) and procedural animation:
   walk / run cycles driven by distance travelled (feet do not slide, independent
   of the frame rate), idle breathing, a lean into turns and a jump pose.
   No downloaded models. Local +z is the facing direction, y = 0 the soles. */
import * as THREE from 'three';

const lerp = (a, b, t) => a + (b - a) * t;

export class Character {
  constructor() {
    const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });
    /* outfit: black knit beanie, black track jacket with three white stripes down each sleeve
       (shoulder to wrist, sleeves only), black track pants, black trainers */
    this.mats = {
      jacket: mat(0x16171a, { roughness: 0.55 }),
      stripe: mat(0xf2f2f0, { roughness: 0.5 }),
      pants: mat(0x1b1c20, { roughness: 0.7 }),
      skin: mat(0xe9c3a0, { roughness: 0.85 }),
      hair: mat(0x231b16, { roughness: 0.9 }),
      shoe: mat(0x0f1012, { roughness: 0.45 }),
      sole: mat(0x3b3d42, { roughness: 0.8 }),
      zip: mat(0x6b6e75, { roughness: 0.4, metalness: 0.6 }),
      hat: mat(0x121214, { roughness: 1 }),
    };
    const M = this.mats;
    const box = (w, h, d, m, y = 0, z = 0, x = 0) => { const g = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); g.position.set(x, y, z); return g; };
    const cap = (r, l, m, y = 0) => { const g = new THREE.Mesh(new THREE.CapsuleGeometry(r, l, 3, 10), m); g.position.y = y; return g; };
    const pivot = (x, y, z, parent) => { const p = new THREE.Group(); p.position.set(x, y, z); parent.add(p); return p; };

    const root = new THREE.Group(); // position = feet on the ground, rotation.y = facing
    const body = pivot(0, 0, 0, root); // lean / bob
    const hips = pivot(0, 0.94, 0, body);
    const pelvis = cap(0.15, 0.06, M.pants, 0.02);
    pelvis.scale.set(1.12, 1, 0.78);
    hips.add(pelvis);
    /* torso: tapered jacket, collar and a zip line */
    const spine = pivot(0, 0.08, 0, hips);
    const chest = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.15, 0.46, 12, 1), M.jacket);
    chest.scale.set(1.1, 1, 0.72);
    chest.position.y = 0.26;
    spine.add(chest);
    const shoulders = cap(0.1, 0.22, M.jacket, 0.47);
    shoulders.rotation.z = Math.PI / 2;
    shoulders.scale.set(1, 1, 0.8);
    spine.add(shoulders);
    const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.158, 0.158, 0.05, 12), M.jacket);
    hem.scale.set(1.1, 1, 0.74);
    hem.position.y = 0.04;
    spine.add(hem);
    const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.08, 10, 1, true), M.jacket);
    collar.position.y = 0.56;
    spine.add(collar);
    const zip = box(0.008, 0.42, 0.006, M.zip, 0.27, 0.12); // zip down the front, on the tapered chest
    zip.rotation.x = 0.04;
    spine.add(zip);
    const neck = pivot(0, 0.58, 0, spine);
    neck.add(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 8), M.skin));
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.112, 16, 12), M.skin);
    head.scale.set(0.9, 1.06, 0.98);
    head.position.y = 0.13;
    neck.add(head);
    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.04, 6), M.skin);
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, 0.125, 0.112);
    neck.add(nose);
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.117, 14, 8, Math.PI * 0.75, Math.PI * 1.5, Math.PI * 0.25, Math.PI * 0.4), M.hair); // short hair at the back and sides under the beanie
    hair.position.set(0, 0.13, -0.004);
    neck.add(hair);
    /* beanie: a dome with a folded cuff */
    const hat = new THREE.Group();
    hat.position.set(0, 0.15, -0.004);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.122, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52), M.hat);
    dome.scale.set(1, 1.12, 1.02);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.126, 0.124, 0.05, 16, 1, true), M.hat);
    cuff.position.y = 0.0;
    hat.add(dome, cuff);
    neck.add(hat);
    /* arms: jacket sleeves, each with three white stripes on its outer side running from the
       shoulder seam to the cuff (they are children of the same joints, so they bend with the arm) */
    const stripes = (parent, r, y0, len, side) => {
      [-0.02, 0, 0.02].forEach((z) => {
        const x = Math.sqrt(Math.max(0, r * r - z * z)) + 0.0015;
        const s = box(0.004, len, 0.011, M.stripe, y0 - len / 2, z, x * side);
        s.rotation.y = -Math.asin(z / r) * side; // follow the curve of the sleeve
        parent.add(s);
      });
    };
    const arm = (side) => {
      const sh = pivot(0.215 * side, 0.47, 0, spine);
      sh.add(cap(0.056, 0.22, M.jacket, -0.14));
      stripes(sh, 0.056, -0.02, 0.25, side);
      const el = pivot(0, -0.29, 0, sh);
      el.add(cap(0.05, 0.19, M.jacket, -0.115));
      stripes(el, 0.05, 0, 0.225, side);
      const cuffA = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.047, 0.03, 10), M.jacket);
      cuffA.position.y = -0.235;
      el.add(cuffA);
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.046, 10, 8), M.skin);
      hand.scale.set(0.85, 1.15, 0.7);
      hand.position.y = -0.285;
      el.add(hand);
      sh.rotation.z = 0.08 * side;
      return { sh, el };
    };
    /* legs: straight-cut track pants and low trainers */
    const leg = (side) => {
      const th = pivot(0.095 * side, -0.02, 0, hips);
      th.add(cap(0.074, 0.3, M.pants, -0.21));
      const kn = pivot(0, -0.43, 0, th);
      kn.add(cap(0.062, 0.31, M.pants, -0.2));
      const shoe = box(0.105, 0.075, 0.24, M.shoe, -0.432, 0.045);
      const toe = new THREE.Mesh(new THREE.CylinderGeometry(0.0525, 0.0525, 0.075, 10, 1, false, -Math.PI / 2, Math.PI), M.shoe);
      toe.position.set(0, -0.432, 0.165);
      const sole = box(0.112, 0.022, 0.29, M.sole, -0.478, 0.06);
      kn.add(shoe, toe, sole);
      return { th, kn };
    };
    this.L = { arm: arm(1), leg: leg(1) };
    this.R = { arm: arm(-1), leg: leg(-1) };
    Object.assign(this, { root, body, hips, spine, neck, hat });
    root.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
    this.phase = 0;
    this.amp = 0;
    this.run = 0;
    this.t = 0;
  }
  setWinter() { /* the beanie is part of the outfit in every season */ }
  setOpacity(a) {
    Object.values(this.mats).forEach((m) => {
      const tr = a < 0.99;
      if (m.transparent !== tr) { m.transparent = tr; m.needsUpdate = true; }
      m.opacity = a;
      m.depthWrite = !tr;
    });
    this.root.visible = a > 0.02;
  }
  /**
   * @param dt seconds
   * @param dist metres travelled this frame (drives the gait)
   * @param speed current horizontal speed, m/s
   * @param turn yaw rate, rad/s (lean into turns)
   * @param air true while jumping / falling
   */
  update(dt, dist, speed, turn, air) {
    this.t += dt;
    const k = Math.min(1, dt * 8);
    const runT = Math.max(0, Math.min(1, (speed - 2.6) / 2));
    this.run = lerp(this.run, runT, k);
    this.amp = lerp(this.amp, Math.min(1, speed / 1.4), k);
    const stride = lerp(1.35, 2.3, this.run); // metres per full cycle
    this.phase += (dist / stride) * Math.PI * 2;
    const p = this.phase, A = this.amp, Rn = this.run;
    const sw = Math.sin(p), cs = Math.cos(p);
    const legA = A * (0.5 + 0.28 * Rn), armA = A * (0.45 + 0.35 * Rn);
    if (air) {
      this.L.leg.th.rotation.x = lerp(this.L.leg.th.rotation.x, -0.7, k);
      this.R.leg.th.rotation.x = lerp(this.R.leg.th.rotation.x, -0.25, k);
      this.L.leg.kn.rotation.x = lerp(this.L.leg.kn.rotation.x, 1.1, k);
      this.R.leg.kn.rotation.x = lerp(this.R.leg.kn.rotation.x, 0.6, k);
      this.L.arm.sh.rotation.x = lerp(this.L.arm.sh.rotation.x, -0.9, k);
      this.R.arm.sh.rotation.x = lerp(this.R.arm.sh.rotation.x, 0.5, k);
    } else {
      /* legs: thigh swings (negative x = forward), the knee bends while the leg swings through */
      this.L.leg.th.rotation.x = -sw * legA;
      this.R.leg.th.rotation.x = sw * legA;
      this.L.leg.kn.rotation.x = A * (0.08 + (0.55 + 0.5 * Rn) * Math.max(0, cs));
      this.R.leg.kn.rotation.x = A * (0.08 + (0.55 + 0.5 * Rn) * Math.max(0, -cs));
      /* arms swing against the legs; elbows bend more when running */
      const idle = (1 - A) * Math.sin(this.t * 1.6) * 0.03;
      this.L.arm.sh.rotation.x = sw * armA + idle;
      this.R.arm.sh.rotation.x = -sw * armA - idle;
    }
    this.L.arm.el.rotation.x = -(0.15 + 0.25 * A + 0.9 * Rn);
    this.R.arm.el.rotation.x = -(0.15 + 0.25 * A + 0.9 * Rn);
    /* body: bob twice per cycle, lean forward when running, into turns when moving */
    this.hips.position.y = 0.94 + (air ? 0 : Math.abs(cs) * 0.035 * A - 0.03 * Rn);
    this.spine.rotation.x = 0.05 * A + 0.18 * Rn;
    this.spine.rotation.y = -sw * 0.08 * A;
    this.spine.scale.setScalar(1 + (1 - A) * Math.sin(this.t * 2.2) * 0.006); // breathing
    this.body.rotation.z = lerp(this.body.rotation.z, Math.max(-0.18, Math.min(0.18, -turn * 0.04 * Math.min(1, speed / 2))), k);
    this.neck.rotation.x = -0.05 * Rn;
  }
  dispose() {
    this.root.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    Object.values(this.mats).forEach((m) => m.dispose());
  }
}
