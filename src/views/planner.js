/* Visitor planner: 3D map + personal route. */
import { esc, fmtD, clock, parseT, kmh, plural, setH, $, km } from '../core/util.js';
import { store, visible, canEdit, MODES, MOB, TYPES, floorName, floorShort, floorBadge, timeRange, absZ } from '../core/model.js';
import { getStore, bump, auth, prefs } from '../core/storage.js';
import { RouteEngine, metrics, explain, paceParts, makeCtx, COND } from '../nav/engine.js';
import { icon, toast, planSVG, loadMapView, theme, levelsOf } from '../ui/ui.js';
import { verdict, paceHTML, scaleHTML } from '../ui/timeline.js';
export { paceHTML };

let P = null; // planner instance state
/* W&D: special situations (pregnancy, heart, asthma, injury, children…) — see COND in nav/engine.js */
const condOf = (p) => (Array.isArray(p.cond) ? p.cond.filter((c) => COND[c]) : []);
const CHK = () => '';
const condBox = () => `<fieldset class="wd-cond"><legend>Особые обстоятельства</legend><p class="hint">Учитываются в средней скорости; при отметках «сердце», «астма» и «беременность» в маршрут добавляются передышки.</p>${Object.entries(COND).map(([k, c]) => `<label class="check"><input type="checkbox" data-cond="${k}"${CHK(k)}>${esc(c[0])} <small class="muted">×${String(c[1]).replace('.', ',')}</small></label>`).join('')}</fieldset>`;
/** «+4 мин» behind the fastest variant, or «столько же» when the difference rounds to nothing */
const altGap = (d) => (d < 0.5 ? ' · столько же' : ' · +' + fmtD(d));

export async function mount(root, params, app) {
  const ev = params.id === 'expo-district' ? (await import('../district/district.js')).getDistrict() : store.get(params.id);
  if (!ev || !visible(ev)) {
    root.innerHTML = `<div class="page"><div class="empty card pad">${icon('map')}<b>Мероприятие не найдено</b>Возможно, его сняли с публикации. <a class="link" href="#events">Все мероприятия</a></div></div>`;
    return;
  }
  P = new Planner(root, ev, params, app);
  await P.init();
  const off = store.on(() => P && P.onEvents());
  app.hooks.theme = (t) => P && P.view && P.view.setTheme(t);
  app.hooks.identity = () => P && P.identity();
  return () => {
    off();
    P?.destroy();
    P = null;
  };
}

class Planner {
  constructor(root, ev, params, app) {
    this.root = root;
    this.ev = ev;
    this.params = params;
    this.app = app;
    this.tab = 'route';
    this.rate = 4;
    this.placeFilter = 'all';
    this.ST = getStore();
    this.S = this.initState();
    this.eng = new RouteEngine(ev, this.S);
    this.levels = levelsOf(ev);
  }
  initState() {
    const ev = this.ev, ST = this.ST, p = ST.p, pl = ST.plans[ev.id] || {};
    const places = ev.nodes.filter((n) => n.k === 'place').map((n) => n.id);
    const S = {
      age: p.age, h: p.h, w: p.w, mob: p.mob, rest: !!p.rest, stepFree: !!p.stepFree, cond: condOf(p),
      mode: MODES[pl.mode] ? pl.mode : MODES[p.mode] ? p.mode : 'fast',
      sel: (pl.sel || places.slice(0, 3)).filter((x) => places.includes(x)),
      vis: {}, start: Number.isFinite(pl.start) ? pl.start : ev.start, limit: pl.limit || ev.limit || p.limit || 180,
      ret: pl.ret ?? true, closed: new Set(ev.closed), off: new Set(ev.offPlaces), gate: pl.gate, exit: pl.exit,
      /* W&D: «Мой порядок» / самый быстрый, авто-время, вариант маршрута 1/2/3 */
      ord: pl.ord === 'mine' ? 'mine' : 'auto', auto: !!pl.auto, alt: Number.isInteger(pl.alt) ? pl.alt : 0,
    };
    ev.nodes.forEach((n) => { if (n.k === 'place') S.vis[n.id] = (pl.vis && pl.vis[n.id]) || n.v || 20; });
    return S;
  }
  save() {
    const S = this.S, ST = this.ST;
    Object.assign(ST.p, { age: S.age, h: S.h, w: S.w, mob: S.mob, rest: S.rest, stepFree: S.stepFree, cond: S.cond });
    ST.plans[this.ev.id] = { sel: S.sel, vis: S.vis, start: S.start, limit: S.limit, ret: S.ret, mode: S.mode, gate: S.gate, exit: S.exit, ord: S.ord, auto: S.auto, alt: S.alt };
    ST.save();
  }
  identity() {
    this.ST = getStore();
    const p = this.ST.p;
    Object.assign(this.S, { age: p.age, h: p.h, w: p.w, mob: p.mob, rest: !!p.rest, stepFree: !!p.stepFree, cond: condOf(p) });
    this.upd();
  }

