/* Themed hall interiors for «Культурная прогулка» (Дом культуры).

   A place node with `decor` and a room footprint `fp` gets its own furniture instead of the
   generic place model: the dombra hall (stage, dombras, rows of seats, a shanyrak yurt crown),
   the ornament workshop (work tables, felt, wall carpets, a loom) and the photo gallery
   (framed photos on the walls and on free-standing partitions, benches, spotlights).

   Room frame: the first side of `fp` is the door side (left open). Local +z points from the
   centre to the door, local x runs along the door side. Everything is built from a few merged
   geometries per material; textures are drawn once on a canvas and cached. */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const WALL_H = 3.4;
const C = { wood: '#8a5a32', woodDark: '#5b3a22', felt: '#b8322a', cream: '#efe3cb', wall: '#e9dcc4', gold: '#d6a23a', blue: '#2f5d8a', seat: '#7d2a2a', metal: '#3a3d44', frame: '#2b2622', bench: '#6e4b2e', light: '#fff3c4' };

const box = (w, h, d, x, y, z, ry = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
};
const cyl = (rt, rb, h, x, y, z, seg = 12, rx = 0, rz = 0) => {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (rx) g.rotateX(rx);
  if (rz) g.rotateZ(rz);
  g.translate(x, y, z);
  return g;
};

/* ---------- canvas textures (cached for the session) ---------- */
const TEX = new Map();
function canvasTex(key, w, h, draw) {
  if (TEX.has(key)) return TEX.get(key);
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  TEX.set(key, t);
  return t;
}
/** «қошқар мүйіз» (ram's horn) motif: two spirals mirrored, the classic Kazakh ornament */
function horn(c, x, y, s, col) {
  c.strokeStyle = col;
  c.lineWidth = s * 0.16;
  c.lineCap = 'round';
  for (const k of [-1, 1]) {
    c.beginPath();
    c.moveTo(x, y + s * 0.6);
    c.bezierCurveTo(x, y - s * 0.2, x + k * s * 0.9, y - s * 0.7, x + k * s * 0.9, y - s * 0.1);
    c.bezierCurveTo(x + k * s * 0.9, y + s * 0.3, x + k * s * 0.45, y + s * 0.3, x + k * s * 0.45, y + s * 0.02);
    c.stroke();
  }
}
const carpetTex = (key, bg, fg, border) => canvasTex('carpet:' + key, 512, 512, (c, w, h) => {
  c.fillStyle = border;
  c.fillRect(0, 0, w, h);
  c.fillStyle = bg;
  c.fillRect(34, 34, w - 68, h - 68);
  c.strokeStyle = fg;
  c.lineWidth = 6;
  c.strokeRect(50, 50, w - 100, h - 100);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) horn(c, 128 + i * 128, 132 + j * 124, 46, fg);
  c.fillStyle = fg;
  for (let i = 0; i < 16; i++) { c.beginPath(); c.arc(24 + i * 31, 17, 6, 0, 7); c.arc(24 + i * 31, h - 17, 6, 0, 7); c.fill(); }
});
/** a sepia «archive photo»: sky gradient, steppe hills, yurts or riders, vignette */
const photoTex = (i) => canvasTex('photo:' + i, 256, 192, (c, w, h) => {
  const tones = [['#e8d5b0', '#9a7a52'], ['#ddd0b8', '#7f6a50'], ['#efe0c2', '#a1835a'], ['#d9c7a5', '#6f5a40']][i % 4];
  const g = c.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, tones[0]);
  g.addColorStop(1, tones[1]);
  c.fillStyle = g;
  c.fillRect(0, 0, w, h);
  c.fillStyle = 'rgba(60,40,20,.55)';
  c.beginPath();
  c.moveTo(0, h * 0.68);
  for (let x = 0; x <= w; x += 16) c.lineTo(x, h * (0.6 + 0.08 * Math.sin(x * 0.03 + i)));
  c.lineTo(w, h);
  c.lineTo(0, h);
  c.fill();
  c.fillStyle = 'rgba(45,30,15,.8)';
  if (i % 2 === 0) for (let k = 0; k < 3; k++) { const x = 40 + k * 70 + (i * 13) % 30, y = h * 0.66; c.beginPath(); c.arc(x, y, 20, Math.PI, 0); c.fill(); c.fillRect(x - 20, y, 40, 16); }
  else for (let k = 0; k < 2; k++) { const x = 70 + k * 100, y = h * 0.62; c.fillRect(x - 18, y, 36, 12); c.fillRect(x - 14, y + 12, 4, 18); c.fillRect(x + 10, y + 12, 4, 18); c.beginPath(); c.arc(x, y - 8, 7, 0, 7); c.fill(); }
  const v = c.createRadialGradient(w / 2, h / 2, h * 0.3, w / 2, h / 2, w * 0.7);
  v.addColorStop(0, 'rgba(0,0,0,0)');
  v.addColorStop(1, 'rgba(40,25,10,.55)');
  c.fillStyle = v;
  c.fillRect(0, 0, w, h);
});

