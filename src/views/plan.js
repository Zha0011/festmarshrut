/* «Мой план» — the W&D planner inside the 3D district map.
   The visitor collects stops (event sessions, rooms, buildings); the route engine finds the
   best order (or keeps the visitor's own), forecasts time by personal pace, shows the
   timeline, explains the chosen route mode and suggests what to drop to fit the limit.
   A demo walk measures the speed every 5 minutes of walking and proposes a new route when
   the visitor falls behind; «Пройти в 3D» walks the whole plan with the route compass.
   Loaded lazily by explore.js the first time the plan is used. */
import { esc, fmtD, clock, parseT, kmh, plural, km } from '../core/util.js';
import { MODES, MOB, floorName } from '../core/model.js';
import { getStore } from '../core/storage.js';
import { RouteEngine, metrics, explain, COND } from '../nav/engine.js';
import { emptyPlan, addStop, removeStop, moveStop, defaultStart, engineState, restorePlan, tapStop, MAX_STOPS } from '../nav/plan.js';
import { scaleHTML, paceHTML, verdict } from '../ui/timeline.js';
import { icon, toast } from '../ui/ui.js';

const KEY = 'expo-district';
const RATES = [1, 4, 10, 30]; // plan minutes per real second

export class PlanUI {
  /** @param {object} x the Explore screen: ev, nav, view, byNode, $(), render(), beginWalk(), geolocate(), tab */
  constructor(x) {
    this.x = x;
    this.st = getStore();
    this.plan = restorePlan(this.st.plans[KEY], x.nav);
    this.eng = null;
    this.err = null;
    this.speed = 80;
    this.rate = 4;
    this.timer = null;
    this.compute();
  }
  get N() { return this.x.nav.M.NODES; }
  /** nodes as the plan names them (session titles instead of room names) for texts and the timeline */
  get NT() {
    const N = this.N, out = {};
    this.plan.stops.forEach((s) => { const n = N[s.node]; if (n) out[s.node] = { ...n, name: s.title, short: s.title.length > 16 ? s.title.slice(0, 15) + '…' : s.title }; });
    return new Proxy(out, { get: (o, k) => o[k] || N[k] });
  }
  save() {
    this.st.plans[KEY] = this.plan;
    this.st.save();
  }

  /* ---------- changes ---------- */
  add(item) {
    const r = addStop(this.plan, this.x.nav, item);
    toast(r.msg || (r.ok ? 'Добавлено в план' : 'Не удалось добавить'), !r.ok);
    if (r.ok) this.changed();
    return r.ok;
  }
  /** W&D «Выбор на карте»: a tap on the map adds the next stop of «Мой порядок» (or removes it) */
  tap(item) {
    const r = tapStop(this.plan, this.x.nav, item);
    toast(r.msg || (r.ok ? 'Готово' : 'Не удалось добавить'), !r.ok);
    if (r.ok) this.changed();
  }
  changed() {
    this.stopDemo();
    this.save();
    this.compute();
    this.x.render();
  }
  compute() {
    const P = this.plan;
    this.eng = null;
    this.err = null;
    if (!P.stops.length) return;
    if (!P.from) {
      /* no start chosen: the centre of the current map view, as in «Маршрут» */
      const V = this.x.view;
      if (V) { const t = V.controls.target, p = V.world.toPlan(t.x, t.z); P.from = { x: p.x, y: p.y, label: 'Центр карты', auto: true }; }
      else P.from = { b: 'aitu', label: 'AITU', auto: true };
    }
    const { S, err } = engineState(P, this.st.p, this.x.nav);
    if (err) { this.err = err; return; }
    this.eng = new RouteEngine(this.x.ev, S, this.x.nav.M);
    this.eng.compute();
    /* auto minutes are written back, so the − / + buttons start from what the visitor sees */
    if (P.auto) P.stops.forEach((s) => { if (S.vis[s.node]) s.min = S.vis[s.node]; });
  }

