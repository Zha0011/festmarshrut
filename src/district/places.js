/* Key buildings of the EXPO district and their DEMO room lists: plain data with no
   dependency on the OpenStreetMap snapshot, so light pages (the homepage) can name
   venues without loading the 3D map data. district.js builds the map from these. */
/* ---------- key buildings (matched by OSM id) ---------- */
export const FLOORS8 = Array.from({ length: 8 }, (_, i) => ({ level: i, name: `${i + 1} этаж` }));
export const KEY = {
  r8448517: {
    id: 'aitu', name: 'Astana IT University', short: 'AITU · C1', kind: 'hall', levels: [0, 3], color: '#506886', acc: 'real',
    addr: 'пр. Мангилик Ел 55/11, блок C1 (EXPO)', web: 'https://astanait.edu.kz/',
    info: 'Университет в павильоне C1 бывшей территории EXPO-2017. Контур здания — OpenStreetMap; 4 этажа — по тегу building:levels. Расположение аудиторий внутри — демонстрационное.',
    orgs: ['Astana IT University'],
  },
  r8448518: { id: 'c2', name: 'Павильон C2', short: 'C2', kind: 'hall', levels: [0, 3], color: '#506886', acc: 'real', addr: 'Бизнес-центр EXPO, блок C2', info: 'Офисный павильон бизнес-центра EXPO. Контур — OpenStreetMap, 4 этажа по OSM.' },
  r8448519: { id: 'c3', name: 'Павильон C3', short: 'C3 · Astana Hub', kind: 'hall', levels: [0, 3], color: '#506886', acc: 'real', addr: 'Бизнес-центр EXPO, блок C3', web: 'https://astanahub.com/', info: 'Здесь находится один из павильонов Astana Hub (C3.5, по данным astanahub.com).', orgs: ['Astana Hub (C3.5)'] },
  r8448520: { id: 'c4', name: 'Павильон C4', short: 'C4 · Astana Hub', kind: 'hall', levels: [0, 3], color: '#506886', acc: 'real', addr: 'пр. Мангилик Ел 55/8, блок C4', web: 'https://astanahub.com/', info: 'Astana Hub — международный технопарк IT-стартапов (павильоны C4.5 и C4.6, по данным astanahub.com).', orgs: ['Astana Hub (C4.5, C4.6)'] },
  w454857501: {
    id: 'alem', name: 'Alem.ai · сфера «Нур Алем»', short: 'Alem.ai · Нур Алем', kind: 'sphere', levels: [0, 7], color: '#9fc1dc', acc: 'approx',
    addr: 'пр. Мангилик Ел, В1 (EXPO)', web: 'https://alem.ai/',
    info: 'Сфера «Нур Алем» — символ EXPO-2017, сейчас Международный центр искусственного интеллекта Alem.ai (8 этажей, по данным alem.ai). Основание — контур OpenStreetMap; диаметр сферы ≈ 80 м и высота ≈ 100 м — приблизительно.',
    orgs: ['Alem.ai — Международный центр ИИ'],
    sphere: { R: 40, h: 58 }, levelY: [0, 24, 32, 40, 48, 56, 64, 72],
  },
  w454853233: {
    id: 'mvc', name: 'МВЦ EXPO', short: 'МВЦ EXPO', kind: 'hall', levels: [0, 1], levelY: [0, 8], color: '#7b8794', acc: 'real',
    addr: 'пр. Мангилик Ел 53/1', info: 'Международный выставочный центр EXPO (в OSM: amenity=exhibition_centre, 2 этажа). Планировка залов внутри — демонстрационная.',
    orgs: ['Международный выставочный центр EXPO'],
  },
  w456502461: {
    id: 'erc', name: 'Центр исследования энергии', short: 'Центр энергии', kind: 'hall', levels: [0, 1], color: '#6f8aa3', acc: 'real',
    addr: 'Территория EXPO', info: 'Здание из OpenStreetMap («Центр исследования энергии», 2 этажа по тегу building:levels). Внутренняя планировка на карте не показывается — данных о ней нет.',
  },
};