/* ---------- geometry collector ---------- */
class Kit {
  constructor() { this.m = new Map(); }
  add(mat, g) { if (!this.m.has(mat)) this.m.set(mat, []); this.m.get(mat).push(g); }
  build(group) {
    this.m.forEach((gs, mat) => {
      const mesh = new THREE.Mesh(gs.length === 1 ? gs[0] : mergeGeometries(gs), mat);
      if (gs.length > 1) gs.forEach((g) => g.dispose());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    });
  }
}
const mat = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.75, ...o });
const texMat = (t, color) => (t ? new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 }) : mat(color));

/** a picture (carpet, photo) hanging on a wall: thin panel facing +z of its own frame */
function hang(kit, mPic, mFrame, w, h, x, y, z, ry, frame = 0.12) {
  if (mFrame) kit.add(mFrame, box(w + frame * 2, h + frame * 2, 0.06, 0, 0, 0).rotateY(ry).translate(x, y, z));
  const g = new THREE.PlaneGeometry(w, h);
  g.rotateY(ry);
  /* lift the picture just off the frame / wall, towards the room */
  g.translate(x + Math.sin(ry) * 0.05, y, z + Math.cos(ry) * 0.05);
  kit.add(mPic, g);
}

/** full-height walls on the three closed sides, returned as wall descriptions for hangings */
function walls(kit, mWall, W, D) {
  const t = 0.2;
  kit.add(mWall, box(W, WALL_H, t, 0, WALL_H / 2, -D / 2));
  kit.add(mWall, box(t, WALL_H, D, -W / 2, WALL_H / 2, 0));
  kit.add(mWall, box(t, WALL_H, D, W / 2, WALL_H / 2, 0));
  /* door side: short wall stubs left and right of a wide opening */
  const stub = Math.max(0, (W - 8) / 2);
  if (stub > 0.5) {
    kit.add(mWall, box(stub, WALL_H, t, -W / 2 + stub / 2, WALL_H / 2, D / 2));
    kit.add(mWall, box(stub, WALL_H, t, W / 2 - stub / 2, WALL_H / 2, D / 2));
  }
  /* inner faces: back (faces +z), left (faces +x), right (faces -x) */
  return { back: { z: -D / 2 + t / 2, ry: 0 }, left: { x: -W / 2 + t / 2, ry: Math.PI / 2 }, right: { x: W / 2 - t / 2, ry: -Math.PI / 2 } };
}