  /* ---------- layout ---------- */
  async init() {
    const ev = this.ev, M = this.eng.M;
    bump(ev.id, 'v');
    const multi = this.levels.length > 1;
    this.root.innerHTML = `
    <div class="planner${this.params.immersive ? ' immersive' : ''}">
      <section class="pl-map" aria-label="3D-карта мероприятия">
        <div class="map-stage" id="stage">
          <div class="map-loading" id="mapLoad"><div class="spinner"></div><span>Строим 3D-карту…</span></div>
          <div class="mo mo-tl">
            <a class="mo-back" href="#event-${esc(ev.id)}" aria-label="К странице мероприятия">${icon('left')}</a>
            <div class="mo-title"><b>${esc(ev.name)}</b><span class="tnum">${esc(ev.place || '')}${ev.date ? ' · ' + esc(ev.date.split('-').reverse().join('.')) : ''} · ${timeRange(ev)}</span></div>
          </div>
          <div class="mo mo-tr map-tools" id="tools" hidden>
            <div class="seg" role="group" aria-label="Камера"><button data-proj="persp" aria-pressed="true" title="Перспектива">${icon('cube')}<span>3D</span></button><button data-proj="iso" aria-pressed="false" title="Изометрия">${icon('iso')}<span>Изо</span></button></div>
            ${ev.buildings.length ? `<button class="icon-btn glass" data-t="cut" aria-pressed="false" title="Срез: показать этажи без крыш">${icon('cut')}</button>` : ''}
            ${multi ? `<button class="icon-btn glass" data-t="explode" aria-pressed="false" title="Разнести этажи">${icon('explode')}</button>` : ''}
            <button class="icon-btn glass" data-t="reset" title="Весь план">${icon('target')}</button>
            <button class="icon-btn glass" data-t="full" title="На весь экран">${icon('full')}</button>
          </div>
          ${multi ? `<div class="mo floor-rail" id="floors" role="group" aria-label="Этажи"></div>` : ''}
          <div class="mo mo-bl">
            <button class="btn walk-btn" id="walkBtn" hidden>${icon('walk')}Прогулка в 3D</button>
            <div class="map-legend"><span><i class="lg-route"></i>Маршрут</span><span><i class="lg-sel"></i>Выбрано</span>${M.EDGES.some((e) => e.st) ? '<span><i class="lg-st"></i>Лестница</span>' : ''}${ev.closed.length ? '<span><i class="lg-cl"></i>Перекрыто</span>' : ''}</div>
          </div>
          <div class="notice-bar" id="notice" hidden></div>
          <aside class="inspector" id="insp" hidden aria-live="polite"></aside>
        </div>
      </section>
      <aside class="pl-panel">
        <div class="pl-tabs tabs" role="tablist">
          <button role="tab" data-tab="route" aria-selected="true">${icon('route')}Маршрут</button>
          <button role="tab" data-tab="places" aria-selected="false">${icon('pin')}Места <span class="count" id="selCount"></span></button>
          <button role="tab" data-tab="prefs" aria-selected="false">${icon('sliders')}Параметры</button>
        </div>
        <div class="pl-body">
          <div data-pane="route">
            <section class="pl-sec" id="dyn" aria-live="polite"></section>
            <div id="alert"></div>
            <section class="pl-sec walkctl" id="walkctl"></section>
            <section class="pl-sec"><h3 class="pl-h">Расписание</h3><ol class="tl" id="plan"></ol></section>
            <section class="pl-sec" id="explain"></section>
            <section class="pl-sec"><h3 class="pl-h">Профиль высот</h3><div id="elev"></div></section>
          </div>
          <div data-pane="places" hidden>
            <div class="pl-sec">
              <p class="hint" style="margin-bottom:10px">Нажмите на место, чтобы добавить его в маршрут. Ассистент сам выберет порядок обхода (до 8 мест).</p>
              <div class="chips scroll" id="pfilter"></div>
            </div>
            <div class="places" id="places"></div>
          </div>
          <div data-pane="prefs" hidden>
            <section class="pl-sec"><h3 class="pl-h">Режим маршрута</h3><div class="modes" id="modes" role="radiogroup" aria-label="Режим маршрута"></div></section>
            <section class="pl-sec"><h3 class="pl-h">Время</h3>
              <div class="row2"><label class="f">Начало<input type="time" id="start"></label><label class="f">Всего минут<input type="number" id="limit" min="5" step="5" inputmode="numeric"></label></div>
              <div class="chips" id="lims">${[60, 90, 120, 180, 240].map((l) => `<button class="chip" data-l="${l}">${fmtD(l).replace(' 0 мин', '')}</button>`).join('')}</div>
              <p class="dep" id="dep"></p>
              ${M.GATES.length > 1 ? `<div class="row2" style="margin-top:12px"><label class="f">Старт<select id="gate">${M.GATES.map((g) => `<option value="${esc(g)}">${esc(M.NODES[g].name)}</option>`).join('')}</select></label><label class="f">Финиш<select id="exit">${M.GATES.map((g) => `<option value="${esc(g)}">${esc(M.NODES[g].name)}</option>`).join('')}</select></label></div>` : ''}
              <label class="check"><input type="checkbox" id="ret">Закончить прогулку у ${M.GATES.length > 1 ? 'выхода' : 'входа'}</label>
            </section>
            <section class="pl-sec"><h3 class="pl-h">О вас</h3>
              <p class="hint" id="profNote" style="margin-bottom:12px"></p>
              <div class="row3"><label class="f">Возраст<input type="number" id="age" min="3" max="100" inputmode="numeric"></label><label class="f">Рост, см<input type="number" id="h" min="80" max="230" inputmode="numeric"></label><label class="f">Вес, кг<input type="number" id="w" min="15" max="250" inputmode="numeric"></label></div>
              <label class="f">Как вы передвигаетесь<select id="mob">${Object.entries(MOB).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select></label>
              <label class="check"><input type="checkbox" id="sf">${icon('access')}Нужен путь без ступеней (лифты и пандусы)</label>
              <label class="check"><input type="checkbox" id="rest">Паузы: 5 мин отдыха после каждых двух мест</label>
              ${condBox()}
              <div class="pace" id="pace"></div>
            </section>
            <section class="pl-sec" id="situ"></section>
          </div>
        </div>
        <footer class="pl-foot" id="mbar"></footer>
      </aside>
    </div>`;
    this.$ = (s) => this.root.querySelector(s);
    this.fillProfile();
    this.bind();
    if (!this.eng.ready) {
      this.$('#mapLoad').innerHTML = `<div class="empty">${icon('map')}<b>Карта ещё не готова</b>У мероприятия нет входа или площадок.</div>`;
      setH(this.$('#dyn'), '<p class="empty"><b>Нет маршрута</b>Организатор ещё не отметил вход или площадки.</p>');
      return;
    }
    this.save();
    this.eng.compute();
    this.render();
    this.notice();
    await this.initMap();
  }

  async initMap() {
    const stage = this.$('#stage');
    let MapView = null;
    try {
      MapView = await loadMapView();
    } catch (e) {
      console.error(e);
    }
    if (!P || P !== this) return;
    if (!MapView) {
      this.fallback = true;
      this.$('#mapLoad').remove();
      stage.classList.add('flat');
      this.renderFlat();
      this.renderFloors();
      return;
    }
    try {
      this.view = new MapView(stage, { theme: theme() });
      this.view.setEvent(this.ev, this.eng.M);
    } catch (e) {
      console.error(e);
      this.view = null;
      this.fallback = true;
      stage.classList.add('flat');
      this.$('#mapLoad')?.remove();
      this.renderFlat();
      return;
    }
    this.$('#mapLoad').classList.add('done');
    setTimeout(() => this.$('#mapLoad')?.remove(), 500);
    this.$('#tools').hidden = false;
    this.$('#walkBtn').hidden = false;
    if (this.ev.buildings.length && this.ev.nodes.some((n) => n.b && n.k === 'place')) {
      this.view.setCutaway(true);
      this.$('[data-t=cut]')?.setAttribute('aria-pressed', 'true');
    }
    this.view.on('pick', (p) => {
      if (this.tapMode && p && p.kind === 'node' && this.eng.M.NODES[p.id] && this.ev.nodes.some((n) => n.id === p.id && n.k === 'place')) return this.tapPlace(p.id);
      this.inspect(p);
    });
    this.view.on('floor', () => this.renderFloors());
    this.view.on('walk', (on) => {
      this.root.querySelector('.planner').classList.toggle('walking', on);
      if (!on && this.params.walk) history.replaceState(null, '', '#ev-' + this.ev.id);
    });
    this.view.on('contextlost', () => toast('3D-карта потеряла графический контекст. Обновите страницу.', true));
    this.syncMap(true);
    this.renderFloors();
    if (this.params.walk) setTimeout(() => this.view && this.view.enterWalk({ start: this.S.gate }), 400);
  }

  /* ---------- map sync ---------- */
  syncMap(routeToo) {
    const S = this.S, L = this.eng.L;
    const legs = this.eng.legs();
    const order = legs.filter((g) => !g.exit).map((g) => g.to);
    if (this.fallback) return this.renderFlat();
    if (!this.view) return;
    this.view.setStates({ sel: new Set(S.sel), off: S.off, order, focus: this.insp && this.insp.kind === 'node' ? this.insp.id : null });
    this.view.setClosed(S.closed);
    if (routeToo) {
      const key = L ? L.i + ':' + L.legs.length + ':' + L.ph : 'p';
      this.routeKey = key;
      this.view.setRoute(legs, L ? { doneLeg: L.i, doneAlong: L.ph === 'walk' ? L.along : L.legs[L.i] ? L.legs[L.i].dist : 0 } : {});
    }
    this.view.setWalker(L ? this.eng.walkerPos() : null);
  }
  renderFlat() {
    const stage = this.$('#stage');
    let el = stage.querySelector('.flat-map');
    if (!el) {
      el = document.createElement('div');
      el.className = 'flat-map';
      stage.prepend(el);
      el.addEventListener('click', (e) => {
        const g = e.target.closest('[data-id]');
        if (g) this.inspect({ kind: 'node', id: g.dataset.id });
      });
      const n = document.createElement('p');
      n.className = 'flat-note';
      n.textContent = '3D недоступно в этом браузере — показана схема.';
      stage.appendChild(n);
    }
    const legs = this.eng.legs();
    el.innerHTML = planSVG(this.ev, { level: this.flatLevel ?? 0, labels: true, big: true, sel: this.S.sel, off: [...this.S.off], closed: [...this.S.closed], order: legs.filter((g) => !g.exit).map((g) => g.to), route: legs });
  }
  renderFloors() {
    const box = this.$('#floors');
    if (!box) return;
    const cur = this.fallback ? this.flatLevel ?? 0 : this.view ? this.view.floor : null;
    const lv = [...this.levels].reverse();
    let h = this.fallback ? '' : `<button data-floor="all" aria-pressed="${cur == null}" title="Все уровни">${icon('layers')}</button>`;
    h += lv.map((l) => `<button data-floor="${l}" aria-pressed="${cur === l}" title="${esc(floorName(this.ev, l))}"><b>${floorBadge(this.ev, l)}</b></button>`).join('');
    setH(box, h);
    const name = cur == null ? '' : floorName(this.ev, cur);
    box.dataset.name = name;
  }

