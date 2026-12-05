/* Organizer dashboard + event-day control panel (v1 features, redesigned). */
import { esc, fmtDate, todayStr, plural, clock, parseT, nowMin, download, newId, safeName } from '../core/util.js';
import { store, canEdit, CATS, BUILTIN, evCheck, rawCopy, clean, exportJSON, timeRange, floorName, kindOf } from '../core/model.js';
import { auth, stats } from '../core/storage.js';
import { icon, toast, planSVG, loadMapView, theme, levelsOf } from '../ui/ui.js';
import { buildModel } from '../nav/engine.js';

export async function mount(root, params, app) {
  if (params.mode === 'live') return live(root, params.id, app);
  return dash(root, app);
}

function addDraft(raw, msg) {
  const u = auth.me(), id = newId(), org = (u.org || {}).name || '';
  const keepOrg = raw.org && !['Учебный пример', 'Схема по карте itfest.kz/map', 'Демо-организатор Фестмаршрута'].includes(raw.org);
  store.write((evs) => {
    evs[id] = { ...raw, org: keepOrg ? raw.org : org, owner: u.id, published: false, featured: false, popularity: 0, closed: [], offPlaces: [], notice: '', created: Date.now(), updated: Date.now() };
  });
  toast(msg);
  return id;
}

function dash(root, app) {
  let delArmed = null;
  const render = () => {
    const u = auth.me(), org = u.org || {}, st = stats(), t = todayStr();
    const mine = store.events.filter((e) => e.owner === u.id).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    const pub = mine.filter((e) => e.published).length, places = mine.reduce((s, e) => s + e.nodes.filter((n) => n.k === 'place').length, 0), views = mine.reduce((s, e) => s + ((st[e.id] || {}).v || 0), 0);
    root.innerHTML = `<div class="page">
      <header class="page-hd row-hd"><div><span class="eyebrow">${icon('flag')}Панель организатора</span><h1>${esc(org.name || u.name)}</h1><p class="lead">${esc([u.name, org.city].filter(Boolean).join(' · '))}</p></div>
        <div class="btns"><a class="btn lg" href="#new">${icon('plus')}Новая карта</a></div></header>
      <div class="tiles">
        <div class="card pad stat"><b>${mine.length}</b><span>${plural(mine.length, 'мероприятие', 'мероприятия', 'мероприятий')}</span></div>
        <div class="card pad stat"><b>${pub}</b><span>опубликовано</span></div>
        <div class="card pad stat"><b>${places}</b><span>${plural(places, 'площадка', 'площадки', 'площадок')} на картах</span></div>
        <div class="card pad stat"><b>${views}</b><span>открытий маршрута на этом устройстве</span></div>
      </div>
      <div class="org-grid">
        <div class="org-list">${mine.length ? mine.map((ev) => {
          const np = ev.nodes.filter((n) => n.k === 'place').length, s = st[ev.id] || { v: 0, w: 0 }, past = ev.date && ev.date < t, chk = evCheck(ev), lv = levelsOf(ev);
          return `<article class="card org-row" data-id="${esc(ev.id)}">
            <a class="org-thumb" href="#edit-${esc(ev.id)}">${planSVG(ev, { cls: 'mini' })}</a>
            <div class="org-main">
              <div class="org-meta">${ev.published ? '<span class="pill ok">Опубликовано</span>' : '<span class="pill">Черновик</span>'}${past ? '<span class="pill">Прошло</span>' : ''}${chk.ok ? '' : '<span class="pill bad">Есть ошибки</span>'}<span class="hint tnum">${esc(fmtDate(ev.date) || 'без даты')} · ${timeRange(ev)} · ${CATS[ev.category]}</span></div>
              <h3>${esc(ev.name)}</h3>
              <p class="hint tnum">${np} ${plural(np, 'площадка', 'площадки', 'площадок')} · ${ev.buildings.length} ${plural(ev.buildings.length, 'здание', 'здания', 'зданий')} · ${lv.length} ${plural(lv.length, 'уровень', 'уровня', 'уровней')}${ev.closed.length ? ' · перекрыто: ' + ev.closed.length : ''}${ev.offPlaces.length ? ' · закрыто площадок: ' + ev.offPlaces.length : ''} · открывали ${s.v || 0}, прогулок ${s.w || 0}</p>
              <div class="btns org-act">
                <a class="btn sm" href="#edit-${esc(ev.id)}">${icon('cube')}3D-редактор</a>
                <a class="btn sm sec" href="#live-${esc(ev.id)}">${icon('bell')}Пульт дня</a>
                <a class="btn sm sec" href="#event-${esc(ev.id)}">${icon('eye')}Как видит гость</a>
                <button class="btn sm ghost" data-act="pub">${ev.published ? 'Снять с публикации' : 'Опубликовать'}</button>
                <button class="btn sm ghost" data-act="dup">${icon('copy')}Копия</button>
                <button class="btn sm ghost" data-act="exp">${icon('download')}Экспорт</button>
                <button class="btn sm danger" data-act="del">${delArmed === ev.id ? 'Точно удалить?' : icon('trash')}</button>
              </div>
            </div></article>`;
        }).join('') : `<section class="card pad empty">${icon('cube')}<b>У вас пока нет мероприятий</b>Создайте карту с нуля или возьмите за основу пример — например, демо-фестиваль с трёхэтажным павильоном.<div class="btns" style="justify-content:center;margin-top:14px"><a class="btn" href="#new">${icon('plus')}Создать карту</a></div></section>`}</div>
        <aside class="stack">
          <section class="card pad"><h2>Новое мероприятие</h2>
            <a class="btn block" href="#new">${icon('plus')}Создать с нуля</a>
            <label class="f" style="margin-top:14px">Или взять за основу пример<select id="orgTpl">${BUILTIN.map((b) => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>
            <button class="btn sec block" id="orgTplGo">${icon('copy')}Скопировать как черновик</button>
            <label class="f file-f" style="margin-top:14px">Импорт из файла .json<input type="file" id="orgImport" accept=".json,application/json"></label>
            <p class="hint">Файл сохраняет всё: здания, этажи, навигационный граф и расписание. Подходят файлы и старой версии.</p>
          </section>
          <section class="card pad"><h2>Профиль организации</h2><p><b>${esc(org.name || '—')}</b></p><p class="hint">${esc([u.name, u.email, org.phone, org.city].filter(Boolean).join(' · '))}</p>${org.site ? `<p class="hint"><a href="${esc(org.site)}" target="_blank" rel="noopener noreferrer">${esc(org.site)}</a></p>` : ''}<div class="btns" style="margin-top:10px"><a class="btn sm sec" href="#account">Изменить профиль</a></div></section>
          <section class="card pad"><h2>Как это работает</h2><ol class="howto"><li>Нарисуйте территорию: здания, этажи, дорожки, лестницы, лифты и пандусы.</li><li>Добавьте площадки, длительность визитов и время начала событий.</li><li>Проверьте карту и опубликуйте её.</li><li>В день события откройте «Пульт дня»: маршруты гостей перестроятся сами.</li></ol></section>
        </aside>
      </div></div>`;
  };
  render();
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (e.target.closest('#orgTplGo')) {
      const src = BUILTIN.find((x) => x.id === root.querySelector('#orgTpl').value);
      if (src) {
        try {
          const { id, ...r } = rawCopy(clean(src, src.id));
          addDraft({ ...r, name: (src.name + ' (моя версия)').slice(0, 80) }, 'Пример скопирован в черновики');
        } catch (x) { toast('Хранилище браузера заполнено. Удалите старые мероприятия.', true); }
      }
      return;
    }
    if (!b) return;
    const id = b.closest('[data-id]').dataset.id, ev = store.get(id);
    if (!canEdit(ev)) return;
    const act = b.dataset.act;
    if (act !== 'del') delArmed = null;
    try {
      if (act === 'pub') {
        if (!ev.published) {
          const c = evCheck(ev);
          if (!c.ok) { toast('Нельзя опубликовать: ' + c.out.filter((x) => x[0] === 'bad').map((x) => x[1].toLowerCase()).join('; '), true); return; }
        }
        store.write((evs) => { if (evs[id]) { evs[id].published = !ev.published; evs[id].updated = Date.now(); } });
        toast(ev.published ? 'Снято с публикации' : 'Опубликовано: мероприятие появилось в каталоге');
      } else if (act === 'dup') addDraft({ ...rawCopy(ev), name: (ev.name + ' (копия)').slice(0, 80) }, 'Создана копия-черновик');
      else if (act === 'exp') download(safeName(ev.name) + '.festroute.json', exportJSON(ev));
      else if (act === 'del') {
        if (delArmed !== id) { delArmed = id; render(); return; }
        delArmed = null;
        store.write((evs) => { delete evs[id]; });
        toast('Мероприятие удалено');
      }
    } catch (x) {
      toast('Не удалось сохранить изменения (хранилище заполнено?)', true);
    }
    render();
  });
  root.addEventListener('change', (e) => {
    if (e.target.id !== 'orgImport') return;
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (f.size > 3000000) return toast('Файл слишком большой', true);
    f.text().then((t) => {
      let j;
      try { j = JSON.parse(t); } catch (x) { j = null; }
      const ev = clean(j && (j.event || j), 'tmp');
      if (!ev || !ev.nodes.length) return toast('Это не файл мероприятия Фестмаршрута', true);
      try {
        const { id, ...r } = rawCopy(ev);
        addDraft(r, '«' + ev.name + '» импортировано как черновик');
      } catch (x) { toast('Хранилище браузера заполнено', true); }
      render();
    });
  });
  return store.on(render);
}

