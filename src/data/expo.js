/* The EXPO technology district of Astana: Astana IT University (block C1),
   the EXPO International Exhibition Centre (МВЦ), the Nur Alem sphere,
   the Congress Centre, Astana Hub and the business-centre blocks.

   IMPORTANT: this is a schematic navigation model, not a survey. Building
   order around the sphere, sizes and room positions are approximate.
   Facts used: AITU address «пр. Мангилик Ел 55/11, блок C1, EXPO»; room
   numbering «C1.<блок>.<этаж><номер>» (e.g. HR in C1.2.363); IT FEST 2026
   venues and rooms from itfest.kz (schedule + map) — see each event's text.

   Plan: 0..1000 × 0..620, north is up; widthM 1100 → 1 unit ≈ 1.1 m.
   The whole district is generated once; each event adds its own places. */
import { todayStr } from '../core/util.js';

const FLOORS = [
  { level: 0, name: '1 этаж' },
  { level: 1, name: '2 этаж' },
  { level: 2, name: '3 этаж' },
  { level: 3, name: '4 этаж' },
];

function district() {
  const nodes = [], edges = [], buildings = [], zones = [], props = [];
  const ids = new Set();
  const X = (id, x, y, extra = {}) => {
    if (ids.has(id)) throw new Error('duplicate node ' + id);
    ids.add(id);
    nodes.push({ id, k: 'cross', x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...extra });
    return id;
  };
  const G = (id, x, y, n, extra = {}) => { X(id, x, y, { k: 'gate', n, ...extra }); return id; };
  const E = (a, b, name = '', extra = {}) => { edges.push({ a, b, name, st: extra.kind === 'stairs' ? 1 : 0, ...extra }); };
  const chain = (list, name, extra) => list.slice(1).forEach((id, i) => E(list[i], id, name, extra));
  const B = (b) => { buildings.push({ rot: 0, desc: '', hours: '', ...b }); return b; };

  /* stair + lift core: stairs zig-zag by level so each flight has a horizontal run */
  const core = (bid, pre, x, y, lo, hi, hubs, o = {}) => {
    const st = [], el = [];
    for (let l = lo; l <= hi; l++) {
      if (o.stairs !== false) st.push(X(`${pre}S${l}`, x + ((l - lo) % 2) * 9, y, { b: bid, floor: l, type: 'stairs' }));
      if (o.lift !== false) el.push(X(`${pre}L${l}`, x + (o.liftDx ?? 0), y + (o.liftDy ?? 14), { b: bid, floor: l, type: 'elevator' }));
    }
    for (let i = 1; i < st.length; i++) E(st[i - 1], st[i], `Лестница: ${lo + i} → ${lo + i + 1} этаж`, { kind: 'stairs' });
    for (let i = 1; i < el.length; i++) E(el[i - 1], el[i], 'Лифт', { kind: 'elevator' });
    for (let l = lo; l <= hi; l++) {
      const hub = hubs(l);
      if (o.stairs !== false) E(`${pre}S${l}`, hub, 'К лестнице', { kind: 'corridor' });
      if (o.lift !== false) E(`${pre}L${l}`, hub, 'К лифту', { kind: 'corridor' });
    }
  };

  /* ---------- outdoor frame ---------- */
  const CX = 500, CY = 300, RING = 118;
  zones.push({ id: 'z-plaza', k: 'plaza', x: CX, y: CY, w: 300, h: 300, round: 1 });
  zones.push({ id: 'z-fount', k: 'water', x: CX, y: CY + 92, w: 64, h: 22, round: 1 });
  zones.push({ id: 'z-lawn-n', k: 'lawn', x: CX, y: 40, w: 300, h: 50 });
  zones.push({ id: 'z-lawn-w', k: 'lawn', x: 200, y: 520, w: 120, h: 110 });
  zones.push({ id: 'z-lawn-hub', k: 'lawn', x: 650, y: 560, w: 160, h: 60 });
  zones.push({ id: 'z-park-mvc', k: 'parking', x: 875, y: 560, w: 170, h: 74 });
  zones.push({ id: 'z-park-cc', k: 'parking', x: 160, y: 300, w: 100, h: 70 });
  zones.push({ id: 'z-plaza-mvc', k: 'plaza', x: 742, y: 300, w: 48, h: 150 });

  /* ring alley around the sphere: 16 points */
  const ring = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 - Math.PI / 2; // R0 = north, clockwise
    ring.push(X('R' + i, CX + Math.cos(a) * RING, CY + Math.sin(a) * RING));
  }
  ring.forEach((id, i) => E(id, ring[(i + 1) % 16], 'Кольцевая аллея EXPO', { kind: 'road', bench: i % 2 ? 1 : 0 }));

  /* Мангилик Ел avenue on the west, entrances, bus stop */
  const av = [X('AV0', 42, 30), X('AV1', 42, 160), X('AV2', 42, 300), X('AV3', 42, 470), X('AV4', 42, 600)];
  chain(av, 'Тротуар пр. Мангилик Ел', { kind: 'road' });
  G('G_BUS', 26, 470, 'Остановка «EXPO»', { t: 'Автобусы по пр. Мангилик Ел', s: 'Остановка' });
  G('G_WEST', 26, 300, 'Вход с пр. Мангилик Ел', { s: 'Мангилик Ел' });
  G('G_PARK', 875, 515, 'Парковка МВЦ', { t: 'Парковка у выставочного центра', s: 'Парковка' });
  G('G_NORTH', 500, 12, 'Северный вход', { s: 'Север' });
  E('G_BUS', 'AV3', 'Остановка');
  E('G_WEST', 'AV2', 'Вход с проспекта');
  X('W1', 120, 300); X('W2', 255, 300); X('W3', 255, 470); X('W4', 120, 470);
  E('AV2', 'W1', 'Аллея от проспекта', { kind: 'road' }); E('W1', 'W2', 'Аллея к Конгресс-центру', { kind: 'road' });
  E('AV3', 'W4', 'Аллея от остановки', { kind: 'road' }); E('W4', 'W3', 'Аллея к AITU', { kind: 'road' });
  E('W2', 'W3', 'Западная дорожка', { surf: 'tile' });
  E('W2', 'R12', 'Аллея к сфере', { kind: 'road' });
  X('N1', 500, 60); E('G_NORTH', 'N1', 'Северная аллея', { kind: 'road' }); E('N1', 'R0', 'Северная аллея', { kind: 'road' });
  X('N2', 360, 60); X('N3', 640, 60); E('N1', 'N2', 'Бульвар', { lit: 1 }); E('N1', 'N3', 'Бульвар', { lit: 1 });
  E('AV1', 'N2', 'Северо-западная аллея', { surf: 'tile' });

  /* ---------- Nur Alem sphere ---------- */
  B({ id: 'nuralem', name: 'Нур Алем', kind: 'sphere', x: CX, y: CY, w: 72, h: 72, levels: [0, 3], color: '#bcd3e6', desc: 'Сфера «Нур Алем» — музей энергии будущего. Внутри экспозиции на нескольких уровнях.', hours: '10:00–20:00' });
  const NA = (l) => `NA${l}`;
  for (let l = 0; l <= 3; l++) X(NA(l), CX, CY, { b: 'nuralem', floor: l, n: l === 0 ? 'Холл сферы' : '' });
  [['N', 0, -1, 'R0'], ['S', 0, 1, 'R8'], ['E', 1, 0, 'R4'], ['W', -1, 0, 'R12']].forEach(([s, dx, dy, r]) => {
    X('NAD' + s, CX + dx * 58, CY + dy * 58);
    E(r, 'NAD' + s, 'Аллея к сфере', { kind: 'road' });
    E('NAD' + s, NA(0), 'Вход в «Нур Алем»', { kind: 'path' });
  });
  core('nuralem', 'NAC', CX - 18, CY - 8, 0, 3, NA, { liftDx: 27, liftDy: 0 });

  /* ---------- Astana IT University, block C1 ---------- */
  const AITU = { CX: 360, CY: 486 };
  B({ id: 'c1a', name: 'AITU · Атриум', kind: 'hall', x: 360, y: 486, w: 60, h: 50, levels: [0, 3], color: '#e8eef5', desc: 'Главный вход Astana IT University (пр. Мангилик Ел 55/11, блок C1). Стеклянный атриум соединяет корпуса C1.1, C1.2 и C1.3.', hours: '08:00–21:00' });
  B({ id: 'c11', name: 'AITU · C1.1', kind: 'block', x: 298, y: 486, w: 60, h: 96, levels: [0, 3], color: '#2b4a8c', desc: 'Корпус C1.1: актовый зал (1 этаж), Open Space (3 этаж).' });
  B({ id: 'c13', name: 'AITU · C1.3', kind: 'block', x: 422, y: 486, w: 60, h: 96, levels: [0, 3], color: '#2b4a8c', desc: 'Корпус C1.3: спортзал (1 этаж), аудитории.' });
  B({ id: 'c12', name: 'AITU · C1.2', kind: 'block', x: 360, y: 439, w: 60, h: 40, levels: [0, 3], color: '#3a5da8', desc: 'Корпус C1.2: коворкинг-амфитеатр (1 этаж), аудитории, офисы (например, C1.2.363).' });
  for (let l = 0; l <= 3; l++) {
    X(`A${l}`, 360, 492, { b: 'c1a', floor: l, n: l === 0 ? 'Атриум AITU' : '' });
    X(`W${l}h`, 298, 486, { b: 'c11', floor: l }); X(`W${l}n`, 298, 456, { b: 'c11', floor: l }); X(`W${l}s`, 298, 516, { b: 'c11', floor: l });
    X(`E${l}h`, 422, 486, { b: 'c13', floor: l }); X(`E${l}n`, 422, 456, { b: 'c13', floor: l }); X(`E${l}s`, 422, 516, { b: 'c13', floor: l });
    X(`M${l}h`, 360, 440, { b: 'c12', floor: l }); X(`M${l}w`, 340, 440, { b: 'c12', floor: l }); X(`M${l}e`, 380, 440, { b: 'c12', floor: l });
    E(`A${l}`, `W${l}h`, 'Переход в C1.1', { kind: 'corridor' }); E(`A${l}`, `E${l}h`, 'Переход в C1.3', { kind: 'corridor' }); E(`A${l}`, `M${l}h`, 'Переход в C1.2', { kind: 'corridor' });
    chain([`W${l}n`, `W${l}h`, `W${l}s`], 'Коридор C1.1', { kind: 'corridor' });
    chain([`E${l}n`, `E${l}h`, `E${l}s`], 'Коридор C1.3', { kind: 'corridor' });
    chain([`M${l}w`, `M${l}h`, `M${l}e`], 'Коридор C1.2', { kind: 'corridor' });
  }
  core('c11', 'C11', 282, 456, 0, 3, (l) => `W${l}n`, { liftDy: 50 });
  core('c13', 'C13', 430, 456, 0, 3, (l) => `E${l}n`, { lift: false });
  core('c12', 'C12', 345, 452, 0, 3, (l) => `M${l}w`, { lift: false });
  core('c1a', 'CA', 378, 502, 0, 3, (l) => `A${l}`, { stairs: false, liftDy: 0 });
  /* entrances: main (atrium, step-free), side door of C1.3 */
  X('AITU_IN', 360, 540);
  E('AITU_IN', 'A0', 'Главный вход AITU', { kind: 'path' });
  E('W3', 'AITU_IN', 'Аллея к AITU', { kind: 'road' });
  X('AITU_E', 470, 516); E('AITU_E', 'E0s', 'Боковой вход C1.3', { kind: 'path' });
  E('AITU_IN', 'AITU_E', 'Дорожка вдоль AITU', { surf: 'tile' });
  E('AITU_E', 'R10', 'Аллея к кольцу', { kind: 'road' });
  E('W2', 'W0n', 'Вход в C1.1 с запада', { kind: 'path', narrow: 1 });

  /* ---------- EXPO International Exhibition Centre (МВЦ) ---------- */
  B({ id: 'mvc', name: 'МВЦ EXPO', kind: 'hall', x: 865, y: 300, w: 190, h: 210, levels: [0, 1], color: '#dfe6ee', desc: 'Международный выставочный центр EXPO: арена с главной сценой, выставочные залы, галерея второго уровня.', hours: '08:00–20:00' });
  const MV = [[790, 230], [865, 230], [940, 230], [790, 300], [865, 300], [940, 300], [790, 370], [865, 370], [940, 370]];
  for (let l = 0; l <= 1; l++) {
    MV.forEach(([x, y], i) => X(`MV${l}_${i}`, x, y, { b: 'mvc', floor: l, n: l === 0 && i === 3 ? 'Фойе МВЦ' : '' }));
    [[0, 1], [1, 2], [3, 4], [4, 5], [6, 7], [7, 8], [0, 3], [3, 6], [1, 4], [4, 7], [2, 5], [5, 8]].forEach(([a, b]) => E(`MV${l}_${a}`, `MV${l}_${b}`, l ? 'Галерея МВЦ' : 'Выставочный зал', { kind: 'corridor' }));
  }
  core('mvc', 'MVS', 800, 205, 0, 1, (l) => `MV${l}_0`, { liftDx: 0, liftDy: 190 });
  core('mvc', 'MVN', 925, 205, 0, 1, (l) => `MV${l}_2`, { lift: false });
  /* the west entrance faces the plaza; a ramp-free level entrance from the parking */
  X('MVC_W', 745, 300); E('R4', 'MVC_W', 'Площадь перед МВЦ', { kind: 'road' }); E('MVC_W', 'MV0_3', 'Главный вход МВЦ', { kind: 'path' });
  X('MVC_S', 865, 440); E('G_PARK', 'MVC_S', 'От парковки'); E('MVC_S', 'MV0_7', 'Южный вход МВЦ', { kind: 'path' });
  X('MVC_SW', 745, 440); E('MVC_W', 'MVC_SW', 'Дорожка вдоль МВЦ', { surf: 'tile' }); E('MVC_SW', 'MVC_S', 'Дорожка вдоль МВЦ', { surf: 'tile' });

  /* ---------- Astana Hub (block C4) ---------- */
  B({ id: 'hub', name: 'Astana Hub', kind: 'hall', x: 640, y: 486, w: 96, h: 64, levels: [0, 1], color: '#e9e2f5', desc: 'Международный технопарк IT-стартапов Astana Hub: коворкинг и event-зал.', hours: '09:00–21:00' });
  for (let l = 0; l <= 1; l++) { X(`H${l}`, 640, 486, { b: 'hub', floor: l }); X(`H${l}w`, 610, 486, { b: 'hub', floor: l }); X(`H${l}e`, 670, 486, { b: 'hub', floor: l }); chain([`H${l}w`, `H${l}`, `H${l}e`], 'Холл Astana Hub', { kind: 'corridor' }); }
  core('hub', 'HB', 670, 470, 0, 1, (l) => `H${l}e`, { liftDx: -12, liftDy: 0 });
  X('HUB_IN', 640, 440); E('R6', 'HUB_IN', 'Аллея к Astana Hub', { kind: 'road' }); E('HUB_IN', 'H0', 'Вход Astana Hub', { kind: 'path' });
  E('HUB_IN', 'MVC_SW', 'Дорожка к МВЦ', { surf: 'tile' });

  /* ---------- Congress Centre ---------- */
  B({ id: 'cc', name: 'Конгресс-центр', kind: 'block', x: 175, y: 150, w: 140, h: 96, levels: [0, 2], color: '#d8d0c4', desc: 'Конгресс-центр EXPO: большой конгресс-холл и конференц-залы.', hours: '09:00–19:00' });
  for (let l = 0; l <= 2; l++) { X(`CC${l}`, 175, 160, { b: 'cc', floor: l }); X(`CC${l}w`, 135, 160, { b: 'cc', floor: l }); X(`CC${l}e`, 215, 160, { b: 'cc', floor: l }); chain([`CC${l}w`, `CC${l}`, `CC${l}e`], 'Фойе Конгресс-центра', { kind: 'corridor' }); }
  core('cc', 'CCS', 215, 125, 0, 2, (l) => `CC${l}e`, { liftDx: -14, liftDy: 0 });
  X('CC_IN', 175, 222); E('CC_IN', 'CC0', 'Вход Конгресс-центра', { kind: 'path' }); E('W2', 'CC_IN', 'Аллея к Конгресс-центру', { kind: 'road' });
  E('AV1', 'CC0w', 'Вход с проспекта', { kind: 'path', narrow: 1 });

  /* ---------- business-centre blocks C2, C3 ---------- */
  B({ id: 'c2', name: 'Бизнес-центр EXPO · C2', kind: 'block', x: 345, y: 150, w: 90, h: 70, levels: [0, 2], color: '#cfd6df' });
  B({ id: 'c3', name: 'Бизнес-центр EXPO · C3', kind: 'block', x: 655, y: 150, w: 90, h: 70, levels: [0, 2], color: '#cfd6df' });
  X('C2_0', 345, 160, { b: 'c2', floor: 0 }); X('C2_IN', 345, 205); E('C2_IN', 'C2_0', 'Вход C2', { kind: 'path' }); E('R14', 'C2_IN', 'Аллея к C2', { surf: 'tile' }); E('N2', 'C2_IN', 'Аллея к C2');
  X('C3_0', 655, 160, { b: 'c3', floor: 0 }); X('C3_IN', 655, 205); E('C3_IN', 'C3_0', 'Вход C3', { kind: 'path' }); E('R2', 'C3_IN', 'Аллея к C3', { surf: 'tile' }); E('N3', 'C3_IN', 'Аллея к C3');

  /* ---------- scenery ---------- */
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + 0.2;
    props.push({ id: 'lp' + i, k: 'lamp', x: CX + Math.cos(a) * (RING + 12), y: CY + Math.sin(a) * (RING + 12), rot: 0, s: 1 });
  }
  [[470, 210], [530, 210], [430, 380], [570, 380]].forEach(([x, y], i) => props.push({ id: 'fl' + i, k: 'flag', x, y, rot: 0, s: 1.4 }));
  props.push({ id: 'fnt', k: 'fountain', x: CX, y: CY + 92, rot: 0, s: 2.4 });
  for (let i = 0; i < 9; i++) props.push({ id: 'tn' + i, k: i % 3 ? 'tree' : 'pine', x: 365 + i * 34, y: 40 + (i % 2) * 14, rot: 0, s: 1.2 });
  for (let i = 0; i < 6; i++) props.push({ id: 'tw' + i, k: 'tree', x: 170 + (i % 3) * 30, y: 500 + Math.floor(i / 3) * 40, rot: 0, s: 1.1 });

  return { nodes, edges, buildings, zones, props, AITU };
}

