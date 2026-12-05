/* Events placed in the district. Each event has one or more sessions, and every
   session points at a real place on the map: a room node (DEMO position inside a
   real building), a whole building, or a free map point.

   Built-in events: IT FEST 2026 is real (itfest.kz schedule); the rest are
   DEMO and say so. Events published by users are kept in localStorage (no backend),
   so "only the owner can edit" holds inside this browser only.
   Covers of the built-in events are AI-generated illustrations (local FLUX.2 Klein
   in ComfyUI, see design/art-style.md) and are labelled as such on the homepage. */
import { LS, auth, randHex } from '../core/storage.js';

export const EV_KEY = 'festroute-district-events';
export const DCATS = {
  it: 'IT', ai: 'AI', robotics: 'Робототехника', education: 'Образование', business: 'Бизнес', science: 'Наука',
  exhibition: 'Выставка', conference: 'Конференция', hackathon: 'Хакатон', entertainment: 'Развлечения', community: 'Сообщество',
};
export const DCAT_COLOR = {
  it: '#3D7BD9', ai: '#6A4FD8', robotics: '#1F8A8A', education: '#23845A', business: '#B0703A', science: '#5B5BD6',
  exhibition: '#D99A1E', conference: '#7D6E62', hackathon: '#E0582F', entertainment: '#D5487F', community: '#4F8C3A',
};

const T = (h, m = 0) => h * 60 + m;
const DEMO = ' Демонстрационное событие: придумано для примера и не проводится.';

