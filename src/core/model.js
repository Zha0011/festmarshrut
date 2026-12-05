/* Event data model (schema v2), normalisation of v1/v2/imported data,
   the event store and pre-publication validation.

   Schema v2 keeps the v1 graph (nodes/edges in plan units 0..1000 × 0..620,
   widthM = real width in metres) and adds:
     floors[]    {level, name}
     buildings[] {id, name, x, y, w, h, rot, levels:[min,max], kind, color, desc, hours}
     zones[]     {id, k: plaza|water|sand|lawn|parking, x, y, w, h, rot, round}
     props[]     {id, k: tree|pine|bush|bench|lamp|fountain|sculpture|flag, x, y, rot, s}
     node.floor  level of the node (0 = street level), node.b = building id
     node.type   place category for the 3D model (stage, food, wc, …)
     node.hours / node.acts[] / node.access  — visitor-facing details
     edge.kind   path|road|corridor|stairs|elevator|ramp
   Vertical movement is part of the same graph: stairs/elevator/ramp edges join
   nodes on different floors, so Dijkstra handles floors with no special cases. */

import { LEGACY } from '../data/legacy.js';
import { DEMO } from '../data/demo.js';
import { EXPO_EVENTS } from '../data/expo.js';
import { LS, K, auth } from './storage.js';
import { okUrl, plural, clock } from './util.js';

export const FLOOR_H = 4.2; // metres between levels
export const PLAN_W = 1000, PLAN_H = 620;

export const CATS = { music: 'Музыка', it: 'IT и технологии', culture: 'Культура', food: 'Еда', science: 'Наука', books: 'Книги', art: 'Искусство', sport: 'Спорт', other: 'Другое' };
export const MODES = {
  fast: ['Быстрый', 'самый короткий путь'],
  comfort: ['Комфортный', 'минимум уклонов и лестниц'],
  nostairs: ['Без лестниц', 'только пандусы и лифты'],
  rest: ['С местами отдыха', 'через скамейки, с передышками'],
  cargo: ['С грузом', 'ровное покрытие, меньше бордюров'],
  evening: ['Вечером', 'освещённые дорожки'],
  pram: ['С коляской или тростью', 'широкие проходы и съезды'],
  safe: ['Самый безопасный', 'людные аллеи, переходы со светофором'],
};
export const SURF = { smooth: 'Ровный асфальт или плитка', tile: 'Брусчатка', gravel: 'Гравий, грунт', grass: 'Трава' };
export const MOB = { free: 'Без ограничений', slow: 'Медленно (трость, травма, одышка)', chair: 'На инвалидной коляске', pram: 'С детской коляской' };
export const EDGE_KINDS = { path: 'Дорожка', road: 'Широкая аллея', corridor: 'Коридор', stairs: 'Лестница', elevator: 'Лифт', ramp: 'Пандус' };
export const VERTICAL = new Set(['stairs', 'elevator', 'ramp']);
export const TYPES = {
  stage: { label: 'Сцена', icon: 'mic', color: '#E0582F' },
  expo: { label: 'Выставка', icon: 'chip', color: '#3D7BD9' },
  food: { label: 'Еда', icon: 'cup', color: '#D99A1E' },
  rest: { label: 'Отдых', icon: 'bench', color: '#3C9A6B' },
  wc: { label: 'Туалет', icon: 'wc', color: '#6B7A8F' },
  medical: { label: 'Медпункт', icon: 'cross', color: '#D83A4B' },
  info: { label: 'Инфо', icon: 'info', color: '#2E8FA8' },
  kids: { label: 'Детям', icon: 'kid', color: '#C062C9' },
  shop: { label: 'Ярмарка', icon: 'orn', color: '#B0703A' },
  dome: { label: 'Купол', icon: 'star', color: '#5B5BD6' },
  photo: { label: 'Фотозона', icon: 'camera', color: '#D5487F' },
  sculpture: { label: 'Арт-объект', icon: 'spark', color: '#8A63D2' },
  other: { label: 'Площадка', icon: 'pin', color: '#7D6E62' },
};
export const BUILDING_KINDS = { hall: 'Павильон со стеклом', block: 'Здание', tent: 'Шатёр', pavilion: 'Навес', sphere: 'Сфера' };
export const ZONE_KINDS = { plaza: 'Площадь', lawn: 'Газон', water: 'Водоём', sand: 'Песок', parking: 'Парковка' };
export const DECOR = new Set(['dombra', 'ornament', 'gallery']);
export const PROP_KINDS = { tree: 'Дерево', pine: 'Ель', bush: 'Куст', bench: 'Скамейка', lamp: 'Фонарь', fountain: 'Фонтан', sculpture: 'Скульптура', flag: 'Флаг' };