/* ---------- event-day control ---------- */
function live(root, id, app) {
  let view = null, dead = false;
  const ev0 = store.get(id);
  if (!canEdit(ev0)) { location.hash = '#org'; return; }
  root.innerHTML = `<div class="page">
    <header class="page-hd row-hd"><div><a class="back" href="#org">${icon('left')}Панель организатора</a><h1>Пульт дня</h1><p class="lead" id="lvSub"></p></div><p class="pill blue" id="lvMsg" role="status">${icon('info')}Изменения сразу видят гости с открытым маршрутом</p></header>
    <div class="live-grid">
      <section class="card live-map" id="lvMap"><div class="map-loading"><div class="spinner"></div></div></section>
      <div class="stack" id="lvSide"></div>
    </div></div>`;
  const $ = (s) => root.querySelector(s);
  const render = () => {
    const ev = store.get(id);
    if (!canEdit(ev)) { location.hash = '#org'; return; }
    $('#lvSub').textContent = `${ev.name} · ${fmtDate(ev.date)} · ${timeRange(ev)}`;
    const N = {};
    ev.nodes.forEach((n) => (N[n.id] = n));
    const off = new Set(ev.offPlaces), cl = new Set(ev.closed);
    const ta = document.activeElement && document.activeElement.id === 'lv-notice' ? $('#lv-notice').value : null;
    $('#lvSide').innerHTML = `
      <section class="card pad"><h2>${icon('bell')} Объявление для гостей</h2><label class="f"><textarea id="lv-notice" maxlength="300" placeholder="Например: концерт на главной сцене начнётся на 20 минут позже">${esc(ta ?? ev.notice)}</textarea></label>
        <div class="btns"><button class="btn" id="lvNotice">Показать гостям</button><button class="btn sec" id="lvNoticeOff"${ev.notice ? '' : ' disabled'}>Убрать</button></div>
        ${ev.notice ? `<p class="hint" style="margin-top:8px">Сейчас: «${esc(ev.notice)}»</p>` : ''}${!ev.published ? '<p class="hint" style="margin-top:8px">Мероприятие пока черновик: гости его не видят.</p>' : ''}</section>
      <section class="card pad"><h2>Площадки</h2><p class="hint" style="margin-bottom:8px">Закрытые площадки маршруты обходят. Время начала можно сдвинуть.</p>
        ${ev.nodes.filter((n) => n.k === 'place').map((n) => `<div class="lrow"><div><b>${esc(n.n || 'Площадка')}</b>${(n.floor || 0) !== 0 || ev.buildings.length ? `<small class="hint">${esc(floorName(ev, n.floor || 0))}</small>` : ''}</div><input class="input" type="time" data-fx="${esc(n.id)}" value="${n.fx != null ? clock(n.fx) : ''}" aria-label="Начало: ${esc(n.n)}"><label class="check sw"><input type="checkbox" data-off="${esc(n.id)}"${off.has(n.id) ? '' : ' checked'}>Открыта</label></div>`).join('')}</section>
      <section class="card pad"><h2>Проходы</h2><p class="hint" style="margin-bottom:8px">Отметьте перекрытые проходы — маршруты пойдут в обход.</p>
        <div class="lv-edges">${ev.edges.map((e, i) => N[e.a] && N[e.b] ? `<label class="check"><input type="checkbox" data-e="${i}"${cl.has(i) ? ' checked' : ''}><span>${esc(e.name || 'Дорожка')} <span class="hint">· ${esc(N[e.a].n || 'точка')} — ${esc(N[e.b].n || 'точка')}${['stairs', 'elevator', 'ramp'].includes(kindOf(e, N[e.a], N[e.b])) ? ' · ' + { stairs: 'лестница', elevator: 'лифт', ramp: 'пандус' }[kindOf(e, N[e.a], N[e.b])] : ''}</span></span></label>` : '').join('')}</div></section>`;
    if (view) {
      const nv = store.get(id);
      view.ev = nv;
      view.setStates({ off: new Set(nv.offPlaces) });
      view.setClosed(new Set(nv.closed));
    }
  };
  const set = (fn, msg) => {
    try {
      store.write((evs) => { const e = evs[id]; if (e) { fn(e); e.updated = Date.now(); } });
      $('#lvMsg').innerHTML = icon('check') + esc(msg + ' · ' + clock(nowMin()));
    } catch (x) {
      $('#lvMsg').textContent = 'Не удалось сохранить';
    }
  };
  render();
  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.off) { const pid = t.dataset.off, on = t.checked; set((ev) => { const s = new Set(ev.offPlaces || []); if (on) s.delete(pid); else s.add(pid); ev.offPlaces = [...s]; }, on ? 'Площадка снова открыта' : 'Площадка закрыта'); }
    else if (t.dataset.e != null) { const i = +t.dataset.e, on = t.checked; set((ev) => { const s = new Set(ev.closed || []); if (on) s.add(i); else s.delete(i); ev.closed = [...s].sort((a, b) => a - b); }, on ? 'Проход перекрыт' : 'Проход открыт'); }
    else if (t.dataset.fx) { const pid = t.dataset.fx, m = parseT(t.value); set((ev) => { const n = ev.nodes.find((x) => x.id === pid); if (n) { if (m == null) delete n.fx; else n.fx = m; } }, m == null ? 'Время начала убрано' : 'Время начала: ' + clock(m)); }
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('#lvNotice')) { const v = $('#lv-notice').value.trim().slice(0, 300); $('#lv-notice').blur(); set((ev) => { ev.notice = v; }, v ? 'Объявление опубликовано' : 'Объявление убрано'); }
    else if (e.target.closest('#lvNoticeOff')) { $('#lv-notice').value = ''; set((ev) => { ev.notice = ''; }, 'Объявление убрано'); }
  });
  const off = store.on(render);
  loadMapView().then((MapView) => {
    const box = $('#lvMap');
    if (dead) return;
    const ev = store.get(id);
    if (!MapView) { box.innerHTML = planSVG(ev, { labels: true, closed: ev.closed, off: ev.offPlaces }); return; }
    box.innerHTML = '';
    view = new MapView(box, { theme: theme() });
    view.setEvent(ev, buildModel(ev));
    if (ev.buildings.length) view.setCutaway(true);
    view.setStates({ off: new Set(ev.offPlaces) });
    view.setClosed(new Set(ev.closed));
    view.on('pick', (p) => {
      if (p && p.kind === 'node') {
        const el = root.querySelector(`[data-off="${CSS.escape(p.id)}"]`);
        if (el) { el.closest('.lrow').scrollIntoView({ behavior: 'smooth', block: 'center' }); el.closest('.lrow').classList.add('flash'); setTimeout(() => el.closest('.lrow')?.classList.remove('flash'), 1200); }
      }
    });
  });
  app.hooks.theme = (t) => view?.setTheme(t);
  return () => { dead = true; off(); view?.dispose(); };
}
