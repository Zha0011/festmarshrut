/* Small shared helpers. Pure functions, no DOM state. */

export const $ = (s, root = document) => root.querySelector(s);
export const $$ = (s, root = document) => [...root.querySelectorAll(s)];

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const fmtD = (m) => {
  m = Math.round(m);
  if (m < 60) return m + ' мин';
  const h = Math.floor(m / 60), r = m % 60;
  return h + ' ч' + (r ? ' ' + r + ' мин' : '');
};
export const clock = (m) => {
  m = ((Math.round(m) % 1440) + 1440) % 1440;
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
};
export const parseT = (s) => {
  const m = /^(\d\d):(\d\d)/.exec(s || '');
  return m ? +m[1] * 60 + +m[2] : null;
};
export const kmh = (v) => (v * 0.06).toFixed(1).replace('.', ',') + ' км/ч';
export const km = (m) => (m >= 1000 ? (m / 1000).toFixed(2).replace('.', ',') + ' км' : Math.round(m) + ' м');
/** set innerHTML only when it changed — avoids layout thrash on the 250 ms tick */
export const setH = (el, h) => {
  if (el && el._h !== h) {
    el.innerHTML = h;
    el._h = h;
  }
};
export const fact = (n) => (n < 2 ? 1 : n * fact(n - 1));
export const plural = (n, a, b, c) => {
  const m = n % 10, h = n % 100;
  return m === 1 && h !== 11 ? a : m >= 2 && m <= 4 && (h < 12 || h > 14) ? b : c;
};
export const ymd = (d) =>
  d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
export const todayStr = () => ymd(new Date());
export const fmtDate = (s, opts) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
  if (!m) return '';
  return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString('ru-RU', opts || { day: 'numeric', month: 'long', year: 'numeric' });
};
export const dateParts = (s) => {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || '');
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  return {
    day: d.getDate(),
    mon: d.toLocaleDateString('ru-RU', { month: 'short' }).replace('.', ''),
    dow: d.toLocaleDateString('ru-RU', { weekday: 'short' }),
    date: d,
  };
};
export const nowMin = () => {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
};
export const newId = (p = 'e') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const okUrl = (s) => /^https?:\/\/[^\s<>"]+$/i.test(s || '');
export const okEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s || '');
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const debounce = (fn, ms) => {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};
/** deterministic PRNG so procedural scenery is stable between visits */
export const rng = (seed) => {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
};
export const hashStr = (str) => {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) || 1;
};
export function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: type || 'application/json' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export const safeName = (s) => String(s || '').replace(/[^\wа-яё -]+/gi, '').trim() || 'event';
export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const isTouch = () => window.matchMedia?.('(pointer: coarse)').matches;