/* v1 events have no node.type — infer it from the name like v1 inferred icons */
const TYPE_RX = [
  [/туалет|wc\b/i, 'wc'], [/медпункт|медиц|аптеч/i, 'medical'], [/инфо|справоч/i, 'info'],
  [/сцен|концерт|выступ|домбр|музык|джаз|лекц|лектор|minds|встреч/i, 'stage'],
  [/кино|видео|фильм/i, 'expo'], [/фото|ёлк|елк/i, 'photo'], [/планет|звёзд|купол|астроно/i, 'dome'],
  [/дет/i, 'kids'], [/еда|кафе|фуд|кухн|выпеч|грил|напит|кофе/i, 'food'],
  [/отдых|скамей|терраса/i, 'rest'], [/ремёс|ремес|ярмар|мастер|орнамент|сувенир|автограф|новин/i, 'shop'],
  [/арт|скульпт|инсталл/i, 'sculpture'], [/ctf|cup|designathon|хакат|робот|дрон|it\b|хими|опыт|лаборат|галере|зал|выстав/i, 'expo'],
];
export const inferType = (n) => {
  const s = (n.n || '') + ' ' + (n.t || '');
  for (const [r, t] of TYPE_RX) if (r.test(s)) return t;
  return 'other';
};
export const typeOf = (n) => (TYPES[n.type] ? n.type : inferType(n));
export const floorName = (ev, level) => {
  const f = (ev.floors || []).find((x) => x.level === level);
  return f ? f.name : defaultFloorName(level);
};
export const defaultFloorName = (l) => (l === 0 ? 'Уровень улицы' : l < 0 ? 'Подземный ' + l : 'Этаж ' + l);
export const floorShort = (l) => (l > 0 ? '+' + l : String(l));
/** short badge: the number from a name like «3 этаж», else +1 / 0 / -1 */
export const floorBadge = (ev, l) => { const m = /^(-?\d+)\s*(этаж|эт\.?|floor)/i.exec(floorName(ev, l)); return m ? m[1] : floorShort(l); };

/** derived edge kind: explicit kind wins, then stairs flag, then floor difference */
export function kindOf(e, A, B) {
  if (e.kind && EDGE_KINDS[e.kind]) return e.st && !VERTICAL.has(e.kind) ? 'stairs' : e.kind;
  if (e.st) return 'stairs';
  if (A && B && (A.floor || 0) !== (B.floor || 0)) return 'elevator';
  if (A && B && A.b && B.b) return 'corridor';
  return 'path';
}

/* ---------- normalisation ---------- */
const str = (v, n) => String(v ?? '').slice(0, n);
const num = (v, d) => (Number.isFinite(+v) ? +v : d);
const int = (v, a, b, d) => Math.max(a, Math.min(b, Math.round(num(v, d))));
const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(v || '') ? v : d);

const ACC = { real: 'Реальные данные', approx: 'Приблизительно', demo: 'Демонстрация' };
export { ACC };
const polyOf = (v) => (Array.isArray(v) && v.length >= 3 ? v.slice(0, 400).filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])).map((p) => [+p[0], +p[1]]) : null);

