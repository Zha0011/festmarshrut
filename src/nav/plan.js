/* «Мой план» on the district map: the visitor's stops (event sessions, rooms, buildings)
   turned into route-engine state. No DOM here — the panel lives in views/plan.js.

   A stop is a node of the district graph. A session of up to 2 hours is something to be on
   time for (fixed start, the whole session); a longer one is open «from … to …» and gets
   30 minutes by default. One stop per node, one date per plan, at most 8 stops. */
import { getDistrictEvent, todayISO, onDay, fmtDate } from '../district/events.js';

export const MAX_STOPS = 8;
export const SHORT_SESSION = 120;
const FAR_M = 60;

export function emptyPlan() {
  return { date: null, stops: [], from: null, start: null, limit: 180, mode: 'fast', ord: 'auto', auto: false, ret: false, alt: 0 };
}

/** where a session / room / building is in the graph: { node, title, ev?, i?, win?, min, date? } or { err } */
function stopOf(nav, item, now) {
  const M = nav.M;
  if (item.ev != null) {
    const ev = getDistrictEvent(item.ev), s = ev && ev.sessions[item.i];
    if (!s) return { err: 'Сеанс не найден.' };
    const r = nav.resolve(s.place);
    if (!r || (r.off || 0) > FAR_M) return { err: 'Место этого сеанса не связано с дорожками на карте.' };
    const len = s.end - s.start, short = len <= SHORT_SESSION;
    const date = onDay(ev, todayISO(now)) ? todayISO(now) : ev.date;
    return { node: r.id, title: s.title, ev: ev.id, i: item.i, win: short ? { fx: s.start } : { open: s.start, close: s.end }, min: short ? len : 30, cap: len, date };
  }
  if (item.node) {
    const n = M.NODES[item.node];
    return n ? { node: n.id, title: n.name, min: n.v || 20 } : { err: 'Место не найдено.' };
  }
  if (item.b) {
    const b = M.ev.buildings.find((x) => x.id === item.b), r = b && nav.resolve({ b: item.b });
    return r ? { node: r.id, title: b.short || b.name, min: 20 } : { err: 'У этого здания нет входа на карте.' };
  }
  return { err: 'Непонятно, что добавить.' };
}

/** add a stop; returns { ok, msg?, replaced? } and changes the plan only when ok */
export function addStop(plan, nav, item, now = new Date()) {
  const s = stopOf(nav, item, now);
  if (s.err) return { ok: false, msg: s.err };
  if (s.date && plan.date && s.date !== plan.date && plan.stops.some((x) => x.ev)) return { ok: false, msg: `В плане уже события на ${fmtDate(plan.date)}. Очистите план, чтобы планировать другой день.` };
  const { date, ...stop } = s;
  const at = plan.stops.findIndex((x) => x.node === stop.node);
  if (at >= 0) {
    const old = plan.stops[at];
    plan.stops[at] = stop;
    if (date) plan.date = date;
    return { ok: true, replaced: old.title, msg: `«${stop.title}» заменил «${old.title}»: в одном месте — одна остановка.` };
  }
  if (plan.stops.length >= MAX_STOPS) return { ok: false, msg: `В плане уже ${MAX_STOPS} остановок — это максимум. Уберите одну, чтобы добавить новую.` };
  plan.stops.push(stop);
  if (date) plan.date = date;
  return { ok: true, msg: `«${stop.title}» в плане.` };
}

export function removeStop(plan, node) {
  plan.stops = plan.stops.filter((x) => x.node !== node);
  if (!plan.stops.some((x) => x.ev)) plan.date = null;
}

/**
 * W&D «Выбор на карте»: a tap adds the place as the next stop of «Мой порядок», a second tap
 * on the same place removes it. An event marker ({ ev } without i) means its first session that
 * has not ended yet (on the plan's day), else its first session.
 * @returns {{ok:boolean, msg?:string, removed?:boolean}}
 */
