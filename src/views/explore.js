/* Explore: the district map as the home screen. 3D map of the real EXPO area
   (OpenStreetMap), search, building / room / event cards, walking directions,
   events with filters, publishing your own events. Panel on the left on desktop,
   a bottom sheet on phones. */
import '../styles/explore.css';
import { esc } from '../core/util.js';
import { floorName } from '../core/model.js';
import { auth } from '../core/storage.js';
import { icon, toast, loadMapView, theme } from '../ui/ui.js';
import { DCATS, DCAT_COLOR, listDistrictEvents, getDistrictEvent, canEditDistrict, saveDistrictEvent, deleteDistrictEvent, matchWhen, whenText, hm, me } from '../district/events.js';
import { toPlan, onPlan } from '../district/geo.js';

const ACC = {
  real: ['OSM', 'ok', 'Контур и этажность — OpenStreetMap'],
  approx: ['≈ приблизительно', 'warn', 'Часть размеров оценена: см. описание'],
  demo: ['DEMO', 'bad', 'Демонстрационные данные'],
  user: ['Пользователь', 'blue', 'Опубликовано пользователем этого браузера'],
};
/* the overview moved to the homepage; #explore/profile still renders the profile card */
const TABS = [['events', 'События', 'calendar'], ['places', 'Места', 'building'], ['plan', 'План', 'clock'], ['route', 'Маршрут', 'route'], ['my', 'Мои', 'star']];
const ICON = { start: 'flag', finish: 'pin', straight: 'arrow', left: 'left', right: 'right', 'slight-left': 'left', 'slight-right': 'right', 'sharp-left': 'left', 'sharp-right': 'right', stairs: 'stairs', elevator: 'elevator', enter: 'door', exit: 'door', crossing: 'walk', walk: 'walk' };
const CAT_ICON = { it: 'chip', ai: 'spark', robotics: 'cube', education: 'star', business: 'ticket', science: 'star', exhibition: 'camera', conference: 'mic', hackathon: 'chip', entertainment: 'play', community: 'user' };
const m2 = (m) => (m >= 1000 ? (m / 1000).toFixed(2).replace('.', ',') + ' км' : Math.round(m) + ' м');
const evWord = (n) => (n % 10 === 1 && n % 100 !== 11 ? 'событие' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'события' : 'событий');
const pill = (acc) => { const a = ACC[acc] || ACC.demo; return `<span class="pill ${a[1]}" title="${esc(a[2])}">${esc(a[0])}</span>`; };

let X = null;
export async function mount(root, params, app) {
  X = new Explore(root, params, app);
  await X.init();
  app.hooks.theme = (t) => X && X.view && X.view.setTheme(t);
  app.hooks.identity = () => X && X.render();
  /* header links (#explore/events …) while the map is open: switch the panel, keep the scene */
  app.hooks.route = (p) => {
    if (!X || !X.ev) return false;
    X.form = null;
    if (p.ev) { X.select({ kind: 'event', id: p.ev }); return true; }
    X.tab = p.tab || 'events';
    X.sel = null;
    X.setSheet('half');
    X.render();
    return true;
  };
  return () => { X?.destroy(); X = null; };
}

class Explore {
  constructor(root, params, app) {
    this.root = root;
    this.params = params;
    this.app = app;
    this.tab = params.tab || 'events';
    this.sel = null; // {kind, id, ...}
    this.f = { when: '', price: '', cats: new Set(), q: '' };
    this.rt = { from: null, to: null, stepFree: false, res: null };
    this.pick = null; // 'from' | 'to' | 'pub' — waiting for a click on the map
    this.form = null;
    this.inside = null;
    this.sheet = matchMedia('(max-width: 820px)').matches ? 'peek' : 'half';
  }
  $(s) { return this.root.querySelector(s); }

  async init() {
    this.root.innerHTML = `<div class="xp" data-sheet="${this.sheet}">
      <section class="xp-map" aria-label="3D-карта района EXPO">
        <div class="xp-load" id="xpLoad"><div class="spinner"></div><span>Загружаем 3D-модель района…</span></div>
        <div class="xp-ctl" id="xpCtl" hidden>
          <button class="icon-btn" data-a="home" title="Весь район" aria-label="Весь район">${icon('target')}</button>
          <button class="icon-btn" data-a="locate" title="Моё местоположение" aria-label="Моё местоположение">${icon('nav')}</button>
          <button class="icon-btn" data-a="cut" title="Срез: этажи без крыш" aria-label="Срез" aria-pressed="false">${icon('cut')}</button>
          <hr>
          <button class="icon-btn" data-a="env" id="xpEnv" title="Освещение: день / зимняя ночь" aria-label="Освещение">${icon('sun')}</button>
          <button class="icon-btn" data-a="new" title="Создать событие" aria-label="Создать событие">${icon('plus')}</button>
        </div>
        <button class="btn xp-walkbtn" data-a="walkmenu" id="xpWalk" hidden>${icon('walk')}Прогуляться</button>
        <div class="xp-spawn" id="xpSpawn" hidden></div>
        <div class="xp-floors" id="xpFloors" hidden></div>
        <div class="xp-pickhint" id="xpPick" hidden></div>
        <div class="xp-tip" id="xpTip" role="status" hidden></div>
        <a class="xp-attr" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors · ODbL</a>
      </section>
      <aside class="xp-side" aria-label="Панель района">
        <button class="xp-grip" data-a="grip" aria-label="Развернуть или свернуть панель"><span></span></button>
        <div class="xp-search search">${icon('search')}<input class="input" id="xpQ" type="search" placeholder="Здание, аудитория, событие, остановка" autocomplete="off" aria-label="Поиск по району"><div class="xp-res" id="xpRes" hidden></div></div>
        <nav class="xp-tabs" role="tablist">${TABS.map(([id, t, ic]) => `<button role="tab" data-tab="${id}" aria-selected="${id === this.tab}">${icon(ic)}<span>${t}</span></button>`).join('')}</nav>
        <div class="xp-body" id="xpBody"><div class="skel" style="height:120px"></div></div>
      </aside>
    </div>`;
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.root.addEventListener('input', (e) => this.onInput(e));
    this.root.addEventListener('change', (e) => this.onChange(e));
    this.root.addEventListener('submit', (e) => { e.preventDefault(); if (e.target.id === 'pubForm') this.submitForm(e.target); });

    const D = await import('../district/district.js');
    const { makeNav } = await import('../nav/directions.js');
    if (!X || X !== this) return;
    this.D = D;
    this.ev = D.getDistrict();
    this.idx = D.searchIndex(this.ev);
    this.nav = makeNav(this.ev);
    this.byNode = new Map(this.ev.nodes.map((n) => [n.id, n]));
    this.render();
    await this.initMap();
    if (this.params.ev) this.select({ kind: 'event', id: this.params.ev });
  }