const BASE = district();
const clone = () => JSON.parse(JSON.stringify(BASE));

/* event builder: base district + event places attached to existing nodes */
function event(meta, places) {
  const d = clone();
  places.forEach(([id, at, n, type, v, extra = {}]) => {
    const host = d.nodes.find((x) => x.id === at);
    if (!host) throw new Error('unknown host ' + at);
    const dx = extra.dx ?? 0, dy = extra.dy ?? 0;
    const { dx: _a, dy: _b, edge, ...rest } = extra;
    d.nodes.push({ id, k: 'place', x: host.x + dx, y: host.y + dy, n, type, v, floor: host.floor || 0, ...(host.b ? { b: host.b } : {}), ...rest });
    d.edges.push({ a: at, b: id, name: edge || 'Проход', st: 0, ...(host.b ? { kind: 'corridor' } : {}) });
  });
  const { AITU, ...geo } = d;
  return { schema: 2, city: 'Астана', widthM: 1100, floors: FLOORS, ...meta, ...geo };
}

/* common facilities used by several events */
const FAC = {
  aituInfo: ['F_AINFO', 'A0', 'Ресепшн AITU', 'info', 5, { dx: -14, dy: 10, s: 'Ресепшн', t: 'Атриум: справка, пропуска, карта корпуса' }],
  aituWc0: ['F_AWC0', 'W0s', 'Туалеты C1.1 · 1 этаж', 'wc', 5, { dx: 14, dy: 10, s: 'WC' }],
  aituWc1: ['F_AWC1', 'E1s', 'Туалеты C1.3 · 2 этаж', 'wc', 5, { dx: -14, dy: 10, s: 'WC' }],
  aituCafe: ['F_ACAFE', 'E0s', 'Кафе у бокового входа', 'food', 20, { dx: -16, dy: -2, s: 'Кафе', t: 'Перекус и кофе (ориентировочно)' }],
  mvcWc: ['F_MWC', 'MV0_6', 'Туалеты МВЦ', 'wc', 5, { dx: -16, dy: 12, s: 'WC' }],
  mvcFood: ['F_MFOOD', 'MV0_8', 'Фуд-корт МВЦ', 'food', 25, { dx: 10, dy: 14, s: 'Фуд-корт' }],
  mvcMed: ['F_MMED', 'MV0_6', 'Медпункт МВЦ', 'medical', 5, { dx: 14, dy: 14, s: 'Медпункт' }],
  sphere: ['F_SPHERE', 'NA0', 'Музей «Нур Алем»', 'dome', 60, { dx: 0, dy: 14, s: 'Нур Алем', t: 'Музей энергии будущего: экспозиции на уровнях сферы', hours: '10:00–20:00' }],
  sphereTop: ['F_SPHERE3', 'NA3', 'Верхняя экспозиция сферы', 'dome', 30, { dx: 8, dy: -10, s: 'Верх сферы' }],
  fountain: ['F_FOUNT', 'R8', 'Фонтан у сферы', 'photo', 10, { dx: 0, dy: -12, s: 'Фонтан', edge: 'Площадь у фонтана' }],
};

