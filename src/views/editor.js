/* Organizer editor: 2D plan per floor + live 3D view, one data model.
   Everything the visitor sees in 3D is built from what is drawn here. */
import { esc, clamp, newId, download, safeName, clock, parseT, todayStr, plural } from '../core/util.js';
import {
  store, canEdit, clean, rawCopy, exportJSON, evCheck, kindOf, floorName, defaultFloorName, floorShort, inRect, rectCorners,
  CATS, TYPES, typeOf, EDGE_KINDS, VERTICAL, SURF, BUILDING_KINDS, ZONE_KINDS, PROP_KINDS, BUILTIN, FLOOR_H, PLAN_W, PLAN_H,
} from '../core/model.js';
import { auth } from '../core/storage.js';
import { icon, toast, loadMapView, theme } from '../ui/ui.js';
import { buildModel } from '../nav/engine.js';

const TOOLS = [
  ['select', 'cursor', 'Выбор и перемещение', 'V'],
  ['place', 'pin', 'Площадка', 'P'],
  ['gate', 'door', 'Вход', 'G'],
  ['cross', 'node', 'Точка пути', 'X'],
  ['path', 'path', 'Дорожка (от точки к точке)', 'L'],
  ['stairs', 'stairs', 'Лестница на соседний этаж', 'S'],
  ['elevator', 'elevator', 'Лифт через все этажи здания', 'E'],
  ['ramp', 'ramp', 'Пандус на соседний этаж', 'R'],
  ['link', 'link', 'Связать точки разных этажей', 'K'],
  ['building', 'building', 'Здание (протяните прямоугольник)', 'B'],
  ['zone', 'zone', 'Зона: площадь, газон, вода', 'Z'],
  ['prop', 'tree', 'Объект: дерево, скамейка, фонарь', 'T'],
];
const HINT = {
  select: 'Нажмите на объект, чтобы выбрать; тяните, чтобы переместить. У выбранного здания есть маркеры размера и поворота. Delete — удалить.',
  place: 'Нажмите на плане, чтобы поставить площадку на текущем этаже. Внутри здания она привяжется к нему.',
  gate: 'Нажмите, чтобы поставить вход. Маршруты начинаются от входов.',
  cross: 'Точка пути — перекрёсток или изгиб дорожки.',
  path: 'Нажмите на первую точку, затем на следующую — появится дорожка. Клик по пустому месту создаёт новую точку и продолжает цепочку. Esc — закончить.',
  stairs: 'Нажмите, где будет лестница: появятся две точки — здесь и на соседнем этаже — и лестница между ними.',
  elevator: 'Нажмите внутри здания: лифт соединит все его этажи. Снаружи — текущий и соседний этаж.',
  ramp: 'Нажмите, где начинается пандус: точка на соседнем этаже появится в стороне, чтобы уклон был пологим. Её можно передвинуть.',
  link: 'Выберите точку на этом этаже, переключите этаж и нажмите на вторую точку. Тип связи — ниже.',
  building: 'Протяните прямоугольник. Этажи здания задаются в свойствах.',
  zone: 'Протяните прямоугольник зоны.',
  prop: 'Нажмите, чтобы поставить объект.',
};
const SNAP = 5;
const snap = (v) => Math.round(v / SNAP) * SNAP;

