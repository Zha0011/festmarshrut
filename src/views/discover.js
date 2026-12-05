/* Event discovery: featured hero with a live 3D preview, filters, sections. */
import { esc, fmtDate, todayStr, plural, setH, debounce } from '../core/util.js';
import { store, visible, CATS, timeRange } from '../core/model.js';
import { auth } from '../core/storage.js';
import { icon, eventCard, CAT_ICON, popularity, placeCount, levelsOf, accessInfo, loadMapView, theme, planSVG } from '../ui/ui.js';
import { buildModel } from '../nav/engine.js';

const F = { q: '', cat: 'all', when: 'upcoming', city: 'all' };

export async function mount(root, params, app) {
  const all = () => store.events.filter(visible);
  const featured = () => all().find((e) => e.featured) || all().sort((a, b) => popularity(b) - popularity(a))[0];
  const u = auth.me();
  const fe = featured();
  const total = all().length;
  root.innerHTML = `
  <div class="discover">
    <section class="hero">
      <div class="hero-copy">
        <span class="eyebrow">${icon('cube')}3D-навигация по фестивалям</span>
        <h1>Фестиваль, который<br>легко обойти</h1>
        <p class="lead">Откройте карту мероприятия в 3D, отметьте сцены и павильоны — ассистент соберёт личный маршрут с учётом темпа, этажей, лестниц и расписания.</p>
        <div class="search hero-search"><svg class="ico" aria-hidden="true"><use href="#i-search"/></svg><input class="input" id="q" type="search" placeholder="Фестиваль, площадка или город" aria-label="Поиск мероприятий" value="${esc(F.q)}"></div>
        <div class="hero-stats">
          <div class="stat"><b class="tnum">${total}</b><span>${plural(total, 'мероприятие', 'мероприятия', 'мероприятий')}</span></div>
          <div class="stat"><b class="tnum">8</b><span>режимов маршрута</span></div>
          <div class="stat"><b class="tnum">3D</b><span>этажи, лифты, пандусы</span></div>
        </div>
      </div>
      ${fe ? `<div class="hero-map" id="heroMap">
        <div class="hero-map-ph">${planSVG(fe, { cls: 'mini' })}<div class="spinner"></div></div>
        <div class="hero-card">
          <span class="pill acc">${icon('star')}Рекомендуем</span>
          <h2>${esc(fe.name)}</h2>
          <p class="tnum">${icon('calendar')}${esc(fmtDate(fe.date))} · ${timeRange(fe)}</p>
          <p>${icon('pin')}${esc([fe.place, fe.city].filter(Boolean).join(', '))}</p>
          <div class="btns"><a class="btn" href="#ev-${esc(fe.id)}">${icon('route')}Построить маршрут</a><a class="btn sec" href="#event-${esc(fe.id)}">${icon('cube')}Открыть 3D</a></div>
        </div>
      </div>` : ''}
    </section>

    <section class="filters" aria-label="Фильтры">
      <div class="chips scroll" id="cats"></div>
      <div class="filters-r">
        <div class="seg" id="when" role="group" aria-label="Когда">${[['upcoming', 'Скоро'], ['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Все'], ['past', 'Прошедшие']].map(([k, t]) => `<button data-when="${k}" aria-pressed="${F.when === k}">${t}</button>`).join('')}</div>
        <select class="input sel-city" id="city" aria-label="Место"></select>
      </div>
    </section>

    <div id="sections"></div>

    ${!u ? `<section class="cta-org">
      <div><span class="eyebrow">${icon('flag')}Для организаторов</span><h2>Опубликуйте 3D-карту своего фестиваля</h2><p>Здания, этажи, лестницы и лифты, расписание сцен. Гости сами строят маршруты, а в день события вы управляете обстановкой: перекрытия, объявления, закрытые площадки.</p></div>
      <div class="btns"><a class="btn lg" href="#signup-org">Стать организатором</a><a class="btn lg sec" href="#login-org">Войти</a></div>
    </section>` : ''}
  </div>`;
  const $ = (s) => root.querySelector(s);

  const render = () => {
    const evs = all(), t = todayStr();
    const cats = [...new Set(evs.map((e) => e.category))];
    setH($('#cats'), `<button class="chip" data-cat="all" aria-pressed="${F.cat === 'all'}">Все категории</button>` + cats.map((c) => `<button class="chip" data-cat="${c}" aria-pressed="${F.cat === c}">${icon(CAT_ICON[c] || 'pin')}${esc(CATS[c])}</button>`).join(''));
    const cities = [...new Set(evs.map((e) => e.city || e.place.split(',').pop().trim()).filter(Boolean))].sort();
    const cs = $('#city');
    const ch = `<option value="all">Любое место</option>` + cities.map((c) => `<option value="${esc(c)}"${F.city === c ? ' selected' : ''}>${esc(c)}</option>`).join('');
    if (cs._h !== ch) { cs.innerHTML = ch; cs._h = ch; }
    const d0 = new Date(), week = new Date(d0.getTime() + 7 * 864e5), month = new Date(d0.getTime() + 31 * 864e5);
    const iso = (d) => d.toISOString().slice(0, 10);
    const q = F.q.trim().toLowerCase();
    const list = evs.filter((ev) => {
      if (F.cat !== 'all' && ev.category !== F.cat) return false;
      const city = ev.city || ev.place.split(',').pop().trim();
      if (F.city !== 'all' && city !== F.city) return false;
      if (q) {
        const hay = [ev.name, ev.place, ev.city, ev.org, ev.desc, ...ev.nodes.map((n) => n.n)].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const d = ev.date || '9999';
      if (F.when === 'upcoming') return d >= t;
      if (F.when === 'week') return d >= t && d <= iso(week);
      if (F.when === 'month') return d >= t && d <= iso(month);
      if (F.when === 'past') return d < t;
      return true;
    }).sort((a, b) => (F.when === 'past' ? b.date.localeCompare(a.date) : (a.date || '9').localeCompare(b.date || '9')) || a.name.localeCompare(b.name));
    const filtered = q || F.cat !== 'all' || F.city !== 'all' || F.when !== 'upcoming';
    let h = '';
    if (!filtered) {
      const pop = evs.filter((e) => (e.date || '9') >= t).sort((a, b) => popularity(b) - popularity(a)).slice(0, 3);
      if (pop.length) h += `<section class="dsec"><div class="sec-hd"><h2>Популярное</h2><span class="hint">чаще всего строят маршруты</span></div><div class="pop-grid">${pop.map((e, i) => popCard(e, i)).join('')}</div></section>`;
    }
    h += `<section class="dsec"><div class="sec-hd"><h2>${F.when === 'past' ? 'Прошедшие' : filtered ? 'Найдено' : 'Ближайшие мероприятия'}</h2><span class="hint tnum">${list.length} ${plural(list.length, 'мероприятие', 'мероприятия', 'мероприятий')}</span></div>`;
    h += list.length ? `<div class="ev-grid">${list.map((e) => eventCard(e)).join('')}</div>` : `<div class="empty card">${icon('search')}<b>Ничего не нашлось</b>Попробуйте другое слово, категорию или период.<div class="btns" style="justify-content:center;margin-top:14px"><button class="btn sec" data-reset>Сбросить фильтры</button></div></div>`;
    h += '</section>';
    setH($('#sections'), h);
  };
  const popCard = (ev, i) => {
    const lv = levelsOf(ev), acc = accessInfo(ev);
    return `<a class="pop-card" href="#event-${esc(ev.id)}" style="--cat:var(--acc)">
      <span class="pop-n">${i + 1}</span>
      <div><b>${esc(ev.name)}</b><small class="tnum">${esc(fmtDate(ev.date, { day: 'numeric', month: 'long' }))} · ${esc(ev.city || ev.place)}</small>
      <span class="pop-f">${placeCount(ev)} мест${lv.length > 1 ? ' · ' + lv.length + ' уровня' : ''}${acc.elev || acc.ramps ? ' · без ступеней' : ''}</span></div>${icon('arrow')}</a>`;
  };
  render();
  root.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cat]'), w = e.target.closest('[data-when]');
    if (c) { F.cat = c.dataset.cat; render(); }
    if (w) { F.when = w.dataset.when; root.querySelectorAll('[data-when]').forEach((b) => b.setAttribute('aria-pressed', b === w)); render(); }
    if (e.target.closest('[data-reset]')) {
      Object.assign(F, { q: '', cat: 'all', when: 'all', city: 'all' });
      $('#q').value = '';
      root.querySelectorAll('[data-when]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.when === 'all'));
      render();
    }
  });
  $('#q').addEventListener('input', debounce((e) => { F.q = e.target.value; render(); }, 120));
  $('#city').addEventListener('change', (e) => { F.city = e.target.value; render(); });
  const off = store.on(render);

  /* live 3D preview of the featured event (lazy, skipped without WebGL or with reduced data) */
  let view = null, dead = false;
  if (fe && !navigator.connection?.saveData) {
    loadMapView().then((MapView) => {
      if (dead || !MapView) { root.querySelector('.hero-map-ph .spinner')?.remove(); return; }
      const box = $('#heroMap');
      view = new MapView(box, { theme: theme(), preview: true, autoRotate: true, lite: true, noShadows: true });
      view.setEvent(fe, buildModel(fe));
      view.setCutaway(true);
      view.on('pick', (p) => { if (p) location.hash = '#event-' + fe.id; });
      box.classList.add('live');
    }).catch(() => root.querySelector('.hero-map-ph .spinner')?.remove());
  }
  app.hooks.theme = (t) => view?.setTheme(t);
  return () => {
    dead = true;
    off();
    view?.dispose();
  };
}