/* ---------- the three halls ---------- */
function dombraModel(kit, M, x, y, z, s = 1, ry = 0, lean = 0) {
  const parts = [];
  const body = new THREE.SphereGeometry(0.5, 20, 14);
  body.scale(0.72, 1.05, 0.26);
  parts.push([M.wood, body]);
  parts.push([M.woodDark, box(0.16, 1.5, 0.09, 0, 1.25, 0)]); // neck
  parts.push([M.woodDark, box(0.2, 0.28, 0.1, 0, 2.08, 0)]); // head
  parts.push([M.cream, cyl(0.1, 0.1, 0.02, 0, 0.05, 0.135, 16, Math.PI / 2)]); // sound hole rim
  for (let k = -1; k <= 1; k += 2) parts.push([M.metal, box(0.012, 2.1, 0.012, k * 0.025, 1.05, 0.15)]); // two strings
  parts.forEach(([m, g]) => {
    g.rotateZ(lean);
    g.scale(s, s, s);
    g.rotateY(ry);
    g.translate(x, y, z);
    kit.add(m, g);
  });
}

function dombraHall(kit, M, W, D) {
  const wl = walls(kit, M.wall, W, D);
  /* stage at the back with a felt front and two dombras on stands */
  const sw = Math.min(W * 0.62, 16), sd = Math.min(D * 0.22, 6);
  kit.add(M.woodDark, box(sw, 0.7, sd, 0, 0.35, -D / 2 + sd / 2 + 0.2));
  kit.add(M.felt, box(sw, 0.5, 0.05, 0, 0.3, -D / 2 + sd + 0.23));
  for (const k of [-1, 1]) {
    dombraModel(kit, M, k * sw * 0.18, 0.7 + 0.55, -D / 2 + sd * 0.55, 0.9, 0, k * 0.12);
    kit.add(M.metal, cyl(0.03, 0.03, 0.9, k * sw * 0.18, 1.15, -D / 2 + sd * 0.55 - 0.15)); // stand
    kit.add(M.woodDark, box(0.5, 0.45, 0.5, k * sw * 0.32, 0.7 + 0.22, -D / 2 + sd * 0.5)); // stool
  }
  /* a big dombra on the back wall above the stage, carpets either side */
  dombraModel(kit, M, 0, 1.0, wl.back.z + 0.25, 1.05, 0, 0);
  for (const k of [-1, 1]) hang(kit, M.carpetRed, M.gold, 3.2, 2.4, k * Math.min(W / 2 - 2.4, 6.5), 2.0, wl.back.z + 0.02, 0, 0.08);
  /* seats: rows facing the stage, aisle in the middle */
  const rows = Math.max(3, Math.min(9, Math.floor((D - sd - 6) / 1.3))), per = Math.max(3, Math.min(8, Math.floor((W / 2 - 2.2) / 0.75)));
  for (let r = 0; r < rows; r++) for (const side of [-1, 1]) for (let i = 0; i < per; i++) {
    const x = side * (1.4 + i * 0.75), z = -D / 2 + sd + 2.6 + r * 1.3;
    kit.add(M.seat, box(0.58, 0.45, 0.55, x, 0.42, z));
    kit.add(M.seat, box(0.58, 0.65, 0.1, x, 0.9, z + 0.25));
  }
  /* carpet runner along the aisle */
  kit.add(M.carpetRed, box(1.8, 0.02, D - sd - 2, 0, 0.02, sd / 2 + 0.5));
  /* shanyrak: the yurt crown hanging above the hall */
  const sh = new THREE.TorusGeometry(2.2, 0.12, 8, 40);
  sh.rotateX(Math.PI / 2);
  sh.translate(0, WALL_H - 0.2, 0);
  kit.add(M.wood, sh);
  for (let i = 0; i < 3; i++) kit.add(M.wood, box(4.4, 0.1, 0.1, 0, WALL_H - 0.2, 0, (i * Math.PI) / 3));
  for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6; kit.add(M.woodDark, box(0.07, 0.07, 3.2, Math.sin(a) * 3.6, WALL_H - 0.45, Math.cos(a) * 3.6, a)); }
  /* side walls: small ornament carpets */
  for (const s of ['left', 'right']) for (let k = -1; k <= 1; k += 2) hang(kit, M.carpetBlue, null, 2.2, 1.6, wl[s].x, 2.0, k * D * 0.2, wl[s].ry);
}