  /* ---------- inspector ---------- */
  inspect(p) {
    const box = this.$('#insp');
    if (!p) {
      this.insp = null;
      box.hidden = true;
      this.syncMap(false);
      return;
    }
    this.insp = p;
    const M = this.eng.M, S = this.S, ev = this.ev;
    let h = '';
    if (p.kind === 'node') {
      const n = M.NODES[p.id];
      if (!n) return;
      if (n.k === 'place') {
        const t = TYPES[n.type] || TYPES.other, on = S.sel.includes(n.id), off = S.off.has(n.id);
        const pc = paceParts(S), ctx = makeCtx(M, pc.stepFree, S.closed, S.mode);
        const from = this.eng.L ? (this.eng.walkerPos()?.b?.id || S.gate) : S.gate;
        const r = from ? ctx.sp(from, n.id) : null;
        const bld = n.b ? ev.buildings.find((b) => b.id === n.b) : null;
        h = `<header class="in-hd" style="--c:${t.color}">
          <span class="ic-badge" style="--c:${t.color}">${icon(t.icon)}</span>
          <div><span class="eyebrow" style="color:${t.color}">${esc(t.label)}</span><h3>${esc(n.name)}</h3></div>
          <button class="icon-btn sm" data-in="close" aria-label="Закрыть">${icon('x')}</button></header>
          ${n.t ? `<p class="in-desc">${esc(n.t)}</p>` : ''}
          <dl class="in-facts">
            ${M.multiFloor || bld ? `<div><dt>${icon('layers')}Этаж</dt><dd>${esc(floorName(ev, n.floor))}${bld ? ' · ' + esc(bld.name) : ''}</dd></div>` : ''}
            ${n.hours ? `<div><dt>${icon('clock')}Часы</dt><dd>${esc(n.hours)}</dd></div>` : ''}
            ${n.fx != null ? `<div><dt>${icon('bell')}Начало</dt><dd class="tnum">${clock(n.fx)}</dd></div>` : ''}
            <div><dt>${icon('eye')}Визит</dt><dd class="tnum">≈ ${fmtD(S.vis[n.id] || n.v)}</dd></div>
            <div><dt>${icon('route')}От вас</dt><dd class="tnum">${r ? `${km(r.d)} · ${fmtD(r.d / pc.v)}` : off ? 'закрыто' : 'нет пути в этом режиме'}</dd></div>
            ${n.access ? `<div><dt>${icon('access')}Доступность</dt><dd>${esc(n.access)}</dd></div>` : ''}
          </dl>
          ${n.acts && n.acts.length ? `<div class="in-acts">${n.acts.map((a) => `<span class="pill">${esc(a)}</span>`).join('')}</div>` : ''}
          ${off ? '<div class="note bad"><b>Временно закрыто</b>Организатор закрыл это место, маршрут его обходит.</div>' : ''}
          <div class="btns in-btns">
            <button class="btn" data-in="toggle">${icon(on ? 'minus' : 'plus')}${on ? 'Убрать из маршрута' : 'В маршрут'}</button>
            <button class="btn sec" data-in="nav">${icon('nav')}Только сюда</button>
            ${this.view ? `<button class="icon-btn" data-in="walk" title="Прогулка отсюда">${icon('walk')}</button>` : ''}
          </div>`;
      } else if (n.k === 'gate') {
        h = `<header class="in-hd"><span class="ic-badge">${icon('flag')}</span><div><span class="eyebrow">Вход</span><h3>${esc(n.name)}</h3></div><button class="icon-btn sm" data-in="close" aria-label="Закрыть">${icon('x')}</button></header>
          ${n.t ? `<p class="in-desc">${esc(n.t)}</p>` : ''}
          <div class="btns in-btns">${M.GATES.length > 1 ? `<button class="btn" data-in="gate">${icon('flag')}Начать отсюда</button>` : ''}${this.view ? `<button class="btn sec" data-in="walk">${icon('walk')}Прогулка отсюда</button>` : ''}</div>`;
      } else {
        const e = M.EDGES.find((e) => (e.a === n.id || e.b === n.id) && e.vertical);
        const what = e ? (e.kind === 'elevator' ? 'Лифт' : e.kind === 'ramp' ? 'Пандус' : 'Лестница') : 'Точка';
        const lv = [...new Set(M.EDGES.filter((x) => x.vertical && (x.a === n.id || x.b === n.id)).flatMap((x) => [M.NODES[x.a].floor, M.NODES[x.b].floor]))].sort((a, b) => a - b);
        h = `<header class="in-hd"><span class="ic-badge" style="--c:var(--blue)">${icon(e ? e.kind : 'node')}</span><div><span class="eyebrow" style="color:var(--blue)">Связь этажей</span><h3>${what}</h3></div><button class="icon-btn sm" data-in="close" aria-label="Закрыть">${icon('x')}</button></header>
          <p class="in-desc">${e ? esc(e.name) : ''}${lv.length ? '. Соединяет: ' + lv.map((l) => esc(floorName(ev, l))).join(' ↔ ') : ''}.</p>
          <p class="hint">${e && e.kind === 'stairs' ? 'Ступени: маршруты без лестниц сюда не ведут.' : 'Доступно без ступеней.'}</p>`;
      }
    } else if (p.kind === 'building') {
      const b = ev.buildings.find((x) => x.id === p.id);
      if (!b) return;
      const fl = [];
      for (let l = b.levels[1]; l >= b.levels[0]; l--) {
        const pls = ev.nodes.filter((n) => n.b === b.id && n.k === 'place' && (n.floor || 0) === l);
        fl.push(`<li><button class="in-floor" data-in-floor="${l}"><b>${floorBadge(ev, l)}</b><span>${esc(floorName(ev, l))}</span><small>${pls.length ? pls.map((x) => esc(x.n)).join(', ') : 'нет мест для посетителей'}</small></button></li>`);
      }
      const acc = M.EDGES.filter((e) => e.vertical && (M.NODES[e.a].b === b.id || M.NODES[e.b].b === b.id));
      h = `<header class="in-hd"><span class="ic-badge">${icon('building')}</span><div><span class="eyebrow">Здание</span><h3>${esc(b.name)}</h3></div><button class="icon-btn sm" data-in="close" aria-label="Закрыть">${icon('x')}</button></header>
        ${b.desc ? `<p class="in-desc">${esc(b.desc)}</p>` : ''}
        <dl class="in-facts">${b.hours ? `<div><dt>${icon('clock')}Часы</dt><dd>${esc(b.hours)}</dd></div>` : ''}<div><dt>${icon('layers')}Уровни</dt><dd>${b.levels[1] - b.levels[0] + 1}</dd></div>
        ${acc.length ? `<div><dt>${icon('access')}Между этажами</dt><dd>${[...new Set(acc.map((e) => (e.kind === 'elevator' ? 'лифт' : e.kind === 'ramp' ? 'пандус' : 'лестница')))].join(', ')}</dd></div>` : ''}</dl>
        ${b.levels[1] > b.levels[0] ? `<ul class="in-floors">${fl.join('')}</ul>` : ''}`;
    }
    box.innerHTML = h;
    box.hidden = false;
    box.classList.remove('pop');
    void box.offsetWidth;
    box.classList.add('pop');
    if (p.kind === 'building') this.view?.focusBuilding(p.id);
    else if (this.view) this.view.focusNode(p.id);
    this.syncMap(false);
  }