  async initMap() {
    const stage = this.$('.xp-map');
    let MapView = null;
    try { MapView = await loadMapView(); } catch (e) { console.error(e); }
    if (!X || X !== this) return;
    if (!MapView) return this.mapFailed('Ваш браузер не поддерживает WebGL.');
    try {
      this.view = new MapView(stage, { theme: theme(), env: this.envPref() });
      this.view.setEvent(this.ev, this.nav.M);
    } catch (e) {
      console.error(e);
      this.view = null;
      return this.mapFailed('Не удалось построить 3D-сцену.');
    }
    this.$('#xpLoad').classList.add('done');
    setTimeout(() => this.$('#xpLoad')?.remove(), 450);
    this.$('#xpCtl').hidden = false;
    this.$('#xpWalk').hidden = false;
    this.syncEnv();
    this.view.on('walk', (on) => {
      this.$('.xp').classList.toggle('walking', on);
      if (on) this.setSheet('peek');
      requestAnimationFrame(() => this.view?.resize());
    });
    this.view.on('walkstate', (st) => {
      if (st === 'on' || st === 'off') this.setWalkUI('idle');
      else if (st === 'loading') this.setWalkUI('loading');
      if (st === 'on') this.tip('walk');
      if (st === 'off') this.tip(null);
    });
    setTimeout(() => this.tip(this.tab === 'route' ? 'route' : 'map'), 900);
    this.setWalkUI('idle');
    this.preloadWalk();
    this.syncInset();
    this.onResize = () => this.syncInset();
    addEventListener('resize', this.onResize);
    this.view.on('pick', (p) => this.onPick(p));
    this.view.on('floor', () => this.renderFloors());
    this.view.on('contextlost', () => toast('3D-карта потеряла графический контекст. Обновите страницу.', true));
    this.markers();
    this.renderFloors(); // W&D: the floor layers are there as soon as the map is
  }
  envPref() {
    try { return localStorage.getItem('festroute-district-env') || (theme() === 'dark' ? 'night' : 'day'); } catch (e) { return 'day'; }
  }
  syncEnv() {
    const b = this.$('#xpEnv');
    if (!b || !this.view) return;
    const night = this.view.envName === 'night';
    b.innerHTML = icon(night ? 'moon' : 'sun');
    b.title = night ? 'Сейчас: зимняя ночь — переключить на день' : 'Сейчас: день — переключить на зимнюю ночь';
    b.setAttribute('aria-label', b.title);
  }
  /* ---------- «Прогуляться» ----------
     The walk is started from one place only (beginWalk) with an explicit state:
     idle → menu → loading → walking. Spawn points and the walk module are preloaded once
     the map is ready, so the menu opens instantly and a click always gives feedback. */
  preloadWalk() {
    import('../three/collide.js').then(({ spawnPoints }) => {
      if (!this.view) return;
      this.spawns = spawnPoints(this.ev, this.view.world);
    }).catch((e) => console.error(e));
    const idle = window.requestIdleCallback || ((f) => setTimeout(f, 800));
    idle(() => import('../three/walk.js').catch(() => {})); // warm the chunk; a failure shows up on start
  }
  setWalkUI(state, msg) {
    this.walkState = state;
    const btn = this.$('#xpWalk'), menu = this.$('#xpSpawn');
    if (!btn) return;
    const busy = state === 'loading';
    btn.disabled = busy;
    btn.classList.toggle('busy', busy);
    btn.setAttribute('aria-busy', String(busy));
    btn.innerHTML = busy ? '<span class="spin" aria-hidden="true"></span>Подготовка прогулки…' : `${icon('walk')}Прогуляться`;
    btn.setAttribute('aria-expanded', String(state === 'menu'));
    menu.hidden = state !== 'menu';
    if (state === 'error') toast(msg || 'Не удалось начать прогулку. Попробуйте ещё раз.', true);
  }
  walkMenu() {
    if (!this.view || this.walkState === 'loading' || this.view.walking) return;
    if (this.walkState === 'menu') return this.setWalkUI('idle');
    const el = this.$('#xpSpawn');
    const r = this.rt.res && !this.rt.res.err ? this.rt.res : null;
    const sp = this.spawns || [];
    el.innerHTML = `<b>Где начать прогулку?</b>
      ${r ? `<button data-a="walk" data-k="route">${icon('route')}С начала маршрута</button>` : ''}
      ${sp.map((p, i) => `<button data-a="walk" data-k="${i}">${icon('pin')}${esc(p.label)}</button>`).join('')}
      ${sp.length ? '' : '<span class="muted" style="padding:6px 8px">Точки старта ещё загружаются…</span>'}`;
    this.setWalkUI('menu');
    el.querySelector('button')?.focus();
  }
  startWalk(k) {
    if (k === 'route' && this.rt.res && !this.rt.res.err) return this.beginWalk({ start: this.rt.res.nodes[0] });
    const p = this.spawns && this.spawns[+k];
    if (p) return this.beginWalk({ spawn: p });
    this.setWalkUI('error', 'Точка старта не найдена.');
  }
  /** the only way into walk mode from the UI: guarded against repeated clicks, always gives feedback */
  async beginWalk(opts) {
    if (!this.view) return this.setWalkUI('error', '3D-карта не загружена — прогулка недоступна.');
    if (this.walkState === 'loading' || this.view.walking) return;
    this.setWalkUI('loading');
    try {
      const w = await this.view.enterWalk(opts);
      if (!w) this.setWalkUI('idle');
    } catch (e) {
      this.setWalkUI('error', `Не удалось начать прогулку: ${e && e.message ? e.message : 'ошибка 3D-сцены'}.`);
    }
  }
  mapFailed(why) {
    const l = this.$('#xpLoad');
    if (l) l.innerHTML = `<div class="xp-fail">${icon('alert')}<b>3D-карта недоступна</b><span>${esc(why)} Поиск, события и маршруты (текстом) работают в панели.</span></div>`;
  }
  destroy() {
    this.planUI?.destroy();
    if (this.onResize) removeEventListener('resize', this.onResize);
    this.view?.dispose();
    this.view = null;
  }

  /* ---------- events on the map (clustered by building when zoomed out) ---------- */
  filtered() {
    const f = this.f;
    return listDistrictEvents().filter((ev) =>
      matchWhen(ev, f.when) && (!f.price || ev.price === f.price) && (!f.cats.size || f.cats.has(ev.cat) || ev.sessions.some((s) => f.cats.has(s.cat))));
  }
  markers() {
    if (!this.view) return;
    const W = this.view.world, specs = [], perNode = new Map(), perB = new Map();
    this.filtered().forEach((ev) => ev.sessions.forEach((s) => {
      const n = s.place.node ? this.byNode.get(s.place.node) : null;
      const key = n ? n.id : s.place.b ? 'b:' + s.place.b : `p:${Math.round(s.place.x)}:${Math.round(s.place.y)}`;
      if (!perNode.has(key)) perNode.set(key, { n, place: s.place, evs: new Map() });
      perNode.get(key).evs.set(ev.id, ev);
      const bid = n ? n.b : s.place.b;
      if (bid) { if (!perB.has(bid)) perB.set(bid, new Map()); perB.get(bid).set(ev.id, ev); }
    }));
    perNode.forEach(({ n, place, evs }, key) => {
      const list = [...evs.values()], ev = list[0];
      const cat = ev.cat;
      let pos, level = 0, b = null;
      if (n) { const p = W.nodePos(n); pos = { x: p.x, y: p.y + 7, z: p.z }; level = n.floor || 0; b = n.b; }
      else if (place.b) return; // building-level sessions are shown by the cluster marker
      else { const q = W.toW(place.x, place.y); pos = { x: q.x, y: 6, z: q.z }; }
      specs.push({ id: 'ev:' + key, kind: 'event', ev: list.length === 1 ? ev.id : '', node: n ? n.id : '', text: list.length === 1 ? ev.title : `${list.length} ${evWord(list.length)}`, count: list.length, color: DCAT_COLOR[cat], icon: CAT_ICON[cat], level, b, always: !n, pos: () => pos, prio: 7 });
    });
    perB.forEach((evs, bid) => {
      const B = this.ev.buildings.find((x) => x.id === bid);
      if (!B) return;
      const top = B.sphere ? W.buildingBase(B) + B.sphere.h + B.sphere.R + 34 : W.floorY(B, B.levels[1]) + 40;
      const c = B.sphere ? W.toW(B.sphere.cx, B.sphere.cy) : W.toW(B.x, B.y + B.h * 0.18);
      const list = [...evs.values()];
      specs.push({ id: 'evb:' + bid, kind: 'event', cluster: true, b: bid, ev: list.length === 1 ? list[0].id : '', text: list.length === 1 ? list[0].title : `${list.length} ${evWord(list.length)}`, count: list.length, color: list.length === 1 ? DCAT_COLOR[list[0].cat] : '#E0582F', icon: list.length === 1 ? CAT_ICON[list[0].cat] : 'calendar', pos: () => ({ x: c.x, y: top, z: c.z }), prio: 9 });
    });
    this.view.labels.set('events', specs);
    this.view.dirty = true;
  }