export function tapStop(plan, nav, item, now = new Date()) {
  if (item.ev != null && item.i == null) {
    const ev = getDistrictEvent(item.ev);
    if (!ev) return { ok: false, msg: 'Событие не найдено.' };
    const t = now.getHours() * 60 + now.getMinutes(), today = onDay(ev, todayISO(now));
    const i = ev.sessions.findIndex((s) => !today || s.end > t);
    item = { ev: item.ev, i: Math.max(0, i) };
  }
  const s = stopOf(nav, item, now);
  if (s.err) return { ok: false, msg: s.err };
  plan.ord = 'mine';
  if (plan.stops.some((x) => x.node === s.node)) {
    const old = plan.stops.find((x) => x.node === s.node);
    removeStop(plan, s.node);
    return { ok: true, removed: true, msg: `«${old.title}» убрано из плана.` };
  }
  const r = addStop(plan, nav, item, now);
  return r.ok ? { ok: true, msg: `${plan.stops.length}. ${s.title}` } : r;
}

export function moveStop(plan, node, dir) {
  const i = plan.stops.findIndex((x) => x.node === node), j = i + dir;
  if (i < 0 || j < 0 || j >= plan.stops.length) return;
  [plan.stops[i], plan.stops[j]] = [plan.stops[j], plan.stops[i]];
}

/** today: now rounded up to 5 min; another day: 20 min before the earliest session; else 10:00 */
export function defaultStart(plan, now = new Date()) {
  if (!plan.date) return 600;
  if (plan.date === todayISO(now)) return Math.ceil((now.getHours() * 60 + now.getMinutes()) / 5) * 5;
  const t = plan.stops.map((x) => x.win && (x.win.fx ?? x.win.open)).filter((x) => x != null);
  return t.length ? Math.max(0, Math.min(...t) - 20) : 600;
}

/** route-engine state for the plan; { S } or { err } when the start cannot be placed on the graph */
export function engineState(plan, profile, nav, now = new Date()) {
  if (!plan.from) return { err: 'Не выбрано, откуда вы идёте.' };
  const r = nav.resolve(plan.from);
  if (!r) return { err: 'Не удалось найти точку старта на карте.' };
  if ((r.off || 0) > FAR_M) return { err: `Точка старта в ${Math.round(r.off)} м от ближайшей пешеходной дорожки на карте. Выберите точку ближе к дорожкам.` };
  const S = {
    age: profile.age, h: profile.h, w: profile.w, mob: profile.mob, stepFree: !!profile.stepFree, rest: !!profile.rest, cond: Array.isArray(profile.cond) ? profile.cond : [],
    sel: plan.stops.map((x) => x.node), vis: {}, win: {}, cap: {},
    start: plan.start ?? defaultStart(plan, now), limit: plan.limit, ret: !!plan.ret,
    closed: new Set(), off: new Set(), mode: plan.mode, ord: plan.ord, auto: !!plan.auto, alt: plan.alt | 0, gate: r.id, exit: r.id,
  };
  plan.stops.forEach((x) => { S.vis[x.node] = x.min; if (x.win) S.win[x.node] = x.win; if (x.cap) S.cap[x.node] = x.cap; });
  return { S };
}

/** a saved plan back from storage; stops whose place no longer exists are dropped */
export function restorePlan(raw, nav) {
  const p = Object.assign(emptyPlan(), raw && typeof raw === 'object' ? raw : {});
  p.stops = (Array.isArray(p.stops) ? p.stops : []).filter((x) => x && nav.M.NODES[x.node]).slice(0, MAX_STOPS);
  /* sessions keep their current length as the auto-time cap (also for plans saved before it existed) */
  p.stops.forEach((x) => {
    const s = x.ev != null && getDistrictEvent(x.ev)?.sessions[x.i];
    if (s) { x.cap = s.end - s.start; x.min = Math.min(x.min, x.cap); }
  });
  if (!p.stops.some((x) => x.ev)) p.date = null;
  return p;
}
