/* Welcome (role choice), login, visitor & organizer sign-up, account. v1 logic. */
import { esc, fmtD, okEmail, okUrl, plural, fmtDate } from '../core/util.js';
import { auth, DEFP, getStore, hashPw, randHex, LS, K } from '../core/storage.js';
import { store, visible, MODES, MOB } from '../core/model.js';
import { paceHTML } from './planner.js';
import { icon, toast } from '../ui/ui.js';

const CRYPTO_ERR = 'Браузер не поддерживает шифрование паролей. Откройте сайт по адресу https:// или localhost.';

function charFields(px, p) {
  p = p || {};
  const v = (k) => (p[k] != null ? ` value="${esc(p[k])}"` : '');
  return `<div class="row3"><label class="f">Возраст<input type="number" id="${px}-age" min="3" max="100" inputmode="numeric" placeholder="30"${v('age')}></label><label class="f">Рост, см<input type="number" id="${px}-h" min="80" max="230" inputmode="numeric" placeholder="170"${v('h')}></label><label class="f">Вес, кг<input type="number" id="${px}-w" min="15" max="250" inputmode="numeric" placeholder="70"${v('w')}></label></div>
  <label class="f">Как вы передвигаетесь<select id="${px}-mob">${Object.entries(MOB).map(([k, t]) => `<option value="${k}"${p.mob === k ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
  <label class="check"><input type="checkbox" id="${px}-sf"${p.stepFree ? ' checked' : ''}>Нужен путь без ступеней</label>
  <label class="check"><input type="checkbox" id="${px}-rest"${p.rest ? ' checked' : ''}>Паузы: 5 мин отдыха после каждых двух мест</label>
  <div class="row2" style="margin-top:8px"><label class="f">Обычно на мероприятие у меня<select id="${px}-limit">${[60, 90, 120, 180, 240, 300].map((x) => `<option value="${x}"${(p.limit || 180) === x ? ' selected' : ''}>${fmtD(x)}</option>`).join('')}</select></label>
  <label class="f">Режим маршрута<select id="${px}-mode">${Object.entries(MODES).map(([k, [n]]) => `<option value="${k}"${(p.mode || 'fast') === k ? ' selected' : ''}>${n}</option>`).join('')}</select></label></div>
  <div class="pace" id="${px}-pace"></div>`;
}
function readChars(root, px) {
  const g = (id) => root.querySelector('#' + px + '-' + id);
  const age = +g('age').value, h = +g('h').value, w = +g('w').value;
  if (!(age >= 3 && age <= 100)) return { err: 'Укажите возраст от 3 до 100 лет' };
  if (!(h >= 80 && h <= 230)) return { err: 'Укажите рост от 80 до 230 см' };
  if (!(w >= 15 && w <= 250)) return { err: 'Укажите вес от 15 до 250 кг' };
  return { p: { age, h, w, mob: g('mob').value, stepFree: g('sf').checked, rest: g('rest').checked, limit: +g('limit').value || 180, mode: MODES[g('mode').value] ? g('mode').value : 'fast' } };
}
function wireChars(root, px) {
  const g = (id) => root.querySelector('#' + px + '-' + id);
  const upd = () => {
    if (!g('age')) return;
    g('pace').innerHTML = paceHTML({ age: +g('age').value || 30, h: +g('h').value || 170, w: +g('w').value || 70, mob: g('mob').value, stepFree: g('sf').checked, mode: g('mode').value });
  };
  root.addEventListener('input', upd);
  root.addEventListener('change', (e) => {
    if (e.target.id === px + '-mob' && ['chair', 'pram'].includes(e.target.value)) {
      g('sf').checked = true;
      if (g('mode').value === 'fast') g('mode').value = 'pram';
    }
    upd();
  });
  upd();
}

export async function mount(root, params, app) {
  const mode = params.mode;
  if (mode === 'welcome') return welcome(root);
  if (mode === 'account') return account(root, app);
  const H = {
    login: ['Вход', 'Войдите, чтобы ваши данные подставлялись в маршрут.'],
    'login-org': ['Вход для организаторов', 'Войдите, чтобы управлять своими мероприятиями.'],
    'signup-visitor': ['Регистрация посетителя', 'Один раз расскажите о себе — маршруты будут учитывать это автоматически.'],
    'signup-org': ['Регистрация организатора', 'После регистрации откроется панель: 3D-редактор карт, расписание, публикация и пульт дня.'],
  }[mode];
  const note = app.authNote;
  app.authNote = '';
  let form = '';
  if (mode.startsWith('login'))
    form = `<form class="card pad auth-card" id="fLogin" novalidate>
      <label class="f">Email<input type="email" id="li-email" autocomplete="email" required></label>
      <label class="f">Пароль<input type="password" id="li-pass" autocomplete="current-password" required></label>
      <button class="btn lg block">Войти</button><p class="err" id="li-err" role="alert"></p>
      <p class="hint">Нет аккаунта? <a href="#signup-visitor">Регистрация посетителя</a> · <a href="#signup-org">организатора</a></p></form>`;
  else if (mode === 'signup-visitor')
    form = `<form class="card pad auth-card wide" id="fVisitor" novalidate>
      <fieldset><legend>Аккаунт</legend><label class="f">Как вас зовут<input id="sv-name" autocomplete="name" maxlength="60" required></label><label class="f">Email<input type="email" id="sv-email" autocomplete="email" required></label>
      <div class="row2"><label class="f">Пароль, от 6 символов<input type="password" id="sv-pass" autocomplete="new-password" required></label><label class="f">Повторите пароль<input type="password" id="sv-pass2" autocomplete="new-password" required></label></div></fieldset>
      <fieldset><legend>Ваши характеристики</legend><p class="hint" style="margin-bottom:12px">По ним ассистент считает ваш темп и выбирает путь без ступеней, если нужно.</p>${charFields('sv', null)}</fieldset>
      <label class="check"><input type="checkbox" id="sv-ok" required>Согласен хранить данные о здоровье в этом браузере</label>
      <div class="btns"><button class="btn lg">Зарегистрироваться</button></div><p class="err" id="sv-err" role="alert"></p>
      <p class="hint">Уже есть аккаунт? <a href="#login">Войти</a> · <a href="#welcome">Назад к выбору</a></p></form>`;
  else
    form = `<form class="card pad auth-card wide" id="fOrg" novalidate>
      <fieldset><legend>Аккаунт</legend><label class="f">Контактное лицо<input id="so-name" autocomplete="name" maxlength="60" required></label><label class="f">Email<input type="email" id="so-email" autocomplete="email" required></label>
      <div class="row2"><label class="f">Пароль, от 6 символов<input type="password" id="so-pass" autocomplete="new-password" required></label><label class="f">Повторите пароль<input type="password" id="so-pass2" autocomplete="new-password" required></label></div></fieldset>
      <fieldset><legend>Организация</legend><label class="f">Название организации или команды<input id="so-org" autocomplete="organization" maxlength="60" required></label>
      <div class="row2"><label class="f">Телефон (необязательно)<input type="tel" id="so-phone" autocomplete="tel" maxlength="30"></label><label class="f">Город<input id="so-city" maxlength="40"></label></div>
      <label class="f">Сайт (необязательно)<input type="url" id="so-site" placeholder="https://" maxlength="120"></label><label class="f">Коротко о вас<textarea id="so-about" maxlength="300"></textarea></label></fieldset>
      <div class="btns"><button class="btn lg">Зарегистрироваться</button></div><p class="err" id="so-err" role="alert"></p>
      <p class="hint">Уже есть аккаунт? <a href="#login-org">Войти</a> · <a href="#welcome">Назад к выбору</a></p></form>`;
  root.innerHTML = `<div class="page auth-page"><header class="page-hd"><a class="back" href="#welcome">${icon('left')}Выбор роли</a><h1>${H[0]}</h1><p class="lead">${esc(note || H[1])}</p></header>${form}<p class="hint auth-note">${icon('info')}Аккаунты хранятся в этом браузере. Пароль сохраняется только как хеш PBKDF2-SHA256 с солью.</p></div>`;
  const $ = (s) => root.querySelector(s);
  if (mode === 'signup-visitor') wireChars($('#fVisitor'), 'sv');

  const createUser = async (type, data, pass, errEl) => {
    if (auth.findByEmail(data.email)) return (errEl.textContent = 'Этот email уже зарегистрирован. Войдите в аккаунт.');
    try {
      const salt = randHex(16), hash = await hashPw(pass, salt), id = 'u' + Date.now().toString(36) + randHex(3);
      const guest = LS.get(K.guest, {});
      auth.users[id] = { id, type, created: Date.now(), salt, hash, ...data, plans: type === 'visitor' ? guest.plans || {} : {} };
      auth.saveUsers();
      auth.setSession({ uid: id });
      app.identityChanged();
      toast(type === 'organizer' ? 'Добро пожаловать! Создайте первую карту.' : 'Аккаунт создан');
      location.hash = type === 'organizer' ? '#org' : '#';
    } catch (e) {
      errEl.textContent = e && e.code === 'nocrypto' ? CRYPTO_ERR : e && e.code === 'quota' ? 'Хранилище браузера заполнено.' : 'Не удалось зарегистрироваться.';
    }
  };
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.id === 'fLogin') {
      const err = $('#li-err');
      err.textContent = '';
      const email = $('#li-email').value.trim().toLowerCase(), pass = $('#li-pass').value, u = auth.findByEmail(email);
      try {
        if (!u || (await hashPw(pass, u.salt)) !== u.hash) return (err.textContent = 'Неверный email или пароль');
        $('#li-pass').value = '';
        auth.setSession({ uid: u.id });
        app.identityChanged();
        location.hash = u.type === 'organizer' ? '#org' : '#';
      } catch (x) {
        err.textContent = x && x.code === 'nocrypto' ? CRYPTO_ERR : 'Не удалось войти.';
      }
    }
    if (f.id === 'fVisitor') {
      const err = $('#sv-err');
      err.textContent = '';
      const name = $('#sv-name').value.trim(), email = $('#sv-email').value.trim().toLowerCase(), p1 = $('#sv-pass').value, p2 = $('#sv-pass2').value;
      if (!name) return (err.textContent = 'Укажите имя');
      if (!okEmail(email)) return (err.textContent = 'Проверьте email');
      if (p1.length < 6) return (err.textContent = 'Пароль должен быть не короче 6 символов');
      if (p1 !== p2) return (err.textContent = 'Пароли не совпадают');
      const c = readChars(f, 'sv');
      if (c.err) return (err.textContent = c.err);
      if (!$('#sv-ok').checked) return (err.textContent = 'Подтвердите согласие на хранение данных');
      await createUser('visitor', { name, email, profile: c.p }, p1, err);
    }
    if (f.id === 'fOrg') {
      const err = $('#so-err');
      err.textContent = '';
      const name = $('#so-name').value.trim(), email = $('#so-email').value.trim().toLowerCase(), p1 = $('#so-pass').value, p2 = $('#so-pass2').value, org = $('#so-org').value.trim(), site = $('#so-site').value.trim();
      if (!name) return (err.textContent = 'Укажите контактное лицо');
      if (!okEmail(email)) return (err.textContent = 'Проверьте email');
      if (p1.length < 6) return (err.textContent = 'Пароль должен быть не короче 6 символов');
      if (p1 !== p2) return (err.textContent = 'Пароли не совпадают');
      if (!org) return (err.textContent = 'Укажите название организации');
      if (site && !okUrl(site)) return (err.textContent = 'Сайт должен начинаться с https://');
      await createUser('organizer', { name, email, org: { name: org, phone: $('#so-phone').value.trim(), city: $('#so-city').value.trim(), site, about: $('#so-about').value.trim() } }, p1, err);
    }
  });
}

function welcome(root) {
  root.innerHTML = `<div class="page">
    <header class="page-hd center"><span class="eyebrow">Добро пожаловать</span><h1>Кто вы сегодня?</h1><p class="lead">Фестмаршрут строит личные маршруты по фестивалям и помогает организаторам публиковать 3D-карты мероприятий.</p></header>
    <div class="roles">
      <article class="card pad role">
        <span class="role-ic">${icon('route')}</span><h2>Я посетитель</h2>
        <p>Выберите мероприятие и площадки — ассистент построит маршрут под ваш темп, здоровье и время.</p>
        <ul class="ticks"><li>${icon('check')}Порядок обхода, при котором вы всё успеете</li><li>${icon('check')}Путь без ступеней: лифты и пандусы</li><li>${icon('check')}Подсказки, если начинаете опаздывать</li></ul>
        <div class="btns col"><a class="btn lg" href="#signup-visitor">Зарегистрироваться</a><a class="btn lg sec" href="#">Продолжить как гость</a></div>
        <p class="hint">Есть аккаунт? <a href="#login">Войти</a></p>
      </article>
      <article class="card pad role">
        <span class="role-ic org">${icon('flag')}</span><h2>Я организатор</h2>
        <p>Создайте 3D-карту мероприятия со зданиями и этажами, чтобы гости строили по ней маршруты.</p>
        <ul class="ticks"><li>${icon('check')}3D-редактор: здания, этажи, лестницы, лифты, пандусы</li><li>${icon('check')}Проверка карты перед публикацией</li><li>${icon('check')}Пульт дня: перекрытия, объявления, закрытые площадки</li></ul>
        <div class="btns col"><a class="btn lg" href="#signup-org">Зарегистрироваться как организатор</a><a class="btn lg sec" href="#login-org">Войти</a></div>
      </article>
    </div></div>`;
}

function account(root, app) {
  const u = auth.me(), org = u.org || {};
  let delArmed = false;
  const items = u.type === 'visitor' ? Object.entries(u.plans || {}).map(([id, p]) => [store.get(id), p]).filter(([ev, p]) => ev && visible(ev) && p.sel && p.sel.length) : [];
  root.innerHTML = `<div class="page">
    <header class="page-hd"><span class="eyebrow">${u.type === 'organizer' ? 'Организатор' : 'Посетитель'}</span><h1>${esc(u.name)}</h1><p class="lead">${esc(u.email)}</p></header>
    <div class="acc-grid">
      <section class="card pad"><h2>Профиль</h2><form id="accProf" novalidate>
        <label class="f">Имя${u.type === 'organizer' ? ' контактного лица' : ''}<input id="ac-name" maxlength="60" value="${esc(u.name)}"></label>
        <label class="f">Email<input value="${esc(u.email)}" readonly></label>
        ${u.type === 'organizer' ? `<label class="f">Организация<input id="ac-org" maxlength="60" value="${esc(org.name)}"></label><div class="row2"><label class="f">Телефон<input type="tel" id="ac-phone" maxlength="30" value="${esc(org.phone)}"></label><label class="f">Город<input id="ac-city" maxlength="40" value="${esc(org.city)}"></label></div><label class="f">Сайт<input type="url" id="ac-site" maxlength="120" value="${esc(org.site)}" placeholder="https://"></label><label class="f">О вас<textarea id="ac-about" maxlength="300">${esc(org.about)}</textarea></label>`
        : `<fieldset><legend>Характеристики для маршрута</legend>${charFields('ac', Object.assign({}, DEFP, u.profile))}</fieldset>`}
        <div class="btns"><button class="btn">Сохранить</button></div><p class="err" id="acMsg" role="status"></p></form></section>
      <div class="stack">
        ${u.type === 'visitor' ? `<section class="card pad"><h2>Мои маршруты</h2>${items.length ? `<ul class="list">${items.map(([ev, p]) => `<li><span class="ic-badge">${icon('route')}</span><div style="flex:1"><b>${esc(ev.name)}</b><div class="hint tnum">${esc(fmtDate(ev.date))} · ${p.sel.length} ${plural(p.sel.length, 'место', 'места', 'мест')}</div></div><a class="btn sm" href="#ev-${esc(ev.id)}">Открыть</a></li>`).join('')}</ul>` : `<div class="empty">${icon('route')}<b>Пока пусто</b><a class="link" href="#explore/events">Выберите мероприятие</a> и отметьте места — маршрут сохранится здесь.</div>`}</section>`
        : `<section class="card pad"><h2>Мероприятия</h2><p class="hint">Все ваши мероприятия — в <a href="#org">панели организатора</a>.</p></section>`}
        <section class="card pad"><h2>Смена пароля</h2><form id="accPass" novalidate><label class="f">Текущий пароль<input type="password" id="ap-old" autocomplete="current-password"></label><div class="row2"><label class="f">Новый пароль<input type="password" id="ap-new" autocomplete="new-password"></label><label class="f">Повторите<input type="password" id="ap-new2" autocomplete="new-password"></label></div><button class="btn sec">Сменить пароль</button><p class="err" id="apMsg" role="status"></p></form></section>
        <section class="card pad"><h2>Аккаунт</h2><p class="hint" style="margin-bottom:12px">Создан ${new Date(u.created).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })}.${u.type === 'organizer' ? ' При удалении аккаунта удалятся и все ваши мероприятия.' : ''}</p><div class="btns"><button class="btn sec" id="accOut">${icon('logout')}Выйти</button><button class="btn danger" id="accDel">${icon('trash')}Удалить аккаунт</button></div></section>
      </div>
    </div></div>`;
  const $ = (s) => root.querySelector(s);
  if (u.type === 'visitor') wireChars($('#accProf'), 'ac');
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (e.target.id === 'accProf') {
      const msg = $('#acMsg');
      msg.className = 'err';
      const name = $('#ac-name').value.trim();
      if (!name) return (msg.textContent = 'Укажите имя');
      if (u.type === 'organizer') {
        const site = $('#ac-site').value.trim(), on = $('#ac-org').value.trim();
        if (!on) return (msg.textContent = 'Укажите организацию');
        if (site && !okUrl(site)) return (msg.textContent = 'Сайт должен начинаться с https://');
        u.org = { name: on, phone: $('#ac-phone').value.trim(), city: $('#ac-city').value.trim(), site, about: $('#ac-about').value.trim() };
      } else {
        const c = readChars(e.target, 'ac');
        if (c.err) return (msg.textContent = c.err);
        u.profile = c.p;
      }
      u.name = name;
      try {
        auth.saveUsers();
        msg.className = 'err okm';
        msg.textContent = 'Сохранено';
        app.nav();
      } catch (x) {
        msg.textContent = 'Не удалось сохранить';
      }
    }
    if (e.target.id === 'accPass') {
      const msg = $('#apMsg');
      msg.className = 'err';
      const o = $('#ap-old').value, n1 = $('#ap-new').value, n2 = $('#ap-new2').value;
      try {
        if ((await hashPw(o, u.salt)) !== u.hash) return (msg.textContent = 'Текущий пароль неверный');
        if (n1.length < 6) return (msg.textContent = 'Новый пароль не короче 6 символов');
        if (n1 !== n2) return (msg.textContent = 'Пароли не совпадают');
        u.salt = randHex(16);
        u.hash = await hashPw(n1, u.salt);
        auth.saveUsers();
        e.target.reset();
        msg.className = 'err okm';
        msg.textContent = 'Пароль изменён';
      } catch (x) {
        msg.textContent = x && x.code === 'nocrypto' ? CRYPTO_ERR : 'Не удалось сменить пароль';
      }
    }
  });
  root.addEventListener('click', (e) => {
    if (e.target.closest('#accOut')) app.logout();
    const d = e.target.closest('#accDel');
    if (d) {
      if (!delArmed) {
        delArmed = true;
        d.lastChild.textContent = 'Точно удалить? Нажмите ещё раз';
        return;
      }
      if (u.type === 'organizer') {
        try { store.write((evs) => { for (const k in evs) if (evs[k].owner === u.id) delete evs[k]; }); } catch (x) { /* quota */ }
      }
      delete auth.users[u.id];
      try { auth.saveUsers(); } catch (x) { /* */ }
      app.logout();
    }
  });
  void getStore;
}