function ornamentWorkshop(kit, M, W, D) {
  const wl = walls(kit, M.wall, W, D);
  /* three big carpets on the back wall, a felt strip on each side wall */
  const cw = Math.min(4, (W - 4) / 3.4);
  [-1, 0, 1].forEach((k, i) => hang(kit, [M.carpetRed, M.carpetBlue, M.carpetRed][i], M.woodDark, cw, cw * 0.72, k * (cw + 0.9), 2.0, wl.back.z + 0.02, 0, 0.1));
  for (const s of ['left', 'right']) hang(kit, M.carpetBlue, M.woodDark, Math.min(3, D * 0.4), 1.8, wl[s].x, 2.0, 0, wl[s].ry, 0.08);
  /* work tables with stools and felt pieces */
  const cols = Math.max(2, Math.min(4, Math.floor((W - 6) / 4.5))), rws = Math.max(1, Math.min(3, Math.floor((D - 5) / 4)));
  const felts = [M.felt, M.gold, M.blue, M.cream];
  for (let r = 0; r < rws; r++) for (let c = 0; c < cols; c++) {
    const x = (c - (cols - 1) / 2) * 4.5, z = -D / 2 + 3.6 + r * 4;
    kit.add(M.wood, box(2.6, 0.08, 1.3, x, 0.82, z));
    for (const lx of [-1.2, 1.2]) for (const lz of [-0.55, 0.55]) kit.add(M.woodDark, box(0.08, 0.8, 0.08, x + lx, 0.4, z + lz));
    kit.add(felts[(r + c) % 4], box(0.9, 0.03, 0.6, x - 0.5, 0.88, z));
    kit.add(felts[(r + c + 1) % 4], box(0.6, 0.03, 0.6, x + 0.6, 0.88, z + 0.1));
    for (const sz of [-1, 1]) kit.add(M.woodDark, cyl(0.22, 0.22, 0.5, x + sz * 0.7, 0.25, z + 1.05));
  }
  /* a loom near the right wall, rolled felt in the left corner */
  const lx = W / 2 - 1.6, lz = D / 2 - 3;
  kit.add(M.woodDark, box(0.12, 2.2, 0.12, lx, 1.1, lz - 1));
  kit.add(M.woodDark, box(0.12, 2.2, 0.12, lx, 1.1, lz + 1));
  kit.add(M.woodDark, box(0.14, 0.14, 2.2, lx, 2.15, lz));
  kit.add(M.woodDark, box(0.14, 0.14, 2.2, lx, 0.3, lz));
  hang(kit, M.carpetRed, null, 1.8, 1.6, lx - 0.05, 1.2, lz, -Math.PI / 2);
  for (let i = 0; i < 4; i++) kit.add(felts[i], cyl(0.28, 0.28, 1.8, -W / 2 + 0.6 + (i % 2) * 0.6, 0.28 + Math.floor(i / 2) * 0.5, D / 2 - 2.5, 14, 0, Math.PI / 2));
}

