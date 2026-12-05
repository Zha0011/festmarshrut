/* Calendar of events by month (v1 feature) with .ics export. */
import { esc, fmtDate, todayStr, ymd, download, safeName } from '../core/util.js';
import { store, visible, CATS, timeRange } from '../core/model.js';
import { icon, icsFor, CAT_COLOR } from '../ui/ui.js';

let CALM = null, CALSEL = null;

export async function mount(root) {
  root.innerHTML = `<div class="page">
    <header class="page-hd"><span class="eyebrow">${icon('calendar')}Календарь</span><h1>Все мероприятия по датам</h1><p class="lead">Нажмите на день, чтобы увидеть его события, или скачайте событие в свой календарь (Google, Apple, Outlook).</p></header>
    <div class="cal-grid">
      <section class="card pad"><div class="cal-hd"><h2 id="calTitle"></h2><div class="btns"><button class="icon-btn" id="calPrev" aria-label="Предыдущий месяц">${icon('left')}</button><button class="icon-btn" id="calNext" aria-label="Следующий месяц">${icon('right')}</button><button class="btn sm sec" id="calToday">Сегодня</button></div></div><div class="cal" id="calGrid"></div></section>
      <section class="card pad"><h2 id="calListH"></h2><div id="calList"></div></section>
    </div></div>`;
  const $ = (s) => root.querySelector(s);
  const render = () => {
    const evs = store.events.filter((e) => visible(e) && /^\d{4}-\d\d-\d\d$/.test(e.date)).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start), t = todayStr();
    if (!CALM) {
      const nx = evs.find((e) => e.date >= t) || evs[evs.length - 1];
      const s = nx ? nx.date : t;
      CALM = [+s.slice(0, 4), +s.slice(5, 7) - 1];
    }
    const [y, m] = CALM, first = new Date(y, m, 1), off = (first.getDay() + 6) % 7, start = new Date(y, m, 1 - off), by = {};
    evs.forEach((e) => (by[e.date] = by[e.date] || []).push(e));
    const mt = first.toLocaleDateString('ru-RU', { month: 'long' });
    $('#calTitle').textContent = mt[0].toUpperCase() + mt.slice(1) + ' ' + y;
    let h = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((d) => `<div class="dow">${d}</div>`).join('');
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i), k = ymd(d), list = by[k] || [];
      if (i >= 35 && d.getMonth() !== m) break;
      h += `<button class="day${d.getMonth() !== m ? ' out' : ''}${k === t ? ' today' : ''}${k === CALSEL ? ' sel' : ''}${list.length ? ' has' : ''}" data-d="${k}" aria-label="${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}${list.length ? ', мероприятий: ' + list.length : ''}"><span class="dnum">${d.getDate()}</span>${list.slice(0, 2).map((e) => `<span class="evc${e.published ? '' : ' dr'}" style="--c:${CAT_COLOR[e.category]}" title="${esc(e.name)}">${esc(e.name)}</span>`).join('')}${list.length > 2 ? `<span class="more">+${list.length - 2}</span>` : ''}</button>`;
    }
    $('#calGrid').innerHTML = h;
    const inMonth = evs.filter((e) => e.date.slice(0, 7) === y + '-' + String(m + 1).padStart(2, '0')), shown = CALSEL ? by[CALSEL] || [] : inMonth;
    $('#calListH').textContent = CALSEL ? fmtDate(CALSEL) : 'В этом месяце';
    const nx = evs.find((e) => e.date >= t);
    $('#calList').innerHTML = shown.length
      ? `<ul class="list">${shown.map((e) => `<li class="cal-row"><span class="ic-badge" style="--c:${CAT_COLOR[e.category]}">${icon('calendar')}</span><div><b>${esc(e.name)}</b><div class="hint tnum">${esc(fmtDate(e.date))} · ${timeRange(e)} · ${CATS[e.category]}${e.published ? '' : ' · черновик'}</div><div class="hint">${esc([e.place, e.city].filter(Boolean).join(', '))}</div><div class="btns" style="margin-top:8px"><a class="btn sm" href="#ev-${esc(e.id)}">${icon('route')}Маршрут</a><a class="btn sm sec" href="#event-${esc(e.id)}">${icon('cube')}3D</a><button class="btn sm ghost" data-ics="${esc(e.id)}">${icon('download')}.ics</button></div></div></li>`).join('')}</ul>`
      : `<div class="empty">${icon('calendar')}<b>${CALSEL ? 'В этот день мероприятий нет' : 'В этом месяце мероприятий нет'}</b>${nx ? `Ближайшее: <a class="link" href="#event-${esc(nx.id)}">${esc(nx.name)}</a>, ${esc(fmtDate(nx.date))}.` : ''}</div>`;
  };
  render();
  root.addEventListener('click', (e) => {
    let b;
    if ((b = e.target.closest('[data-d]'))) {
      const k = b.dataset.d;
      CALSEL = CALSEL === k ? null : k;
      if (+k.slice(5, 7) - 1 !== CALM[1]) CALM = [+k.slice(0, 4), +k.slice(5, 7) - 1];
      render();
    } else if (e.target.closest('#calPrev')) { const [y, m] = CALM; CALM = m ? [y, m - 1] : [y - 1, 11]; CALSEL = null; render(); }
    else if (e.target.closest('#calNext')) { const [y, m] = CALM; CALM = m < 11 ? [y, m + 1] : [y + 1, 0]; CALSEL = null; render(); }
    else if (e.target.closest('#calToday')) { const t = todayStr(); CALM = [+t.slice(0, 4), +t.slice(5, 7) - 1]; CALSEL = t; render(); }
    else if ((b = e.target.closest('[data-ics]'))) { const ev = store.get(b.dataset.ics); if (ev) download(safeName(ev.name) + '.ics', icsFor(ev), 'text/calendar'); }
  });
  return store.on(render);
}