  /* ---------- selection ---------- */
  onPick(p) {
    if (!p) return;
    /* W&D «Выбор на карте» in «Мой план»: taps build the sequence of stops */
    if (this.tab === 'plan' && this.planUI?.tapMode && !this.pick) {
      const item = p.kind === 'event' ? (p.id ? { ev: p.id } : p.b ? { b: p.b } : p.node ? { node: p.node } : null)
        : p.kind === 'node' ? { node: p.id } : p.kind === 'building' ? { b: p.id } : null;
      if (item) return this.planUI.tap(item);
    }
    if (this.pick && (p.kind === 'ground' || p.kind === 'node' || p.kind === 'building')) {
      const place = p.kind === 'ground' ? { x: p.x, y: p.y } : p.kind === 'node' ? { node: p.id } : { b: p.id };
      return this.placePicked(place);
    }
    if (p.kind === 'event') {
      if (p.id) return this.select({ kind: 'event', id: p.id });
      if (p.b) return this.select({ kind: 'building', id: p.b, tab: 'events' });
      if (p.node) return this.select({ kind: 'node', id: p.node });
      return;
    }
    if (p.kind === 'ground') return this.select({ kind: 'point', x: p.x, y: p.y });
    this.select(p);
  }
  select(s, fly = true) {
    this.sel = s;
    this.form = null;
    if (s.kind !== 'route') this.tab = s.kind === 'event' ? 'events' : this.tab === 'route' ? 'route' : 'places';
    if (s.kind === 'event' || s.kind === 'building' || s.kind === 'node' || s.kind === 'point' || s.kind === 'ctx') this.tab = s.kind === 'event' ? 'events' : 'places';
    this.view?.selectBuilding(s.kind === 'building' ? s.id : s.kind === 'node' ? this.byNode.get(s.id)?.b : null);
    if (fly && this.view) {
      if (s.kind === 'building') this.view.focusBuilding(s.id);
      else if (s.kind === 'node') {
        const n = this.byNode.get(s.id);
        if (n && n.b) this.enter(n.b, n.floor || 0, false); // open its floor so the room is not under the roof
        this.view.focusNode(s.id);
      }
      else if (s.kind === 'point' || s.kind === 'ctx') { const q = this.view.world.toW(s.x, s.y); this.view.focusPoint({ x: q.x, y: 0, z: q.z }, 260); }
      else if (s.kind === 'event') {
        const ev = getDistrictEvent(s.id), pl = ev && ev.sessions[0].place;
        if (pl && pl.node) this.view.focusNode(pl.node);
        else if (pl && pl.b) this.view.focusBuilding(pl.b);
        else if (pl) { const q = this.view.world.toW(pl.x, pl.y); this.view.focusPoint({ x: q.x, y: 0, z: q.z }, 260); }
      }
    }
    this.setSheet('half');
    this.render();
  }