  /* ---------- panel rendering (v1 logic) ---------- */
  render() {
    if (!this.eng.ready) return;
    this.renderPlaces();
    this.renderModes();
    this.renderStat();
    this.renderPlan();
    this.renderSitu();
    this.renderElev();
    this.renderWalkCtl();
    setH(this.$('#pace'), paceHTML(this.S));
    this.$('#selCount').textContent = this.S.sel.length || '';
  }
  upd(routeToo = true) {
    this.save();
    if (!this.eng.ready) return;
    if (!this.eng.L) this.eng.compute();
    else this.eng.L.deadline = this.eng.L.start0 + this.S.limit;
    this.render();
    this.syncMap(routeToo);
    if (this.insp) this.inspect(this.insp);
  }
  fillProfile() {
    const S = this.S, $ = this.$;
    $('#age').value = S.age;
    $('#h').value = S.h;
    $('#w').value = S.w;
    $('#mob').value = S.mob;
    $('#sf').checked = S.stepFree;
    $('#rest').checked = S.rest;
    this.root.querySelectorAll('[data-cond]').forEach((c) => (c.checked = S.cond.includes(c.dataset.cond)));
    $('#start').value = clock(S.start);
    $('#limit').value = S.limit;
    $('#ret').checked = S.ret;
    if ($('#gate')) {
      $('#gate').value = S.gate;
      $('#exit').value = S.exit;
    }
    const u = auth.me();
    $('#profNote').innerHTML = u ? (u.type === 'visitor' ? `Данные из вашего <a href="#account">профиля</a>. Изменения здесь тоже сохранятся в профиль.` : 'Вы смотрите как организатор. Данные хранятся в вашем аккаунте.') : `Вы вошли как гость, данные остаются в этом браузере. <a href="#signup-visitor">Зарегистрируйтесь</a>, чтобы они подставлялись сами.`;
  }
  renderModes() {
    setH(this.$('#modes'), Object.entries(MODES).map(([k, [n, d]]) => `<button class="mode" role="radio" aria-checked="${this.S.mode === k}" data-mode="${k}"><b>${n}</b><small>${d}</small></button>`).join(''));
  }
  renderPlaces() {
    const M = this.eng.M, S = this.S, eng = this.eng, cur = eng.cur;
    const unr = !eng.L && cur ? cur.r.unr : [];
    const types = [...new Set(M.PLACES.map((id) => M.NODES[id].type))];
    const f = this.placeFilter;
    let ch = `<button class="chip" data-pf="all" aria-pressed="${f === 'all'}">Все</button><button class="chip" data-pf="sel" aria-pressed="${f === 'sel'}">${icon('check')}Выбранные</button>`;
    if (M.multiFloor) ch += this.levels.slice().reverse().map((l) => `<button class="chip" data-pf="f${l}" aria-pressed="${f === 'f' + l}">${icon('layers')}${esc(floorName(this.ev, l))}</button>`).join('');
    if (types.length > 2) ch += types.map((t) => `<button class="chip" data-pf="t${t}" aria-pressed="${f === 't' + t}">${icon(TYPES[t].icon)}${TYPES[t].label}</button>`).join('');
    setH(this.$('#pfilter'), ch);
    const list = M.PLACES.filter((id) => {
      const n = M.NODES[id];
      if (f === 'sel') return S.sel.includes(id);
      if (f[0] === 'f') return n.floor === +f.slice(1);
      if (f[0] === 't') return n.type === f.slice(1);
      return true;
    });
    const o = cur ? cur.o : eng.baseOpts();
    let h = list.map((id) => {
      const n = M.NODES[id], t = TYPES[n.type] || TYPES.other, on = S.sel.includes(id), off = S.off.has(id);
      const bad = unr.includes(id) || off ? eng.why(id, o) : '';
      return `<article class="pc${on ? ' on' : ''}${off ? ' off' : ''}" data-t="${esc(id)}" role="checkbox" aria-checked="${on}" tabindex="0" style="--c:${t.color}">
        <span class="ck">${icon('check')}</span>
        <span class="ic-badge">${icon(t.icon)}</span>
        <div class="pc-main"><b>${esc(n.name)}</b>
          <small>${[M.multiFloor ? esc(floorName(this.ev, n.floor)) : '', n.t ? esc(n.t) : ''].filter(Boolean).join(' · ')}</small>
          <div class="pc-meta">${n.fx != null ? `<span class="pill acc tnum">${icon('bell')}${clock(n.fx)}</span>` : ''}${bad ? `<span class="pill bad">${esc(bad)}</span>` : ''}</div>
        </div>
        <div class="pc-side">
          <div class="stp"><button data-m="${esc(id)}" aria-label="Меньше времени">${icon('minus')}</button><b class="tnum">${S.vis[id]}<small> мин</small></b><button data-p="${esc(id)}" aria-label="Больше времени">${icon('plus')}</button></div>
          <button class="btn sm ghost" data-show="${esc(id)}">${icon('eye')}На карте</button>
        </div>
      </article>`;
    }).join('');
    if (!list.length) h = `<p class="empty">${icon('pin')}<b>Здесь пусто</b>Попробуйте другой фильтр.</p>`;
    if (S.sel.length > 8) h = `<div class="note bad" style="margin:0 16px 10px"><b>Выбрано больше 8 мест</b>Ассистент учитывает первые 8.</div>` + h;
    setH(this.$('#places'), h);
    this.$('#dep').innerHTML = `Уйти нужно до <b class="tnum">${clock(S.start + S.limit)}</b>`;
    this.root.querySelectorAll('#lims .chip').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.l === S.limit));
  }
  renderSitu() {
    const M = this.eng.M, S = this.S, ev = this.ev;
    const cl = M.EDGES.filter((e) => S.closed.has(e.id)), off = M.PLACES.filter((p) => S.off.has(p));
    const t = [];
    if (cl.length) t.push('Перекрыто: ' + cl.map((e) => '«' + esc(e.name) + '»').join(', ') + '.');
    if (off.length) t.push('Временно закрыто: ' + off.map((p) => '«' + esc(M.NODES[p].name) + '»').join(', ') + '.');
    setH(this.$('#situ'), `<h3 class="pl-h">Обстановка на месте</h3><p class="hint">${t.length ? t.join(' ') + ' Маршрут это учитывает.' : 'Все проходы и места открыты. Если организатор что-то изменит, маршрут перестроится сам.'}</p>${canEdit(ev) ? `<div class="btns" style="margin-top:10px"><a class="btn sm sec" href="#live-${esc(ev.id)}">${icon('bell')}Пульт дня</a><a class="btn sm ghost" href="#edit-${esc(ev.id)}">${icon('edit')}Редактор</a></div>` : ''}`);
  }
  notice() {
    const n = this.$('#notice');
    if (this.ev.notice) {
      n.hidden = false;
      n.innerHTML = `${icon('bell')}<div><b>Объявление организатора</b><span>${esc(this.ev.notice)}</span></div>`;
    } else n.hidden = true;
  }
  renderStat() {
    const eng = this.eng, S = this.S, L = eng.L, M = eng.M, dyn = this.$('#dyn'), al = this.$('#alert'), mb = this.$('#mbar');
    const N = M.NODES;
    if (!L) {
      const { r, o } = eng.cur, res = r.res;
      if (!S.sel.length) {
        setH(dyn, this.wdHTML(r) + `<div class="empty">${icon('pin')}<b>Маршрут пуст</b>${this.tapMode ? 'Нажмите на первое место на карте.' : 'Выберите места на карте или во вкладке «Места».'}</div>`);
        setH(al, '');
        setH(this.$('#explain'), '');
        setH(mb, `<div class="mb-sum"><span class="hint">Выберите места</span></div><button class="btn" data-tabgo="places">${icon('pin')}Выбрать места</button>`);
        return;
      }
      if (!res.order.length) {
        setH(dyn, `<div class="empty">${icon('alert')}<b>Ни одно выбранное место недоступно</b>Причины указаны на карточках мест.</div>`);
        setH(al, '');
        setH(this.$('#explain'), '');
        setH(mb, '');
        return;
      }
      const [c, v] = verdict(o.limit - res.total);
      const dist = res.legs.reduce((s, g) => s + g.dist, 0), MM = metrics(M, res.legs);
      let h = this.wdHTML(r) + `<div class="sum">
        <div class="sum-main"><span class="sum-big tnum">${fmtD(res.total)}</span><span class="hint tnum">из ${fmtD(o.limit)} · ${clock(o.start)}–${clock(res.end)}</span></div>
        <span class="pill ${c}">${v}</span></div>
        <div class="kpis">
          <div class="stat"><b class="tnum">${km(dist)}</b><span>пешком</span></div>
          <div class="stat"><b class="tnum">${fmtD(res.walk)}</b><span>в пути</span></div>
          <div class="stat"><b class="tnum">${res.order.length}</b><span>${plural(res.order.length, 'место', 'места', 'мест')}</span></div>
          ${M.multiFloor ? `<div class="stat"><b class="tnum">${MM.floors}</b><span>смен этажа</span></div>` : `<div class="stat"><b class="tnum">${MM.stairs}</b><span>лестниц</span></div>`}
        </div>
        ${scaleHTML(res.legs, o.start, o.limit, null, N)}`;
      res.missed.forEach((p) => {
        const g = res.legs.find((x) => x.to === p);
        h += N[p].fx != null
          ? `<div class="note bad"><b>Не успеваете к началу: ${esc(N[p].name)} в ${clock(N[p].fx)}</b>Даже в лучшем порядке опоздание ${fmtD(g.lb)}.</div>`
          : `<div class="note bad"><b>${esc(N[p].name)} закрывается в ${clock(N[p].close)}</b>Даже в лучшем порядке вы придёте на ${fmtD(g.lb)} позже.</div>`;
      });
      r.unr.forEach((p) => (h += `<div class="note"><b>${esc(N[p].name)}: исключено из маршрута</b>Причина: ${esc(eng.why(p, o))}.</div>`));
      const hasFx = res.order.some((p) => N[p].fx != null);
      h += S.ord === 'mine'
        ? `<p class="why">Порядок ваш: в той последовательности, в которой вы выбрали места. ${res.wait > 0.5 ? 'Ожидание ' + fmtD(res.wait) + '.' : ''}</p>`
        : `<p class="why">Ассистент перебрал ${r.tried} ${plural(r.tried, 'вариант', 'варианта', 'вариантов')} порядка${r.alt ? ` и показывает вариант ${r.alt + 1}: ${res.end - r.alts[0].end < 0.5 ? 'по времени как самый быстрый, но в другом порядке' : 'он на ' + fmtD(res.end - r.alts[0].end) + ' дольше самого быстрого'}` : hasFx ? ' и выбрал самый быстрый, где вы успеваете к началу событий' : ' и выбрал самый быстрый'}. ${res.wait > 0.5 ? 'Ожидание ' + fmtD(res.wait) + '.' : ''}</p>`;
      setH(dyn, h);
      const ex = explain(M, S.mode, MM, eng.cur.f && eng.cur.f.res.order.length ? metrics(M, eng.cur.f.res.legs) : MM);
      setH(this.$('#explain'), `<div class="explain"><b>${esc(ex.head)}</b><p>${esc(ex.text)}</p>${ex.list.length ? `<ul>${ex.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>`);
      setH(mb, `<div class="mb-sum"><b class="tnum">${fmtD(res.total)}</b><span class="hint tnum">${km(dist)} · из ${fmtD(S.limit)}</span></div><span class="pill ${c}">${v}</span><button class="btn" data-go>${icon('play')}Начать прогулку</button>`);
      let a = '';
      if (r.over || res.missed.length) {
        if (r.sug) {
          const s = r.sug, [, v2] = verdict(o.limit - s.total);
          a = `<div class="note sug"><b>Как успеть: убрать «${s.drop.map((p) => esc(N[p].name)).join('», «')}»</b><span class="tnum">Было ${fmtD(res.total)} → станет ${fmtD(s.total)} (${v2.toLowerCase()}).</span> Останется ${s.order.length} ${plural(s.order.length, 'место', 'места', 'мест')}, ${fmtD(s.visit)} на месте.<div class="btns"><button class="btn sm" id="applySug">Убрать и пересчитать</button></div></div>`;
        } else a = `<div class="note bad"><b>Решения нет</b>${res.order.length === 1 ? 'Даже одно место не помещается' : 'Ни один набор мест не помещается'} в ${fmtD(o.limit)}${res.missed.length ? ' с приходом к началу событий' : ''}. Увеличьте время или выберите другие места.</div>`;
      }
      setH(al, a);
      return;
    }
    const pr = eng.project(L.vm || L.vp), g = L.legs[L.i], endT = L.ph === 'done' ? L.end : pr.end, diff = L.deadline - endT;
    const [c, v] = verdict(diff);
    const nm = (id) => esc(N[id].name);
    let act = '';
    if (L.ph === 'done') act = `Прогулка завершена в ${clock(L.end)}`;
    else if (L.ph === 'walk') act = `Идёте ${g.exit ? 'к выходу' : 'к «' + nm(g.to) + '»'} · осталось ${Math.round(g.dist - L.along)} м`;
    else if (L.ph === 'wait') act = `Ждёте начала: ${nm(g.to)} · ${fmtD(L.left)}`;
    else if (L.ph === 'visit') act = `На месте «${nm(g.to)}» · ещё ${fmtD(L.left)}`;
    else act = `Отдых · ${fmtD(L.left)}`;
    const mx = L.vp * 1.5, ms = L.meas.slice(-5);
    let h = `<div class="sum"><div class="sum-main"><span class="sum-big tnum">${clock(L.t)}</span><span class="hint tnum">сейчас · уйти до ${clock(L.deadline)} · прогноз ${clock(endT)}</span></div><span class="pill ${c}">${L.ph === 'done' ? (diff >= -0.5 ? 'Уложились' : 'Опоздание ' + fmtD(-diff)) : diff >= -0.5 ? 'Успеваете' : 'Не успеваете · ' + fmtD(-diff)}</span></div>
      <div class="act">${icon(L.ph === 'walk' ? 'walk' : L.ph === 'done' ? 'flag' : 'clock')}<span>${act}</span></div>
      ${pr.late.map(([p, m]) => `<div class="pill bad" style="margin-top:6px">Опоздаете к началу «${nm(p)}» на ${fmtD(m)}</div>`).join('')}
      ${scaleHTML(L.legs, L.start0, L.deadline - L.start0, L.t, N)}
      <div class="ms"><div class="hint">Замер скорости каждые 5 минут ходьбы. Черта — расчётный темп ${kmh(L.vp)}</div>${ms.length ? ms.map((m) => `<div class="mrow"><span class="tnum">${clock(m.t)}</span><span class="tr"><i style="width:${Math.min(100, (m.v / mx) * 100).toFixed(1)}%"></i><span class="pm" style="left:${(100 / 1.5).toFixed(1)}%"></span></span><b class="tnum">${kmh(m.v)}</b></div>`).join('') : '<div class="hint">Первый замер через 5 минут ходьбы.</div>'}</div>`;
    setH(dyn, h);
    setH(mb, `<div class="mb-sum"><b class="tnum">${clock(L.t)}</b><span class="hint tnum">прогноз ${clock(endT)}</span></div><span class="pill ${c}">${diff >= -0.5 ? 'Успеваете' : 'Не успеваете'}</span><button class="btn" data-go>${icon(L.ph === 'done' ? 'rotate' : L.run ? 'pause' : 'play')}${L.ph === 'done' ? 'Заново' : L.run ? 'Пауза' : 'Продолжить'}</button>`);
    let a = '';
    if (L.cand) {
      const c2 = L.cand, p = c2.plan;
      a = `<div class="note sug"><b>${c2.note ? esc(c2.note) + ' ' : L.vm && L.vm < L.vp * 0.97 ? 'Вы идёте медленнее плана (' + kmh(L.vm) + ' вместо ' + kmh(L.vp) + '). ' : ''}Предлагаю новый маршрут</b>${p.order.length ? p.order.map((x) => nm(x)).join(' → ') : 'Сразу к выходу'}${c2.drop.length ? ' · без «' + c2.drop.map((x) => nm(x)).join('», «') + '»' : ''}. Окончание ≈ ${clock(p.end)}.<div class="btns"><button class="btn sm" id="applyLive">Перестроить</button><button class="btn sm sec" id="keepLive">Оставить как есть</button></div></div>`;
    } else if (L.msg) a = `<div class="note info">${esc(L.msg)}</div>`;
    setH(al, a);
  }
  renderPlan() {
    const eng = this.eng, L = eng.L, M = eng.M, N = M.NODES;
    const legs = L ? L.legs : eng.cur.r.res.legs, st = L ? L.start0 : this.S.start;
    if (!legs.length) {
      setH(this.$('#plan'), '<li class="tl-i"><time>—</time><div><b>Пока пусто</b><small>Выберите места, и здесь появится расписание.</small></div></li>');
      return;
    }
    let num = 0;
    let h = `<li class="tl-i start${L && L.i > 0 ? ' dn' : ''}"><time>${clock(st)}</time><span class="tl-dot">${icon('flag')}</span><div><b>Старт: ${esc(N[this.S.gate].name)}</b><small class="tnum">темп ${kmh(L ? L.vp : eng.cur.o.v)}</small></div></li>`;
    legs.forEach((g, k) => {
      const cls = L ? (k < L.i || L.ph === 'done' ? ' dn' : k === L.i ? ' now' : '') : '';
      const vert = (g.edges || []).map((id) => M.EB[id]).filter((e) => e && e.vertical && N[e.a].floor !== N[e.b].floor);
      const vtxt = vert.length ? ' · ' + vert.map((e) => (e.kind === 'elevator' ? 'лифт' : e.kind === 'ramp' ? 'пандус' : 'лестница')).join(', ') : '';
      if (g.exit) {
        h += `<li class="tl-i end${cls}"><time>${clock(g.arr)}</time><span class="tl-dot">${icon('door')}</span><div><b>Выход: ${esc(N[g.to].name)}</b><small class="tnum">пешком ${Math.round(g.dist)} м · ${fmtD(g.walk)}${vtxt}</small></div></li>`;
        return;
      }
      num++;
      const n = N[g.to], vs = g.arr + g.wait, can = !L || k > L.i || (k === L.i && L.ph === 'walk'), t = TYPES[n.type] || TYPES.other;
      h += `<li class="tl-i${cls}" style="--c:${t.color}"><time>${clock(vs)}</time><span class="tl-dot num">${num}</span><div><button class="tl-name" data-focus="${esc(g.to)}">${esc(n.name)}</button>
        <small class="tnum">${icon('walk')}${Math.round(g.dist)} м · ${fmtD(g.walk)}${vtxt}${g.wait > 0.5 ? ' · ждать начала ' + fmtD(g.wait) : ''} · до ${clock(vs + g.vd)}${g.rest ? ' · отдых 5 мин' : ''}</small>
        ${M.multiFloor ? `<small class="tl-fl">${icon('layers')}${esc(floorName(this.ev, n.floor))}</small>` : ''}
        ${g.lb ? `<small class="lt">Опоздание к началу на ${fmtD(g.lb)}</small>` : ''}</div>${can ? `<button class="icon-btn sm" data-x="${esc(g.to)}" title="Не хочу сюда" aria-label="Убрать ${esc(n.name)}">${icon('x')}</button>` : ''}</li>`;
    });
    setH(this.$('#plan'), h);
  }
  renderElev() {
    setH(this.$('#elev'), elevHTML(this.eng, this.eng.legs()));
  }
  renderWalkCtl() {
    const L = this.eng.L;
    setH(this.$('#walkctl'), `<div class="wc-hd"><h3 class="pl-h">Симуляция прогулки</h3>${L ? `<button class="btn sm sec" id="stop">${icon('stop')}Завершить</button>` : ''}</div>
      <p class="hint">Проиграйте маршрут, чтобы проверить, успеваете ли вы. Ассистент замеряет темп и предложит перестроить маршрут, если вы отстаёте.</p>
      <label class="rng"><span>Вы идёте <b class="tnum" id="factv">${this.fact || 80}%</b> от расчётного темпа</span><input type="range" id="fact" min="50" max="130" step="5" value="${this.fact || 80}"></label>
      <div class="rate"><span class="hint">Скорость</span><div class="seg">${[1, 4, 10, 30].map((r) => `<button data-r="${r}" aria-pressed="${this.rate === r}">×${r}</button>`).join('')}</div>
      ${this.view ? `<label class="check" style="margin-left:auto"><input type="checkbox" id="follow"${this.followOn ? ' checked' : ''}>Камера за вами</label>` : ''}</div>`);
  }

  /* ---------- events ---------- */
  bind() {
    const r = this.root, S = this.S;
    ['age', 'h', 'w'].forEach((id) => this.$('#' + id).addEventListener('input', (e) => { const v = +e.target.value; if (v > 0) { S[id] = v; this.upd(); } }));
    this.$('#mob').onchange = (e) => {
      S.mob = e.target.value;
      if (S.mob === 'chair' || S.mob === 'pram') {
        S.stepFree = true;
        this.$('#sf').checked = true;
        if (S.mode === 'fast') S.mode = S.mob === 'pram' ? 'pram' : 'nostairs';
      }
      this.upd();
    };
    this.$('#sf').onchange = (e) => { S.stepFree = e.target.checked; this.upd(); };
    this.$('#rest').onchange = (e) => { S.rest = e.target.checked; this.upd(); };
    this.root.querySelectorAll('[data-cond]').forEach((c) => (c.onchange = () => { S.cond = [...this.root.querySelectorAll('[data-cond]:checked')].map((x) => x.dataset.cond); this.upd(); }));
    this.$('#ret').onchange = (e) => { S.ret = e.target.checked; this.upd(); };
    this.$('#start').oninput = (e) => { const m = parseT(e.target.value); if (m != null && !this.eng.L) { S.start = m; this.upd(); } };
    this.$('#limit').oninput = (e) => { const v = Math.floor(+e.target.value); if (v > 0) { S.limit = v; this.upd(false); } };
    if (this.$('#gate')) {
      this.$('#gate').onchange = (e) => { S.gate = e.target.value; if (!this.$('#exit').dataset.touched) { S.exit = S.gate; this.$('#exit').value = S.gate; } this.upd(); };
      this.$('#exit').onchange = (e) => { S.exit = e.target.value; e.target.dataset.touched = 1; this.upd(); };
    }
    r.addEventListener('click', (e) => this.click(e));
    r.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.pc[data-t]')) {
        e.preventDefault();
        this.toggle(e.target.dataset.t);
      }
    });
    r.addEventListener('input', (e) => {
      if (e.target.id === 'fact') {
        this.fact = +e.target.value;
        this.$('#factv').textContent = this.fact + '%';
        if (this.eng.L) this.eng.L.f = this.fact / 100;
      }
    });
    r.addEventListener('change', (e) => {
      if (e.target.id === 'follow') {
        this.followOn = e.target.checked;
        this.view?.followWalker(this.followOn);
      }
    });
    this.timer = setInterval(() => this.tick(), 250);
    this.onFs = () => this.root.querySelector('.planner')?.classList.toggle('fs', !!document.fullscreenElement);
    document.addEventListener('fullscreenchange', this.onFs);
  }
  click(e) {
    const t = e.target, S = this.S, eng = this.eng;
    const q = (s) => t.closest(s);
    let b;
    if ((b = q('[data-tab]')) && b.closest('.pl-tabs')) return this.setTab(b.dataset.tab);
    if ((b = q('[data-wd]'))) return this.wdClick(b);
    if ((b = q('[data-tabgo]'))) return this.setTab(b.dataset.tabgo);
    if ((b = q('[data-m],[data-p]'))) {
      const id = b.dataset.m || b.dataset.p;
      S.vis[id] = Math.max(5, Math.min(600, S.vis[id] + (b.dataset.m ? -5 : 5)));
      if (eng.L) this.liveChange();
      else this.upd();
      return;
    }
    if ((b = q('[data-show]'))) return this.inspect({ kind: 'node', id: b.dataset.show });
    if ((b = q('[data-pf]'))) { this.placeFilter = b.dataset.pf; this.renderPlaces(); return; }
    if ((b = q('#places [data-t]'))) return this.toggle(b.dataset.t);
    if ((b = q('[data-focus]'))) return this.inspect({ kind: 'node', id: b.dataset.focus });
    if ((b = q('[data-x]'))) {
      S.sel = S.sel.filter((p) => p !== b.dataset.x);
      this.save();
      if (eng.L) this.liveChange();
      else this.upd();
      return;
    }
    if ((b = q('[data-mode]'))) {
      if (b.dataset.mode === S.mode) return;
      S.mode = b.dataset.mode;
      this.save();
      if (eng.L) { eng.L.vp = eng.pace().v; this.liveChange(); } else this.upd();
      return;
    }
    if ((b = q('[data-l]'))) { S.limit = +b.dataset.l; this.$('#limit').value = S.limit; this.upd(false); return; }
    if ((b = q('[data-r]'))) { this.rate = +b.dataset.r; this.renderWalkCtl(); return; }
    if (q('#applySug')) { S.sel = S.sel.filter((p) => !eng.cur.r.sug.drop.includes(p)); this.upd(); return; }
    if (q('#applyLive')) { eng.L.cand = eng.replanCalc(eng.L.vm || eng.L.vp); eng.applyCand(); this.save(); this.render(); this.syncMap(true); return; }
    if (q('#keepLive')) { eng.L.cand = null; eng.L.msg = 'Оставили маршрут. Следующий замер покажет, успеваете ли вы.'; this.render(); return; }
    if (q('[data-go]')) return this.go();
    if (q('#stop')) { eng.stopWalk(); this.view?.followWalker(false); this.render(); this.syncMap(true); return; }
    if ((b = q('[data-floor]'))) {
      const f = b.dataset.floor === 'all' ? null : +b.dataset.floor;
      if (this.fallback) { this.flatLevel = f ?? 0; this.renderFlat(); this.renderFloors(); }
      else { this.view?.setFloor(f); this.view?.focusFloor(f); }
      return;
    }
    if ((b = q('[data-proj]'))) {
      this.view?.setProjection(b.dataset.proj);
      this.root.querySelectorAll('[data-proj]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      return;
    }
    if ((b = q('[data-t]')) && b.closest('#tools')) {
      const k = b.dataset.t, v = this.view;
      if (!v) return;
      if (k === 'reset') { v.setFloor(null); v.resetView(); }
      if (k === 'cut') { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); v.setCutaway(on); }
      if (k === 'explode') { const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); v.setExplode(on); if (on) v.setFloor(null); }
      if (k === 'full') {
        const el = this.root.querySelector('.pl-map');
        if (document.fullscreenElement) document.exitFullscreen?.();
        else el.requestFullscreen?.().catch(() => this.root.querySelector('.planner').classList.toggle('fs'));
      }
      return;
    }
    if (q('#walkBtn')) { this.view?.enterWalk({ start: this.insp?.kind === 'node' ? this.insp.id : S.gate }); return; }
    if ((b = q('[data-in]'))) {
      const a = b.dataset.in, id = this.insp?.id;
      if (a === 'close') return this.inspect(null);
      if (a === 'toggle') { this.toggle(id); this.inspect(this.insp); return; }
      if (a === 'nav') { S.sel = [id]; this.save(); this.setTab('route'); if (eng.L) this.liveChange(); else this.upd(); toast('Маршрут построен: ' + eng.M.NODES[id].name); return; }
      if (a === 'walk') { this.view?.enterWalk({ start: id }); return; }
      if (a === 'gate') { S.gate = id; if (this.$('#gate')) this.$('#gate').value = id; this.upd(); toast('Старт: ' + eng.M.NODES[id].name); return; }
    }
    if ((b = q('[data-in-floor]'))) { this.view?.setFloor(+b.dataset.inFloor); this.view?.focusFloor(+b.dataset.inFloor); return; }
  }
  setTab(t) {
    this.tab = t;
    this.root.querySelectorAll('.pl-tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === t));
    this.root.querySelectorAll('[data-pane]').forEach((p) => (p.hidden = p.dataset.pane !== t));
  }
  /* ---------- W&D: variants 1/2/3, my order, auto time, choosing on the map ---------- */
  wdHTML(r) {
    const S = this.S, N = this.eng.M.NODES, nm = (id) => esc(N[id].short || N[id].name);
    const alts = r.alts || [];
    let h = `<div class="wd-ctl">
      <div class="chips" role="radiogroup" aria-label="Порядок мест"><button class="chip" role="radio" data-wd="ord" data-v="auto" aria-pressed="${S.ord !== 'mine'}">Самый быстрый порядок</button><button class="chip" role="radio" data-wd="ord" data-v="mine" aria-pressed="${S.ord === 'mine'}">Мой порядок</button></div>
      <div class="chips"><button class="chip" data-wd="tap" aria-pressed="${!!this.tapMode}">${icon('cursor')}Выбор на карте</button><button class="chip" data-wd="auto" aria-pressed="${!!S.auto}">${icon('clock')}Авто-время</button></div>`;
    if (this.tapMode) h += `<p class="hint">Нажимайте на места на карте по очереди: 1, 2, 3… Повторное нажатие убирает место. Порядок станет вашим.</p>`;
    if (S.ord !== 'mine' && alts.length > 1) {
      h += `<div class="wd-alts" role="radiogroup" aria-label="Варианты маршрута">${alts.map((a, i) => `<button class="wd-alt" role="radio" data-wd="alt" data-i="${i}" aria-pressed="${r.alt === i}"><b>Вариант ${i + 1}</b><span class="tnum">${fmtD(a.total)}${i ? altGap(a.end - alts[0].end) : ' · быстрее всех'}${a.missed.length ? ' · опоздание' : ''}</span><small>${a.order.map(nm).join(' → ')}</small></button>`).join('')}</div>`;
    }
    return h + '</div>';
  }
  wdClick(b) {
    const S = this.S, eng = this.eng, k = b.dataset.wd;
    if (k === 'alt') S.alt = +b.dataset.i || 0;
    else if (k === 'ord') {
      if (b.dataset.v === 'mine' && S.ord !== 'mine' && eng.cur) {
        /* «Мой порядок» starts from the route that is on screen */
        const o = eng.cur.r.res.order;
        S.sel = S.sel.slice().sort((x, y) => (o.indexOf(x) + 1 || 99) - (o.indexOf(y) + 1 || 99));
      }
      S.ord = b.dataset.v === 'mine' ? 'mine' : 'auto';
      S.alt = 0;
      if (S.ord === 'auto') this.tapMode = false; // the sequence of taps only matters in «Мой порядок»
    } else if (k === 'auto') S.auto = !S.auto;
    else if (k === 'tap') {
      this.tapMode = !this.tapMode;
      if (this.tapMode) {
        if (S.ord !== 'mine') S.sel = [];
        S.ord = 'mine';
        toast('Нажимайте на места на карте в нужном порядке');
      }
    }
    if (eng.L) return this.liveChange();
    this.upd();
  }
  tapPlace(id) {
    const S = this.S;
    S.ord = 'mine';
    S.sel = S.sel.includes(id) ? S.sel.filter((p) => p !== id) : S.sel.concat(id);
    const n = S.sel.indexOf(id);
    toast(n < 0 ? 'Убрано из маршрута' : `${n + 1}. ${this.eng.M.NODES[id].name}`);
    if (this.eng.L) this.liveChange();
    else this.upd();
  }
  toggle(id) {
    const S = this.S;
    S.sel = S.sel.includes(id) ? S.sel.filter((p) => p !== id) : S.sel.concat(id);
    this.save();
    if (this.eng.L) this.liveChange();
    else this.upd();
  }
  liveChange() {
    this.eng.liveChange();
    this.save();
    this.render();
    this.syncMap(true);
  }
  go() {
    const eng = this.eng;
    if (eng.L && eng.L.ph !== 'done') {
      eng.L.run = !eng.L.run;
      this.render();
      return;
    }
    if (!eng.startWalk((this.fact || 80) / 100)) return;
    bump(this.ev.id, 'w');
    this.setTab('route');
    if (this.view && this.followOn) this.view.followWalker(true);
    this.render();
    this.syncMap(true);
  }
  tick() {
    const L = this.eng.L;
    if (!L || !L.run || L.ph === 'done') return;
    this.eng.tick(0.25 * this.rate);
    this.renderStat();
    this.renderPlan();
    const key = L.i + ':' + L.legs.length + ':' + L.ph;
    this.syncMap(key !== this.routeKey);
    if (L.ph === 'done') this.render();
  }
  onEvents() {
    const nv = store.get(this.ev.id);
    if (!nv || !visible(nv)) {
      location.hash = '#events';
      return;
    }
    const key = (e) => JSON.stringify([e.nodes, e.edges, e.widthM, e.buildings, e.floors, e.zones, e.props]);
    if (key(nv) !== key(this.ev)) {
      this.app.route();
      return;
    }
    const ch = JSON.stringify([nv.closed, nv.offPlaces]) !== JSON.stringify([this.ev.closed, this.ev.offPlaces]);
    this.ev = nv;
    this.eng.M.ev = nv;
    this.notice();
    if (ch) {
      this.S.closed = new Set(nv.closed);
      this.S.off = new Set(nv.offPlaces);
      if (this.eng.L) {
        this.eng.L.cand = this.eng.replanCalc(this.eng.L.vm || this.eng.L.vp);
        this.eng.L.msg = null;
        if (this.eng.L.cand) this.eng.L.cand.note = 'Организатор изменил обстановку на месте.';
      }
      this.upd();
      toast('Организатор изменил обстановку — маршрут обновлён');
    }
    this.renderSitu();
  }
  destroy() {
    clearInterval(this.timer);
    document.removeEventListener('fullscreenchange', this.onFs);
    if (document.fullscreenElement) document.exitFullscreen?.();
    this.view?.dispose();
    this.view = null;
  }
}

/* ---------- helpers ---------- */
function elevHTML(eng, legs) {
  const M = eng.M;
  if (!M.HASZ) return '<p class="hint">Организатор не указал высоты и этажи, поэтому профиль недоступен. Считаем, что территория ровная.</p>';
  const pts = [], stairs = [], marks = [];
  let x = 0;
  legs.forEach((g, li) => {
    (g.segs || []).forEach((s) => {
      const za = absZ(s.a), zb = absZ(s.b);
      if (!pts.length) pts.push([0, za]);
      const x2 = x + s.len;
      const e = M.EB[s.eid];
      if (e && (e.st || e.kind === 'elevator' || e.kind === 'ramp')) stairs.push([x, za, x2, zb, e.kind]);
      pts.push([x2, zb]);
      x = x2;
    });
    if (!g.exit) marks.push([x, li]);
  });
  if (pts.length < 2) return '<p class="hint">Выберите места, чтобы увидеть профиль высот.</p>';
  const W = 400, H = 130, pl = 34, pr = 8, pt = 14, pb = 20;
  const zs = pts.map((p) => p[1]), zmin = Math.min(...zs), zmax = Math.max(...zs), span = Math.max(4, zmax - zmin);
  const X = (d) => pl + (d / x) * (W - pl - pr), Y = (z) => pt + (1 - (z - zmin) / span) * (H - pt - pb);
  const line = pts.map((p) => X(p[0]).toFixed(1) + ',' + Y(p[1]).toFixed(1)).join(' ');
  const R = metrics(M, legs);
  let h = `<svg class="elev" viewBox="0 0 ${W} ${H}" role="img" aria-label="Профиль высот: подъём ${Math.round(R.up)} м">`;
  h += `<polygon class="ar" points="${X(0)},${H - pb} ${line} ${X(x)},${H - pb}"/><polyline class="ln" points="${line}"/>`;
  stairs.forEach((s) => (h += `<line class="stl k-${s[4]}" x1="${X(s[0]).toFixed(1)}" y1="${Y(s[1]).toFixed(1)}" x2="${X(s[2]).toFixed(1)}" y2="${Y(s[3]).toFixed(1)}"/>`));
  marks.forEach((m, i) => (h += `<line class="pm" x1="${X(m[0]).toFixed(1)}" y1="${pt - 4}" x2="${X(m[0]).toFixed(1)}" y2="${H - pb}"/><text class="pn" x="${X(m[0]).toFixed(1)}" y="${pt - 4}">${i + 1}</text>`));
  h += `<text x="${pl - 4}" y="${Y(zmax) + 4}" text-anchor="end">${Math.round(zmax)} м</text><text x="${pl - 4}" y="${Y(zmin) + 4}" text-anchor="end">${Math.round(zmin)} м</text><text x="${pl}" y="${H - 5}">0</text><text x="${W - pr}" y="${H - 5}" text-anchor="end">${(x / 1000).toFixed(2).replace('.', ',')} км</text></svg>`;
  h += `<div class="estat"><span>Подъём <b>${Math.round(R.up)} м</b></span><span>Спуск <b>${Math.round(R.down)} м</b></span><span>Макс. уклон <b>${Math.round(R.maxSlope)}%</b></span><span>Лестниц <b>${R.stairs}</b></span>${R.elev ? `<span>Лифт <b>${R.elev}</b></span>` : ''}${R.ramps ? `<span>Пандус <b>${R.ramps}</b></span>` : ''}</div>`;
  return h;
}
