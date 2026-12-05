/* Homepage: events first. What is happening in the EXPO tech district, with
   filters, and a way into the real 3D map (route → walk). Light page: no 3D
   engine and no OpenStreetMap data are loaded here; the map preview is a still
   rendered from our own scene (public/preview-district.webp). */
import '../styles/home.css';
import { esc } from '../core/util.js';
import { icon } from '../ui/ui.js';
import { DCATS, DCAT_COLOR, listDistrictEvents, matchWhen, onDay, todayISO, whenText, hm } from '../district/events.js';
import { BUILDINGS, ROOM_INDEX } from '../district/places.js';

const F = { when: '', price: '', cat: '' };
const CAT_ICON = { it: 'chip', ai: 'spark', robotics: 'cube', education: 'star', business: 'ticket', science: 'star', exhibition: 'camera', conference: 'mic', hackathon: 'chip', entertainment: 'play', community: 'user' };

/** where a session takes place: building, floor and room (room positions are DEMO) */
export function venueOf(place) {
  if (!place) return { b: '', room: '', text: 'Точка на карте' };
  const r = place.node && ROOM_INDEX.get(place.node);
  if (r) {
    const fl = r.b.kind === 'sphere' ? `уровень ${r.room.floor + 1}` : `${r.room.floor + 1} этаж`;
    return { b: r.b.short || r.b.name, room: r.room.name, floor: fl, text: `${r.b.short || r.b.name} · ${fl} · ${r.room.name}` };
  }
  const b = place.b && BUILDINGS[place.b];
  if (b) return { b: b.short || b.name, room: '', text: b.short || b.name };
  return { b: '', room: '', text: 'Точка на карте' };
}

/** distinct buildings of an event, in session order */
const venuesOf = (ev) => [...new Set(ev.sessions.map((s) => venueOf(s.place).b).filter(Boolean))];

const accPill = (ev) => (ev.acc === 'real' ? '<span class="pill ok" title="Событие проводится, данные — с сайта организатора">Реальное</span>' : ev.acc === 'user' ? '<span class="pill blue" title="Опубликовано пользователем этого браузера">Пользователь</span>' : '<span class="pill warn" title="Придумано для примера, не проводится">DEMO</span>');

function cover(ev, sizes) {
  if (!ev.cover) return `<div class="hm-cover ph" style="--c:${DCAT_COLOR[ev.cat]}">${icon(CAT_ICON[ev.cat] || 'calendar')}</div>`;
  const set = ev.coverSet ? ` srcset="${esc(ev.coverSet)}" sizes="${sizes}"` : '';
  return `<img class="hm-cover" src="${esc(ev.cover)}"${set} width="640" height="366" alt="${esc(ev.coverAlt || '')}" loading="lazy" decoding="async">`;
}

/** "Сейчас идёт" / "Сегодня" / date label for the card corner */
function badge(ev, now) {
  const t = todayISO();
  if (!onDay(ev, t)) return '';
  const min = now.getHours() * 60 + now.getMinutes();
  return min >= ev.start && min < ev.end ? '<span class="hm-live">Сейчас идёт</span>' : '<span class="hm-live soon">Сегодня</span>';
}

function card(ev, big, now) {
  const vs = venuesOf(ev), cat = DCATS[ev.cat];
  const s0 = ev.sessions[0], v0 = venueOf(s0 && s0.place);
  const desc = (ev.desc || '').replace(/ Демонстрационное событие:.*$/, '');
  return `<article class="hm-card${big ? ' big' : ''}">
    <a class="hm-media" href="#explore/ev-${esc(ev.id)}" tabindex="-1" aria-hidden="true">${cover(ev, big ? '(max-width: 820px) 100vw, 640px' : '(max-width: 620px) 100vw, 380px')}${badge(ev, now)}</a>
    <div class="hm-body">
      <div class="hm-tags"><span class="pill" style="background:${DCAT_COLOR[ev.cat]};color:#fff">${esc(cat)}</span>${accPill(ev)}<span class="pill">${esc(ev.priceText || (ev.price === 'paid' ? 'Платно' : 'Бесплатно'))}</span></div>
      <h3><a href="#explore/ev-${esc(ev.id)}">${esc(ev.title)}</a></h3>
      <p class="hm-when tnum">${icon('calendar')}${esc(whenText(ev))}</p>
      <p class="hm-where">${icon('pin')}<span>${esc(vs.length > 1 ? vs.join(' · ') : v0.text)}</span></p>
      ${big ? `<p class="hm-desc">${esc(desc)}</p>` : ''}
      ${big && ev.sessions.length > 1 ? `<ul class="hm-sess">${ev.sessions.slice(0, 3).map((s) => `<li><span class="tnum">${hm(s.start)}</span>${esc(s.title)}<small>${esc(venueOf(s.place).text)}</small></li>`).join('')}${ev.sessions.length > 3 ? `<li class="more">и ещё ${ev.sessions.length - 3} — на карте</li>` : ''}</ul>` : ''}
      <div class="hm-act">
        <a class="btn sm" href="#explore/ev-${esc(ev.id)}">${icon('map')}На карте</a>
        ${big ? `<a class="btn sm sec" href="#explore/ev-${esc(ev.id)}">${icon('route')}Маршрут и 3D-прогулка</a>` : ''}
      </div>
    </div>
  </article>`;
}