  /* ---------- map ---------- */
  sync() {
    const V = this.x.view;
    if (!V) return;
    const eng = this.eng, res = eng && eng.cur && eng.cur.r.res;
    /* titles ride along so the walk compass says «до: Тьюринг-арена · 2 из 4» */
    const legs = eng ? eng.legs().map((g) => ({ ...g, title: g.exit ? null : this.titleOf(g.to) })) : [];
    V.setRoute(legs.length ? legs : null);
    const order = eng && eng.L ? eng.L.legs.filter((g) => !g.exit).map((g) => g.to) : res ? res.order : [];
    V.setStates({ sel: new Set(this.plan.stops.map((s) => s.node)), order });
    V.setWalker(eng && eng.L ? eng.walkerPos() : null);
  }
  fit() {
    const V = this.x.view, legs = this.eng ? this.eng.legs() : [];
    if (!V || !legs.length) return;
    const W = V.world;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    legs.forEach((g) => g.nodes.forEach((id) => { const n = this.N[id], p = W.toW(n.x, n.y); x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }));
    V.setFloor(null);
    V.fitBox(x0, z0, x1, z1);
  }
  /** leaving the plan tab: the map goes back to the «Маршрут» state */
  hide() {
    this.stopDemo();
    const V = this.x.view;
    if (!V) return;
    V.setStates({});
    V.setWalker(null);
  }

  /* ---------- demo walk ---------- */
  startDemo() {
    const eng = this.eng;
    if (!eng || !eng.startWalk(this.speed / 100)) return toast('Сначала добавьте места в план.', true);
    clearInterval(this.timer);
    this.timer = setInterval(() => this.tick(), 250);
    this.x.render();
    this.sync();
  }
  stopDemo() {
    clearInterval(this.timer);
    this.timer = null;
    if (this.eng && this.eng.L) { this.eng.stopWalk(); this.sync(); }
  }
  tick() {
    const L = this.eng && this.eng.L;
    if (!L) return this.stopDemo();
    if (!L.run || L.ph === 'done') return;
    this.eng.tick(0.25 * this.rate); // one tick = 0.25 s of real time
    const live = this.x.$('#plLive'), ctl = this.x.$('#plCtl');
    if (live && ctl) {
      const v = this.liveHTML();
      live.innerHTML = v.live;
      if (v.ctl !== this._ctl) { ctl.innerHTML = v.ctl; this._ctl = v.ctl; }
    } else this.x.render();
    this.sync();
  }

  /* ---------- 3D walk ---------- */
  walk3d() {
    const legs = this.eng ? this.eng.legs() : [];
    if (!legs.length) return toast('Сначала постройте план.', true);
    clearInterval(this.timer);
    this.timer = null;
    if (this.eng.L) this.eng.stopWalk();
    this.sync();
    this.x.beginWalk({ start: legs[0].nodes[0] });
  }