  /* ---------- rendering of the panel ---------- */
  /* ---------- first-run hints: one small card at a time, each shown once (localStorage) ---------- */
  tip(key) {
    const el = this.$('#xpTip');
    if (!el) return;
    if (!key) { el.hidden = true; return; }
    let seen = [];
    try { seen = JSON.parse(localStorage.getItem('festroute-hints') || '[]'); } catch { /* private mode */ }
    if (seen.includes(key) || (key === 'route' && !this.view)) return;
    const touch = matchMedia('(pointer: coarse)').matches;
    const T = {
      map: touch ? ['Осмотритесь', 'Одним пальцем — сдвиг и поворот, двумя — масштаб. Нажмите на здание, чтобы узнать, что внутри.']
        : ['Осмотритесь', 'Тяните карту мышью, правая кнопка — поворот, колесо — масштаб. Клавиши <kbd>W A S D</kbd> двигают карту, <kbd>Q</kbd> / <kbd>E</kbd> поворачивают.'],
      walk: touch ? ['Прогулка', 'Джойстик слева — идти, проведите справа — осмотреться. Кнопка «От первого лица» меняет вид.']
        : ['Прогулка', '<kbd>W A S D</kbd> — идти, мышь — осмотреться, <kbd>Shift</kbd> — бег. <kbd>V</kbd> — вид от первого лица, <kbd>Esc</kbd> — пауза и выход.'],
      route: ['Маршрут в три шага', 'Выберите, куда идти, и нажмите «Построить маршрут». Точки можно выбрать поиском или нажатием на карту.'],
    }[key];
    if (!T) return;
    el.innerHTML = `${icon('info')}<span><b>${T[0]}</b>${T[1]}</span><button class="btn sm sec" data-a="tipok" data-k="${key}">Понятно</button>`;
    el.hidden = false;
    clearTimeout(this._tipT);
    this._tipT = setTimeout(() => this.tipDone(key), 14000);
  }
  tipDone(key) {
    const el = this.$('#xpTip');
    if (el) el.hidden = true;
    try {
      const seen = JSON.parse(localStorage.getItem('festroute-hints') || '[]');
      if (!seen.includes(key)) localStorage.setItem('festroute-hints', JSON.stringify([...seen, key]));
    } catch { /* private mode */ }
  }
  render() {
    if (!this.ev) return;
    this.root.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === this.tab)));
    const body = this.$('#xpBody');
    let h = '';
    if (this.form) h = this.formHTML();
    else if (this.tab === 'route') h = this.routeHTML();
    else if (this.tab === 'plan') h = this.planUI ? this.planUI.html() : '<div class="skel" style="height:120px"></div>';
    else if (this.sel && (this.tab === 'places' || this.tab === 'events') && this.sel.kind !== 'list') h = this.cardHTML(this.sel);
    else h = { explore: () => this.eventsHTML(), events: () => this.eventsHTML(), places: () => this.placesHTML(), my: () => this.myHTML(), profile: () => this.profileHTML() }[this.tab]();
    body.innerHTML = h;
    body.scrollTop = 0;
    this.renderFloors();
    this.syncPlanMap();
  }
  /* ---------- «Мой план» (views/plan.js, loaded on first use) ---------- */
  async loadPlan() {
    if (this.planUI) return this.planUI;
    if (!this._planP) this._planP = import('./plan.js').then(({ PlanUI }) => (this.planUI = new PlanUI(this)));
    return this._planP;
  }
  /** one route on the map: the plan's while the plan tab is open, otherwise the A→B route */
  syncPlanMap() {
    if (this.tab === 'plan' && !this.form) {
      if (!this.planUI) { this.loadPlan().then(() => X === this && this.tab === 'plan' && this.render()); return; }
      this.planUI.sync();
      this._planMap = true;
    } else if (this._planMap) {
      this._planMap = false;
      this.planUI?.hide();
      const r = this.rt.res;
      this.view?.setRoute(r && !r.err ? [this.nav.leg(r)] : null);
    }
  }
  async addToPlan(item) {
    const P = await this.loadPlan();
    if (X !== this) return;
    if (P.add(item)) {
      this.tab = 'plan';
      this.sel = null;
      history.replaceState(null, '', '#explore/plan');
      this.app.params = { tab: 'plan' };
      this.app.nav();
      this.setSheet('half');
      this.render();
    }
  }
  /** wait for a click on the map: k = 'from' | 'to' | 'pub' | 'plan' */
  startPick(k) {
    this.pick = this.pick === k ? null : k;
    const h = this.$('#xpPick');
    h.hidden = !this.pick;
    h.innerHTML = `${icon('cursor')}Нажмите на карту, здание или помещение <button class="btn sm ghost" data-a="pickcancel">Отмена</button>`;
    if (this.pick && matchMedia('(max-width: 820px)').matches) this.setSheet('peek');
    if (this.form) this.readForm(this.$('#pubForm'));
    this.render();
  }
  evRow(e) {
    const s0 = e.sessions[0], n = s0 && s0.place.node ? this.byNode.get(s0.place.node) : null;
    const where = n ? `${this.bName(n.b)}${n.b ? ', ' + floorName(this.ev, n.floor || 0) : ''}` : s0 && s0.place.b ? this.bName(s0.place.b) : 'Точка на карте';
    return `<button class="xp-ev" data-sel="event:${e.id}">
      <span class="xp-ev-c" style="--c:${DCAT_COLOR[e.cat]}">${e.cover ? `<img src="${esc(e.cover)}" alt="">` : icon(CAT_ICON[e.cat])}</span>
      <span class="xp-ev-t"><b>${esc(e.title)}</b><span>${esc(whenText(e))}</span><span>${esc(where)}${e.sessions.length > 1 ? ` · ещё ${e.sessions.length - 1}` : ''}</span></span>
      <span class="xp-ev-m">${e.acc === 'demo' ? pill('demo') : e.acc === 'user' ? pill('user') : ''}<span class="pill">${e.price === 'paid' ? 'Платно' : 'Бесплатно'}</span></span>
    </button>`;
  }
  bName(id) { const b = this.ev.buildings.find((x) => x.id === id); return b ? b.short || b.name : ''; }
  eventsHTML() {
    const f = this.f, list = this.filtered().sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
    const ch = (k, v, t) => `<button class="chip" data-f="${k}:${v}" aria-pressed="${k === 'cat' ? f.cats.has(v) : f[k] === v}">${t}</button>`;
    return `<div class="xp-filt">
      <div class="chips scroll">${ch('when', 'today', 'Сегодня')}${ch('when', 'tomorrow', 'Завтра')}${ch('when', 'week', 'Неделя')}${ch('price', 'free', 'Бесплатно')}${ch('price', 'paid', 'Платно')}</div>
      <div class="chips scroll">${Object.entries(DCATS).map(([k, t]) => ch('cat', k, t)).join('')}</div>
    </div>
    <div class="xp-sec"><div class="xp-row"><h3>${list.length ? `Найдено: ${list.length}` : 'Ничего не найдено'}</h3><button class="btn sm" data-a="new">${icon('plus')}Создать событие</button></div>
    ${list.map((e) => this.evRow(e)).join('') || '<p class="muted">Измените фильтры.</p>'}</div>`;
  }
  placesHTML() {
    const stops = this.ev.nodes.filter((n) => n.k === 'gate');
    return `<div class="xp-quick">${this.ev.buildings.map((b) => `<button class="xp-bq" data-sel="building:${b.id}"><b>${esc(b.short || b.name)}</b><span>${esc((b.orgs || [])[0] || b.addr || '')}</span></button>`).join('')}</div>
      <div class="xp-sec"><h3>Здания</h3>${this.ev.buildings.map((b) => `<button class="xp-li" data-sel="building:${b.id}">${icon(b.kind === 'sphere' ? 'dome' : 'building')}<span><b>${esc(b.name)}</b><span>${esc(b.addr || '')}</span></span>${pill(b.acc)}</button>`).join('')}</div>
      <div class="xp-sec"><h3>Остановки (OpenStreetMap)</h3>${stops.map((n) => `<button class="xp-li" data-sel="node:${n.id}">${icon('flag')}<span><b>${esc(n.n)}</b></span></button>`).join('')}</div>
      <div class="xp-legend"><h3>Насколько точна карта</h3>
        <p>${pill('real')} контур, этажность или адрес взяты из OpenStreetMap (снимок ${esc((this.ev.meta.fetched || '').slice(0, 10))}).</p>
        <p>${pill('approx')} размер оценён (например, диаметр сферы).</p>
        <p>${pill('demo')} расположение помещений внутри зданий и демо-события — придуманы для примера.</p>
      </div>`;
  }
  /* cards */
  cardHTML(s) {
    const back = `<button class="xp-back" data-a="back">${icon('left')}Назад</button>`;
    if (s.kind === 'building') return back + this.buildingCard(s.id);
    if (s.kind === 'node') return back + this.nodeCard(s.id);
    if (s.kind === 'event') return back + this.eventCard(s.id);
    if (s.kind === 'point' || s.kind === 'ctx') return back + `<div class="xp-card"><h2>${esc(s.title || 'Точка на карте')}</h2><p class="muted">${esc(s.sub || 'Выбранное место')}</p>
      <div class="btns"><button class="btn" data-a="to-here">${icon('route')}Маршрут сюда</button><button class="btn sec" data-a="from-here">Отсюда</button>${n.k === 'place' ? `<button class="btn ghost" data-a="pl-add" data-node="${n.id}">${icon('plus')}В план</button>` : ''}</div></div>`;
    return back;
  }
  sessionsAt(pred) {
    const out = [];
    listDistrictEvents().forEach((ev) => { if (!matchWhen(ev, '')) return; ev.sessions.forEach((s) => { if (pred(s)) out.push({ ev, s }); }); });
    return out;
  }
  sessRow({ ev, s }) {
    const n = s.place.node ? this.byNode.get(s.place.node) : null;
    return `<button class="xp-li" data-sel="event:${ev.id}"><span class="xp-dot" style="--c:${DCAT_COLOR[s.cat || ev.cat]}"></span><span><b>${esc(s.title)}</b><span>${esc(ev.title)} · ${hm(s.start)}–${hm(s.end)}${n ? ' · ' + esc(n.n) : ''}</span></span></button>`;
  }
  buildingCard(id) {
    const b = this.ev.buildings.find((x) => x.id === id);
    if (!b) return '';
    const here = this.sessionsAt((s) => (s.place.node && this.byNode.get(s.place.node)?.b === id) || s.place.b === id);
    const rooms = this.ev.nodes.filter((n) => n.b === id && n.k === 'place');
    const nfl = b.levels[1] - b.levels[0] + 1;
    return `<div class="xp-card">
      <div class="xp-ph">${icon(b.kind === 'sphere' ? 'dome' : 'building')}<span>Фото не добавлено: используем только снимки с открытой лицензией</span></div>
      <div class="xp-row"><h2>${esc(b.name)}</h2>${pill(b.acc)}</div>
      <p class="xp-addr">${icon('pin')}${esc(b.addr || 'Адрес не указан в OpenStreetMap')}</p>
      <div class="xp-facts"><span><b>${nfl}</b> ${nfl === 1 ? 'этаж' : nfl < 5 ? 'этажа' : 'этажей'}</span><span><b>${rooms.length}</b> помещ. (DEMO)</span><span><b>${here.length}</b> ${evWord(here.length)}</span></div>
      ${b.orgs && b.orgs.length ? `<p><b>Организации:</b> ${b.orgs.map(esc).join(', ')}</p>` : ''}
      <p class="muted">${esc(b.info || '')}</p>
      ${b.web ? `<p><a class="link" href="${esc(b.web)}" target="_blank" rel="noopener">${esc(b.web.replace(/^https?:\/\//, '').replace(/\/$/, ''))}</a></p>` : ''}
      <div class="btns"><button class="btn" data-a="inside" data-b="${b.id}">${icon('layers')}Войти внутрь</button><button class="btn sec" data-a="to-here">${icon('route')}Маршрут сюда</button><button class="btn ghost" data-a="pl-add" data-b="${b.id}">${icon('plus')}В план</button></div>
      <p class="xp-src">Источник: OpenStreetMap, ${esc(b.osm || '')} · © OpenStreetMap contributors</p>
    </div>
    ${here.length ? `<div class="xp-sec"><h3>События здесь</h3>${here.map((x) => this.sessRow(x)).join('')}</div>` : ''}
    <div class="xp-sec"><h3>Помещения <span class="pill bad">DEMO-расположение</span></h3>${rooms.map((n) => `<button class="xp-li" data-sel="node:${n.id}"><span class="xp-dot"></span><span><b>${esc(n.n)}</b><span>${esc(floorName(this.ev, n.floor || 0))}</span></span></button>`).join('')}</div>`;
  }
  nodeCard(id) {
    const n = this.byNode.get(id);
    if (!n) return '';
    const here = this.sessionsAt((s) => s.place.node === id);
    const b = n.b ? this.ev.buildings.find((x) => x.id === n.b) : null;
    return `<div class="xp-card">
      <div class="xp-row"><h2>${esc(n.n || 'Точка')}</h2>${n.demo ? pill('demo') : n.k === 'gate' ? pill('real') : ''}</div>
      <p class="xp-addr">${icon(b ? 'building' : 'flag')}${b ? esc(b.short || b.name) + ' · ' + esc(floorName(this.ev, n.floor || 0)) : esc(n.t || 'Улица')}</p>
      ${n.t ? `<p class="muted">${esc(n.t)}</p>` : ''}
      ${n.demo ? '<p class="note"><b>Расположение — демонстрационное</b>Название взято из открытых источников (или придумано, если так указано), а точка внутри здания — схема для примера: реальных поэтажных планов нет.</p>' : ''}
      <div class="btns"><button class="btn" data-a="to-here">${icon('route')}Маршрут сюда</button><button class="btn sec" data-a="from-here">Отсюда</button>${b ? `<button class="btn ghost" data-a="inside" data-b="${b.id}" data-level="${n.floor || 0}">${icon('layers')}Показать этаж</button>` : ''}</div>
    </div>${here.length ? `<div class="xp-sec"><h3>События здесь</h3>${here.map((x) => this.sessRow(x)).join('')}</div>` : ''}`;
  }
  eventCard(id) {
    const e = getDistrictEvent(id);
    if (!e) return '<p class="muted">Событие не найдено.</p>';
    const mine = canEditDistrict(e);
    return `<div class="xp-card">
      ${e.cover ? `<img class="xp-cover" src="${esc(e.cover)}" alt="">` : `<div class="xp-cover ph" style="--c:${DCAT_COLOR[e.cat]}">${icon(CAT_ICON[e.cat])}</div>`}
      <div class="xp-row"><span class="pill" style="background:${DCAT_COLOR[e.cat]};color:#fff">${esc(DCATS[e.cat])}</span>${e.acc === 'real' ? '<span class="pill ok">Реальное событие</span>' : pill(e.acc)}</div>
      <h2>${esc(e.title)}</h2>
      <p class="xp-addr">${icon('clock')}${esc(whenText(e))}</p>
      <p class="xp-addr">${icon('ticket')}${esc(e.priceText || (e.price === 'paid' ? 'Платно' : 'Бесплатно'))}</p>
      <p>${esc(e.desc || '')}</p>
      <p class="xp-rnote">${icon('plus')} у сеанса ниже добавляет его в «Мой план»: ассистент рассчитает порядок и время.</p>
      <p class="muted">Организатор: ${esc(e.org || '—')}${e.contact ? ' · ' + esc(e.contact) : ''}</p>
      <div class="btns">${e.reg ? `<a class="btn" href="${esc(e.reg)}" target="_blank" rel="noopener">${icon('link')}Регистрация</a>` : ''}<button class="btn sec" data-a="ev-route" data-ev="${e.id}">${icon('route')}Как добраться</button></div>
      ${mine ? `<div class="btns"><button class="btn sm ghost" data-a="edit" data-ev="${e.id}">${icon('edit')}Изменить</button><button class="btn sm danger" data-a="del" data-ev="${e.id}">${icon('trash')}Удалить</button></div>` : ''}
      ${e.source ? `<p class="xp-src">Источник: <a class="link" href="${esc(e.source)}" target="_blank" rel="noopener">${esc(e.source.replace(/^https?:\/\//, ''))}</a></p>` : ''}
    </div>
    <div class="xp-sec"><h3>Программа и места</h3>${e.sessions.map((s, i) => {
      const n = s.place.node ? this.byNode.get(s.place.node) : null;
      const where = n ? `${esc(n.n)} · ${esc(this.bName(n.b))}, ${esc(floorName(this.ev, n.floor || 0))}${n.demo ? ' · место на плане DEMO' : ''}` : s.place.b ? esc(this.bName(s.place.b)) : 'Точка на карте';
      return `<div class="xp-sess"><span class="xp-time">${hm(s.start)}<br><small>${hm(s.end)}</small></span><span><b>${esc(s.title)}</b><span>${where}</span></span><button class="icon-btn sm" data-a="pl-add" data-ev="${e.id}" data-i="${i}" title="В мой план" aria-label="Добавить «${esc(s.title)}» в мой план">${icon('plus')}</button><button class="icon-btn sm" data-a="sess-go" data-ev="${e.id}" data-i="${i}" title="Маршрут сюда" aria-label="Маршрут сюда">${icon('route')}</button></div>`;
    }).join('')}</div>`;
  }

  /* ---------- floors / inside ---------- */
  enter(bid, level, fly = true) {
    const b = this.ev.buildings.find((x) => x.id === bid);
    if (!b || !this.view) return;
    this.inside = bid;
    this.view.setCutaway(true);
    this.$('[data-a=cut]')?.setAttribute('aria-pressed', 'true');
    this.view.selectBuilding(bid);
    this.view.setFloor(level ?? b.levels[0]);
    if (fly && !this.view.focusFloor(level ?? b.levels[0], bid)) this.view.focusBuilding(bid);
    this.renderFloors();
  }
  leave() {
    this.inside = null;
    this.view?.setFloor(null);
    this.view?.setCutaway(false);
    this.$('[data-a=cut]')?.setAttribute('aria-pressed', 'false');
    this.renderFloors();
  }
  renderFloors() {
    const el = this.$('#xpFloors');
    if (!el) return;
    const b = this.inside && this.ev.buildings.find((x) => x.id === this.inside);
    if (!this.view) { el.hidden = true; return; }
    if (!b) return this.renderLayers(el);
    const F = this.view.floor;
    const lv = [];
    for (let l = b.levels[1]; l >= b.levels[0]; l--) lv.push(l);
    el.hidden = false;
    el.innerHTML = `<div class="xp-fl-h"><b>${esc(b.short || b.name)}</b><button class="icon-btn sm" data-a="leave" aria-label="Выйти из здания" title="Выйти из здания">${icon('x')}</button></div>
      ${lv.map((l) => `<button data-a="floor" data-l="${l}" aria-pressed="${F === l}">${esc(floorName(this.ev, l).replace(' этаж', ''))}<small>${l === b.levels[0] ? 'вход' : 'этаж'}</small></button>`).join('')}
      <p class="xp-fl-n">Планировка — DEMO</p>`;
  }

  /** W&D floor layers for the whole district: «Все», 1, 2, 3, 4 — every building cut at that floor */
  renderLayers(el) {
    const F = this.view.floor, top = Math.min(3, Math.max(0, ...this.ev.floors.map((f) => f.level)));
    if (top < 1) { el.hidden = true; return; }
    const lv = [];
    for (let l = top; l >= 0; l--) lv.push(l);
    el.hidden = false;
    el.innerHTML = `<div class="xp-fl-h"><b>Этажи</b></div>
      ${lv.map((l) => `<button data-a="layer" data-l="${l}" aria-pressed="${F === l}" title="Показать ${esc(floorName(this.ev, l))} во всех зданиях">${esc(floorName(this.ev, l).replace(' этаж', ''))}<small>этаж</small></button>`).join('')}
      <button data-a="layer" data-l="" aria-pressed="${F == null}" title="Все этажи">Все</button>`;
  }

  /* ---------- route ---------- */
  placeLabel(p) {
    if (!p) return '';
    if (p.label) return p.label;
    if (p.node) { const n = this.byNode.get(p.node); return n ? (n.b ? `${n.n} · ${this.bName(n.b)}` : n.n || 'Точка') : 'Точка'; }
    if (p.b) return this.bName(p.b);
    return 'Точка на карте';
  }
  placeOf(sel) {
    if (!sel) return null;
    if (sel.kind === 'building') return { b: sel.id };
    if (sel.kind === 'node') return { node: sel.id };
    if (sel.kind === 'point' || sel.kind === 'ctx') return { x: sel.x, y: sel.y, label: sel.title };
    return null;
  }
  /* ---------- route: 1 Откуда → 2 Куда → 3 Построить ---------- */
  routeHTML() {
    const r = this.rt;
    const val = (k) => (r[k] ? `<div class="xp-rv"><b>${esc(this.placeLabel(r[k]))}</b><button class="icon-btn sm" data-a="rclear" data-k="${k}" aria-label="Очистить">${icon('x')}</button></div>` : '');
    const finder = (k, ph) => `<div class="xp-rfind"><input class="input sm" data-rq="${k}" placeholder="${ph}" autocomplete="off" aria-label="${ph}"><div class="xp-rsug" data-rsug="${k}" hidden></div></div>`;
    /* building chosen for «Куда»: offer its floors and rooms */
    let detail = '';
    const tb = r.to && (r.to.b || this.byNode.get(r.to.node)?.b);
    if (tb) {
      const b = this.ev.buildings.find((x) => x.id === tb);
      const tn = r.to.node && this.byNode.get(r.to.node);
      const fl = tn ? tn.floor || 0 : r.toFloor ?? null;
      const rooms = this.ev.nodes.filter((n) => n.k === 'place' && n.b === tb && (fl == null || (n.floor || 0) === fl));
      const floors = [];
      for (let l = b.levels[0]; l <= b.levels[1]; l++) floors.push(l);
      detail = `<div class="xp-rdet">
        <label><span>Этаж</span><select class="input sm" data-rfloor><option value="">Любой</option>${floors.map((l) => `<option value="${l}" ${fl === l ? 'selected' : ''}>${esc(floorName(this.ev, l))}</option>`).join('')}</select></label>
        <label><span>Помещение</span><select class="input sm" data-rroom><option value="">Ближайший вход в здание</option>${rooms.map((n) => `<option value="${n.id}" ${r.to.node === n.id ? 'selected' : ''}>${esc(n.n)}${fl == null && !n.n.includes(floorName(this.ev, n.floor || 0)) ? ' · ' + esc(floorName(this.ev, n.floor || 0)) : ''}${n.demo && !/DEMO/.test(n.n) ? ' · DEMO' : ''}</option>`).join('')}</select></label>
      </div>${r.to.b ? '<p class="xp-rnote">Помещение не выбрано — маршрут приведёт к ближайшему входу в здание.</p>' : ''}`;
    }
    const pickBtn = (k) => `<button class="chip" data-a="pickmap" data-k="${k}" aria-pressed="${this.pick === k}">${icon('cursor')}Точка на карте</button>`;
    let res = '';
    if (r.res && r.res.err) res = `<div class="note warn" role="alert"><b>Маршрут не построен</b>${esc(r.res.err)}</div>`;
    else if (r.res) {
      const R = r.res, turns = R.steps.filter((s) => /left|right/.test(s.icon)).length;
      const floorsUsed = R.steps.filter((s) => s.icon === 'stairs' || s.icon === 'elevator').length;
      res = `<div class="xp-rres">
        <div class="xp-sum"><div><b>${R.min} мин</b><span>пешком</span></div><div><b>${m2(R.total)}</b><span>расстояние</span></div><div><b>${turns}</b><span>${turns === 1 ? 'поворот' : turns > 1 && turns < 5 ? 'поворота' : 'поворотов'}</span></div></div>
        <div class="xp-rends"><p><i class="xp-dot s"></i><span><small>Старт</small>${esc(this.placeLabel(r.from))}</span></p><p><i class="xp-dot f"></i><span><small>Финиш</small>${esc(this.placeLabel(r.to))}</span></p></div>
        <p class="xp-rdesc">${esc(R.along.length ? 'Мимо: ' + R.along.join(', ') + '.' : 'Маршрут по пешеходным дорожкам.')}${floorsUsed ? ` Смена этажа: ${floorsUsed} — отмечено ниже.` : ''}${r.autoFrom ? ' Старт — центр карты: уточните его в шаге 1.' : ''}</p>
        <button class="btn lg xp-rgo" data-a="walk-route">${icon('walk')}Начать прогулку по маршруту</button>
        <details class="xp-rsteps-d" ${R.steps.length <= 8 ? 'open' : ''}><summary>Пошагово · ${R.steps.length}</summary>
        <ol class="xp-steps">${R.steps.map((s) => `<li class="${s.icon === 'stairs' || s.icon === 'elevator' ? 'fl' : ''}"><span class="xp-si ${s.icon}">${icon(ICON[s.icon] || 'arrow')}</span><span>${esc(s.text)}</span>${s.dist > 0.5 ? `<small>${m2(s.dist)}</small>` : ''}</li>`).join('')}</ol></details>
        <p class="xp-src">Улицы и дорожки — OpenStreetMap. ${R.nodes.some((id) => this.byNode.get(id)?.b) ? 'Путь внутри зданий проходит по демонстрационной схеме.' : ''}</p>
        <div class="btns"><button class="btn sec sm" data-a="fit">${icon('full')}Весь маршрут</button><button class="btn ghost sm" data-a="rreset">${icon('undo')}Сбросить</button></div>
      </div>`;
    }
    const ready = !!r.to;
    return `<div class="xp-sec xp-route"><h3>Маршрут</h3>
      <ol class="xp-rsteps">
        <li class="${r.from ? 'done' : ''}"><span class="xp-rn">1</span><div><b class="xp-rk">Откуда</b>${val('from')}
          <div class="chips"><button class="chip" data-a="geo">${icon('nav')}Моё местоположение</button>${pickBtn('from')}</div>
          ${r.from ? '' : finder('from', 'Или найдите: здание, остановка, аудитория')}</div></li>
        <li class="${r.to ? 'done' : ''}"><span class="xp-rn">2</span><div><b class="xp-rk">Куда</b>${val('to')}
          ${r.to ? '' : finder('to', 'Здание, аудитория или событие')}
          ${r.to ? '' : `<div class="chips">${pickBtn('to')}</div>`}${detail}</div></li>
        <li><span class="xp-rn">3</span><div>
          <button class="btn lg xp-build" data-a="rbuild" ${ready ? '' : 'disabled'}>${icon('route')}Построить маршрут</button>
          ${ready ? '' : '<p class="xp-rnote">Выберите, куда идти. Старт можно не указывать — тогда это центр карты.</p>'}
          <label class="check"><input type="checkbox" data-a="stepfree" ${r.stepFree ? 'checked' : ''}><span>Без лестниц (лифты и пандусы)</span></label></div></li>
      </ol>${res}</div>`;
  }
  /** suggestions for the route search fields: buildings, rooms, stops, events, named OSM buildings */
  routeSuggest(k, q) {
    const box = this.$(`[data-rsug="${k}"]`);
    if (!box) return;
    q = q.trim().toLowerCase();
    if (q.length < 2) { box.hidden = true; return; }
    const words = q.split(/\s+/);
    const out = [];
    if (k === 'to') listDistrictEvents().filter((e) => (e.title + ' ' + e.sessions.map((s) => s.title).join(' ')).toLowerCase().includes(q)).slice(0, 4)
      .forEach((e) => out.push({ v: 'e:' + e.id, ic: 'calendar', t: e.title, s: whenText(e) }));
    this.idx.filter((x) => x.kind !== 'org' && words.every((w) => x.text.includes(w))).slice(0, 10).forEach((x) => out.push(
      x.kind === 'ctx' ? { v: `p:${x.x}:${x.y}`, ic: 'building', t: x.title, s: x.sub, label: x.title }
        : { v: (x.kind === 'building' ? 'b:' : 'n:') + x.id, ic: x.kind === 'building' ? 'building' : x.kind === 'stop' ? 'flag' : 'pin', t: x.title, s: x.sub }));
    box.innerHTML = out.length ? out.map((o) => `<button data-a="rpick" data-k="${k}" data-v="${esc(o.v)}" ${o.label ? `data-label="${esc(o.label)}"` : ''}>${icon(o.ic)}<span><b>${esc(o.t)}</b><span>${esc(o.s || '')}</span></span></button>`).join('') : '<p class="muted">Ничего не найдено. Попробуйте «AITU», «353», «остановка» или выберите точку на карте.</p>';
    box.hidden = false;
  }
  /** a route end chosen from a suggestion value (b:/n:/e:/p:) */
  routePickValue(k, v, label) {
    const [t, a, b] = v.split(':');
    if (t === 'b') return { b: a };
    if (t === 'n') return { node: a };
    if (t === 'p') return { x: +a, y: +b, label };
    if (t === 'e') { const ev = getDistrictEvent(a), s0 = ev && ev.sessions[0]; return s0 ? { ...s0.place, label: ev.title } : null; }
    return null;
  }
  /** set one end; the route is (re)built only by «Построить маршрут» — or right away when both ends
      came from an explicit «Маршрут сюда / Как добраться» with the start already known */
  setRouteEnd(k, place, build = false) {
    this.rt[k] = place;
    if (k === 'from') this.rt.autoFrom = false;
    if (k === 'to') this.rt.toFloor = null;
    this.pick = null;
    this.$('#xpPick').hidden = true;
    this.tab = 'route';
    this.sel = null;
    if (this.rt.res) { this.rt.res = null; this.view?.setRoute(null); }
    if (build && this.rt.from && this.rt.to) return this.compute();
    this.render();
  }
  compute() {
    const r = this.rt;
    r.res = null;
    if (r.to && !r.from && this.view) {
      /* no start chosen: the centre of the current map view */
      const t = this.view.controls.target, p = this.view.world.toPlan(t.x, t.z);
      r.from = { x: p.x, y: p.y, label: 'Центр карты' };
      r.autoFrom = true;
    }
    if (r.from && r.to) {
      r.res = this.nav.route(r.from, r.to, { stepFree: r.stepFree });
      if (this.view) {
        if (r.res.err) this.view.setRoute(null);
        else {
          if (this.inside) { this.inside = null; this.renderFloors(); }
          const indoor = r.res.nodes.some((id) => this.byNode.get(id)?.b);
          this.view.setCutaway(indoor);
          this.$('[data-a=cut]')?.setAttribute('aria-pressed', String(indoor));
          this.view.setRoute([this.nav.leg(r.res)]);
          this.fit();
        }
      }
    } else this.view?.setRoute(null);
    this.render();
    if (r.res && matchMedia('(max-width: 820px)').matches) this.setSheet('half');
    /* bring the result (or the error) into view inside the panel */
    const body = this.$('#xpBody'), out = this.$('.xp-rres') || this.$('.xp-route .note.warn');
    if (body && out) body.scrollTop += out.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
  }
  fit() {
    const R = this.rt.res;
    if (!R || R.err || !this.view) return;
    const W = this.view.world;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    R.nodes.forEach((id) => { const p = W.toW(this.byNode.get(id).x, this.byNode.get(id).y); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); });
    this.view.setFloor(null);
    this.view.fitBox(x0, z0, x1, z1);
  }
  geolocate(then) {
    if (!navigator.geolocation) return toast('Геолокация недоступна в этом браузере.', true);
    toast('Определяем местоположение…');
    navigator.geolocation.getCurrentPosition((pos) => {
      const [x, y] = toPlan(pos.coords.latitude, pos.coords.longitude);
      if (!onPlan(x, y)) {
        const km = Math.hypot(x - 500, y - 310) * 1.6 / 1000;
        return toast(`Вы примерно в ${km.toFixed(1).replace('.', ',')} км от района EXPO: карта покрывает только его. Выберите остановку или точку на карте.`, true);
      }
      then({ x, y, label: 'Моё местоположение' });
    }, (e) => toast(e.code === 1 ? 'Доступ к геолокации запрещён.' : 'Не удалось определить местоположение.', true), { enableHighAccuracy: true, timeout: 10000 });
  }

  /* ---------- my events, publishing ---------- */
  myHTML() {
    const u = me();
    if (!u) return `<div class="xp-sec"><h3>Мои события</h3><p class="muted">Войдите, чтобы публиковать события на карте и управлять ими.</p><div class="btns"><a class="btn" href="#login">Войти</a><a class="btn sec" href="#signup-visitor">Регистрация</a></div></div>`;
    const mine = listDistrictEvents().filter((e) => canEditDistrict(e, u));
    return `<div class="xp-sec"><div class="xp-row"><h3>Мои события</h3><button class="btn sm" data-a="new">${icon('plus')}Создать</button></div>
      ${mine.length ? mine.map((e) => this.evRow(e)).join('') : '<p class="muted">Вы ещё ничего не публиковали.</p>'}
      <p class="xp-src">События хранятся только в этом браузере (без сервера). Изменять и удалять можно только свои.</p></div>`;
  }
  profileHTML() {
    const u = auth.me();
    if (!u) return `<div class="xp-sec"><h3>Профиль</h3><p class="muted">Вы не вошли.</p><div class="btns"><a class="btn" href="#login">Войти</a><a class="btn sec" href="#signup-visitor">Регистрация</a></div></div>`;
    return `<div class="xp-sec"><h3>${esc(u.name || 'Профиль')}</h3><p class="muted">${esc(u.email || '')}</p><div class="btns"><a class="btn sec" href="#account">Настройки профиля</a><a class="btn ghost" href="#explore/my">Мои события</a></div></div>`;
  }
  newForm(ev) {
    if (!me()) { toast('Войдите, чтобы публиковать события.', true); location.hash = '#login'; return; }
    const s0 = ev ? ev.sessions[0] : null;
    this.form = ev ? { ...ev, place: s0.place } : { title: '', cat: 'it', date: new Date().toISOString().slice(0, 10), start: 600, end: 720, price: 'free', priceText: '', org: auth.me()?.name || '', contact: '', reg: '', desc: '', cover: '', place: this.placeOf(this.sel) };
    this.tab = 'my';
    this.render();
  }
  formHTML() {
    const f = this.form, t = (m) => hm(m);
    return `<form id="pubForm" class="xp-form" novalidate>
      <div class="xp-row"><h3>${f.id ? 'Изменить событие' : 'Новое событие'}</h3><button type="button" class="icon-btn sm" data-a="fclose" aria-label="Закрыть">${icon('x')}</button></div>
      <label class="f"><span>Название</span><input class="input" name="title" required maxlength="90" value="${esc(f.title)}"></label>
      <label class="f"><span>Категория</span><select class="input" name="cat">${Object.entries(DCATS).map(([k, v]) => `<option value="${k}" ${f.cat === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <div class="row3"><label class="f"><span>Дата</span><input class="input" type="date" name="date" value="${esc(f.date)}" required></label><label class="f"><span>Начало</span><input class="input" type="time" name="start" value="${t(f.start)}"></label><label class="f"><span>Конец</span><input class="input" type="time" name="end" value="${t(f.end)}"></label></div>
      <div class="f"><span>Место</span><div class="xp-rf-v">${f.place ? `<b>${esc(this.placeLabel(f.place))}</b>` : '<span class="muted">не выбрано</span>'}</div>
        <div class="chips"><button type="button" class="chip" data-a="pickmap" data-k="pub" aria-pressed="${this.pick === 'pub'}">${icon('cursor')}На карте</button>
        <select class="input sm" data-psel="1" aria-label="Здание или помещение"><option value="">Здание или помещение…</option>${this.ev.buildings.map((b) => `<option value="b:${b.id}">${esc(b.short || b.name)} (всё здание)</option>`).join('')}${this.ev.nodes.filter((n) => n.k === 'place').map((n) => `<option value="n:${n.id}">${esc(n.n)} · ${esc(this.bName(n.b))}</option>`).join('')}</select></div></div>
      <div class="row2"><label class="f"><span>Вход</span><select class="input" name="price"><option value="free" ${f.price === 'free' ? 'selected' : ''}>Бесплатно</option><option value="paid" ${f.price === 'paid' ? 'selected' : ''}>Платно</option></select></label><label class="f"><span>Цена / условия</span><input class="input" name="priceText" maxlength="60" value="${esc(f.priceText || '')}" placeholder="например, 2 000 ₸"></label></div>
      <label class="f"><span>Организатор</span><input class="input" name="org" maxlength="90" value="${esc(f.org || '')}"></label>
      <div class="row2"><label class="f"><span>Контакт</span><input class="input" name="contact" maxlength="80" value="${esc(f.contact || '')}" placeholder="телефон, Telegram, e-mail"></label><label class="f"><span>Ссылка на регистрацию</span><input class="input" name="reg" type="url" maxlength="300" value="${esc(f.reg || '')}" placeholder="https://"></label></div>
      <label class="f"><span>Описание</span><textarea class="input" name="desc" rows="3" maxlength="1200">${esc(f.desc || '')}</textarea></label>
      <label class="f"><span>Обложка (JPG/PNG, сожмём до 1024 px)</span><input class="input" type="file" name="cover" accept="image/jpeg,image/png,image/webp"></label>
      ${f.cover ? `<img class="xp-cover" src="${esc(f.cover)}" alt="Обложка">` : ''}
      <div class="btns"><button class="btn" type="submit">${icon('check')}${f.id ? 'Сохранить' : 'Опубликовать'}</button><button class="btn ghost" type="button" data-a="fclose">Отмена</button></div>
    </form>`;
  }
  readForm(form) {
    const fd = new FormData(form), f = this.form;
    const tm = (v) => { const m = /^(\d{1,2}):(\d{2})$/.exec(v || ''); return m ? +m[1] * 60 + +m[2] : NaN; };
    Object.assign(f, { title: (fd.get('title') || '').trim(), cat: fd.get('cat'), date: fd.get('date'), start: tm(fd.get('start')), end: tm(fd.get('end')), price: fd.get('price'), priceText: (fd.get('priceText') || '').trim(), org: (fd.get('org') || '').trim(), contact: (fd.get('contact') || '').trim(), reg: (fd.get('reg') || '').trim(), desc: (fd.get('desc') || '').trim() });
  }
  submitForm(form) {
    this.readForm(form);
    const f = this.form;
    const data = { id: f.id, title: f.title, cat: f.cat, date: f.date, start: f.start, end: f.end, price: f.price, priceText: f.priceText, org: f.org, contact: f.contact, reg: f.reg, desc: f.desc, cover: f.cover || '', sessions: f.place ? [{ title: f.title, place: f.place, start: f.start, end: f.end }] : [] };
    const r = saveDistrictEvent(data);
    if (r.err) return toast(r.err, true);
    toast(f.id ? 'Событие сохранено' : 'Событие опубликовано на карте');
    this.form = null;
    this.markers();
    this.select({ kind: 'event', id: r.id });
  }
  async cover(file) {
    if (!file) return;
    try {
      const img = await createImageBitmap(file);
      const k = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let q = 0.78, url = c.toDataURL('image/jpeg', q);
      while (url.length > 200000 && q > 0.35) url = c.toDataURL('image/jpeg', (q -= 0.12));
      if (url.length > 260000) return toast('Изображение слишком большое даже после сжатия.', true);
      this.readForm(this.$('#pubForm'));
      this.form.cover = url;
      this.render();
    } catch (e) {
      toast('Не удалось прочитать изображение.', true);
    }
  }
  placePicked(place) {
    const k = this.pick;
    this.pick = null;
    this.$('#xpPick').hidden = true;
    if (k === 'pub') {
      if (this.$('#pubForm')) this.readForm(this.$('#pubForm'));
      this.form.place = place;
      this.render();
    } else if (k === 'plan') {
      this.planUI?.picked(place);
      this.setSheet('half');
    } else this.setRouteEnd(k, place);
  }

  /* ---------- search ---------- */
  search(q) {
    const res = this.$('#xpRes');
    q = q.trim().toLowerCase();
    if (q.length < 2) { res.hidden = true; return; }
    const evs = listDistrictEvents().filter((e) => (e.title + ' ' + e.sessions.map((s) => s.title).join(' ') + ' ' + (e.org || '')).toLowerCase().includes(q)).map((e) => ({ kind: 'event', id: e.id, title: e.title, sub: whenText(e) }));
    const words = q.split(/\s+/);
    const hits = this.idx.filter((x) => words.every((w) => x.text.includes(w)));
    const all = [...evs, ...hits].slice(0, 14);
    const ic = { event: 'calendar', building: 'building', org: 'user', room: 'pin', stop: 'flag', ctx: 'building' };
    res.innerHTML = all.length ? all.map((x) => `<button data-sel="${x.kind === 'room' || x.kind === 'stop' ? 'node' : x.kind === 'org' ? 'building' : x.kind}:${x.id}" ${x.kind === 'ctx' ? `data-x="${x.x}" data-y="${x.y}" data-title="${esc(x.title)}" data-sub="${esc(x.sub)}"` : ''}>${icon(ic[x.kind] || 'pin')}<span><b>${esc(x.title)}</b><span>${esc(x.sub || '')}</span></span></button>`).join('') : '<p class="muted">Ничего не найдено</p>';
    res.hidden = false;
  }

  /* ---------- sheet (phones) ---------- */
  setSheet(s) {
    this.sheet = s;
    this.$('.xp')?.setAttribute('data-sheet', s);
    this.syncInset();
  }
  /** on phones the sheet covers the lower map: tell the camera how much */
  syncInset() {
    if (!this.view) return;
    const phone = matchMedia('(max-width: 820px)').matches;
    this.view.setInset(!phone ? 0 : this.sheet === 'peek' ? 132 : this.sheet === 'half' ? Math.round(innerHeight * 0.52) : 0);
  }

  /* ---------- input ---------- */
  onInput(e) {
    if (e.target.id === 'xpQ') this.search(e.target.value);
    else if (e.target.dataset.rq) this.routeSuggest(e.target.dataset.rq, e.target.value);
  }
  onChange(e) {
    const t = e.target;
    if (t.dataset.rfloor != null) {
      const tb = this.rt.to && (this.rt.to.b || this.byNode.get(this.rt.to.node)?.b);
      this.rt.to = { b: tb };
      this.rt.toFloor = t.value === '' ? null : +t.value;
      if (this.rt.res) { this.rt.res = null; this.view?.setRoute(null); }
      this.render();
    } else if (t.dataset.rroom != null) {
      const tb = this.rt.to && (this.rt.to.b || this.byNode.get(this.rt.to.node)?.b), fl = this.rt.toFloor;
      this.setRouteEnd('to', t.value ? { node: t.value } : { b: tb });
      this.rt.toFloor = t.value ? null : fl;
      this.render();
    }
    else if (t.dataset.psel && t.value) { this.readForm(this.$('#pubForm')); this.form.place = t.value[0] === 'b' ? { b: t.value.slice(2) } : { node: t.value.slice(2) }; this.render(); }
    else if (t.name === 'cover') this.cover(t.files[0]);
    else if (t.dataset.pl && this.planUI) this.planUI.change(t);
    else if (t.dataset.a === 'stepfree') { this.rt.stepFree = t.checked; this.compute(); }
  }
  onClick(e) {
    const tab = e.target.closest('[data-tab]');
    if (tab) {
      e.preventDefault();
      this.tab = tab.dataset.tab; this.sel = null; this.form = null; this.setSheet('half');
      /* keep the address and the header in step without reloading the map */
      history.replaceState(null, '', '#explore/' + this.tab);
      this.app.params = { tab: this.tab };
      this.app.nav();
      if (this.tab === 'route') this.tip('route');
      return this.render();
    }
    const s = e.target.closest('[data-sel]');
    if (s) {
      const [kind, ...rest] = s.dataset.sel.split(':'), id = rest.join(':');
      this.$('#xpRes').hidden = true;
      if (kind === 'ctx') return this.select({ kind: 'ctx', id, x: +s.dataset.x, y: +s.dataset.y, title: s.dataset.title, sub: s.dataset.sub });
      return this.select({ kind, id });
    }
    const f = e.target.closest('[data-f]');
    if (f) {
      const [k, v] = f.dataset.f.split(':');
      if (k === 'cat') this.f.cats.has(v) ? this.f.cats.delete(v) : this.f.cats.add(v);
      else this.f[k] = this.f[k] === v ? '' : v;
      this.markers();
      return this.render();
    }
    const a = e.target.closest('[data-a]');
    if (this.walkState === 'menu' && !e.target.closest('#xpSpawn') && !(a && a.dataset.a === 'walkmenu')) this.setWalkUI('idle');
    if (!a) {
      if (!e.target.closest('.xp-search')) this.$('#xpRes').hidden = true;
      return;
    }
    const act = a.dataset.a;
    const V = this.view;
    if (act === 'pl-add') return this.addToPlan(a.dataset.ev ? { ev: a.dataset.ev, i: +a.dataset.i } : a.dataset.b ? { b: a.dataset.b } : { node: a.dataset.node });
    if (act.startsWith('pl-') && this.planUI && this.planUI.click(a)) return;
    switch (act) {
      case 'home': this.leave(); V?.resetView(); break;
      case 'locate': this.geolocate((p) => { this.select({ kind: 'point', x: p.x, y: p.y, title: 'Моё местоположение', sub: 'По данным геолокации браузера' }); }); break;
      case 'cut': { const on = a.getAttribute('aria-pressed') !== 'true'; V?.setCutaway(on); a.setAttribute('aria-pressed', String(on)); break; }
      case 'env': {
        if (!V) break;
        const next = V.envName === 'night' ? 'day' : 'night';
        V.setEnvironment(next);
        try { localStorage.setItem('festroute-district-env', next); } catch (er) { /* private mode */ }
        this.syncEnv();
        break;
      }
      case 'walkmenu': this.walkMenu(); break;
      case 'tipok': this.tipDone(a.dataset.k); break;
      case 'walk': this.startWalk(a.dataset.k); break;
      case 'walk-route': {
        if (!this.rt.res || this.rt.res.err) { toast('Сначала постройте маршрут.', true); break; }
        this.beginWalk({ start: this.rt.res.nodes[0] });
        break;
      }
      case 'grip': this.setSheet(this.sheet === 'full' ? 'peek' : this.sheet === 'peek' ? 'half' : 'full'); break;
      case 'back': this.sel = null; V?.selectBuilding(null); this.render(); break;
      case 'inside': this.enter(a.dataset.b, a.dataset.level != null ? +a.dataset.level : undefined); if (matchMedia('(max-width: 820px)').matches) this.setSheet('peek'); break;
      case 'leave': this.leave(); break;
      case 'floor': V?.setFloor(+a.dataset.l); V?.focusFloor(+a.dataset.l, this.inside); this.renderFloors(); break;
      case 'layer': V?.setFloor(a.dataset.l === '' ? null : +a.dataset.l); this.renderFloors(); break;
      case 'to-here': case 'from-here': { const p = this.placeOf(this.sel); if (p) this.setRouteEnd(act === 'to-here' ? 'to' : 'from', p, true); break; }
      case 'ev-route': case 'sess-go': {
        const ev = getDistrictEvent(a.dataset.ev), s0 = ev && ev.sessions[+(a.dataset.i || 0)];
        if (s0) this.setRouteEnd('to', { ...s0.place, label: s0.title }, true);
        break;
      }
      case 'rpick': { const p = this.routePickValue(a.dataset.k, a.dataset.v, a.dataset.label); if (p) this.setRouteEnd(a.dataset.k, p); break; }
      case 'rbuild': this.compute(); break;
      case 'geo': this.geolocate((p) => this.setRouteEnd('from', p)); break;
      case 'pickmap': this.startPick(a.dataset.k); break;
      case 'pickcancel': this.pick = null; this.$('#xpPick').hidden = true; this.setSheet('half'); this.render(); break;
      case 'rclear': this.rt[a.dataset.k] = null; if (a.dataset.k === 'to') this.rt.toFloor = null; this.rt.res = null; V?.setRoute(null); this.render(); this.$(`[data-rq="${a.dataset.k}"]`)?.focus(); break;
      case 'rreset': this.rt = { from: null, to: null, stepFree: this.rt.stepFree, res: null }; V?.setRoute(null); this.render(); break;
      case 'fit': this.fit(); break;
      case 'new': this.newForm(null); break;
      case 'edit': this.newForm(getDistrictEvent(a.dataset.ev)); break;
      case 'del': if (confirm('Удалить событие? Это действие нельзя отменить.') && deleteDistrictEvent(a.dataset.ev)) { toast('Событие удалено'); this.sel = null; this.tab = 'my'; this.markers(); this.render(); } break;
      case 'fclose': this.form = null; this.pick = null; this.$('#xpPick').hidden = true; this.render(); break;
    }
  }
}