/** @param opts.max  raise the node/edge caps (built-in district base only) */
export function clean(raw, id, opts = {}) {
  if (!raw || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) return null;
  const MAXN = opts.max ? 20000 : 800, MAXE = opts.max ? 40000 : 1600;
  const buildings = (Array.isArray(raw.buildings) ? raw.buildings : []).filter((b) => b && typeof b.id === 'string').slice(0, 200).map((b) => {
    const lv = Array.isArray(b.levels) ? b.levels : [0, 0];
    const lo = int(lv[0], -5, 20, 0), hi = int(lv[1], -5, 20, 0);
    const o = {
      id: str(b.id, 40), name: str(b.name || 'Здание', 80), x: num(b.x, 500), y: num(b.y, 310),
      w: Math.max(6, Math.min(1000, num(b.w, 80))), h: Math.max(6, Math.min(620, num(b.h, 60))), rot: num(b.rot, 0) % 360,
      levels: [Math.min(lo, hi), Math.max(lo, hi)], kind: BUILDING_KINDS[b.kind] ? b.kind : 'block', color: hex(b.color, '#e3ddd3'),
      desc: str(b.desc, 300), hours: str(b.hours, 40),
    };
    const poly = polyOf(b.poly);
    if (poly) {
      o.poly = poly;
      const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
      o.x = (Math.min(...xs) + Math.max(...xs)) / 2; o.y = (Math.min(...ys) + Math.max(...ys)) / 2;
      o.w = Math.max(2, Math.max(...xs) - Math.min(...xs)); o.h = Math.max(2, Math.max(...ys) - Math.min(...ys)); o.rot = 0;
    }
    if (Array.isArray(b.levelY) && b.levelY.length === o.levels[1] - o.levels[0] + 1 && b.levelY.every((v) => Number.isFinite(+v))) o.levelY = b.levelY.map(Number);
    if (b.sphere && Number.isFinite(+b.sphere.R)) o.sphere = { cx: num(b.sphere.cx, o.x), cy: num(b.sphere.cy, o.y), R: +b.sphere.R, h: num(b.sphere.h, b.sphere.R) };
    if (ACC[b.acc]) o.acc = b.acc;
    ['osm', 'addr', 'web', 'short'].forEach((k) => { if (b[k]) o[k] = str(b[k], k === 'web' ? 200 : 120); });
    if (b.info) o.info = str(b.info, 700);
    if (Array.isArray(b.orgs)) o.orgs = b.orgs.filter((x) => typeof x === 'string').slice(0, 12).map((x) => x.slice(0, 80));
    if (b.height) o.height = num(b.height, 0);
    return o;
  });
  const bids = new Set(buildings.map((b) => b.id));
  const nodes = raw.nodes.filter((n) => n && typeof n.id === 'string').slice(0, MAXN).map((n) => {
    const o = {
      id: n.id.slice(0, 40), k: ['gate', 'cross', 'place'].includes(n.k) ? n.k : 'cross',
      x: Math.max(0, Math.min(PLAN_W, num(n.x, 0))), y: Math.max(0, Math.min(PLAN_H, num(n.y, 0))),
      n: str(n.n, 80), s: str(n.s, 14), t: str(n.t, 160), v: int(n.v, 5, 600, 20),
      fx: n.fx != null && n.fx !== '' && Number.isFinite(+n.fx) ? Math.round(+n.fx) : null,
      z: Math.max(-500, Math.min(9000, Math.round(num(n.z, 0) * 10) / 10)),
      floor: int(n.floor, -5, 20, 0),
    };
    if (typeof n.b === 'string' && bids.has(n.b)) o.b = n.b;
    if (o.k === 'place') o.type = TYPES[n.type] ? n.type : inferType(o);
    else if (['stairs', 'elevator', 'ramp'].includes(n.type)) o.type = n.type;
    if (n.hours) o.hours = str(n.hours, 40);
    if (Array.isArray(n.acts)) o.acts = n.acts.filter((a) => typeof a === 'string' && a.trim()).slice(0, 8).map((a) => a.slice(0, 60));
    if (n.access) o.access = str(n.access, 200);
    if (n.demo) o.demo = 1;
    /* themed hall interior (src/three/decor.js) */
    if (o.k === 'place' && DECOR.has(n.decor)) o.decor = n.decor;
    /* room footprint (plan units, 4 corners) for drawn interiors */
    if (Array.isArray(n.fp) && n.fp.length === 4 && n.fp.every((p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) o.fp = n.fp.map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
    return o;
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges = raw.edges.filter((e) => e && ids.has(e.a) && ids.has(e.b) && e.a !== e.b).slice(0, MAXE).map((e) => {
    const o = {
      a: e.a, b: e.b, st: e.st ? 1 : 0, name: str(e.name, 60), len: +e.len > 0 ? Math.round(+e.len) : null,
      surf: SURF[e.surf] ? e.surf : 'smooth', lit: e.lit === 0 || e.lit === false ? 0 : 1,
      bench: e.bench ? 1 : 0, curb: e.curb ? 1 : 0, narrow: e.narrow ? 1 : 0, quiet: e.quiet ? 1 : 0, xnl: e.xnl ? 1 : 0,
    };
    if (EDGE_KINDS[e.kind]) o.kind = e.kind;
    if (o.kind === 'stairs') o.st = 1;
    if (o.st && o.kind && o.kind !== 'stairs') o.kind = 'stairs';
    return o;
  });
  const levels = new Set([0]);
  nodes.forEach((n) => levels.add(n.floor));
  buildings.forEach((b) => { for (let l = b.levels[0]; l <= b.levels[1]; l++) levels.add(l); });
  const named = Array.isArray(raw.floors) ? raw.floors : [];
  const floors = [...levels].sort((a, b) => a - b).map((level) => {
    const f = named.find((x) => x && +x.level === level);
    return { level, name: str(f && f.name ? f.name : defaultFloorName(level), 40) };
  });
  const zones = (Array.isArray(raw.zones) ? raw.zones : []).filter((z) => z && ZONE_KINDS[z.k]).slice(0, opts.max ? 2000 : 200).map((z, i) => ({
    id: str(z.id || 'z' + i, 40), k: z.k, x: num(z.x, 500), y: num(z.y, 310), w: Math.max(4, num(z.w, 60)), h: Math.max(4, num(z.h, 40)), rot: num(z.rot, 0), round: z.round ? 1 : 0,
  }));
  const props = (Array.isArray(raw.props) ? raw.props : []).filter((p) => p && PROP_KINDS[p.k]).slice(0, 1500).map((p, i) => ({
    id: str(p.id || 'p' + i, 40), k: p.k, x: num(p.x, 500), y: num(p.y, 310), rot: num(p.rot, 0), s: Math.max(0.3, Math.min(4, num(p.s, 1))),
  }));
  return {
    id, schema: 2, owner: String(raw.owner || ''), published: !!raw.published, featured: !!raw.featured, popularity: Math.max(0, num(raw.popularity, 0)),
    category: CATS[raw.category] ? raw.category : 'other', name: str(raw.name || 'Без названия', 80), place: str(raw.place, 80), city: str(raw.city, 40),
    date: str(raw.date, 10), start: Number.isFinite(+raw.start) ? +raw.start : 600, endT: raw.endT != null && Number.isFinite(+raw.endT) ? +raw.endT : null,
    org: str(raw.org, 60), link: okUrl(raw.link) ? str(raw.link, 200) : '', desc: str(raw.desc, 400), notice: str(raw.notice, 300),
    widthM: Math.max(50, num(raw.widthM, 700)), closed: Array.isArray(raw.closed) ? raw.closed.filter(Number.isInteger) : [],
    offPlaces: Array.isArray(raw.offPlaces) ? raw.offPlaces.filter((p) => ids.has(p)) : [],
    floors, buildings, zones, props, nodes, edges,
    limit: +raw.limit >= 5 && +raw.limit <= 1440 ? Math.round(+raw.limit) : null, created: +raw.created || 0, updated: +raw.updated || 0,
  };
}

/* compact storage: only non-default fields */
export function edgeOut(e) {
  const o = { a: e.a, b: e.b, st: e.st ? 1 : 0, name: e.name || '' };
  if (e.len) o.len = e.len;
  if (e.kind && e.kind !== 'path') o.kind = e.kind;
  if (e.surf && e.surf !== 'smooth') o.surf = e.surf;
  if (e.lit === 0) o.lit = 0;
  ['bench', 'curb', 'narrow', 'quiet', 'xnl'].forEach((k) => { if (e[k]) o[k] = 1; });
  return o;
}
export function nodeOut(n) {
  const o = { ...n };
  if (o.fx == null) delete o.fx;
  if (!o.z) delete o.z;
  if (!o.floor) delete o.floor;
  if (!o.acts || !o.acts.length) delete o.acts;
  ['hours', 'access', 's', 't'].forEach((k) => { if (!o[k]) delete o[k]; });
  if (o.k !== 'place') { delete o.v; if (!o.n) delete o.n; }
  return o;
}
export function rawCopy(ev) {
  const { id, ...r } = JSON.parse(JSON.stringify(ev));
  r.nodes = r.nodes.map(nodeOut);
  r.edges = r.edges.map(edgeOut);
  if (r.limit == null) delete r.limit;
  delete r.isNew;
  return r;
}
export function exportJSON(ev) {
  const { owner, published, featured, popularity, ...r } = rawCopy(ev);
  return JSON.stringify({ format: 'festroute-event', version: 2, event: r }, null, 1);
}

/* ---------- store ---------- */
/* the EXPO district events replace the v1 IT Fest schematic (same id, so links keep working) */
const EXPO_IDS = new Set(EXPO_EVENTS.map((e) => e.id));
export const BUILTIN = [...EXPO_EVENTS, DEMO, ...LEGACY.filter((e) => !EXPO_IDS.has(e.id))];
const listeners = new Set();
export const store = {
  events: [],
  load() {
    const loc = LS.get(K.events, {});
    const list = BUILTIN.map((b) => clean({ ...b, owner: 'builtin', published: true }, b.id));
    for (const k in loc) {
      const ev = clean(loc[k], k);
      if (ev) list.push(ev);
    }
    this.events = list;
  },
  get(id) {
    return this.events.find((e) => e.id === id) || null;
  },
  write(fn) {
    const loc = LS.get(K.events, {});
    fn(loc);
    if (!LS.set(K.events, loc)) throw { code: 'quota' };
    this.load();
    this.emit();
  },
  on(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  emit() {
    listeners.forEach((f) => f());
  },
};
export const canEdit = (ev) => {
  const u = auth.me();
  return !!(ev && u && u.type === 'organizer' && ev.owner === u.id);
};
export const visible = (ev) => ev && (ev.published || canEdit(ev));
export const timeRange = (ev) => (ev.endT != null ? clock(ev.start) + '–' + clock(ev.endT) : 'с ' + clock(ev.start));
export const placesOf = (ev) => ev.nodes.filter((n) => n.k === 'place');

/* ---------- geometry helpers shared by 2D, 3D and the graph ---------- */
export const absZ = (n) => (n.z || 0) + (n.floor || 0) * FLOOR_H;
/** point inside a polygon ([[x,y]…]) */
export function inPoly(poly, x, y) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi) c = !c;
  }
  return c;
}
function distSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-12;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
/** point inside a building footprint (rotated rectangle, ellipse or polygon) in plan units; pad grows it */
export function inRect(r, x, y, pad = 0) {
  if (r.poly) {
    if (inPoly(r.poly, x, y)) return true;
    if (pad <= 0) return false;
    for (let i = 0; i < r.poly.length; i++) if (distSeg(x, y, r.poly[i], r.poly[(i + 1) % r.poly.length]) <= pad) return true;
    return false;
  }
  const a = (-(r.rot || 0) * Math.PI) / 180, dx = x - r.x, dy = y - r.y;
  const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
  if (r.kind === 'sphere') return (lx / (r.w / 2 + pad)) ** 2 + (ly / (r.h / 2 + pad)) ** 2 <= 1;
  return Math.abs(lx) <= r.w / 2 + pad && Math.abs(ly) <= r.h / 2 + pad;
}
/** outline polygon in plan units: the polygon, 4 corners, or a 24-gon for round (sphere) buildings */
export function rectCorners(r) {
  if (r.poly) return r.poly;
  const a = ((r.rot || 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a), hw = r.w / 2, hh = r.h / 2;
  const local = r.kind === 'sphere'
    ? Array.from({ length: 24 }, (_, i) => [Math.cos((i / 24) * Math.PI * 2) * hw, Math.sin((i / 24) * Math.PI * 2) * hh])
    : [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  return local.map(([x, y]) => [r.x + x * c - y * s, r.y + x * s + y * c]);
}
/** height (m) of a level's walking surface above the building base */
export const levelHeight = (b, level) => (b && b.levelY ? b.levelY[Math.max(0, Math.min(b.levelY.length - 1, level - b.levels[0]))] : level * FLOOR_H);
/** clear height of a level (to the next slab), for walls */
export const levelSpan = (b, level) => (b && b.levelY && level < b.levels[1] ? levelHeight(b, level + 1) - levelHeight(b, level) : FLOOR_H);
/** outline of one level: for a sphere, upper levels follow the horizontal section of the shell */
export function outlineAt(b, level, sc) {
  if (!b.sphere || level === b.levels[0] || !sc) return rectCorners(b);
  const S = b.sphere, y = levelHeight(b, level) + 1.2;
  const r = Math.sqrt(Math.max(0, S.R * S.R - (y - S.h) ** 2)) - 1.5;
  const rp = Math.max(6, r) / sc;
  return Array.from({ length: 32 }, (_, i) => [S.cx + Math.cos((i / 32) * Math.PI * 2) * rp, S.cy + Math.sin((i / 32) * Math.PI * 2) * rp]);
}
export const buildingAt = (ev, x, y, level = 0) => ev.buildings.find((b) => level >= b.levels[0] && level <= b.levels[1] && inRect(b, x, y));

/* ---------- validation before publication ---------- */
export function evCheck(ev) {
  const out = [];
  let ok = true;
  const add = (c, t) => {
    out.push([c, t]);
    if (c === 'bad') ok = false;
  };
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  if (!String(ev.name || '').trim()) add('bad', 'Укажите название мероприятия');
  if (ev.link && !okUrl(ev.link)) add('bad', 'Ссылка должна начинаться с https://');
  const gates = ev.nodes.filter((n) => n.k === 'gate'), pl = ev.nodes.filter((n) => n.k === 'place');
  if (!gates.length) add('bad', 'Поставьте хотя бы один вход');
  else add('ok', gates.length === 1 ? 'Вход отмечен' : 'Входов: ' + gates.length);
  if (!pl.length) add('bad', 'Добавьте хотя бы одну площадку');
  else add('ok', pl.length + ' ' + plural(pl.length, 'площадка', 'площадки', 'площадок'));
  const named = (arr) => arr.map((n) => n.n || 'без названия').slice(0, 5).join(', ') + (arr.length > 5 ? ' и ещё ' + (arr.length - 5) : '');

  /* floors: the edge between two floors must be a vertical connection */
  const badLinks = ev.edges.filter((e) => N[e.a] && N[e.b] && (N[e.a].floor || 0) !== (N[e.b].floor || 0) && !VERTICAL.has(kindOf(e, N[e.a], N[e.b])));
  if (badLinks.length) add('bad', 'Разные этажи можно соединять только лестницей, лифтом или пандусом: ' + badLinks.map((e) => e.name || 'без названия').slice(0, 4).join(', '));

  if (gates.length && pl.length) {
    const reach = (sf) => {
      const seen = new Set(gates.map((g) => g.id)), q = gates.map((g) => g.id);
      while (q.length) {
        const u = q.shift();
        ev.edges.forEach((e) => {
          if (sf && (e.st || kindOf(e, N[e.a], N[e.b]) === 'stairs')) return;
          const v = e.a === u ? e.b : e.b === u ? e.a : null;
          if (v && N[v] && !seen.has(v)) {
            seen.add(v);
            q.push(v);
          }
        });
      }
      return seen;
    };
    const all = reach(false), nf = reach(true);
    const cut = pl.filter((n) => !all.has(n.id)), onlySt = pl.filter((n) => all.has(n.id) && !nf.has(n.id));
    if (cut.length) add('bad', 'Не соединены дорожками со входом: ' + named(cut));
    else add('ok', 'Все площадки достижимы от входа');
    const orphan = ev.nodes.filter((n) => n.k !== 'place' && !all.has(n.id));
    if (orphan.length) add('inf', 'Несвязанные точки (' + orphan.length + '): соедините их дорожками или удалите');
    if (onlySt.length) add('inf', 'Только по ступеням: ' + named(onlySt) + '. Гости на колясках не смогут туда попасть.');
    else if (pl.length && !cut.length) add('ok', 'Все площадки доступны без ступеней');
  }

  const levels = [...new Set(ev.nodes.map((n) => n.floor || 0))].sort((a, b) => a - b);
  if (levels.length > 1) {
    levels.forEach((l) => {
      if (l === 0) return;
      const onL = new Set(ev.nodes.filter((n) => (n.floor || 0) === l).map((n) => n.id));
      const links = ev.edges.filter((e) => onL.has(e.a) !== onL.has(e.b));
      const fname = floorName(ev, l);
      if (!links.length) add('bad', `Этаж «${fname}» не соединён с другими этажами`);
      else if (!links.some((e) => ['elevator', 'ramp'].includes(kindOf(e, N[e.a], N[e.b])))) add('inf', `На этаж «${fname}» ведут только лестницы: добавьте лифт или пандус`);
    });
    add('ok', 'Этажей с точками: ' + levels.length);
  }
  ev.edges.forEach((e) => {
    const A = N[e.a], B = N[e.b];
    if (!A || !B || kindOf(e, A, B) !== 'ramp') return;
    const L = e.len || Math.hypot(A.x - B.x, A.y - B.y) * (ev.widthM / 1000);
    const sl = (Math.abs(absZ(A) - absZ(B)) / Math.max(1, L)) * 100;
    if (sl > 8) add('inf', `Пандус «${e.name || 'без названия'}» круче 8% (${sl.toFixed(1)}%): увеличьте длину`);
  });
  const outside = pl.filter((n) => n.b && !ev.buildings.some((b) => b.id === n.b && inRect(b, n.x, n.y, 4)));
  if (outside.length) add('inf', 'Площадки за стенами своего здания: ' + named(outside));
  if (ev.endT != null && ev.endT <= ev.start) add('inf', 'Время закрытия раньше открытия');
  if (pl.length > 8) add('inf', 'Посетитель сможет выбрать до 8 площадок за раз.');
  return { out, ok };
}