/* ---------- IT FEST 2026 «Human + AI» (real event, today) ---------- */
const ITFEST = event({
  id: 'itfest-2026',
  featured: true,
  popularity: 990,
  category: 'it',
  name: 'IT FEST 2026 · Human + AI',
  place: 'Astana IT University и МВЦ EXPO',
  date: '2026-12-04',
  start: 480,
  endT: 1200,
  limit: 240,
  org: 'Альянс университетов науки и технологий: AITU, KBTU, IITU, UIB · фонд NNEF',
  link: 'https://itfest.kz/en/schedule/',
  desc: 'Республиканский молодёжный технологический фестиваль, 4–5 декабря. Открытие и главная сцена — в МВЦ EXPO, соревнования — в AITU. Время по расписанию itfest.kz; аудитории — по карте itfest.kz/map. Положение залов на схеме ориентировочное.',
}, [
  /* МВЦ EXPO */
  ['IF_REG', 'MV0_3', 'Регистрация участников', 'info', 15, { dx: 8, dy: -16, s: 'Регистрация', t: 'МВЦ EXPO · 08:00–09:00', fx: 480 }],
  ['IF_OPEN', 'MV0_4', 'Арена · церемония открытия', 'stage', 60, { dx: 0, dy: -14, s: 'Открытие', t: 'Главная сцена МВЦ · 09:00–10:00', fx: 540 }],
  ['IF_TALK', 'MV0_1', 'Главная сцена · доклады', 'stage', 30, { dx: 0, dy: -14, s: 'Доклады', t: '10:00 Korea × Central Asia (вебтуны) · 10:30 K-HACK · 11:00 AI, Education and the Future of Skills (MIT) · 12:00 AI & Tokenization', fx: 600, acts: ['Korea × Central Asia', 'K-HACK', 'MIT: AI и навыки будущего', 'AI & Tokenization'] }],
  ['IF_CAREER', 'MV0_1', 'Профориентация', 'stage', 45, { dx: 22, dy: 10, s: 'Карьера', t: 'Главная сцена · 12:00–12:45', fx: 720 }],
  ['IF_TURING', 'MV0_4', 'Тьюринг-арена', 'expo', 105, { dx: 22, dy: 12, s: 'Тьюринг', t: 'Главная сцена · 14:00–15:45', fx: 840 }],
  ['IF_STARTUP', 'MV0_5', 'StartUp Battle (студенты)', 'stage', 105, { dx: 0, dy: -14, s: 'StartUp', t: 'Главная сцена · 16:15–18:00. Финал школьников — на Арене 09:00–11:00', fx: 975 }],
  ['IF_ROBO', 'MV0_2', 'Робо-полигон', 'expo', 40, { dx: 0, dy: 16, s: 'Робо-полигон', t: 'Робототехника · 10:30–20:00', hours: '10:30–20:00' }],
  ['IF_UNITREE', 'MV0_5', 'Unitree Robocon', 'expo', 40, { dx: -22, dy: 12, s: 'Unitree', t: 'Unitree Rescue Challenge · 10:30–20:00', hours: '10:30–20:00' }],
  ['IF_COPILOT', 'MV0_7', 'Хакатон Co-pilot', 'expo', 30, { dx: 0, dy: 14, s: 'Co-pilot', t: 'Решения с помощью AI · 10:30–19:00, призовой фонд 1 000 000 ₸', hours: '10:30–19:00' }],
  ['IF_ART', 'MV0_0', 'Art Battle', 'photo', 45, { dx: 0, dy: 16, s: 'Art Battle', t: 'Дизайн и анимация · 11:30–14:00', fx: 690 }],
  ['IF_JURY', 'MV1_4', 'Галерея МВЦ · зона отдыха', 'rest', 15, { dx: 0, dy: -14, s: 'Галерея', t: '2 уровень над ареной (ориентировочно)' }],
  /* Astana IT University */
  ['IF_CTF', 'W2n', 'CTF · Open Space C1.1', 'expo', 30, { dx: 14, dy: 0, s: 'CTF', t: 'Кибербезопасность · C1.1, Open Space · 10:30–18:00', hours: '10:30–18:00' }],
  ['IF_CP', 'M1e', 'ITFEST CP CUP 2026', 'expo', 30, { dx: 0, dy: -12, s: 'CP CUP', t: 'Олимпиада по программированию · аудитории 221–245 (2 этаж), ещё 353 и 357 на 3 этаже · 10:30–14:30', fx: 630 }],
  ['IF_CP3', 'M2e', 'CP CUP · ауд. 353 и 357', 'expo', 20, { dx: 0, dy: -12, s: 'CP 353/357', t: 'Вторая часть олимпиады, корпус C1.2' }],
  ['IF_KINO', 'W0h', 'Кино и видео · актовый зал', 'expo', 40, { dx: -16, dy: 0, s: 'Кино', t: 'C1.1, актовый зал · приём работ 09:00, мастер-классы 11:00, показ и жюри 11:00–16:00, награждение 16:00', fx: 660 }],
  ['IF_MINDS', 'M0w', 'Minds and Machines', 'stage', 60, { dx: 0, dy: -12, s: 'Minds', t: 'Rethinking Learning · C1.2, коворкинг-амфитеатр · 11:00–19:30', hours: '11:00–19:30' }],
  ['IF_DESIGN', 'E0n', 'Designathon Central Asia 2026', 'photo', 45, { dx: -14, dy: 0, s: 'Designathon', t: 'C1.3, спортзал · 11:00–19:30', hours: '11:00–19:30' }],
  ['IF_CYBER', 'E1h', 'CyberSport', 'kids', 40, { dx: 14, dy: 0, s: 'CyberSport', t: '10:30–17:00 · точный зал уточняйте на itfest.kz', hours: '10:30–17:00' }],
  FAC.aituInfo, FAC.aituWc0, FAC.aituWc1, FAC.mvcWc, FAC.mvcFood, FAC.mvcMed,
]);