function gallery(kit, M, W, D) {
  const wl = walls(kit, M.wall, W, D);
  let n = 0;
  const frame = (w, h, x, y, z, ry) => hang(kit, M.photos[n++ % M.photos.length], M.frame, w, h, x, y, z, ry, 0.1);
  /* photos along the back and side walls, a spotlight over each */
  const per = Math.max(2, Math.floor((W - 2) / 3.2));
  for (let i = 0; i < per; i++) {
    const x = (i - (per - 1) / 2) * 3.2;
    frame(2.2, 1.6, x, 1.9, wl.back.z + 0.02, 0);
    kit.add(M.metal, cyl(0.08, 0.12, 0.3, x, WALL_H - 0.35, wl.back.z + 0.6, 10, Math.PI / 3));
  }
  const side = Math.max(2, Math.floor((D - 4) / 3.2));
  for (const s of ['left', 'right']) for (let i = 0; i < side; i++) frame(2.2, 1.6, wl[s].x, 1.9, (i - (side - 1) / 2) * 3.2, wl[s].ry);
  /* free-standing partitions in the middle, photos on both faces */
  const parts = Math.max(1, Math.min(3, Math.floor((W - 6) / 6)));
  for (let i = 0; i < parts; i++) {
    const x = (i - (parts - 1) / 2) * 6, z = -D * 0.08;
    kit.add(M.cream, box(3.6, 2.6, 0.18, x, 1.3, z));
    frame(1.6, 1.2, x - 0.85, 1.5, z + 0.1, 0);
    frame(1.6, 1.2, x + 0.85, 1.5, z - 0.1, Math.PI);
  }
  /* benches and a rope line */
  for (const k of [-1, 1]) {
    kit.add(M.bench, box(2.4, 0.12, 0.6, k * W * 0.2, 0.48, D * 0.22));
    for (const lx of [-1, 1]) kit.add(M.metal, box(0.08, 0.45, 0.5, k * W * 0.2 + lx * 1.05, 0.22, D * 0.22));
  }
  for (let i = 0; i < 6; i++) kit.add(M.gold, cyl(0.05, 0.08, 0.95, -W / 2 + 1.6 + i * ((W - 3.2) / 5), 0.48, wl.back.z + 1.4));
  kit.add(M.felt, cyl(0.025, 0.025, W - 3.2, 0, 0.88, wl.back.z + 1.4, 6, 0, Math.PI / 2));
}

const BUILD = { dombra: dombraHall, ornament: ornamentWorkshop, gallery };

/** materials for one scene (disposed with it; canvas textures stay cached) */
function materials() {
  const M = {
    wood: mat(C.wood), woodDark: mat(C.woodDark), felt: mat(C.felt), cream: mat(C.cream), wall: mat(C.wall, { roughness: 0.95 }),
    gold: mat(C.gold, { metalness: 0.4, roughness: 0.45 }), blue: mat(C.blue), seat: mat(C.seat), metal: mat(C.metal, { metalness: 0.6, roughness: 0.4 }),
    frame: mat(C.frame), bench: mat(C.bench),
  };
  M.carpetRed = texMat(carpetTex('red', '#9e2a25', '#e9c46a', '#5b1a17'), C.felt);
  M.carpetBlue = texMat(carpetTex('blue', '#244d73', '#f1e3c2', '#16324d'), C.blue);
  M.photos = [0, 1, 2, 3, 4, 5].map((i) => texMat(photoTex(i), C.cream));
  return M;
}

/**
 * Furniture for one themed hall.
 * @param {'dombra'|'ornament'|'gallery'} kind
 * @param {{x:number,z:number}[]} P room corners in world metres; P[0]→P[1] is the door side
 * @returns {THREE.Group} in the level group's frame (y = 0 is the floor)
 */
export function buildDecor(kind, P) {
  const g = new THREE.Group();
  const fn = BUILD[kind];
  if (!fn || !P || P.length !== 4) return g;
  const cx = P.reduce((s, p) => s + p.x, 0) / 4, cz = P.reduce((s, p) => s + p.z, 0) / 4;
  const mx = (P[0].x + P[1].x) / 2, mz = (P[0].z + P[1].z) / 2;
  const W = Math.hypot(P[1].x - P[0].x, P[1].z - P[0].z), D = Math.hypot(P[2].x - P[1].x, P[2].z - P[1].z);
  const kit = new Kit();
  fn(kit, materials(), W, D);
  kit.build(g);
  g.position.set(cx, 0.02, cz);
  g.rotation.y = Math.atan2(mx - cx, mz - cz);
  g.userData.decor = kind;
  return g;
}
