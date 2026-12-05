/* Event page: 3D cover, programme, facilities, accessibility, organizer. */
import { esc, fmtDate, clock, fmtD, plural, download, safeName, todayStr } from '../core/util.js';
import { store, visible, canEdit, CATS, TYPES, typeOf, timeRange, floorName, floorShort, floorBadge } from '../core/model.js';
import { icon, CAT_COLOR, CAT_ICON, levelsOf, accessInfo, loadMapView, theme, planSVG, icsFor, toast, eventCard, popularity } from '../ui/ui.js';
import { buildModel, makeCtx } from '../nav/engine.js';

export async function mount(root, params, app) {
  const ev = store.get(params.id);
  if (!ev || !visible(ev)) {
    root.innerHTML = `<div class="page"><div class="empty card pad">${icon('map')}<b>Мероприятие не найдено</b>Возможно, его сняли с публикации. <a class="link" href="#events">Все мероприятия</a></div></div>`;
    return;
  }
  const M = buildModel(ev);
  const places = ev.nodes.filter((n) => n.k === 'place');
  const lv = levelsOf(ev), acc = accessInfo(ev);
  const sched = places.filter((n) => n.fx != null).sort((a, b) => a.fx - b.fx);
  const byType = {};
  places.forEach((n) => (byType[typeOf(n)] = (byType[typeOf(n)] || 0) + 1));
  /* how much is reachable without steps from the first entrance */
  const g = M.GATES[0];
  const sf = g ? makeCtx(M, true, new Set(), 'nostairs') : null;
  const sfOk = sf ? places.filter((n) => sf.sp(g, n.id)).length : 0;
  const past = ev.date && ev.date < todayStr();
  const color = CAT_COLOR[ev.category];
  const facilities = ['wc', 'medical', 'info', 'food', 'rest', 'kids'].filter((t) => byType[t]);
  const more = store.events.filter((e) => visible(e) && e.id !== ev.id && (e.date || '') >= todayStr()).sort((a, b) => popularity(b) - popularity(a)).slice(0, 3);

  root.innerHTML = `
  <div class="evp" style="--cat:${color}">
    <section class="evp-cover" id="cover">
      <div class="evp-ph">${planSVG(ev, { cls: 'mini' })}</div>
      <div class="evp-shade"></div>
      <div class="evp-top">
        <a class="btn sm sec" href="#events">${icon('left')}Все мероприятия</a>
        <div class="btns">
          <button class="btn sm sec" data-a="share">${icon('link')}Ссылка</button>
          <button class="btn sm sec" data-a="ics">${icon('calendar')}В календарь</button>
          ${canEdit(ev) ? `<a class="btn sm sec" href="#edit-${esc(ev.id)}">${icon('edit')}Редактировать</a>` : ''}
        </div>
      </div>
      <div class="evp-hd">
        <div class="evp-tags"><span class="pill glass">${icon(CAT_ICON[ev.category] || 'pin')}${esc(CATS[ev.category])}</span>${past ? '<span class="pill glass">Прошло</span>' : ''}${!ev.published ? '<span class="pill bad">Черновик</span>' : ''}</div>
        <h1>${esc(ev.name)}</h1>
        <p class="evp-meta tnum"><span>${icon('calendar')}${esc(fmtDate(ev.date) || 'Дата не указана')}</span><span>${icon('clock')}${timeRange(ev)}</span><span>${icon('pin')}${esc([ev.place, ev.city].filter(Boolean).join(', '))}</span></p>
        <div class="btns evp-cta">
          <a class="btn lg" href="#ev-${esc(ev.id)}">${icon('route')}Построить мой маршрут</a>
          <a class="btn lg sec" href="#ev-${esc(ev.id)}/walk" id="exploreBtn">${icon('walk')}Исследовать в 3D</a>
        </div>
      </div>
      <div class="evp-floors" id="covFloors" hidden></div>
      <p class="evp-hint" id="covHint" hidden>${icon('cube')}Вращайте мышью, Ctrl + колесо — масштаб, нажмите на здание или площадку</p>
    </section>

    ${ev.notice ? `<div class="page"><div class="notice-inline">${icon('bell')}<div><b>Объявление организатора</b>${esc(ev.notice)}</div></div></div>` : ''}

    <div class="page evp-grid">
      <div class="evp-main">
        <section class="card pad">
          <h2>О мероприятии</h2>
          <p class="evp-desc">${esc(ev.desc || 'Организатор пока не добавил описание.')}</p>
          <div class="kpis evp-kpis">
            <div class="stat"><b class="tnum">${places.length}</b><span>${plural(places.length, 'площадка', 'площадки', 'площадок')}</span></div>
            <div class="stat"><b class="tnum">${lv.length}</b><span>${plural(lv.length, 'уровень', 'уровня', 'уровней')}</span></div>
            <div class="stat"><b class="tnum">${ev.buildings.length}</b><span>${plural(ev.buildings.length, 'здание', 'здания', 'зданий')}</span></div>
            <div class="stat"><b class="tnum">${Math.round(ev.widthM)} м</b><span>ширина территории</span></div>
          </div>
        </section>

        ${sched.length ? `<section class="card pad"><div class="card-hd"><h2>Расписание</h2><span class="hint">события с фиксированным временем</span></div>
          <ol class="sched">${sched.map((n) => { const t = TYPES[typeOf(n)]; return `<li style="--c:${t.color}"><time class="tnum">${clock(n.fx)}</time><span class="ic-badge">${icon(t.icon)}</span><div><b>${esc(n.n)}</b><small>${esc(n.t || t.label)}${lv.length > 1 ? ' · ' + esc(floorName(ev, n.floor || 0)) : ''}</small></div><span class="hint tnum">${fmtD(n.v)}</span></li>`; }).join('')}</ol></section>` : ''}

        <section class="card pad"><div class="card-hd"><h2>Площадки</h2><span class="hint">нажмите, чтобы увидеть на карте</span></div>
          ${lv.slice().reverse().map((l) => {
            const ps = places.filter((n) => (n.floor || 0) === l);
            if (!ps.length) return '';
            return `${lv.length > 1 ? `<h3 class="evp-fl"><span class="fl-badge">${floorBadge(ev, l)}</span>${esc(floorName(ev, l))}</h3>` : ''}<div class="pl-grid">${ps.map((n) => { const t = TYPES[typeOf(n)]; return `<button class="pl-tile" data-focus="${esc(n.id)}" style="--c:${t.color}"><span class="ic-badge">${icon(t.icon)}</span><span><b>${esc(n.n)}</b><small>${esc(n.t || t.label)}</small>${n.hours ? `<small class="tnum">${icon('clock')}${esc(n.hours)}</small>` : ''}</span></button>`; }).join('')}</div>`;
          }).join('')}
        </section>
      </div>

      <aside class="evp-side">
        <section class="card pad">
          <h2>Когда и где</h2>
          <ul class="list">
            <li><span class="ic-badge">${icon('calendar')}</span><div><b>${esc(fmtDate(ev.date) || 'Дата не указана')}</b><div class="hint tnum">${timeRange(ev)}${ev.limit ? ' · рекомендуем ' + fmtD(ev.limit) : ''}</div></div></li>
            <li><span class="ic-badge">${icon('pin')}</span><div><b>${esc(ev.place || 'Место не указано')}</b><div class="hint">${esc(ev.city || '')}</div></div></li>
            <li><span class="ic-badge">${icon('flag')}</span><div><b>${esc(ev.org || 'Организатор')}</b>${ev.link ? `<div class="hint"><a href="${esc(ev.link)}" target="_blank" rel="noopener noreferrer">Сайт или билеты</a></div>` : ''}</div></li>
          </ul>
        </section>
        <section class="card pad">
          <h2>Доступность</h2>
          <div class="acc-meter"><div><b class="tnum">${sfOk}/${places.length}</b><span>площадок доступны без ступеней</span></div><span class="ring" style="--p:${places.length ? (sfOk / places.length) * 100 : 0}"></span></div>
          <ul class="acc-list">
            <li>${icon('elevator')}Лифтов: <b>${acc.elev}</b></li>
            <li>${icon('ramp')}Пандусов: <b>${acc.ramps}</b></li>
            <li>${icon('stairs')}Лестниц: <b>${acc.stairs}</b></li>
          </ul>
          <p class="hint">Режимы «Без лестниц» и «С коляской» строят путь только через лифты и пандусы.</p>
        </section>
        ${facilities.length ? `<section class="card pad"><h2>Удобства</h2><div class="fac">${facilities.map((t) => `<span class="fac-i" style="--c:${TYPES[t].color}">${icon(TYPES[t].icon)}<b class="tnum">${byType[t]}</b><span>${TYPES[t].label}</span></span>`).join('')}</div></section>` : ''}
      </aside>
    </div>

    ${more.length ? `<div class="page"><section class="dsec"><div class="sec-hd"><h2>Ещё мероприятия</h2></div><div class="ev-grid">${more.map((e) => eventCard(e)).join('')}</div></section></div>` : ''}
  </div>`;
  const $ = (s) => root.querySelector(s);

  let view = null, dead = false;
  const MapView = await loadMapView().catch(() => null);
  if (!dead && MapView) {
    try {
      const cov = $('#cover');
      view = new MapView(cov, { theme: theme(), preview: true, autoRotate: true });
      view.setEvent(ev, M);
      if (ev.buildings.length) view.setCutaway(true);
      cov.classList.add('live');
      $('#covHint').hidden = false;
      view.on('interact', () => { view.controls.autoRotate = false; $('#covHint').hidden = true; });
      view.on('pick', (p) => {
        if (!p) return;
        view.controls.autoRotate = false;
        if (p.kind === 'building') view.focusBuilding(p.id);
        else view.focusNode(p.id);
        view.setStates({ focus: p.kind === 'node' ? p.id : null });
      });
      if (lv.length > 1) {
        const fb = $('#covFloors');
        fb.hidden = false;
        const draw = () => (fb.innerHTML = `<button data-floor="all" aria-pressed="${view.floor == null}" title="Все уровни">${icon("layers")}<span>Все</span></button>` + lv.slice().reverse().map((l) => `<button data-floor="${l}" aria-pressed="${view.floor === l}" title="${esc(floorName(ev, l))}"><b>${floorBadge(ev, l)}</b><span>${esc(floorName(ev, l))}</span></button>`).join(''));
        draw();
        view.on('floor', draw);
      }
    } catch (e) {
      console.error(e);
    }
  } else $('#exploreBtn').href = '#ev-' + ev.id;

  root.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]'), f = e.target.closest('[data-focus]'), fl = e.target.closest('[data-floor]');
    if (a && a.dataset.a === 'ics') download(safeName(ev.name) + '.ics', icsFor(ev), 'text/calendar');
    if (a && a.dataset.a === 'share') {
      const url = location.href.split('#')[0] + '#event-' + ev.id;
      (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast('Ссылка скопирована'), () => toast(url));
    }
    if (f && view) {
      view.controls.autoRotate = false;
      view.focusNode(f.dataset.focus);
      view.setStates({ focus: f.dataset.focus });
      $('#cover').scrollIntoView({ behavior: 'smooth' });
    } else if (f) location.hash = '#ev-' + ev.id;
    if (fl && view) { const f = fl.dataset.floor === 'all' ? null : +fl.dataset.floor; view.setFloor(f); view.focusFloor(f); }
  });
  app.hooks.theme = (t) => view?.setTheme(t);
  return () => {
    dead = true;
    view?.dispose();
  };
}