const BUILTIN = [
  {
    id: 'itfest-2026', cover: 'covers/itfest-640.webp', coverSet: 'covers/itfest-640.webp 640w, covers/itfest-1280.webp 1280w', coverAlt: 'Иллюстрация: молодёжный технологический фестиваль в большом выставочном зале', coverAI: true, title: 'IT FEST 2026 · Human + AI', cat: 'it', acc: 'real', price: 'free', priceText: 'Бесплатно, по регистрации',
    date: '2026-12-04', dateEnd: '2026-12-05', start: T(8), end: T(20),
    org: 'Альянс университетов науки и технологий: AITU, KBTU, IITU, UIB · фонд NNEF', contact: 'itfest.kz', reg: 'https://itfest.kz/',
    desc: 'Республиканский молодёжный технологический фестиваль, 4–5 декабря. Открытие и главная сцена — в МВЦ EXPO, соревнования — в AITU. Время — по расписанию itfest.kz. Названия аудиторий — с карты itfest.kz/map; их положение внутри зданий на этой карте — демонстрационное.',
    source: 'https://itfest.kz/en/schedule/',
    sessions: [
      { title: 'Регистрация участников', place: { node: 'mvc-reg' }, start: T(8), end: T(9) },
      { title: 'Церемония открытия', place: { node: 'mvc-arena' }, start: T(9), end: T(10), cat: 'conference' },
      { title: 'Доклады: Korea × Central Asia, K-HACK, MIT, AI & Tokenization', place: { node: 'mvc-arena' }, start: T(10), end: T(12), cat: 'ai' },
      { title: 'Робо-полигон и Unitree Rescue Challenge', place: { node: 'mvc-hall1' }, start: T(10, 30), end: T(20), cat: 'robotics' },
      { title: 'Хакатон Co-pilot', place: { node: 'mvc-hall2' }, start: T(10, 30), end: T(19), cat: 'hackathon' },
      { title: 'Тьюринг-арена', place: { node: 'mvc-arena' }, start: T(14), end: T(15, 45), cat: 'ai' },
      { title: 'StartUp Battle', place: { node: 'mvc-arena' }, start: T(16, 15), end: T(18), cat: 'business' },
      { title: 'CTF · кибербезопасность', place: { node: 'aitu-open' }, start: T(10, 30), end: T(18), cat: 'hackathon' },
      { title: 'ITFEST CP CUP 2026 (ауд. 221–245)', place: { node: 'aitu-221' }, start: T(10, 30), end: T(14, 30), cat: 'education' },
      { title: 'CP CUP · ауд. 353 и 357', place: { node: 'aitu-353' }, start: T(10, 30), end: T(14, 30), cat: 'education' },
      { title: 'Кино и видео · актовый зал', place: { node: 'aitu-hall' }, start: T(11), end: T(16), cat: 'entertainment' },
      { title: 'Minds and Machines', place: { node: 'aitu-cowork' }, start: T(11), end: T(19, 30), cat: 'education' },
      { title: 'Designathon Central Asia 2026', place: { node: 'aitu-gym' }, start: T(11), end: T(19, 30), cat: 'hackathon' },
    ],
  },
  {
    id: 'demo-hub-pitch', cover: 'covers/hub-demo-640.webp', coverSet: 'covers/hub-demo-640.webp 640w, covers/hub-demo-1280.webp 1280w', coverAlt: 'Иллюстрация: питч стартапа в стеклянном павильоне', coverAI: true, title: 'Astana Hub Demo Day: AI-стартапы', cat: 'business', acc: 'demo', price: 'free', priceText: 'Бесплатно',
    date: '2026-12-11', start: T(10), end: T(19), org: 'Демо-организатор', contact: '—', reg: '',
    desc: 'Питчи AI-стартапов и стенды команд.' + DEMO,
    sessions: [
      { title: 'Питчи стартапов', place: { node: 'hub-c46' }, start: T(11), end: T(13) },
      { title: 'Стенды команд', place: { node: 'hub-c35' }, start: T(13), end: T(18) },
    ],
  },
  {
    id: 'demo-aitu-open', cover: 'covers/aitu-open-640.webp', coverSet: 'covers/aitu-open-640.webp 640w, covers/aitu-open-1280.webp 1280w', coverAlt: 'Иллюстрация: день открытых дверей в светлом атриуме университета', coverAI: true, title: 'День открытых дверей AITU', cat: 'education', acc: 'demo', price: 'free', priceText: 'Бесплатно',
    date: '2026-12-05', start: T(10), end: T(16), org: 'Демо-организатор', contact: '—', reg: '',
    desc: 'Презентация программ, экскурсии по этажам, ярмарка клубов.' + DEMO,
    sessions: [
      { title: 'Презентация программ', place: { node: 'aitu-hall' }, start: T(10, 30), end: T(11, 15) },
      { title: 'Лаборатории', place: { node: 'aitu-lab' }, start: T(11, 30), end: T(15) },
      { title: 'Ярмарка студенческих клубов', place: { node: 'aitu-cowork' }, start: T(12), end: T(16) },
    ],
  },
  {
    id: 'demo-alem-talk', cover: 'covers/alem-talk-640.webp', coverSet: 'covers/alem-talk-640.webp 640w, covers/alem-talk-1280.webp 1280w', coverAlt: 'Иллюстрация: вечерняя лекция под стеклянным куполом сферы', coverAI: true, title: 'Открытая лекция «ИИ в городе»', cat: 'ai', acc: 'demo', price: 'paid', priceText: '2 000 ₸',
    date: '2026-12-08', start: T(18), end: T(20), org: 'Демо-организатор', contact: '—', reg: '',
    desc: 'Лекция и вопросы-ответы на верхнем уровне сферы.' + DEMO,
    sessions: [{ title: 'Лекция', place: { node: 'alem-top' }, start: T(18), end: T(20) }],
  },
  {
    id: 'demo-mvc-expo', cover: 'covers/robotics-expo-640.webp', coverSet: 'covers/robotics-expo-640.webp 640w, covers/robotics-expo-1280.webp 1280w', coverAlt: 'Иллюстрация: дети и родители на выставке роботов', coverAI: true, title: 'Выставка робототехники', cat: 'exhibition', acc: 'demo', price: 'paid', priceText: 'от 1 500 ₸',
    date: '2026-12-12', dateEnd: '2026-12-14', start: T(10), end: T(19), org: 'Демо-организатор', contact: '—', reg: '',
    desc: 'Стенды производителей роботов и мастер-классы для детей.' + DEMO,
    sessions: [
      { title: 'Экспозиция', place: { node: 'mvc-hall1' }, start: T(10), end: T(19) },
      { title: 'Мастер-классы', place: { node: 'mvc-conf' }, start: T(12), end: T(17) },
    ],
  },
];
BUILTIN.forEach((e) => { e.owner = 'builtin'; e.builtin = true; });