/* ---------- DEMO room lists ---------- */
export const ROOMS = {
  aitu: {
    doors: 3,
    rooms: [
      { id: 'aitu-reception', name: 'Ресепшн AITU', floor: 0, type: 'info', s: 'Ресепшн', t: 'Справка и пропуска' },
      { id: 'aitu-hall', name: 'Актовый зал (C1.1)', floor: 0, type: 'stage', s: 'Актовый зал', t: 'Название — itfest.kz/map; место на плане — DEMO' },
      { id: 'aitu-cowork', name: 'Коворкинг-амфитеатр (C1.2)', floor: 0, type: 'rest', s: 'Коворкинг', t: 'Название — itfest.kz/map; место на плане — DEMO' },
      { id: 'aitu-gym', name: 'Спортзал (C1.3)', floor: 0, type: 'other', s: 'Спортзал', t: 'Название — itfest.kz/map; место на плане — DEMO' },
      { id: 'aitu-cafe', name: 'Кафе', floor: 0, type: 'food', s: 'Кафе' },
      { id: 'aitu-wc0', name: 'Туалеты · 1 этаж', floor: 0, type: 'wc', s: 'WC', v: 5 },
      { id: 'aitu-221', name: 'Аудитории 221–245', floor: 1, type: 'expo', s: 'Ауд. 221–245', t: 'Номера — itfest.kz/map; место на плане — DEMO' },
      { id: 'aitu-lab', name: 'Лаборатории (DEMO)', floor: 1, type: 'expo', s: 'Лаборатории' },
      { id: 'aitu-wc1', name: 'Туалеты · 2 этаж', floor: 1, type: 'wc', s: 'WC', v: 5 },
      { id: 'aitu-open', name: 'Open Space (C1.1)', floor: 2, type: 'rest', s: 'Open Space', t: 'Название — itfest.kz/map; место на плане — DEMO' },
      { id: 'aitu-353', name: 'Аудитории 353 и 357', floor: 2, type: 'expo', s: 'Ауд. 353/357', t: 'Номера — itfest.kz/map; место на плане — DEMO' },
      { id: 'aitu-363', name: 'Офис C1.2.363 (HR)', floor: 2, type: 'info', s: 'C1.2.363', t: 'Номер кабинета — сайт AITU; место на плане — DEMO' },
      { id: 'aitu-wc2', name: 'Туалеты · 3 этаж', floor: 2, type: 'wc', s: 'WC', v: 5 },
      { id: 'aitu-4xx', name: 'Аудитории 4 этажа (DEMO)', floor: 3, type: 'expo', s: 'Ауд. 4xx' },
      { id: 'aitu-wc3', name: 'Туалеты · 4 этаж', floor: 3, type: 'wc', s: 'WC', v: 5 },
    ],
  },
  mvc: {
    doors: 3, doorReach: 90,
    rooms: [
      { id: 'mvc-reg', name: 'Регистрация', floor: 0, type: 'info', s: 'Регистрация' },
      { id: 'mvc-arena', name: 'Арена · главная сцена', floor: 0, type: 'stage', s: 'Арена', v: 60 },
      { id: 'mvc-hall1', name: 'Выставочный зал 1', floor: 0, type: 'expo', s: 'Зал 1' },
      { id: 'mvc-hall2', name: 'Выставочный зал 2', floor: 0, type: 'expo', s: 'Зал 2' },
      { id: 'mvc-food', name: 'Фуд-корт', floor: 0, type: 'food', s: 'Фуд-корт' },
      { id: 'mvc-med', name: 'Медпункт', floor: 0, type: 'medical', s: 'Медпункт', v: 5 },
      { id: 'mvc-wc', name: 'Туалеты', floor: 0, type: 'wc', s: 'WC', v: 5 },
      { id: 'mvc-gallery', name: 'Галерея 2 этажа', floor: 1, type: 'rest', s: 'Галерея' },
      { id: 'mvc-conf', name: 'Конференц-зал', floor: 1, type: 'stage', s: 'Конференц-зал' },
    ],
  },
  c4: { doors: 2, rooms: [{ id: 'hub-c46', name: 'Astana Hub · C4.6', floor: 0, type: 'info', s: 'Hub C4.6', t: 'Блок C4.6 — по данным astanahub.com; место на плане — DEMO' }, { id: 'hub-space', name: 'Коворкинг Hub Space (DEMO)', floor: 1, type: 'rest', s: 'Hub Space' }] },
  c3: { doors: 2, rooms: [{ id: 'hub-c35', name: 'Astana Hub · C3.5', floor: 0, type: 'info', s: 'Hub C3.5', t: 'Блок C3.5 — по данным astanahub.com; место на плане — DEMO' }] },
  c2: { doors: 2, rooms: [{ id: 'c2-lobby', name: 'Холл павильона C2', floor: 0, type: 'info', s: 'Холл C2' }] },
  alem: {
    rooms: [
      { id: 'alem-lobby', name: 'Вход и ресепшн Alem.ai', floor: 0, type: 'info', s: 'Ресепшн' },
      { id: 'alem-l2', name: 'Пространство 3 уровня (DEMO)', floor: 2, type: 'expo', s: 'Уровень 3' },
      { id: 'alem-l4', name: 'Пространство 5 уровня (DEMO)', floor: 4, type: 'expo', s: 'Уровень 5' },
      { id: 'alem-top', name: 'Верхний уровень сферы', floor: 7, type: 'dome', s: 'Верх сферы', t: 'Самый высокий этаж; содержимое — DEMO' },
    ],
  },
};

/** building id → building spec */
export const BUILDINGS = Object.fromEntries(Object.values(KEY).map((b) => [b.id, b]));
/** room / node id → { room, building } (DEMO positions; names as published by the venues) */
export const ROOM_INDEX = new Map(Object.entries(ROOMS).flatMap(([bid, r]) => r.rooms.map((x) => [x.id, { room: x, b: BUILDINGS[bid] }])));
