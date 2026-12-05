import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/app.css';
import './styles/map.css';
import { store } from './core/model.js';
import { auth, LS, K } from './core/storage.js';
import { $, esc } from './core/util.js';
import { icon } from './ui/ui.js';
import { resolveLegacy } from './core/routes.js';
import { listDistrictEvents } from './district/events.js';
import { startI18n, langSwitch, lang } from './i18n/index.js';

/* Views are code-split: the 3D engine and the editor load only when needed. */
const VIEWS = {
  home: () => import('./views/home.js'),
  explore: () => import('./views/explore.js'),
  discover: () => import('./views/discover.js'),
  event: () => import('./views/event.js'),
  planner: () => import('./views/planner.js'),
  calendar: () => import('./views/calendar.js'),
  auth: () => import('./views/auth.js'),
  org: () => import('./views/org.js'),
  editor: () => import('./views/editor.js'),
};

export const app = {
  root: $('#app'),
  view: null,
  cleanup: null,
  hooks: {},
  seq: 0,
  go(h) {
    if (location.hash === h) this.route();
    else location.hash = h;
  },
  home() {
    return auth.isOrg() ? '#org' : '#';
  },
  logout() {
    auth.setSession(null);
    this.identityChanged();
    location.hash = '#';
  },
  identityChanged() {
    this.nav();
    this.hooks.identity?.();
  },
  setTheme(t) {
    document.documentElement.dataset.theme = t;
    LS.set(K.theme, t);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', t === 'dark' ? '#121316' : '#f6f4f0');
    this.nav();
    this.hooks.theme?.(t);
  },
  nav() {
    const u = auth.me(), v = this.view, tab = (v === 'explore' && this.params?.tab) || '', dark = document.documentElement.dataset.theme === 'dark';
    const link = (h, t, ic, on, cls = '') => `<a href="${h}" class="hd-link ${cls}"${on ? ' aria-current="page"' : ''} title="${t}">${icon(ic)}<span>${t}</span></a>`;
    let n = link('#', 'Главная', 'star', v === 'home')
      + link('#explore', 'Карта', 'compass', v === 'explore' && !['events', 'places', 'plan', 'my'].includes(tab))
      + link('#explore/events', 'События', 'calendar', tab === 'events')
      + link('#explore/plan', 'Мой план', 'clock', tab === 'plan')
      + link('#explore/places', 'Места', 'building', tab === 'places', 'hd-x')
      + link('#explore/my', 'Мои события', 'bell', tab === 'my', 'hd-x')
      /* W&D: festivals with their own map (planner, 3D) and the calendar of all events */
      + link('#events', 'Фестивали', 'map', ['discover', 'planner', 'event'].includes(v))
      + link('#calendar', 'Календарь', 'grid', v === 'calendar', 'hd-x');
    if (u && u.type === 'organizer') n += link('#org', 'Организатору', 'flag', ['org', 'editor'].includes(v), 'hd-x');
    $('#nav').innerHTML = n;
    /* W&D: RU / KZ / EN */
    let r = langSwitch() + `<button class="icon-btn" data-nav="theme" aria-label="${dark ? 'Светлая тема' : 'Тёмная тема'}" title="${dark ? 'Светлая тема' : 'Тёмная тема'}">${icon(dark ? 'sun' : 'moon')}</button>`;
    if (u) r += `<a class="hd-user" href="#account" title="Профиль"${v === 'auth' ? ' aria-current="page"' : ''}><span class="av">${esc((u.name || '?').trim()[0] || '?').toUpperCase()}</span><span class="hd-uname">${esc(u.name)}</span></a><button class="icon-btn" data-nav="out" aria-label="Выйти" title="Выйти">${icon('logout')}</button>`;
    else r += `<a class="btn sm ghost hd-org" href="#welcome">Организаторам</a><a class="btn sm" href="#login" title="Профиль: вход и регистрация">${icon('user')}<span class="hd-in-t">Войти</span></a>`;
    $('#hdRight').innerHTML = r;
  },
  async mount(name, params) {
    const my = ++this.seq;
    if (this.cleanup) {
      try { this.cleanup(); } catch (e) { console.error(e); }
      this.cleanup = null;
    }
    this.hooks = {};
    this.view = name;
    this.params = params;
    document.body.dataset.view = name;
    this.nav();
    if (!this.root.firstChild || this.root.dataset.view !== name) this.root.innerHTML = '<div class="page-loading"><div class="spinner"></div></div>';
    let mod;
    try {
      mod = await VIEWS[name]();
    } catch (e) {
      console.error(e);
      this.root.innerHTML = `<div class="page"><div class="empty">${icon('alert')}<b>Не удалось загрузить раздел</b>Проверьте подключение и обновите страницу.</div></div>`;
      return;
    }
    if (my !== this.seq) return;
    this.root.dataset.view = name;
    window.scrollTo(0, 0);
    /* a fresh element per view: listeners attached by a view die with it */
    const el = document.createElement('div');
    el.className = 'view view-' + name;
    this.root.replaceChildren(el);
    this.cleanup = (await mod.mount(el, params, this)) || null;
  },
  route() {
    const hs = decodeURIComponent(location.hash.slice(1));
    let m;
    const u = auth.me();
    const needGuest = () => { if (!auth.sess) auth.setSession({ guest: 1 }); };
    /* archived festival maps: visitors go to the district, organizers keep the preview */
    const legacy = resolveLegacy(hs, auth.isOrg(), listDistrictEvents().map((e) => e.id));
    if (legacy != null) return location.replace(legacy);
    if (hs === '') return this.mount('home', {});
    let xp = null;
    if (hs === 'explore') xp = {};
    else if ((m = /^explore\/(events|places|plan|route|my|profile)$/.exec(hs))) xp = { tab: m[1] };
    else if ((m = /^explore\/ev-([\w-]+)$/.exec(hs))) xp = { ev: m[1] };
    if (xp) {
      /* already on the map: switch the panel instead of reloading the 3D scene */
      if (this.view === 'explore' && this.hooks.route?.(xp)) { this.params = xp; return this.nav(); }
      return this.mount('explore', xp);
    }
    if (hs === 'events' || hs === 'archive') return this.mount('discover', {});
    if (hs === 'welcome') return this.mount('auth', { mode: 'welcome' });
    if (['login', 'login-org', 'signup-visitor', 'signup-org'].includes(hs)) {
      if (u) return location.replace(this.home());
      return this.mount('auth', { mode: hs });
    }
    if (hs === 'account') {
      if (!u) return location.replace('#login');
      return this.mount('auth', { mode: 'account' });
    }
    if (hs === 'calendar') return this.mount('calendar', {});
    if ((hs === 'org' || hs === 'new' || /^(edit|live)-/.test(hs)) && !auth.isOrg()) {
      this.authNote = 'Войдите как организатор, чтобы управлять мероприятиями.';
      return location.replace(u ? '#' : '#login-org');
    }
    if (hs === 'org') return this.mount('org', { mode: 'dash' });
    if ((m = /^live-([\w-]+)$/.exec(hs))) return this.mount('org', { mode: 'live', id: m[1] });
    if (hs === 'new') return this.mount('editor', { id: null });
    if ((m = /^edit-([\w-]+)$/.exec(hs))) return this.mount('editor', { id: m[1] });
    if ((m = /^event-([\w-]+)$/.exec(hs))) return this.mount('event', { id: m[1] });
    /* IT FEST 2026 now lives on the real OpenStreetMap district map */
    if (/^ev-itfest-2026(?:\/(walk|3d))?$/.test(hs)) return location.replace('#explore/ev-itfest-2026');
    if ((m = /^ev-([\w-]+)(?:\/(walk|3d))?$/.exec(hs))) {
      needGuest();
      return this.mount('planner', { id: m[1], walk: m[2] === 'walk', immersive: !!m[2] });
    }
    return this.mount('home', {});
  },
};

/* header actions */
$('#hd').addEventListener('click', (e) => {
  const l = e.target.closest('[data-lang]');
  if (l) return lang.set(l.dataset.lang);
  const b = e.target.closest('[data-nav]');
  if (!b) return;
  if (b.dataset.nav === 'theme') app.setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  else app.logout();
});
window.addEventListener('hashchange', () => app.route());
/* other tabs: events edited in the organizer panel reach open routes immediately (v1 behaviour) */
window.addEventListener('storage', (e) => {
  if (e.key === K.events) {
    store.load();
    store.emit();
  } else if (e.key === K.users || e.key === K.sess) {
    auth.reload();
    app.identityChanged();
    app.route();
  } else if (e.key === K.theme) {
    const t = LS.get(K.theme, 'light') === 'dark' ? 'dark' : 'light';
    if (t !== document.documentElement.dataset.theme) app.setTheme(t);
  }
});
window.addEventListener('scroll', () => document.body.classList.toggle('scrolled', scrollY > 4), { passive: true });

store.load();
startI18n();
app.setTheme(LS.get(K.theme, 'light') === 'dark' ? 'dark' : 'light');
app.route();