const userEvents = () => LS.get(EV_KEY, []);
export const me = () => (auth.sess && auth.sess.uid ? auth.me() && { id: auth.sess.uid, ...auth.me() } : null);

export function listDistrictEvents() {
  return [...BUILTIN, ...userEvents()];
}
export const getDistrictEvent = (id) => listDistrictEvents().find((e) => e.id === id) || null;
export const canEditDistrict = (ev, u = me()) => !!(u && ev && !ev.builtin && ev.owner === u.id);

/** validates and stores an event of the signed-in user; returns {ok, id} or {err} */
export function saveDistrictEvent(data) {
  const u = me();
  if (!u) return { err: 'Войдите, чтобы публиковать события.' };
  const err = validate(data);
  if (err) return { err };
  const all = userEvents();
  const i = data.id ? all.findIndex((e) => e.id === data.id) : -1;
  if (data.id && (i < 0 || all[i].owner !== u.id)) return { err: 'Это событие нельзя изменить: оно создано другим пользователем.' };
  const ev = { ...data, id: data.id || 'u-' + randHex(5), owner: u.id, ownerName: u.name || '', acc: 'user', updated: Date.now() };
  if (i >= 0) all[i] = ev;
  else all.push(ev);
  if (!LS.set(EV_KEY, all)) return { err: 'Не хватило места в браузере (слишком большая обложка?).' };
  return { ok: true, id: ev.id };
}
export function deleteDistrictEvent(id) {
  const u = me(), all = userEvents(), ev = all.find((e) => e.id === id);
  if (!ev || !canEditDistrict(ev, u)) return false;
  LS.set(EV_KEY, all.filter((e) => e.id !== id));
  return true;
}
export function validate(d) {
  if (!d.title || d.title.trim().length < 3) return 'Название — не короче 3 символов.';
  if (!DCATS[d.cat]) return 'Выберите категорию.';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date || '')) return 'Укажите дату.';
  if (!(d.end > d.start)) return 'Время окончания должно быть позже начала.';
  if (!d.sessions || !d.sessions.length || !d.sessions.every((s) => s.place && (s.place.node || s.place.b || Number.isFinite(s.place.x)))) return 'Укажите место на карте.';
  if (d.reg && !/^https?:\/\//.test(d.reg)) return 'Ссылка на регистрацию должна начинаться с http:// или https://';
  return null;
}

/* ---------- dates & filters ---------- */
export const todayISO = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const addDays = (iso, n) => { const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + n); return todayISO(d); };
/** does the event take place on the given day (multi-day events included) */
export const onDay = (ev, iso) => ev.date <= iso && (ev.dateEnd || ev.date) >= iso;
export function matchWhen(ev, when, now = todayISO()) {
  if (!when) return (ev.dateEnd || ev.date) >= now;
  if (when === 'today') return onDay(ev, now);
  if (when === 'tomorrow') return onDay(ev, addDays(now, 1));
  if (when === 'week') { const end = addDays(now, 7); return ev.date <= end && (ev.dateEnd || ev.date) >= now; }
  return true;
}
export const fmtDate = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
export const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const whenText = (ev) => `${fmtDate(ev.date)}${ev.dateEnd && ev.dateEnd !== ev.date ? ' – ' + fmtDate(ev.dateEnd) : ''} · ${hm(ev.start)}–${hm(ev.end)}`;