export async function mount(root, params, app) {
  const u = auth.me();
  const src = params.id ? store.get(params.id) : null;
  if (params.id && !canEdit(src)) {
    root.innerHTML = `<div class="page"><div class="empty card pad">${icon('alert')}<b>Нет доступа</b>Это мероприятие нельзя редактировать с вашего аккаунта. <a class="link" href="#org">К панели</a></div></div>`;
    return;
  }
  const blank = () => clean({
    name: '', category: 'other', date: todayStr(), start: 600, endT: 1080, place: '', city: (u.org || {}).city || '', org: (u.org || {}).name || '',
    widthM: 400, nodes: [], edges: [], floors: [{ level: 0, name: 'Уровень улицы' }],
  }, 'new');
  let ev = src ? clean(JSON.parse(JSON.stringify(src)), src.id) : blank();
  let id = src ? src.id : null;
  const extraFloors = new Set();
  const S = { level: 0, tool: 'select', sel: null, tab: 'props', view: '2d', path: null, link: null, linkKind: 'stairs', dir: 1, placeType: 'stage', zoneKind: 'plaza', propKind: 'tree', dirty: false, ghost: true };
  const undo = [], redo = [];
  let view = null, dead = false, drag = null, rebuildT = 0, hintT = 0;

  root.innerHTML = `<div class="ed">
    <header class="ed-top">
      <a class="icon-btn" href="#org" aria-label="К панели организатора" title="К панели">${icon('left')}</a>
      <input class="ed-name" id="edName" maxlength="80" placeholder="Название мероприятия" aria-label="Название мероприятия">
      <span class="ed-status" id="edStatus" role="status"></span>
      <div class="btns ed-hist">
        <button class="icon-btn" id="edUndo" aria-label="Отменить (Ctrl+Z)" title="Отменить · Ctrl+Z">${icon('undo')}</button>
        <button class="icon-btn" id="edRedo" aria-label="Повторить (Ctrl+Shift+Z)" title="Повторить · Ctrl+Shift+Z">${icon('redo')}</button>
      </div>
      <div class="btns ed-save">
        <button class="btn sm ghost" id="edCheck">${icon('check')}Проверить</button>
        <button class="btn sm sec" id="edSave">Сохранить черновик</button>
        <button class="btn sm" id="edPub">${icon('flag')}Опубликовать</button>
      </div>
    </header>
    <div class="ed-body">
      <nav class="ed-tools" id="edTools" aria-label="Инструменты">${TOOLS.map(([t, ic, l, k]) => `<button class="ed-tool" data-tool="${t}" title="${l} · ${k}" aria-label="${l}">${icon(ic)}<kbd>${k}</kbd></button>`).join('')}</nav>
      <section class="ed-canvas">
        <div class="ed-bar">
          <div class="seg" id="edView" role="tablist"><button data-edview="2d" aria-pressed="true">${icon('grid')}План</button><button data-edview="3d" aria-pressed="false">${icon('cube')}3D</button></div>
          <div class="ed-floors" id="edFloors" role="tablist" aria-label="Этажи"></div>
          <div class="ed-opts" id="edOpts"></div>
        </div>
        <div class="ed-stage">
          <div class="ed-svg-wrap" id="edSvgWrap"><svg class="ed-svg" id="edSvg" viewBox="0 0 ${PLAN_W} ${PLAN_H}" preserveAspectRatio="xMidYMid meet"></svg></div>
          <div class="ed-3d map-stage" id="ed3d" hidden><div class="map-loading" id="ed3dLoad"><div class="spinner"></div><span>Собираем 3D-сцену…</span></div></div>
          <p class="ed-hint" id="edHint"></p>
        </div>
      </section>
      <aside class="ed-side">
        <div class="tabs" role="tablist"><button data-tab="props" aria-selected="true">Свойства</button><button data-tab="event" aria-selected="false">Мероприятие</button><button data-tab="check" aria-selected="false">Проверка<span class="tab-n" id="edBad" hidden></span></button></div>
        <div class="ed-pane" id="edPane"></div>
        <div class="ed-more">
          <button class="btn sm ghost" id="edExport">${icon('download')}Экспорт JSON</button>
          <label class="btn sm ghost file-btn">${icon('upload')}Импорт JSON<input type="file" id="edImport" accept=".json,application/json" hidden></label>
          <button class="btn sm ghost" id="edDemo">${icon('spark')}Заполнить примером</button>
          ${id ? `<a class="btn sm ghost" href="#event-${esc(id)}">${icon('eye')}Как видит гость</a><button class="btn sm danger" id="edDel">${icon('trash')}Удалить</button>` : ''}
        </div>
      </aside>
    </div></div>`;
  const $ = (s) => root.querySelector(s);
  const svg = $('#edSvg');

  /* ---------- model helpers ---------- */
  const N = () => { const m = {}; ev.nodes.forEach((n) => (m[n.id] = n)); return m; };
  const nodeById = (nid) => ev.nodes.find((n) => n.id === nid);
  const levels = () => [...new Set([0, ...ev.floors.map((f) => f.level), ...ev.nodes.map((n) => n.floor || 0), ...ev.buildings.flatMap((b) => { const a = []; for (let l = b.levels[0]; l <= b.levels[1]; l++) a.push(l); return a; }), ...extraFloors])].sort((a, b) => a - b);
  const uid = (p) => { let i = ev.nodes.length + ev.buildings.length + 1, s; do { s = p + (i++).toString(36); } while (ev.nodes.some((n) => n.id === s) || ev.buildings.some((b) => b.id === s) || ev.zones.some((z) => z.id === s) || ev.props.some((x) => x.id === s)); return s; };
  const bAt = (x, y, l) => ev.buildings.find((b) => l >= b.levels[0] && l <= b.levels[1] && inRect(b, x, y));
  const snapshot = () => JSON.stringify(ev);
  const commit = (fn, keepSel) => {
    undo.push(snapshot());
    if (undo.length > 80) undo.shift();
    redo.length = 0;
    fn();
    S.dirty = true;
    if (!keepSel && S.sel && !findSel()) S.sel = null;
    renderAll();
  };
  const findSel = () => {
    const s = S.sel;
    if (!s) return null;
    if (s.kind === 'node') return nodeById(s.id);
    if (s.kind === 'edge') return ev.edges[s.i];
    if (s.kind === 'building') return ev.buildings.find((b) => b.id === s.id);
    if (s.kind === 'zone') return ev.zones.find((z) => z.id === s.id);
    if (s.kind === 'prop') return ev.props.find((p) => p.id === s.id);
    return null;
  };
  const removeEdges = (pred) => {
    const keep = [], map = new Map();
    ev.edges.forEach((e, i) => { if (!pred(e, i)) { map.set(i, keep.length); keep.push(e); } });
    ev.edges = keep;
    ev.closed = ev.closed.filter((i) => map.has(i)).map((i) => map.get(i));
  };
  const removeNode = (nid) => {
    ev.nodes = ev.nodes.filter((n) => n.id !== nid);
    removeEdges((e) => e.a === nid || e.b === nid);
    ev.offPlaces = ev.offPlaces.filter((p) => p !== nid);
  };
  const hasEdge = (a, b) => ev.edges.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  const addNode = (k, x, y, extra = {}) => {
    const l = extra.floor ?? S.level, b = bAt(x, y, l);
    const n = { id: uid(k === 'place' ? 'p' : k === 'gate' ? 'g' : 'x'), k, x: clamp(snap(x), 0, PLAN_W), y: clamp(snap(y), 0, PLAN_H), n: '', s: '', t: '', v: 20, fx: null, z: 0, floor: l, ...extra };
    if (b) n.b = b.id;
    if (k === 'place') {
      n.type = n.type || S.placeType;
      n.n = n.n || TYPES[n.type].label + ' ' + (ev.nodes.filter((m) => m.k === 'place').length + 1);
      n.v = TYPES[n.type] && ['wc', 'info', 'medical'].includes(n.type) ? 5 : 20;
    }
    if (k === 'gate' && !n.n) n.n = 'Вход ' + (ev.nodes.filter((m) => m.k === 'gate').length + 1);
    ev.nodes.push(n);
    return n;
  };
  const addEdge = (a, b, extra = {}) => {
    if (a === b || hasEdge(a, b)) return null;
    const A = nodeById(a), B = nodeById(b);
    const e = { a, b, st: 0, name: '', len: null, surf: 'smooth', lit: 1, bench: 0, curb: 0, narrow: 0, quiet: 0, xnl: 0, ...extra };
    if (!e.kind) e.kind = A.b && B.b ? 'corridor' : 'path';
    if (e.kind === 'stairs') e.st = 1;
    ev.edges.push(e);
    return e;
  };

  /* ---------- 2D drawing ---------- */
  const drawSVG = () => {
    const nm = N(), L = S.level, onL = (n) => (n.floor || 0) === L;
    let h = `<defs><pattern id="edGrid" width="20" height="20" patternUnits="userSpaceOnUse"><path d="M20 0H0V20" class="eg"/></pattern></defs><rect class="ed-bg" width="${PLAN_W}" height="${PLAN_H}" fill="url(#edGrid)"/>`;
    if (L === 0 || S.ghost) ev.zones.forEach((z) => {
      const on = S.sel && S.sel.kind === 'zone' && S.sel.id === z.id;
      const tr = `transform="rotate(${z.rot || 0} ${z.x} ${z.y})"`;
      h += z.round
        ? `<ellipse class="pz-${z.k} ez${on ? ' sel' : ''}${L !== 0 ? ' dim' : ''}" data-zone="${esc(z.id)}" cx="${z.x}" cy="${z.y}" rx="${z.w / 2}" ry="${z.h / 2}" ${tr}/>`
        : `<rect class="pz-${z.k} ez${on ? ' sel' : ''}${L !== 0 ? ' dim' : ''}" data-zone="${esc(z.id)}" x="${z.x - z.w / 2}" y="${z.y - z.h / 2}" width="${z.w}" height="${z.h}" rx="6" ${tr}/>`;
    });
    ev.buildings.forEach((b) => {
      const has = L >= b.levels[0] && L <= b.levels[1], on = S.sel && S.sel.kind === 'building' && S.sel.id === b.id;
      if (!has && !S.ghost) return;
      h += `<polygon class="eb${has ? '' : ' ghost'}${on ? ' sel' : ''}" data-building="${esc(b.id)}" points="${rectCorners(b).map((p) => p.join(',')).join(' ')}"/>`;
      if (has && b.w > 50) h += `<text class="eb-l" x="${b.x}" y="${b.y - b.h / 2 + 16}" transform="rotate(${b.rot || 0} ${b.x} ${b.y})">${esc(b.name)}${b.levels[1] > b.levels[0] ? ' · ' + (b.levels[1] - b.levels[0] + 1) + ' эт.' : ''}</text>`;
    });
    if (L === 0 || S.ghost) ev.props.forEach((p) => {
      const on = S.sel && S.sel.kind === 'prop' && S.sel.id === p.id;
      h += `<circle class="epr k-${p.k}${on ? ' sel' : ''}${L !== 0 ? ' dim' : ''}" data-prop="${esc(p.id)}" cx="${p.x}" cy="${p.y}" r="${(['tree', 'pine'].includes(p.k) ? 7 : 4.5) * p.s}"/>`;
    });
    /* nodes of other floors as faint ghosts for alignment */
    if (S.ghost) ev.nodes.forEach((n) => { if (!onL(n) && Math.abs((n.floor || 0) - L) === 1) h += `<circle class="en-ghost" cx="${n.x}" cy="${n.y}" r="${n.k === 'place' ? 9 : 4}"/>`; });
    ev.edges.forEach((e, i) => {
      const a = nm[e.a], b = nm[e.b];
      if (!a || !b || (!onL(a) && !onL(b))) return;
      const k = kindOf(e, a, b), vert = (a.floor || 0) !== (b.floor || 0), on = S.sel && S.sel.kind === 'edge' && S.sel.i === i;
      if (vert) {
        const me = onL(a) ? a : b, other = me === a ? b : a, up = (other.floor || 0) > L;
        h += `<g class="evx k-${k}${on ? ' sel' : ''}" data-edge="${i}"><line class="ehit" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/><line class="ee k-${k}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/><text class="evx-t" x="${me.x + 12}" y="${me.y - 10}">${up ? '↑' : '↓'}${floorShort(other.floor || 0)}</text></g>`;
      } else h += `<g class="eeg${on ? ' sel' : ''}${ev.closed.includes(i) ? ' cl' : ''}" data-edge="${i}"><line class="ehit" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/><line class="ee k-${k}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/></g>`;
    });
    ev.nodes.forEach((n) => {
      if (!onL(n)) return;
      const on = S.sel && S.sel.kind === 'node' && S.sel.id === n.id, pend = S.path === n.id || (S.link && S.link === n.id);
      const vert = ev.edges.find((e) => (e.a === n.id || e.b === n.id) && VERTICAL.has(kindOf(e, nm[e.a], nm[e.b])) && (nm[e.a].floor || 0) !== (nm[e.b].floor || 0));
      const cls = `enode k-${n.k}${on ? ' sel' : ''}${pend ? ' pend' : ''}`;
      if (n.k === 'place') {
        const t = TYPES[typeOf(n)] || TYPES.other;
        h += `<g class="${cls}" data-node="${esc(n.id)}" style="--c:${t.color}"><circle cx="${n.x}" cy="${n.y}" r="15"/><use href="#i-${t.icon}" x="${n.x - 8}" y="${n.y - 8}" width="16" height="16"/><text class="en-l" x="${n.x}" y="${n.y + 30}">${esc(n.s || n.n || 'Площадка')}</text></g>`;
      } else if (n.k === 'gate') {
        h += `<g class="${cls}" data-node="${esc(n.id)}"><rect x="${n.x - 13}" y="${n.y - 13}" width="26" height="26" rx="7"/><use href="#i-door" x="${n.x - 8}" y="${n.y - 8}" width="16" height="16"/><text class="en-l" x="${n.x}" y="${n.y + 28}">${esc(n.s || n.n || 'Вход')}</text></g>`;
      } else {
        const vk = vert ? kindOf(vert, nm[vert.a], nm[vert.b]) : null;
        h += vk
          ? `<g class="${cls} conn" data-node="${esc(n.id)}"><rect x="${n.x - 10}" y="${n.y - 10}" width="20" height="20" rx="5"/><use href="#i-${vk}" x="${n.x - 7}" y="${n.y - 7}" width="14" height="14"/></g>`
          : `<g class="${cls}" data-node="${esc(n.id)}"><circle cx="${n.x}" cy="${n.y}" r="${on || pend ? 7 : 5.5}"/></g>`;
      }
    });
    /* selection handles for rectangles */
    const s = findSel();
    if (s && S.sel && ['building', 'zone'].includes(S.sel.kind)) {
      const a = ((s.rot || 0) * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
      const rx = s.x + (s.w / 2) * c - (s.h / 2) * si, ry = s.y + (s.w / 2) * si + (s.h / 2) * c;
      const tx = s.x + (s.h / 2 + 26) * si, ty = s.y - (s.h / 2 + 26) * c;
      h += `<line class="eh-l" x1="${s.x + (s.h / 2) * si}" y1="${s.y - (s.h / 2) * c}" x2="${tx}" y2="${ty}"/><circle class="eh rot" data-h="rot" cx="${tx}" cy="${ty}" r="8"/><rect class="eh size" data-h="size" x="${rx - 7}" y="${ry - 7}" width="14" height="14" rx="3"/>`;
    }
    if (drag && drag.rect) {
      const r = drag.rect;
      h += `<rect class="ed-draft" x="${Math.min(r.x0, r.x1)}" y="${Math.min(r.y0, r.y1)}" width="${Math.abs(r.x1 - r.x0)}" height="${Math.abs(r.y1 - r.y0)}"/>`;
    }
    if (S.path && drag && drag.cursor) {
      const p = nodeById(S.path);
      if (p) h += `<line class="ed-rubber" x1="${p.x}" y1="${p.y}" x2="${drag.cursor.x}" y2="${drag.cursor.y}"/>`;
    }
    svg.innerHTML = h;
  };

  /* ---------- side panels ---------- */
  const floorOpts = (cur) => levels().map((l) => `<option value="${l}"${l === cur ? ' selected' : ''}>${floorShort(l)} · ${esc(floorName(ev, l))}</option>`).join('');
  const field = (label, html, cls = '') => `<label class="f ${cls}">${label}${html}</label>`;
  const inp = (k, v, attrs = '') => `<input class="input" data-k="${k}" value="${esc(v ?? '')}" ${attrs}>`;
  const chk = (k, v, label) => `<label class="check"><input type="checkbox" data-k="${k}"${v ? ' checked' : ''}>${label}</label>`;
  const sel = (k, opts, v) => `<select data-k="${k}">${Object.entries(opts).map(([a, b]) => `<option value="${a}"${a === String(v) ? ' selected' : ''}>${esc(b)}</option>`).join('')}</select>`;

  const panelProps = () => {
    const s = findSel(), nm = N();
    if (!s) {
      const lv = levels();
      return `<div class="ed-hd"><h3>${icon('layers')}Этажи</h3><span class="hint">${lv.length} ${plural(lv.length, 'уровень', 'уровня', 'уровней')}</span></div>
        <ul class="ed-floor-list">${lv.slice().reverse().map((l) => `<li${l === S.level ? ' class="on"' : ''}><button class="fl-badge" data-goto-floor="${l}">${floorShort(l)}</button><input class="input" data-floor-name="${l}" value="${esc(floorName(ev, l))}" maxlength="40" aria-label="Название этажа ${floorShort(l)}"><span class="hint tnum">${ev.nodes.filter((n) => (n.floor || 0) === l).length}</span></li>`).join('')}</ul>
        <div class="btns"><button class="btn sm sec" data-add-floor="1">${icon('plus')}Этаж выше</button><button class="btn sm sec" data-add-floor="-1">${icon('plus')}Уровень ниже</button></div>
        <p class="hint" style="margin-top:12px">Этаж появится в 3D, когда на нём будет здание или точка. Чтобы здание стало многоэтажным, выберите его и задайте диапазон этажей.</p>
        <div class="ed-hd" style="margin-top:18px"><h3>${icon('info')}Подсказка</h3></div><p class="hint">${HINT[S.tool]}</p>
        <div class="ed-legend"><span><i class="k-path"></i>Дорожка</span><span><i class="k-corridor"></i>Коридор</span><span><i class="k-stairs"></i>Лестница</span><span><i class="k-elevator"></i>Лифт</span><span><i class="k-ramp"></i>Пандус</span></div>`;
    }
    const del = `<button class="btn sm danger" data-del>${icon('trash')}Удалить</button>`;
    if (S.sel.kind === 'node') {
      const n = s, links = ev.edges.map((e, i) => [e, i]).filter(([e]) => e.a === n.id || e.b === n.id);
      const head = n.k === 'place' ? 'Площадка' : n.k === 'gate' ? 'Вход' : 'Точка пути';
      return `<div class="ed-hd"><h3>${icon(n.k === 'place' ? TYPES[typeOf(n)].icon : n.k === 'gate' ? 'door' : 'node')}${head}</h3>${del}</div>
        ${field('Тип точки', sel('k', { place: 'Площадка', gate: 'Вход', cross: 'Точка пути' }, n.k))}
        ${n.k !== 'cross' ? field('Название', inp('n', n.n, 'maxlength="80"')) + field('Короткая подпись на карте', inp('s', n.s, 'maxlength="14"')) : field('Название (необязательно)', inp('n', n.n, 'maxlength="80"'))}
        ${n.k === 'place' ? `${field('Категория', sel('type', Object.fromEntries(Object.entries(TYPES).map(([k, t]) => [k, t.label])), typeOf(n)))}
          ${field('Описание', `<textarea data-k="t" maxlength="160" rows="2">${esc(n.t)}</textarea>`)}
          <div class="row2">${field('Длительность, мин', inp('v', n.v, 'type="number" min="5" max="600"'))}${field('Начало (если фиксировано)', inp('fx', n.fx != null ? clock(n.fx) : '', 'type="time"'))}</div>
          ${field('Часы работы', inp('hours', n.hours, 'maxlength="40" placeholder="12:00–20:00"'))}
          ${field('Активности (каждая с новой строки)', `<textarea data-k="acts" rows="2" maxlength="500">${esc((n.acts || []).join('\n'))}</textarea>`)}
          ${field('Доступность', inp('access', n.access, 'maxlength="200" placeholder="Например: пандус у входа, тактильная схема"'))}` : ''}
        <div class="row2">${field('Этаж', `<select data-k="floor">${floorOpts(n.floor || 0)}</select>`)}${field('Высота над уровнем, м', inp('z', n.z, 'type="number" step="0.5" min="-50" max="200"'))}</div>
        <div class="row2">${field('X', inp('x', Math.round(n.x), 'type="number" min="0" max="1000"'))}${field('Y', inp('y', Math.round(n.y), 'type="number" min="0" max="620"'))}</div>
        <p class="hint">${n.b ? 'Внутри здания «' + esc((ev.buildings.find((b) => b.id === n.b) || {}).name || '') + '»' : 'На открытой территории'}</p>
        <div class="ed-hd" style="margin-top:14px"><h3>Связи (${links.length})</h3></div>
        <ul class="ed-links">${links.map(([e, i]) => { const o = nm[e.a === n.id ? e.b : e.a]; const k = kindOf(e, nm[e.a], nm[e.b]); return `<li><button data-sel-edge="${i}">${icon(VERTICAL.has(k) ? k : 'path')}<span>${esc(e.name || EDGE_KINDS[k])}</span><small>→ ${esc(o.n || o.s || 'точка')}${(o.floor || 0) !== (n.floor || 0) ? ' · ' + floorShort(o.floor || 0) : ''}</small></button></li>`; }).join('') || '<li class="hint">Нет дорожек — соедините точку инструментом «Дорожка».</li>'}</ul>`;
    }
    if (S.sel.kind === 'edge') {
      const e = s, A = nm[e.a], B = nm[e.b], k = kindOf(e, A, B), vert = (A.floor || 0) !== (B.floor || 0);
      const kinds = vert ? { stairs: 'Лестница', elevator: 'Лифт', ramp: 'Пандус' } : { path: 'Дорожка', road: 'Широкая аллея', corridor: 'Коридор', stairs: 'Лестница (ступени)', ramp: 'Пандус (уклон)' };
      const geo = Math.hypot(A.x - B.x, A.y - B.y) * (ev.widthM / 1000);
      return `<div class="ed-hd"><h3>${icon(VERTICAL.has(k) ? k : 'path')}${EDGE_KINDS[k]}</h3>${del}</div>
        <p class="hint">${esc(A.n || 'точка')} (${floorShort(A.floor || 0)}) — ${esc(B.n || 'точка')} (${floorShort(B.floor || 0)})</p>
        ${field('Название', inp('name', e.name, 'maxlength="60"'))}
        ${field('Тип', sel('kind', kinds, k))}
        ${field(`Длина, м <span class="hint">по плану ≈ ${Math.round(geo)} м</span>`, inp('len', e.len || '', 'type="number" min="1" max="5000" placeholder="авто"'))}
        ${!vert || k === 'ramp' ? field('Покрытие', sel('surf', SURF, e.surf)) : ''}
        <div class="ed-checks">${chk('lit', e.lit !== 0, 'Освещена')}${chk('bench', e.bench, 'Есть скамейки')}${chk('curb', e.curb, 'Бордюр без съезда')}${chk('narrow', e.narrow, 'Узкий проход')}${chk('quiet', e.quiet, 'Тихий путь')}${chk('xnl', e.xnl, 'Закрыта вечером')}${chk('closed', ev.closed.includes(S.sel.i), 'Перекрыта сейчас')}</div>`;
    }
    if (S.sel.kind === 'building') {
      const b = s;
      return `<div class="ed-hd"><h3>${icon('building')}Здание</h3>${del}</div>
        ${field('Название', inp('name', b.name, 'maxlength="80"'))}
        ${field('Тип', sel('kind', BUILDING_KINDS, b.kind))}
        <div class="row2">${field('Нижний этаж', `<select data-k="lo">${[-3, -2, -1, 0, 1, 2, 3, 4, 5].map((l) => `<option value="${l}"${l === b.levels[0] ? ' selected' : ''}>${floorShort(l)}</option>`).join('')}</select>`)}${field('Верхний этаж', `<select data-k="hi">${[-3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8].map((l) => `<option value="${l}"${l === b.levels[1] ? ' selected' : ''}>${floorShort(l)}</option>`).join('')}</select>`)}</div>
        <div class="row2">${field('Ширина', inp('w', Math.round(b.w), 'type="number" min="6" max="1000"'))}${field('Глубина', inp('h', Math.round(b.h), 'type="number" min="6" max="620"'))}</div>
        <div class="row2">${field('Поворот, °', inp('rot', Math.round(b.rot || 0), 'type="number" min="-180" max="360" step="5"'))}${field('Цвет', `<input type="color" data-k="color" value="${esc(b.color)}">`)}</div>
        ${field('Описание', `<textarea data-k="desc" maxlength="300" rows="2">${esc(b.desc)}</textarea>`)}
        ${field('Часы работы', inp('hours', b.hours, 'maxlength="40"'))}
        <p class="hint">Стены и двери строятся автоматически: дверь появляется там, где дорожка пересекает контур здания. Точки внутри здания при перемещении едут вместе с ним.</p>`;
    }
    if (S.sel.kind === 'zone') {
      const z = s;
      return `<div class="ed-hd"><h3>${icon('zone')}Зона</h3>${del}</div>${field('Тип', sel('k', ZONE_KINDS, z.k))}
        <div class="row2">${field('Ширина', inp('w', Math.round(z.w), 'type="number" min="4"'))}${field('Глубина', inp('h', Math.round(z.h), 'type="number" min="4"'))}</div>
        ${field('Поворот, °', inp('rot', Math.round(z.rot || 0), 'type="number" step="5"'))}${chk('round', z.round, 'Овальная')}`;
    }
    const p = s;
    return `<div class="ed-hd"><h3>${icon('tree')}Объект</h3>${del}</div>${field('Тип', sel('k', PROP_KINDS, p.k))}
      <div class="row2">${field('Поворот, °', inp('rot', Math.round(p.rot || 0), 'type="number" step="15"'))}${field('Масштаб', inp('s', p.s, 'type="number" min="0.3" max="4" step="0.1"'))}</div>`;
  };
  const panelEvent = () => `
    ${field('Название', `<input class="input" data-ev="name" value="${esc(ev.name)}" maxlength="80">`)}
    ${field('Категория', `<select data-ev="category">${Object.entries(CATS).map(([k, v]) => `<option value="${k}"${k === ev.category ? ' selected' : ''}>${v}</option>`).join('')}</select>`)}
    <div class="row3">${field('Дата', `<input class="input" type="date" data-ev="date" value="${esc(ev.date)}">`)}${field('Начало', `<input class="input" type="time" data-ev="start" value="${clock(ev.start)}">`)}${field('Конец', `<input class="input" type="time" data-ev="endT" value="${ev.endT != null ? clock(ev.endT) : ''}">`)}</div>
    <div class="row2">${field('Место', `<input class="input" data-ev="place" value="${esc(ev.place)}" maxlength="80">`)}${field('Город', `<input class="input" data-ev="city" value="${esc(ev.city)}" maxlength="40">`)}</div>
    ${field('Организатор', `<input class="input" data-ev="org" value="${esc(ev.org)}" maxlength="60">`)}
    ${field('Сайт или билеты', `<input class="input" type="url" data-ev="link" value="${esc(ev.link)}" placeholder="https://">`)}
    ${field('Описание', `<textarea data-ev="desc" maxlength="400" rows="3">${esc(ev.desc)}</textarea>`)}
    <div class="row2">${field('Ширина территории, м', `<input class="input" type="number" data-ev="widthM" value="${Math.round(ev.widthM)}" min="50" max="5000">`)}${field('Рекомендуемое время, мин', `<input class="input" type="number" data-ev="limit" value="${ev.limit || ''}" min="5" max="1440" placeholder="нет">`)}</div>
    <p class="hint">Ширина задаёт масштаб: план 1000 единиц = указанное число метров. От неё зависят длины дорожек, время в пути и размеры 3D-сцены.</p>`;
  const panelCheck = () => {
    const c = evCheck(ev);
    return `<div class="ed-hd"><h3>${c.ok ? icon('check') + 'Можно публиковать' : icon('alert') + 'Есть ошибки'}</h3></div>
      <ul class="ed-check">${c.out.map(([k, t]) => `<li class="c-${k}">${icon(k === 'ok' ? 'check' : k === 'bad' ? 'x' : 'info')}<span>${esc(t)}</span></li>`).join('')}</ul>
      <p class="hint">Ошибки (красные) блокируют публикацию. Замечания помогают сделать карту удобнее, особенно для гостей на колясках.</p>`;
  };

  /* ---------- render ---------- */
  const renderTop = () => {
    const nm = $('#edName');
    if (document.activeElement !== nm) nm.value = ev.name;
    $('#edUndo').disabled = !undo.length;
    $('#edRedo').disabled = !redo.length;
    const stored = id && store.get(id);
    $('#edStatus').innerHTML = S.dirty ? `<span class="dot warn"></span>Есть несохранённые изменения` : stored ? (stored.published ? `<span class="dot ok"></span>Опубликовано` : `<span class="dot"></span>Черновик сохранён`) : `<span class="dot"></span>Новая карта`;
    $('#edPub').innerHTML = stored && stored.published ? `${icon('flag')}Сохранить и обновить` : `${icon('flag')}Опубликовать`;
    const c = evCheck(ev), bad = c.out.filter((x) => x[0] === 'bad').length;
    $('#edBad').hidden = !bad;
    $('#edBad').textContent = bad;
  };
  const renderTools = () => {
    root.querySelectorAll('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === S.tool));
    let o = '';
    if (S.tool === 'place') o = `<label class="ed-opt">Категория<select data-opt="placeType">${Object.entries(TYPES).map(([k, t]) => `<option value="${k}"${k === S.placeType ? ' selected' : ''}>${t.label}</option>`).join('')}</select></label>`;
    else if (S.tool === 'zone') o = `<label class="ed-opt">Зона<select data-opt="zoneKind">${Object.entries(ZONE_KINDS).map(([k, t]) => `<option value="${k}"${k === S.zoneKind ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
    else if (S.tool === 'prop') o = `<label class="ed-opt">Объект<select data-opt="propKind">${Object.entries(PROP_KINDS).map(([k, t]) => `<option value="${k}"${k === S.propKind ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
    else if (S.tool === 'stairs' || S.tool === 'ramp') o = `<div class="seg sm"><button data-dir="1" aria-pressed="${S.dir === 1}">${icon('arrow')}Вверх</button><button data-dir="-1" aria-pressed="${S.dir === -1}">Вниз</button></div>`;
    else if (S.tool === 'link') o = `<label class="ed-opt">Связь<select data-opt="linkKind"><option value="stairs"${S.linkKind === 'stairs' ? ' selected' : ''}>Лестница</option><option value="elevator"${S.linkKind === 'elevator' ? ' selected' : ''}>Лифт</option><option value="ramp"${S.linkKind === 'ramp' ? ' selected' : ''}>Пандус</option></select></label>${S.link ? `<span class="pill blue">Первая точка выбрана — переключите этаж</span>` : ''}`;
    o += `<label class="check ed-ghost"><input type="checkbox" data-opt="ghost"${S.ghost ? ' checked' : ''}>Соседние этажи</label>`;
    $('#edOpts').innerHTML = o;
    $('#edHint').textContent = S.view === '2d' ? HINT[S.tool] : 'В 3D выберите площадку, вход или здание и тяните его. Щелчок по пустому месту снимает выбор. Новые точки и дорожки добавляйте на плане.';
    const hint = $('#edHint');
    hint.classList.remove('quiet');
    clearTimeout(hintT);
    hintT = setTimeout(() => hint.classList.add('quiet'), 6000);
    $('#edSvgWrap').dataset.tool = S.tool;
  };
  const renderFloors = () => {
    $('#edFloors').innerHTML = levels().slice().reverse().map((l) => `<button data-floor="${l}" aria-pressed="${l === S.level}" title="${esc(floorName(ev, l))}"><b>${floorShort(l)}</b><span>${esc(floorName(ev, l))}</span></button>`).join('');
  };
  const renderPane = () => {
    root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === S.tab));
    const pane = $('#edPane');
    const a = document.activeElement;
    if (a && pane.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') && a.type !== 'checkbox') return; // don't steal focus while typing
    pane.innerHTML = S.tab === 'event' ? panelEvent() : S.tab === 'check' ? panelCheck() : panelProps();
  };
  const sync3D = () => {
    if (!view) return;
    clearTimeout(rebuildT);
    rebuildT = setTimeout(() => {
      if (dead || !view) return;
      try {
        view.setEvent(ev, buildModel(ev));
        if (view.floor !== null && view.floor !== S.level) view.setFloor(S.level);
        view.setEditSelection(S.sel && ['node', 'building'].includes(S.sel.kind) ? { kind: S.sel.kind, id: S.sel.id } : null);
        view.setClosed(new Set(ev.closed));
      } catch (e) { console.error(e); }
    }, 120);
  };
  const renderAll = () => {
    renderTop();
    renderTools();
    renderFloors();
    drawSVG();
    renderPane();
    sync3D();
  };

  /* ---------- pointer interaction on the plan ---------- */
  const pt = (e) => {
    const p = svg.createSVGPoint();
    p.x = e.clientX;
    p.y = e.clientY;
    const m = svg.getScreenCTM();
    const r = m ? p.matrixTransform(m.inverse()) : { x: 0, y: 0 };
    return { x: clamp(r.x, 0, PLAN_W), y: clamp(r.y, 0, PLAN_H) };
  };
  const hitOf = (t) => {
    const g = t.closest('[data-node],[data-edge],[data-building],[data-zone],[data-prop],[data-h]');
    if (!g) return null;
    if (g.dataset.h) return { kind: 'handle', h: g.dataset.h };
    if (g.dataset.node) return { kind: 'node', id: g.dataset.node };
    if (g.dataset.edge != null) return { kind: 'edge', i: +g.dataset.edge };
    if (g.dataset.building) return { kind: 'building', id: g.dataset.building };
    if (g.dataset.zone) return { kind: 'zone', id: g.dataset.zone };
    return { kind: 'prop', id: g.dataset.prop };
  };
  const select = (s) => {
    S.sel = s;
    if (S.tab !== 'props') S.tab = 'props';
    renderAll();
  };

  const connector = (kind, p) => {
    const L = S.level, b = bAt(p.x, p.y, L);
    const name = { stairs: 'Лестница', elevator: 'Лифт', ramp: 'Пандус' }[kind];
    if (kind === 'elevator') {
      const lo = b ? b.levels[0] : Math.min(L, L + S.dir), hi = b ? b.levels[1] : Math.max(L, L + S.dir);
      if (lo === hi) { toast('У здания один этаж — задайте ему несколько этажей в свойствах', true); return; }
      let prev = null, first = null;
      for (let l = lo; l <= hi; l++) {
        const n = addNode('cross', p.x, p.y, { floor: l, n: name + ' ' + floorShort(l), type: 'elevator' });
        if (b) n.b = b.id;
        if (l === L) first = n;
        if (prev) addEdge(prev.id, n.id, { kind: 'elevator', name });
        prev = n;
      }
      S.sel = { kind: 'node', id: first.id };
      return;
    }
    const L2 = L + S.dir;
    const off = kind === 'ramp' ? 60 : 18;
    const a = addNode('cross', p.x, p.y, { n: name, type: kind });
    const bn = addNode('cross', clamp(p.x + off, 0, PLAN_W), p.y, { floor: L2, n: name, type: kind });
    if (b && L2 >= b.levels[0] && L2 <= b.levels[1]) bn.b = b.id;
    addEdge(a.id, bn.id, { kind, name, st: kind === 'stairs' ? 1 : 0 });
    if (L2 > levels().slice(-1)[0] || L2 < levels()[0]) extraFloors.add(L2);
    S.sel = { kind: 'node', id: a.id };
    toast(`${name}: точка на этаже ${floorShort(L2)} создана — переключите этаж, чтобы соединить её дорожками`);
  };

  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const p = pt(e), hit = hitOf(e.target), t = S.tool;
    svg.setPointerCapture(e.pointerId);
    if (t === 'select') {
      if (hit && hit.kind === 'handle') {
        const s = findSel();
        drag = { mode: hit.h, start: p, orig: { ...s }, snap: snapshot() };
        return;
      }
      if (!hit) { if (S.sel) select(null); drag = { mode: 'none' }; return; }
      if (hit.kind === 'edge') { select(hit); drag = { mode: 'none' }; return; }
      const same = S.sel && S.sel.kind === hit.kind && S.sel.id === hit.id;
      if (!same) { S.sel = hit; S.tab = 'props'; renderAll(); }
      const o = findSel();
      const inner = hit.kind === 'building' ? ev.nodes.filter((n) => n.b === o.id).map((n) => [n, n.x, n.y]) : [];
      const innerP = hit.kind === 'building' ? ev.props.filter((pp) => inRect(o, pp.x, pp.y)).map((pp) => [pp, pp.x, pp.y]) : [];
      drag = { mode: 'move', start: p, ox: o.x, oy: o.y, inner: inner.concat(innerP), snap: snapshot(), moved: false };
      return;
    }
    if (t === 'place' || t === 'gate' || t === 'cross') {
      if (hit && hit.kind === 'node') { select(hit); return; }
      commit(() => { const n = addNode(t, p.x, p.y); S.sel = { kind: 'node', id: n.id }; });
      return;
    }
    if (t === 'path') {
      let target = hit && hit.kind === 'node' ? hit.id : null;
      if (!target) {
        commit(() => {
          const n = addNode('cross', p.x, p.y);
          if (S.path) addEdge(S.path, n.id);
          S.path = n.id;
        });
        drag = { mode: 'rubber', cursor: p };
        return;
      }
      if (!S.path) { S.path = target; drawSVG(); drag = { mode: 'rubber', cursor: p }; return; }
      if (S.path === target) { S.path = null; drawSVG(); return; }
      const A = nodeById(S.path), B = nodeById(target);
      if ((A.floor || 0) !== (B.floor || 0)) { toast('Точки на разных этажах соединяются лестницей, лифтом или пандусом (инструмент «Связать»)', true); return; }
      if (hasEdge(S.path, target)) { S.path = target; drawSVG(); return; }
      commit(() => { addEdge(S.path, target); S.path = target; });
      drag = { mode: 'rubber', cursor: p };
      return;
    }
    if (t === 'stairs' || t === 'ramp' || t === 'elevator') {
      commit(() => connector(t, p));
      return;
    }
    if (t === 'link') {
      if (!hit || hit.kind !== 'node') { toast('Нажмите на точку'); return; }
      if (!S.link) { S.link = hit.id; renderAll(); return; }
      const A = nodeById(S.link), B = nodeById(hit.id);
      if (!A || A.id === B.id) { S.link = null; renderAll(); return; }
      if ((A.floor || 0) === (B.floor || 0)) { toast('Вторая точка должна быть на другом этаже. Для одного этажа используйте «Дорожку».', true); return; }
      commit(() => {
        addEdge(A.id, B.id, { kind: S.linkKind, name: { stairs: 'Лестница', elevator: 'Лифт', ramp: 'Пандус' }[S.linkKind], st: S.linkKind === 'stairs' ? 1 : 0 });
        if (!A.type && A.k === 'cross') A.type = S.linkKind;
        if (!B.type && B.k === 'cross') B.type = S.linkKind;
        S.link = null;
      });
      return;
    }
    if (t === 'building' || t === 'zone') { drag = { mode: 'rect', rect: { x0: snap(p.x), y0: snap(p.y), x1: snap(p.x), y1: snap(p.y) } }; return; }
    if (t === 'prop') {
      commit(() => { const pr = { id: uid('pr'), k: S.propKind, x: snap(p.x), y: snap(p.y), rot: 0, s: 1 }; ev.props.push(pr); S.sel = { kind: 'prop', id: pr.id }; });
    }
  });
  svg.addEventListener('pointermove', (e) => {
    const p = pt(e);
    if (S.tool === 'path' && S.path) { drag = drag || { mode: 'rubber' }; drag.cursor = p; drawSVG(); return; }
    if (!drag) return;
    const s = findSel();
    if (drag.mode === 'move' && s) {
      const dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      s.x = clamp(snap(drag.ox + dx), 0, PLAN_W);
      s.y = clamp(snap(drag.oy + dy), 0, PLAN_H);
      const rdx = s.x - drag.ox, rdy = s.y - drag.oy;
      drag.inner.forEach(([o, x, y]) => { o.x = clamp(x + rdx, 0, PLAN_W); o.y = clamp(y + rdy, 0, PLAN_H); });
      drawSVG();
    } else if (drag.mode === 'size' && s) {
      const a = (-(s.rot || 0) * Math.PI) / 180, dx = p.x - s.x, dy = p.y - s.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a), ly = dx * Math.sin(a) + dy * Math.cos(a);
      s.w = clamp(snap(Math.abs(lx) * 2), 6, 1000);
      s.h = clamp(snap(Math.abs(ly) * 2), 6, 620);
      drag.moved = true;
      drawSVG();
    } else if (drag.mode === 'rot' && s) {
      let deg = (Math.atan2(p.y - s.y, p.x - s.x) * 180) / Math.PI + 90;
      if (!e.shiftKey) deg = Math.round(deg / 15) * 15;
      s.rot = ((deg % 360) + 360) % 360;
      drag.moved = true;
      drawSVG();
    } else if (drag.mode === 'rect') {
      drag.rect.x1 = snap(p.x);
      drag.rect.y1 = snap(p.y);
      drawSVG();
    }
  });
  svg.addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (['move', 'size', 'rot'].includes(d.mode) && d.moved) {
      undo.push(d.snap);
      redo.length = 0;
      S.dirty = true;
      /* re-attach nodes to whichever building they now stand in */
      if (S.sel.kind === 'node') { const n = findSel(); const b = bAt(n.x, n.y, n.floor || 0); if (b) n.b = b.id; else delete n.b; }
      renderAll();
    } else if (d.mode === 'rect') {
      const r = d.rect, w = Math.abs(r.x1 - r.x0), h = Math.abs(r.y1 - r.y0);
      if (w < 12 || h < 12) { drawSVG(); return; }
      const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2;
      commit(() => {
        if (S.tool === 'building') {
          const b = { id: uid('b'), name: 'Здание ' + (ev.buildings.length + 1), x: cx, y: cy, w, h, rot: 0, levels: [S.level, S.level], kind: 'block', color: '#e3ddd3', desc: '', hours: '' };
          ev.buildings.push(b);
          ev.nodes.forEach((n) => { if ((n.floor || 0) === S.level && !n.b && inRect(b, n.x, n.y)) n.b = b.id; });
          S.sel = { kind: 'building', id: b.id };
        } else {
          const z = { id: uid('z'), k: S.zoneKind, x: cx, y: cy, w, h, rot: 0, round: S.zoneKind === 'water' ? 1 : 0 };
          ev.zones.push(z);
          S.sel = { kind: 'zone', id: z.id };
        }
        S.tool = 'select';
      });
    } else if (d.mode !== 'rubber') drawSVG();
  });
  svg.addEventListener('dblclick', (e) => {
    const hit = hitOf(e.target);
    if (S.tool === 'path') { S.path = null; drawSVG(); }
    if (hit && hit.kind === 'building' && S.tool === 'select') {
      const b = findSel();
      if (b && b.levels[1] > b.levels[0]) { S.level = clamp(S.level + 1, b.levels[0], b.levels[1]); renderAll(); }
    }
  });

  /* ---------- property edits ---------- */
  const applyProp = (k, t) => {
    const s = findSel();
    if (!s) return;
    const val = t.type === 'checkbox' ? t.checked : t.value;
    commit(() => {
      const sk = S.sel.kind;
      if (sk === 'node') {
        if (k === 'k') {
          s.k = val;
          if (val === 'place') { s.type = s.type && TYPES[s.type] ? s.type : S.placeType; if (!s.n) s.n = TYPES[s.type].label; }
          else if (!['stairs', 'elevator', 'ramp'].includes(s.type)) delete s.type;
        } else if (k === 'v') s.v = clamp(Math.round(+val || 20), 5, 600);
        else if (k === 'fx') { const m = parseT(val); s.fx = m == null ? null : m; }
        else if (k === 'z') s.z = clamp(Math.round((+val || 0) * 10) / 10, -50, 200);
        else if (k === 'x' || k === 'y') s[k] = clamp(+val || 0, 0, k === 'x' ? PLAN_W : PLAN_H);
        else if (k === 'floor') {
          const l = +val;
          const nm = N();
          const badLink = ev.edges.find((e) => (e.a === s.id || e.b === s.id) && !VERTICAL.has(kindOf(e, nm[e.a], nm[e.b])));
          s.floor = l;
          if (badLink) toast('Обычные дорожки этой точки теперь соединяют разные этажи — замените их лестницей или лифтом', true);
          S.level = l;
        } else if (k === 'acts') s.acts = val.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8);
        else s[k] = val;
        if (['x', 'y', 'floor'].includes(k)) { const b = bAt(s.x, s.y, s.floor || 0); if (b) s.b = b.id; else delete s.b; }
      } else if (sk === 'edge') {
        if (k === 'closed') {
          const i = S.sel.i, set = new Set(ev.closed);
          if (val) set.add(i); else set.delete(i);
          ev.closed = [...set].sort((a, b) => a - b);
        } else if (k === 'kind') { s.kind = val; s.st = val === 'stairs' ? 1 : 0; }
        else if (k === 'len') s.len = +val > 0 ? Math.round(+val) : null;
        else if (['lit', 'bench', 'curb', 'narrow', 'quiet', 'xnl'].includes(k)) s[k] = val ? 1 : 0;
        else s[k] = val;
      } else if (sk === 'building') {
        if (k === 'lo' || k === 'hi') {
          const lo = k === 'lo' ? +val : s.levels[0], hi = k === 'hi' ? +val : s.levels[1];
          s.levels = [Math.min(lo, hi), Math.max(lo, hi)];
        } else if (['w', 'h', 'rot'].includes(k)) s[k] = +val || s[k];
        else s[k] = val;
        if (['w', 'h', 'rot', 'lo', 'hi'].includes(k)) ev.nodes.forEach((n) => { const b = bAt(n.x, n.y, n.floor || 0); if (b) n.b = b.id; else if (n.b === s.id) delete n.b; });
      } else if (sk === 'zone') {
        if (k === 'round') s.round = val ? 1 : 0;
        else if (['w', 'h', 'rot'].includes(k)) s[k] = +val || s[k];
        else s[k] = val;
      } else if (sk === 'prop') {
        if (k === 'rot') s.rot = +val || 0;
        else if (k === 's') s.s = clamp(+val || 1, 0.3, 4);
        else s[k] = val;
      }
    }, true);
  };
  const applyEv = (k, v) => {
    commit(() => {
      if (k === 'start') { const m = parseT(v); if (m != null) ev.start = m; }
      else if (k === 'endT') ev.endT = parseT(v);
      else if (k === 'widthM') ev.widthM = clamp(+v || 400, 50, 5000);
      else if (k === 'limit') ev.limit = +v >= 5 ? Math.min(1440, Math.round(+v)) : null;
      else ev[k] = v;
    }, true);
  };
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.k) applyProp(t.dataset.k, t);
    else if (t.dataset.ev) applyEv(t.dataset.ev, t.value);
    else if (t.dataset.floorName != null) {
      const l = +t.dataset.floorName, name = t.value.trim().slice(0, 40) || defaultFloorName(l);
      commit(() => {
        const f = ev.floors.find((x) => x.level === l);
        if (f) f.name = name; else ev.floors.push({ level: l, name });
        ev.floors.sort((a, b) => a.level - b.level);
      });
    } else if (t.dataset.opt) {
      if (t.dataset.opt === 'ghost') S.ghost = t.checked;
      else S[t.dataset.opt] = t.value;
      if (t.dataset.opt === 'placeType' || t.dataset.opt === 'ghost') renderAll();
    } else if (t.id === 'edImport') importFile(t);
  });
  $('#edName').addEventListener('change', (e) => applyEv('name', e.target.value.trim().slice(0, 80)));

  /* ---------- toolbar & actions ---------- */
  const setTool = (t) => {
    S.tool = t;
    S.path = null;
    S.link = t === 'link' ? S.link : null;
    if (S.view === '3d' && t !== 'select') setView('2d');
    renderAll();
  };
  const setView = async (v) => {
    S.view = v;
    root.querySelectorAll("[data-edview]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.edview === v));
    $('#edSvgWrap').hidden = v !== '2d';
    $('#ed3d').hidden = v !== '3d';
    renderTools();
    if (v === '3d' && !view) await init3D();
    else if (v === '3d') { view.resize(); sync3D(); }
  };
  const init3D = async () => {
    const MapView = await loadMapView();
    const box = $('#ed3d');
    if (dead) return;
    if (!MapView) { $('#ed3dLoad').innerHTML = `${icon('alert')}<span>WebGL недоступен в этом браузере. Редактируйте план в 2D — гости без WebGL тоже увидят схему.</span>`; return; }
    $('#ed3dLoad').remove();
    view = new MapView(box, { theme: theme(), editable: true });
    view.setEvent(ev, buildModel(ev));
    if (ev.buildings.length) view.setCutaway(true);
    view.setFloor(S.level === 0 && !ev.buildings.length ? null : S.level);
    const bar = document.createElement('div');
    bar.className = 'map-tools ed-3dtools';
    bar.innerHTML = `<button class="icon-btn" data-3d="persp" title="Перспектива">${icon('cube')}</button><button class="icon-btn" data-3d="iso" title="Изометрия">${icon('iso')}</button><button class="icon-btn" data-3d="all" title="Все этажи">${icon('layers')}</button><button class="icon-btn" data-3d="explode" title="Разнести этажи">${icon('explode')}</button><button class="icon-btn" data-3d="reset" title="Сбросить вид">${icon('target')}</button>`;
    box.appendChild(bar);
    bar.addEventListener('click', (e) => {
      const b = e.target.closest('[data-3d]');
      if (!b) return;
      const a = b.dataset['3d'];
      if (a === 'persp' || a === 'iso') view.setProjection(a);
      else if (a === 'all') view.setFloor(null);
      else if (a === 'explode') view.setExplode(!view.explodeTarget);
      else view.resetView();
    });
    view.on('pick', (p) => {
      S.sel = p ? (p.kind === 'node' ? { kind: 'node', id: p.id } : { kind: 'building', id: p.id }) : null;
      const n = S.sel && S.sel.kind === 'node' ? nodeById(S.sel.id) : null;
      if (n) S.level = n.floor || 0;
      S.tab = 'props';
      view.setEditSelection(S.sel);
      renderTop(); renderFloors(); renderPane(); drawSVG();
    });
    let dsnap = null;
    view.on('drag', (d) => {
      if (!dsnap) dsnap = snapshot();
      const o = d.kind === 'node' ? nodeById(d.id) : ev.buildings.find((b) => b.id === d.id);
      if (!o) return;
      const nx = clamp(snap(d.x), 0, PLAN_W), ny = clamp(snap(d.y), 0, PLAN_H);
      if (d.kind === 'building') {
        const dx = nx - o.x, dy = ny - o.y;
        ev.nodes.forEach((n) => { if (n.b === o.id) { n.x += dx; n.y += dy; } });
      }
      o.x = nx; o.y = ny;
    });
    view.on('dragend', () => {
      if (!dsnap) return;
      undo.push(dsnap);
      redo.length = 0;
      dsnap = null;
      S.dirty = true;
      const s = findSel();
      if (s && S.sel.kind === 'node') { const b = bAt(s.x, s.y, s.floor || 0); if (b) s.b = b.id; else delete s.b; }
      renderAll();
    });
    view.on('floor', (l) => { if (l != null && l !== S.level) { S.level = l; renderFloors(); drawSVG(); renderPane(); } });
    view.setEditSelection(S.sel && ['node', 'building'].includes(S.sel.kind) ? S.sel : null);
  };
  const doUndo = () => { if (!undo.length) return; redo.push(snapshot()); ev = JSON.parse(undo.pop()); S.dirty = true; if (!findSel()) S.sel = null; renderAll(); };
  const doRedo = () => { if (!redo.length) return; undo.push(snapshot()); ev = JSON.parse(redo.pop()); S.dirty = true; if (!findSel()) S.sel = null; renderAll(); };
  const deleteSel = () => {
    if (!S.sel) return;
    const s = S.sel;
    commit(() => {
      if (s.kind === 'node') removeNode(s.id);
      else if (s.kind === 'edge') removeEdges((e, i) => i === s.i);
      else if (s.kind === 'building') { ev.buildings = ev.buildings.filter((b) => b.id !== s.id); ev.nodes.forEach((n) => { if (n.b === s.id) delete n.b; }); }
      else if (s.kind === 'zone') ev.zones = ev.zones.filter((z) => z.id !== s.id);
      else ev.props = ev.props.filter((p) => p.id !== s.id);
      S.sel = null;
    });
  };
  const save = (publish) => {
    const c = evCheck(ev);
    if (!String(ev.name).trim()) { toast('Укажите название мероприятия', true); $('#edName').focus(); return false; }
    if (publish && !c.ok) { S.tab = 'check'; renderAll(); toast('Исправьте ошибки перед публикацией', true); return false; }
    const prev = id && store.get(id);
    const nid = id || newId();
    try {
      store.write((evs) => {
        const raw = rawCopy(ev);
        evs[nid] = { ...raw, owner: u.id, published: publish ? true : prev ? prev.published && c.ok : false, featured: false, popularity: prev ? prev.popularity : 0, created: prev ? prev.created : Date.now(), updated: Date.now() };
      });
    } catch (x) {
      toast('Не удалось сохранить: хранилище браузера заполнено. Удалите старые мероприятия или экспортируйте карту в файл.', true);
      return false;
    }
    S.dirty = false;
    const wasNew = !id;
    id = nid;
    ev = clean(JSON.parse(JSON.stringify(store.get(id))), id);
    toast(publish ? 'Опубликовано — гости уже видят изменения' : prev && prev.published && !c.ok ? 'Сохранено. Публикация снята: на карте есть ошибки' : 'Черновик сохранён');
    if (wasNew) history.replaceState(null, '', '#edit-' + id);
    renderAll();
    return true;
  };
  const importFile = (inputEl) => {
    const f = inputEl.files[0];
    inputEl.value = '';
    if (!f) return;
    if (f.size > 3000000) return toast('Файл слишком большой', true);
    f.text().then((t) => {
      let j;
      try { j = JSON.parse(t); } catch (x) { j = null; }
      const c = clean(j && (j.event || j), id || 'new');
      if (!c || !c.nodes.length) return toast('Это не файл мероприятия Фестмаршрута', true);
      commit(() => { ev = { ...c, id: id || 'new', owner: ev.owner }; S.sel = null; S.level = 0; });
      toast('Карта загружена из файла. Сохраните, чтобы не потерять.');
    });
  };
  let delArmed = false;
  root.addEventListener('click', (e) => {
    const t = e.target;
    let b;
    if ((b = t.closest('[data-tool]'))) setTool(b.dataset.tool);
    else if ((b = t.closest("[data-edview]"))) setView(b.dataset.edview);
    else if ((b = t.closest('[data-floor]'))) { S.level = +b.dataset.floor; S.path = null; if (view && S.view === '3d') view.setFloor(S.level); renderAll(); }
    else if ((b = t.closest('[data-goto-floor]'))) { S.level = +b.dataset.gotoFloor; renderAll(); }
    else if ((b = t.closest('[data-add-floor]'))) {
      const lv = levels(), l = +b.dataset.addFloor > 0 ? lv[lv.length - 1] + 1 : lv[0] - 1;
      extraFloors.add(l);
      commit(() => { if (!ev.floors.find((f) => f.level === l)) ev.floors.push({ level: l, name: defaultFloorName(l) }); ev.floors.sort((a, c) => a.level - c.level); });
      S.level = l;
      renderAll();
      toast(`Добавлен уровень ${floorShort(l)}. Расширьте здание на этот этаж или поставьте точки.`);
    }
    else if ((b = t.closest('[data-tab]'))) { S.tab = b.dataset.tab; renderPane(); root.querySelectorAll('[data-tab]').forEach((x) => x.setAttribute('aria-selected', x === b)); }
    else if ((b = t.closest('[data-dir]'))) { S.dir = +b.dataset.dir; renderTools(); }
    else if ((b = t.closest('[data-sel-edge]'))) select({ kind: 'edge', i: +b.dataset.selEdge });
    else if (t.closest('[data-del]')) deleteSel();
    else if (t.closest('#edUndo')) doUndo();
    else if (t.closest('#edRedo')) doRedo();
    else if (t.closest('#edCheck')) { S.tab = 'check'; renderAll(); }
    else if (t.closest('#edSave')) save(false);
    else if (t.closest('#edPub')) save(true);
    else if (t.closest('#edExport')) download(safeName(ev.name) + '.festroute.json', exportJSON(ev));
    else if (t.closest('#edDemo')) {
      const d = BUILTIN[0];
      commit(() => { const c = clean(JSON.parse(JSON.stringify(d)), id || 'new'); ev = { ...c, name: ev.name || d.name, published: false }; S.sel = null; S.level = 0; });
      toast('Загружен демо-фестиваль: три уровня, лестницы, лифт и пандус');
    } else if ((b = t.closest('#edDel'))) {
      if (!delArmed) { delArmed = true; b.innerHTML = 'Точно удалить?'; setTimeout(() => { delArmed = false; if (b.isConnected) b.innerHTML = icon('trash') + 'Удалить'; }, 3000); return; }
      try { store.write((evs) => { delete evs[id]; }); } catch (x) { /* ignore */ }
      S.dirty = false;
      toast('Мероприятие удалено');
      location.hash = '#org';
    }
  });
  const onKey = (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); e.shiftKey ? doRedo() : doUndo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !typing) { e.preventDefault(); doRedo(); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(false); return; }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { S.path = null; S.link = null; drag = null; if (S.tool !== 'select') setTool('select'); else select(null); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.sel) { e.preventDefault(); deleteSel(); return; }
    const tk = TOOLS.find((x) => x[3].toLowerCase() === e.key.toLowerCase());
    if (tk) setTool(tk[0]);
    if (S.sel && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) && S.sel.kind !== 'edge') {
      e.preventDefault();
      const st = e.shiftKey ? 20 : SNAP, s = findSel();
      commit(() => {
        const dx = e.key === 'ArrowLeft' ? -st : e.key === 'ArrowRight' ? st : 0, dy = e.key === 'ArrowUp' ? -st : e.key === 'ArrowDown' ? st : 0;
        s.x = clamp(s.x + dx, 0, PLAN_W);
        s.y = clamp(s.y + dy, 0, PLAN_H);
        if (S.sel.kind === 'building') ev.nodes.forEach((n) => { if (n.b === s.id) { n.x += dx; n.y += dy; } });
      }, true);
    }
  };
  document.addEventListener('keydown', onKey);
  const onBefore = (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', onBefore);

  renderAll();
  if (!id) { S.tab = 'event'; renderPane(); $('#edName').focus(); }
  app.hooks.theme = (t) => view?.setTheme(t);
  return () => {
    dead = true;
    clearTimeout(rebuildT);
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('beforeunload', onBefore);
    view?.dispose();
  };
}