export async function mount(root) {
  const now = new Date();
  const upcoming = () => listDistrictEvents().filter((e) => matchWhen(e, '')).sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
  /* featured: what runs today first, then the nearest; real events before DEMO ones */
  const featured = () => {
    const t = todayISO(), u = upcoming();
    return [...u].sort((a, b) => (onDay(b, t) - onDay(a, t)) || ((b.acc === 'real') - (a.acc === 'real')) || a.date.localeCompare(b.date)).slice(0, 3);
  };
  const fe = featured();
  root.innerHTML = `<div class="home">
    <section class="hm-hero">
      <div class="hm-copy">
        <p class="eyebrow">${icon('pin')}Астана · технорайон EXPO</p>
        <h1>Что происходит в&nbsp;технорайоне Астаны</h1>
        <p class="lead">События AITU, Astana Hub, Alem.ai и МВЦ EXPO на одной карте. Найдите событие, посмотрите здание в 3D, постройте маршрут до аудитории и пройдите его пешком.</p>
        <div class="btns"><a class="btn lg" href="#explore">${icon('cube')}Открыть 3D-карту</a><a class="btn lg sec" href="#explore/events">${icon('calendar')}Все события</a></div>
      </div>
      <a class="hm-preview" href="#explore" aria-label="Открыть 3D-карту района">
        <img src="preview-district.webp" srcset="preview-district-640.webp 640w, preview-district.webp 1280w" sizes="(max-width: 820px) 100vw, 640px" width="1280" height="800" alt="3D-модель района EXPO: сфера Нур Алем, павильоны C1–C4 и МВЦ" decoding="async" fetchpriority="high">
        <span class="hm-preview-cap">${icon('cube')}Живая 3D-модель района · здания и улицы из OpenStreetMap</span>
      </a>
    </section>

    ${fe.length ? `<section class="hm-sec"><div class="hm-hd"><h2>Главное</h2><span class="hint">сегодня и в ближайшие дни</span></div>
      <div class="hm-feat">${fe.map((e, i) => card(e, i === 0, now)).join('')}</div></section>` : ''}

    <section class="hm-sec" id="hmSoon">
      <div class="hm-hd"><h2>Скоро в районе</h2><span class="hint" id="hmCount"></span></div>
      <div class="hm-filt">
        <div class="chips scroll" role="group" aria-label="Когда и цена" id="hmWhen"></div>
        <div class="chips scroll" role="group" aria-label="Категория" id="hmCats"></div>
      </div>
      <div class="hm-grid" id="hmGrid"></div>
    </section>

    <section class="hm-sec hm-steps">
      <div class="hm-step">${icon('calendar')}<b>Выберите событие</b><span>Время, этаж и аудитория — в карточке.</span></div>
      <div class="hm-step">${icon('route')}<b>Постройте маршрут</b><span>От остановки или входа до нужной комнаты, с лестницами и лифтами.</span></div>
      <div class="hm-step">${icon('walk')}<b>Прогуляйтесь в 3D</b><span>Пройдите путь персонажем днём или зимней ночью.</span></div>
    </section>

    <footer class="hm-foot">
      <p>Здания, дороги и дорожки — <a class="link" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© участники OpenStreetMap</a> (ODbL). Расположение помещений внутри зданий и события с меткой DEMO придуманы для примера.</p>
      <p>Обложки встроенных событий — иллюстрации, созданные нейросетью (FLUX.2 Klein, локально); это не фотографии мест.</p>
    </footer>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const render = () => {
    const ch = (k, v, t) => `<button class="chip" data-f="${k}:${v}" aria-pressed="${F[k] === v}">${t}</button>`;
    $('#hmWhen').innerHTML = ch('when', 'today', 'Сегодня') + ch('when', 'tomorrow', 'Завтра') + ch('when', 'week', 'На неделе') + ch('price', 'free', 'Бесплатно') + ch('price', 'paid', 'Платно');
    const used = [...new Set(upcoming().map((e) => e.cat))];
    $('#hmCats').innerHTML = `<button class="chip" data-f="cat:" aria-pressed="${!F.cat}">Все категории</button>` + used.map((c) => `<button class="chip" data-f="cat:${c}" aria-pressed="${F.cat === c}"><i class="dot" style="background:${DCAT_COLOR[c]}"></i>${esc(DCATS[c])}</button>`).join('');
    const list = upcoming().filter((e) => matchWhen(e, F.when) && (!F.price || e.price === F.price) && (!F.cat || e.cat === F.cat || e.sessions.some((s) => s.cat === F.cat)));
    $('#hmCount').textContent = list.length ? `${list.length} ${list.length === 1 ? 'событие' : list.length < 5 ? 'события' : 'событий'}` : '';
    $('#hmGrid').innerHTML = list.length ? list.map((e) => card(e, false, now)).join('') : `<div class="empty card">${icon('search')}<b>Под эти фильтры ничего нет</b>Попробуйте другой день или категорию.<div class="btns" style="justify-content:center;margin-top:12px"><button class="btn sec sm" data-reset>Сбросить фильтры</button></div></div>`;
  };
  render();
  root.addEventListener('click', (e) => {
    const f = e.target.closest('[data-f]');
    if (f) {
      const [k, v] = f.dataset.f.split(':');
      F[k] = F[k] === v && k !== 'cat' ? '' : v;
      return render();
    }
    if (e.target.closest('[data-reset]')) { Object.assign(F, { when: '', price: '', cat: '' }); render(); }
  });
  /* events published in another tab show up here too */
  const onStorage = (e) => { if (e.key === 'festroute-district-events') render(); };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