/* ---------- year-round navigator (always "today") ---------- */
const NAVIGATOR = event({
  id: 'expo-navigator',
  featured: true,
  popularity: 980,
  category: 'it',
  name: 'Навигатор: район EXPO и AITU',
  place: 'EXPO, пр. Мангилик Ел',
  date: todayStr(),
  start: 480,
  endT: 1260,
  org: 'Фестмаршрут',
  link: 'https://astanait.edu.kz/',
  desc: 'Как дойти от остановки до аудитории AITU, из AITU в МВЦ или в сферу «Нур Алем». Ходите по этажам, выбирайте путь без лестниц. Схема ориентировочная: положение помещений примерное.',
}, [
  FAC.aituInfo,
  ['NV_HALL', 'W0h', 'Актовый зал C1.1', 'stage', 30, { dx: -16, s: 'Актовый зал', t: '1 этаж' }],
  ['NV_COWORK', 'M0w', 'Коворкинг-амфитеатр C1.2', 'rest', 30, { dy: -12, s: 'Коворкинг', t: '1 этаж' }],
  ['NV_GYM', 'E0n', 'Спортзал C1.3', 'other', 30, { dx: -14, s: 'Спортзал', t: '1 этаж' }],
  ['NV_A2', 'M1e', 'Аудитории 2 этажа', 'expo', 10, { dy: -12, s: 'Ауд. 2xx', t: 'Нумерация «C1.<блок>.<этаж><номер>»: 2-й этаж — 2xx' }],
  ['NV_OPEN', 'W2n', 'Open Space C1.1', 'rest', 20, { dx: 14, s: 'Open Space', t: '3 этаж' }],
  ['NV_HR', 'M2e', 'Офис C1.2.363', 'info', 10, { dy: -12, s: 'C1.2.363', t: 'Департамент управления персоналом (HR), 3 этаж' }],
  ['NV_A4', 'E3h', 'Аудитории 4 этажа', 'expo', 10, { dx: 14, s: 'Ауд. 4xx', t: '4 этаж' }],
  FAC.aituWc0, FAC.aituWc1, FAC.aituCafe,
  ['NV_MVC', 'MV0_4', 'Арена МВЦ EXPO', 'stage', 30, { dy: -14, s: 'Арена МВЦ', t: 'Главная сцена выставочного центра' }],
  FAC.mvcFood, FAC.mvcWc,
  ['NV_HUB', 'H0w', 'Коворкинг Astana Hub', 'rest', 30, { dy: -12, s: 'Astana Hub' }],
  ['NV_CC', 'CC0', 'Конгресс-холл', 'stage', 30, { dy: -14, s: 'Конгресс-холл' }],
  FAC.sphere, FAC.sphereTop, FAC.fountain,
]);