  /* ---------- events from the panel (return true when handled) ---------- */
  click(a) {
    const P = this.plan, act = a.dataset.a, node = a.dataset.node;
    switch (act) {
      case 'pl-rm': removeStop(P, node); this.changed(); return true;
      case 'pl-up': case 'pl-down': moveStop(P, node, act === 'pl-up' ? -1 : 1); P.ord = 'mine'; this.changed(); return true;
      case 'pl-min': case 'pl-plus': {
        const s = P.stops.find((x) => x.node === node);
        if (s) { s.min = Math.max(5, Math.min(s.cap || 600, s.min + (act === 'pl-min' ? -5 : 5))); P.auto = false; }
        if (this.eng && this.eng.L) this.liveChange(); else this.changed();
        return true;
      }
      case 'pl-alt': P.alt = +a.dataset.i || 0; this.changed(); return true;
      case 'pl-tap':
        this.tapMode = !this.tapMode;
        if (this.tapMode) { P.ord = 'mine'; toast('Нажимайте на здания, залы и события на карте в нужном порядке'); }
        this.changed();
        return true;
      case 'pl-ord': {
        if (a.dataset.v === 'mine' && P.ord !== 'mine' && this.eng && this.eng.cur) {
          /* switching to «Мой порядок» keeps the order the assistant found */
          const o = this.eng.cur.r.res.order;
          P.stops.sort((s1, s2) => (o.indexOf(s1.node) + 1 || 99) - (o.indexOf(s2.node) + 1 || 99));
        }
        P.ord = a.dataset.v;
        P.alt = 0;
        if (P.ord !== 'mine') this.tapMode = false; // the sequence of taps only matters in «Мой порядок»
        this.changed();
        return true;
      }
      case 'pl-geo': this.x.geolocate((p) => { P.from = p; this.changed(); }); return true;
      case 'pl-center': P.from = null; this.changed(); return true;
      case 'pl-pick': this.x.startPick('plan'); return true;
      case 'pl-drop': {
        const sug = this.eng && this.eng.cur && this.eng.cur.r.sug;
        if (sug) sug.drop.forEach((n) => removeStop(P, n));
        this.changed();
        return true;
      }
      case 'pl-clear': this.stopDemo(); this.plan = emptyPlan(); this.changed(); return true;
      case 'pl-fit': this.fit(); return true;
      case 'pl-demo': {
        const L = this.eng && this.eng.L;
        if (L && L.ph !== 'done') { L.run = !L.run; this.x.render(); } else this.startDemo();
        return true;
      }
      case 'pl-stop': this.stopDemo(); this.compute(); this.x.render(); this.sync(); return true;
      case 'pl-accept': if (this.eng && this.eng.L && this.eng.L.cand) { const drop = this.eng.L.cand.drop.map((n) => this.titleOf(n)); this.eng.applyCand(); this.eng.L.msg = 'Маршрут перестроен' + (drop.length ? ': без «' + drop.join('», «') + '»' : '') + '.'; this.plan.stops = this.plan.stops.filter((s) => this.eng.S.sel.includes(s.node)); this.save(); this.x.render(); this.sync(); } return true;
      case 'pl-walk3d': this.walk3d(); return true;
      case 'pl-focus': this.x.select({ kind: 'node', id: node }); return true;
    }
    return false;
  }
  change(t) {
    const P = this.plan, p = this.st.p, id = t.dataset.pl;
    if (!id) return false;
    const num = (v, lo, hi, d) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
    switch (id) {
      case 'start': { const v = parseT(t.value); P.start = v == null ? null : v; break; }
      case 'limit': P.limit = num(t.value, 5, 1440, 180); break;
      case 'mode': P.mode = MODES[t.value] ? t.value : 'fast'; break;
      case 'auto': P.auto = t.checked; break;
      case 'ret': P.ret = t.checked; break;
      case 'speed': this.speed = num(t.value, 50, 130, 80); if (this.eng && this.eng.L) this.eng.L.f = this.speed / 100; return true;
      case 'rate': this.rate = RATES.includes(+t.value) ? +t.value : 4; return true;
      case 'age': p.age = num(t.value, 3, 100, 30); break;
      case 'h': p.h = num(t.value, 80, 230, 170); break;
      case 'w': p.w = num(t.value, 15, 250, 70); break;
      case 'mob': p.mob = MOB[t.value] ? t.value : 'free'; break;
      case 'stepFree': p.stepFree = t.checked; break;
      case 'rest': p.rest = t.checked; break;
      case 'cond': { const c = new Set(p.cond || []); if (t.checked) c.add(t.dataset.c); else c.delete(t.dataset.c); p.cond = [...c].filter((k) => COND[k]); break; }
      default: return false;
    }
    this.changed();
    return true;
  }
  /** a minutes change during the demo walk re-plans the rest of the way */
  liveChange() {
    const S = this.eng.S;
    this.plan.stops.forEach((s) => (S.vis[s.node] = s.min));
    this.eng.liveChange();
    this.save();
    this.x.render();
    this.sync();
  }
  picked(place) {
    this.plan.from = place;
    this.changed();
  }