/* ---------- invented demo events in the district (clearly marked) ---------- */
const DEMO_NOTE = ' Демонстрационное событие, придумано для примера.';
const HUB_DEMO = event({
  id: 'hub-demo-day-2026',
  popularity: 620,
  category: 'it',
  name: 'Astana Hub Demo Day: AI-стартапы',
  place: 'Astana Hub и Конгресс-центр',
  date: '2026-12-11',
  start: 600,
  endT: 1140,
  org: 'Демо-организатор Фестмаршрута',
  desc: 'Питчи AI-стартапов в Конгресс-холле, стенды команд в Astana Hub, нетворкинг на втором этаже.' + DEMO_NOTE,
}, [
  ['HD_PITCH', 'CC0', 'Питчи стартапов', 'stage', 90, { dy: -14, s: 'Питчи', fx: 660, t: 'Конгресс-холл, 1 этаж' }],
  ['HD_PANEL', 'CC1', 'Панель инвесторов', 'stage', 60, { dy: -14, s: 'Инвесторы', fx: 840, t: 'Конференц-зал, 2 этаж' }],
  ['HD_EXPO', 'H0w', 'Стенды команд', 'expo', 45, { dy: -12, s: 'Стенды', t: 'Astana Hub, 1 этаж' }],
  ['HD_NET', 'H1', 'Нетворкинг-лаундж', 'rest', 30, { dy: -12, s: 'Нетворкинг', t: 'Astana Hub, 2 этаж' }],
  ['HD_COFFEE', 'H0e', 'Кофе-брейк', 'food', 15, { dy: 12, s: 'Кофе' }],
  FAC.sphere,
]);
const OPEN_DAY = event({
  id: 'aitu-open-day-2026',
  popularity: 700,
  category: 'science',
  name: 'День открытых дверей AITU',
  place: 'Astana IT University, блок C1',
  date: '2026-12-13',
  start: 600,
  endT: 960,
  org: 'Демо-организатор Фестмаршрута',
  desc: 'Знакомство с программами, лабораториями и студенческими клубами: презентация в актовом зале, экскурсии по этажам.' + DEMO_NOTE,
}, [
  FAC.aituInfo,
  ['OD_PRES', 'W0h', 'Презентация программ', 'stage', 45, { dx: -16, s: 'Презентация', fx: 630, t: 'Актовый зал C1.1, 1 этаж' }],
  ['OD_LAB', 'E1h', 'Лаборатории: роботы и IoT', 'expo', 30, { dx: 14, s: 'Лаборатории', t: '2 этаж C1.3' }],
  ['OD_CLUBS', 'M0w', 'Ярмарка студенческих клубов', 'shop', 30, { dy: -12, s: 'Клубы', t: 'Коворкинг C1.2' }],
  ['OD_ADM', 'M2e', 'Консультации приёмной комиссии', 'info', 20, { dy: -12, s: 'Приёмная', t: '3 этаж' }],
  ['OD_VR', 'W2n', 'VR-зона в Open Space', 'kids', 20, { dx: 14, s: 'VR', t: '3 этаж' }],
  FAC.aituWc0, FAC.aituCafe,
]);
const GAME_JAM = event({
  id: 'aitu-game-jam-2026',
  popularity: 560,
  category: 'it',
  name: 'AITU Winter Game Jam',
  place: 'AITU и сфера «Нур Алем»',
  date: '2026-12-19',
  start: 540,
  endT: 1260,
  org: 'Демо-организатор Фестмаршрута',
  desc: '48 часов на игру на тему «Энергия будущего». Старт в коворкинге AITU, вдохновляющая экскурсия в «Нур Алем», показ игр вечером.' + DEMO_NOTE,
}, [
  ['GJ_KICK', 'M0w', 'Старт и объявление темы', 'stage', 30, { dy: -12, s: 'Старт', fx: 570, t: 'Коворкинг C1.2' }],
  ['GJ_DEV', 'E2h', 'Зона разработки', 'expo', 120, { dx: 14, s: 'Разработка', t: 'Аудитории 3 этажа C1.3' }],
  ['GJ_MENT', 'W1h', 'Менторы', 'info', 20, { dx: -16, s: 'Менторы', t: '2 этаж C1.1' }],
  FAC.sphere,
  ['GJ_SHOW', 'W0h', 'Показ игр', 'stage', 60, { dx: -16, s: 'Показ', fx: 1110, t: 'Актовый зал' }],
  FAC.aituCafe, FAC.aituWc1,
]);

export const EXPO_EVENTS = [ITFEST, NAVIGATOR, OPEN_DAY, HUB_DEMO, GAME_JAM];