  /* ---------- markup ---------- */
  html() {
    const P = this.plan, p = this.st.p;
    if (!P.stops.length) {
      return `<div class="xp-sec pl3"><h3>Мой план</h3>
        <p class="muted">Соберите свой маршрут по району: нажмите <b>«+ В план»</b> у сеанса в карточке события, у помещения или здания. Ассистент найдёт лучший порядок, рассчитает время по вашему темпу и подскажет, как успеть.</p>
        <div class="btns"><a class="btn" href="#explore/events">${icon('calendar')}К событиям</a><a class="btn sec" href="#explore/places">${icon('building')}К местам</a></div></div>`;
    }
    const start = P.start ?? defaultStart(P);
    const from = P.from ? esc(P.from.label || (P.from.node && this.N[P.from.node] ? this.N[P.from.node].name : 'Точка на карте')) : 'Центр карты';
    const L = this.eng && this.eng.L;
    const ord = this.eng && this.eng.cur ? (L ? L.legs.filter((g) => !g.exit).map((g) => g.to) : this.eng.cur.r.res.order) : [];
    /* «Самый быстрый порядок»: the list follows the route the assistant chose */
    const pos = (s) => { const k = ord.indexOf(s.node); return k < 0 ? 99 : k; };
    const shown = P.ord === 'mine' ? P.stops : P.stops.slice().sort((a, b) => pos(a) - pos(b));
    const stops = shown.map((s, i) => {
      const k = ord.indexOf(s.node);
      const n = this.N[s.node], b = n && n.b ? this.x.ev.buildings.find((q) => q.id === n.b) : null;
      const w = s.win ? (s.win.fx != null ? `к ${clock(s.win.fx)}` : `${clock(s.win.open)}–${clock(s.win.close)}`) : 'в любое время';
      return `<li class="pl3-stop">
        <span class="pl3-n${k < 0 ? ' off' : ''}" title="${k < 0 ? 'Не попадает в маршрут' : 'Номер в маршруте'}">${k < 0 ? '–' : k + 1}</span>
        <span class="pl3-t"><button class="link" data-a="pl-focus" data-node="${esc(s.node)}">${esc(s.title)}</button><small>${esc(b ? (b.short || b.name) + ' · ' + floorName(this.x.ev, n.floor || 0) : n ? n.name : '')} · ${w}</small></span>
        <span class="pl3-min"><button class="icon-btn sm" data-a="pl-min" data-node="${esc(s.node)}" aria-label="Меньше времени">${icon('minus')}</button><b class="tnum">${s.min}</b><small>мин</small><button class="icon-btn sm" data-a="pl-plus" data-node="${esc(s.node)}" aria-label="Больше времени">${icon('plus')}</button></span>
        ${P.ord === 'mine' && !L ? `<span class="pl3-mv"><button class="icon-btn sm" data-a="pl-up" data-node="${esc(s.node)}" aria-label="Раньше" ${i ? '' : 'disabled'}>↑</button><button class="icon-btn sm" data-a="pl-down" data-node="${esc(s.node)}" aria-label="Позже" ${i < P.stops.length - 1 ? '' : 'disabled'}>↓</button></span>` : ''}
        ${L ? '' : `<button class="icon-btn sm" data-a="pl-rm" data-node="${esc(s.node)}" aria-label="Убрать ${esc(s.title)}">${icon('x')}</button>`}
      </li>`;
    }).join('');
    return `<div class="xp-sec pl3">
      <div class="xp-row"><h3>Мой план${P.date ? ` · <span class="muted">${esc(fmtDay(P.date))}</span>` : ''}</h3><button class="btn sm ghost" data-a="pl-clear">${icon('trash')}Очистить</button></div>
      <ol class="pl3-stops">${stops}</ol>
      <p class="xp-rnote">Остановок: ${P.stops.length} из ${MAX_STOPS}. ${P.ord === 'mine' ? 'Порядок ваш: меняйте его стрелками.' : 'Номера — порядок, который выбрал ассистент.'} Добавляйте места через «+ В план» в карточках.</p>

      <div class="pl3-set">
        <div class="pl3-from"><span><small>Откуда</small><b>${from}</b></span>
          <div class="chips"><button class="chip" data-a="pl-geo">${icon('nav')}Моё местоположение</button><button class="chip" data-a="pl-pick" aria-pressed="${this.x.pick === 'plan'}">${icon('cursor')}Точка на карте</button>${P.from && !P.from.auto ? `<button class="chip" data-a="pl-center">${icon('target')}Центр карты</button>` : ''}</div></div>
        <div class="row2"><label class="f">Начало<input type="time" data-pl="start" value="${clock(start)}"></label><label class="f">Сколько у вас времени, мин<input type="number" data-pl="limit" min="5" step="5" inputmode="numeric" value="${P.limit}"></label></div>
        <label class="f">Режим маршрута<select data-pl="mode">${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${P.mode === k ? 'selected' : ''}>${esc(m[0])} — ${esc(m[1])}</option>`).join('')}</select></label>
        <div class="chips" role="radiogroup" aria-label="Порядок остановок"><button class="chip" role="radio" data-a="pl-ord" data-v="auto" aria-pressed="${P.ord !== 'mine'}">Самый быстрый порядок</button><button class="chip" role="radio" data-a="pl-ord" data-v="mine" aria-pressed="${P.ord === 'mine'}">Мой порядок</button><button class="chip" data-a="pl-tap" aria-pressed="${!!this.tapMode}">${icon('cursor')}Выбор на карте</button></div>
        ${this.tapMode ? '<p class="xp-rnote">Нажимайте на здания, залы и метки событий на карте по очереди: 1, 2, 3… Повторное нажатие убирает место.</p>' : ''}
        <label class="check"><input type="checkbox" data-pl="auto" ${P.auto ? 'checked' : ''}><span>Распределить всё время по остановкам автоматически</span></label>
        <label class="check"><input type="checkbox" data-pl="ret" ${P.ret ? 'checked' : ''}><span>Вернуться к старту в конце</span></label>
        <details class="pl3-me"><summary>О вас: темп и доступность${this.st.user ? ' · из профиля' : ''}</summary>
          <div class="row3"><label class="f">Возраст<input type="number" data-pl="age" min="3" max="100" value="${p.age}"></label><label class="f">Рост, см<input type="number" data-pl="h" min="80" max="230" value="${p.h}"></label><label class="f">Вес, кг<input type="number" data-pl="w" min="15" max="250" value="${p.w}"></label></div>
          <label class="f">Как передвигаетесь<select data-pl="mob">${Object.entries(MOB).map(([k, t]) => `<option value="${k}" ${p.mob === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>
          <label class="check"><input type="checkbox" data-pl="stepFree" ${p.stepFree ? 'checked' : ''}><span>Нужен путь без ступеней</span></label>
          <label class="check"><input type="checkbox" data-pl="rest" ${p.rest ? 'checked' : ''}><span>Нужны передышки</span></label>
          ${((CHK) => `<fieldset class="wd-cond"><legend>Особые обстоятельства</legend><p class="hint">Учитываются в средней скорости; при отметках «сердце», «астма» и «беременность» в маршрут добавляются передышки.</p>${Object.entries(COND).map(([k, c]) => `<label class="check"><input type="checkbox" data-pl="cond" data-c="${k}"${CHK(k)}>${esc(c[0])} <small class="muted">×${String(c[1]).replace('.', ',')}</small></label>`).join('')}</fieldset>`)((k) => ((p.cond || []).includes(k) ? ' checked' : ''))}
          <p class="xp-src">${this.st.user ? 'Изменения сохраняются в ваш профиль.' : 'Данные хранятся только в этом браузере. Зарегистрируйтесь, чтобы они подставлялись сами.'}</p>
        </details>
      </div>
      <div id="plOut">${this.resultHTML()}</div>
    </div>`;
  }

  resultHTML() {
    if (this.err) return `<div class="note warn" role="alert"><b>План не построен</b>${esc(this.err)}</div>`;
    const eng = this.eng;
    if (!eng || !eng.cur) return '';
    const N = this.NT, L = eng.L;
    if (L) { const v = this.liveHTML(); this._ctl = v.ctl; return `<div class="pl3-res"><div id="plLive">${v.live}</div><div id="plCtl">${v.ctl}</div></div>`; }
    const { o, r } = eng.cur, res = r.res;
    if (!res.order.length) return `<div class="note bad"><b>Ни одна остановка недоступна</b>${r.unr.map((p) => `${esc(N[p].name)}: ${esc(eng.why(p, o))}.`).join(' ')}</div>`;
    const [c, v] = verdict(o.limit - res.total);
    const dist = res.legs.reduce((s, g) => s + g.dist, 0), MM = metrics(eng.M, res.legs);
    /* W&D variants 1/2/3 */
    const alts = r.alts || [], gap = (d) => (d < 0.5 ? ' · столько же' : ' · +' + fmtD(d));
    const altH = this.plan.ord !== 'mine' && alts.length > 1 ? `<div class="wd-alts" role="radiogroup" aria-label="Варианты маршрута">${alts.map((a, i) => `<button class="wd-alt" role="radio" data-a="pl-alt" data-i="${i}" aria-pressed="${r.alt === i}"><b>Вариант ${i + 1}</b><span class="tnum">${fmtD(a.total)}${i ? gap(a.end - alts[0].end) : ' · быстрее всех'}${a.missed.length ? ' · опоздание' : ''}</span><small>${a.order.map((p) => esc(N[p].short || N[p].name)).join(' → ')}</small></button>`).join('')}</div>` : '';
    const F = eng.cur.f && eng.cur.f.res.order.length ? metrics(eng.M, eng.cur.f.res.legs) : MM;
    const ex = explain(eng.M, eng.S.mode, MM, F);
    let h = `<div class="pl3-res">${altH}
      <div class="sum"><div class="sum-main"><span class="sum-big tnum">${fmtD(res.total)}</span><span class="hint tnum">из ${fmtD(o.limit)} · ${clock(o.start)}–${clock(res.end)}</span></div><span class="pill ${c}">${v}</span></div>
      <div class="kpis">
        <div class="stat"><b class="tnum">${km(dist)}</b><span>пешком</span></div>
        <div class="stat"><b class="tnum">${fmtD(res.walk)}</b><span>в пути</span></div>
        <div class="stat"><b class="tnum">${fmtD(res.visit)}</b><span>на месте</span></div>
        <div class="stat"><b class="tnum">${res.wait > 0.5 ? fmtD(res.wait) : '—'}</b><span>ожидание</span></div>
      </div>
      ${scaleHTML(res.legs, o.start, o.limit, null, N)}`;
    res.missed.forEach((p) => {
      const g = res.legs.find((x) => x.to === p), W = eng.win(p);
      h += W.fx != null
        ? `<div class="note bad"><b>Не успеваете к началу: ${esc(N[p].name)} в ${clock(W.fx)}</b>Даже в лучшем порядке опоздание ${fmtD(g.lb)}.</div>`
        : `<div class="note bad"><b>${esc(N[p].name)}: сеанс заканчивается в ${clock(W.close)}</b>Вы придёте на ${fmtD(g.lb)} позже.</div>`;
    });
    r.unr.forEach((p) => (h += `<div class="note"><b>${esc(N[p].name)}: не попадает в маршрут</b>Причина: ${esc(eng.why(p, o))}.</div>`));
    if (r.over || res.missed.length) {
      if (r.sug) {
        const s = r.sug, [, v2] = verdict(o.limit - s.total);
        h += `<div class="note sug"><b>Как успеть: убрать «${s.drop.map((p) => esc(N[p].name)).join('», «')}»</b><span class="tnum">Было ${fmtD(res.total)} → станет ${fmtD(s.total)} (${v2.toLowerCase()}).</span><div class="btns"><button class="btn sm" data-a="pl-drop">Убрать</button></div></div>`;
      } else h += `<div class="note bad"><b>Решения нет</b>Ни один набор остановок не помещается в ${fmtD(o.limit)}${res.missed.length ? ' с приходом к началу сеансов' : ''}. Увеличьте время или выберите другие места.</div>`;
    }
    const hasFx = res.order.some((p) => eng.win(p).fx != null);
    h += `<p class="why">${eng.S.ord === 'mine' ? 'Порядок ваш, как вы его задали.' : `Ассистент перебрал ${r.tried} ${plural(r.tried, 'вариант', 'варианта', 'вариантов')} порядка ${r.alt ? `и показывает вариант ${r.alt + 1}: ${res.end - r.alts[0].end < 0.5 ? 'по времени как самый быстрый, но в другом порядке' : 'он на ' + fmtD(res.end - r.alts[0].end) + ' дольше самого быстрого'}` : `и выбрал самый быстрый${hasFx ? ', где вы успеваете к началу сеансов' : ''}`}.`}</p>
      <div class="explain"><b>${esc(ex.head)}</b><p>${esc(ex.text)}</p>${ex.list.length ? `<ul>${ex.list.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>
      <ol class="tl pl3-tl">${this.scheduleHTML(res.legs, o.start)}</ol>
      <details class="pl3-pace"><summary>Ваш темп: ${kmh(o.v)}</summary><div class="pace">${paceHTML({ ...this.st.p, mode: eng.S.mode })}</div></details>
      <div class="btns pl3-go"><button class="btn lg" data-a="pl-walk3d">${icon('walk')}Пройти в 3D</button><button class="btn sec" data-a="pl-demo">${icon('play')}Демо-прогулка</button><button class="btn ghost sm" data-a="pl-fit">${icon('full')}Весь план</button></div>
      ${this.demoCtlHTML()}
    </div>`;
    return h;
  }
  scheduleHTML(legs, start, L) {
    const N = this.N;
    let num = 0;
    let h = `<li class="tl-i start"><time>${clock(start)}</time><span class="tl-dot">${icon('flag')}</span><div><b>Старт: ${esc(this.plan.from && this.plan.from.label ? this.plan.from.label : N[this.eng.S.gate].name)}</b></div></li>`;
    legs.forEach((g, k) => {
      const cls = L ? (k < L.i || L.ph === 'done' ? ' dn' : k === L.i ? ' now' : '') : '';
      if (g.exit) { h += `<li class="tl-i end${cls}"><time>${clock(g.arr)}</time><span class="tl-dot">${icon('door')}</span><div><b>Обратно к старту</b><small class="tnum">${Math.round(g.dist)} м · ${fmtD(g.walk)}</small></div></li>`; return; }
      num++;
      const n = N[g.to], vs = g.arr + g.wait;
      h += `<li class="tl-i${cls}"><time>${clock(vs)}</time><span class="tl-dot num">${num}</span><div><b>${esc(this.titleOf(g.to))}</b>
        <small class="tnum">${icon('walk')}${Math.round(g.dist)} м · ${fmtD(g.walk)}${g.wait > 0.5 ? ' · ждать ' + fmtD(g.wait) : ''} · до ${clock(vs + g.vd)}${g.rest ? ' · отдых 5 мин' : ''}</small>
        ${n.b ? `<small class="tl-fl">${icon('layers')}${esc(floorName(this.x.ev, n.floor || 0))}</small>` : ''}${g.lb ? `<small class="lt">Опоздание на ${fmtD(g.lb)}</small>` : ''}</div></li>`;
    });
    return h;
  }
  titleOf(node) {
    const s = this.plan.stops.find((x) => x.node === node);
    return s ? s.title : this.N[node].name;
  }
  demoCtlHTML() {
    return `<details class="pl3-demo"><summary>Настройки демо-прогулки</summary>
      <label class="f">Скорость: ${this.speed}% от расчётного темпа<input type="range" data-pl="speed" min="50" max="130" step="5" value="${this.speed}"></label>
      <label class="f">Ускорение (минут плана в секунду)<select data-pl="rate">${RATES.map((r) => `<option value="${r}" ${this.rate === r ? 'selected' : ''}>×${r}</option>`).join('')}</select></label>
      <p class="xp-src">Точка идёт по плану с выбранной скоростью. Каждые 5 минут ходьбы ассистент замеряет скорость и, если вы не успеваете, предлагает новый маршрут.</p></details>`;
  }
  liveHTML() {
    const eng = this.eng, L = eng.L, N = this.NT;
    const pr = eng.project(L.vm || L.vp), g = L.legs[L.i], endT = L.ph === 'done' ? L.end : pr.end, diff = L.deadline - endT;
    const [c] = verdict(diff);
    const nm = (id) => esc(this.titleOf(id));
    let act;
    if (L.ph === 'done') act = `Прогулка завершена в ${clock(L.end)}`;
    else if (L.ph === 'walk') act = `Идёте ${g.exit ? 'к старту' : 'к «' + nm(g.to) + '»'} · осталось ${Math.round(g.dist - L.along)} м`;
    else if (L.ph === 'wait') act = `Ждёте начала: ${nm(g.to)} · ${fmtD(L.left)}`;
    else if (L.ph === 'visit') act = `На месте: ${nm(g.to)} · ещё ${fmtD(L.left)}`;
    else act = `Отдых · ${fmtD(L.left)}`;
    let a = '';
    if (L.cand) {
      const c2 = L.cand, p = c2.plan;
      a = `<div class="note sug"><b>${L.vm && L.vm < L.vp * 0.97 ? `Вы идёте медленнее плана (${kmh(L.vm)} вместо ${kmh(L.vp)}). ` : ''}Предлагаем новый маршрут</b>${p.order.length ? p.order.map(nm).join(' → ') : 'Сразу к финишу'}${c2.drop.length ? ' · без «' + c2.drop.map(nm).join('», «') + '»' : ''}<div class="btns"><button class="btn sm" data-a="pl-accept">Принять</button></div></div>`;
    } else if (L.msg) a = `<div class="note info">${esc(L.msg)}</div>`;
    /* two parts: the status changes every tick; the controls only when they change, so a click
       on «Принять» or «Пауза» never races a re-render */
    return {
      live: `<div class="sum"><div class="sum-main"><span class="sum-big tnum">${clock(L.t)}</span><span class="hint tnum">сейчас · закончить до ${clock(L.deadline)} · прогноз ${clock(endT)}</span></div><span class="pill ${c}">${L.ph === 'done' ? (diff >= -0.5 ? 'Уложились' : 'Опоздание ' + fmtD(-diff)) : diff >= -0.5 ? 'Успеваете' : 'Не успеваете · ' + fmtD(-diff)}</span></div>
      <div class="act">${icon(L.ph === 'walk' ? 'walk' : L.ph === 'done' ? 'flag' : 'clock')}<span>${act}</span></div>
      <p class="hint tnum">Расчётный темп ${kmh(L.vp)}${L.vm ? ` · замер ${kmh(L.vm)}` : ' · первый замер через 5 минут ходьбы'}</p>
      ${scaleHTML(L.legs, L.start0, L.deadline - L.start0, L.t, N)}
      <ol class="tl pl3-tl">${this.scheduleHTML(L.legs, L.start0, L)}</ol>`,
      ctl: `${a}
      <div class="btns pl3-go"><button class="btn" data-a="pl-demo">${icon(L.ph === 'done' ? 'play' : L.run ? 'pause' : 'play')}${L.ph === 'done' ? 'Заново' : L.run ? 'Пауза' : 'Продолжить'}</button><button class="btn sec" data-a="pl-stop">${icon('stop')}Завершить</button><button class="btn ghost sm" data-a="pl-walk3d">${icon('walk')}Пройти в 3D</button></div>
      ${this.demoCtlHTML()}`,
    };
  }
  destroy() {
    clearInterval(this.timer);
    this.timer = null;
  }
}

const fmtDay = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
