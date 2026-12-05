/* Shared UI helpers: icons, toasts, event cards, the 2D plan renderer. */
import { esc, fmtDate, dateParts, plural } from '../core/util.js';
import { CATS, TYPES, timeRange, typeOf, kindOf, rectCorners, floorName, canEdit, placesOf } from '../core/model.js';
import { stats } from '../core/storage.js';

export const icon = (id, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="#i-${id}"/></svg>`;

export function toast(msg, bad) {
  const box = document.getElementById('toasts');
  const t = document.createElement('div');
  t.className = 'toast' + (bad ? ' bad' : '');
  t.innerHTML = icon(bad ? 'alert' : 'check') + '<span>' + esc(msg) + '</span>';
  box.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'opacity .3s, transform .3s';
    t.style.opacity = '0';
    t.style.transform = 'translateY(8px)';
    setTimeout(() => t.remove(), 320);
  }, bad ? 5200 : 3200);
}

export const CAT_COLOR = { music: '#E0582F', it: '#3D7BD9', culture: '#B0703A', food: '#D99A1E', science: '#5B5BD6', books: '#8A63D2', art: '#D5487F', sport: '#23845A', other: '#7D6E62' };
export const CAT_ICON = { music: 'mic', it: 'chip', culture: 'orn', food: 'cup', science: 'star', books: 'spark', art: 'camera', sport: 'walk', other: 'pin' };

export const placeCount = (ev) => placesOf(ev).length;
export const levelsOf = (ev) => [...new Set(ev.nodes.map((n) => n.floor || 0))].sort((a, b) => a - b);
export function accessInfo(ev) {
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  let elev = 0, ramps = 0, stairs = 0;
  ev.edges.forEach((e) => {
    const k = kindOf(e, N[e.a], N[e.b]);
    if (k === 'elevator') elev++;
    else if (k === 'ramp') ramps++;
    else if (k === 'stairs') stairs++;
  });
  return { elev, ramps, stairs };
}
export const popularity = (ev) => (ev.popularity || 0) + ((stats()[ev.id] || {}).v || 0) * 10 + ((stats()[ev.id] || {}).w || 0) * 25;

/* ---------- 2D plan (SVG) — card previews, live-control view, WebGL fallback ---------- */
export function planSVG(ev, o = {}) {
  const N = {};
  ev.nodes.forEach((n) => (N[n.id] = n));
  const level = o.level ?? 0;
  const onL = (n) => (n.floor || 0) === level;
  const cl = new Set(o.closed || []), off = new Set(o.off || []), sel = new Set(o.sel || []), order = o.order || [];
  let h = '';
  ev.zones.forEach((z) => {
    const cls = 'pz-' + z.k;
    h += z.round
      ? `<ellipse class="${cls}" cx="${z.x}" cy="${z.y}" rx="${z.w / 2}" ry="${z.h / 2}" transform="rotate(${z.rot || 0} ${z.x} ${z.y})"/>`
      : `<rect class="${cls}" x="${z.x - z.w / 2}" y="${z.y - z.h / 2}" width="${z.w}" height="${z.h}" rx="6" transform="rotate(${z.rot || 0} ${z.x} ${z.y})"/>`;
  });
  ev.buildings.forEach((b) => {
    const has = level >= b.levels[0] && level <= b.levels[1];
    const pts = rectCorners(b).map((p) => p.join(',')).join(' ');
    h += `<polygon class="pb${has ? '' : ' ghost'}" points="${pts}"/>`;
  });
  ev.edges.forEach((e, i) => {
    const a = N[e.a], b = N[e.b];
    if (!a || !b) return;
    if (!onL(a) && !onL(b)) return;
    const k = kindOf(e, a, b);
    const vert = (a.floor || 0) !== (b.floor || 0);
    h += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="pe k-${k}${vert ? ' vert' : ''}${cl.has(i) ? ' cl' : ''}"/>`;
  });
  if (o.route) {
    o.route.forEach((g) => {
      const pts = [];
      g.nodes.forEach((id) => { const n = N[id]; if (n && onL(n)) pts.push(n.x + ',' + n.y); else if (pts.length) { h += `<polyline class="pr" points="${pts.join(' ')}"/>`; pts.length = 0; } });
      if (pts.length > 1) h += `<polyline class="pr" points="${pts.join(' ')}"/>`;
    });
  }
  ev.nodes.forEach((n) => {
    if (!onL(n)) return;
    if (n.k === 'gate') h += `<rect class="pg" x="${n.x - 13}" y="${n.y - 13}" width="26" height="26" rx="7"/>`;
    else if (n.k === 'place') {
      const t = TYPES[typeOf(n)] || TYPES.other, i = order.indexOf(n.id);
      h += `<g class="pp${sel.has(n.id) ? ' on' : ''}${off.has(n.id) ? ' off' : ''}${i >= 0 ? ' inr' : ''}" data-id="${esc(n.id)}" style="--c:${t.color}"><circle cx="${n.x}" cy="${n.y}" r="${o.big ? 17 : 22}"/>${o.labels ? `<text x="${n.x}" y="${n.y + 5}" class="pn">${i >= 0 ? i + 1 : off.has(n.id) ? '×' : ''}</text><text x="${n.x}" y="${n.y + (o.big ? 34 : 40)}" class="pl">${esc(n.s || n.n)}</text>` : ''}</g>`;
    } else if (n.type && o.labels) h += `<circle class="pc" cx="${n.x}" cy="${n.y}" r="7"/>`;
  });
  return `<svg class="plan${o.cls ? ' ' + o.cls : ''}" viewBox="0 0 1000 620" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Схема: ${esc(floorName(ev, level))}">${h}</svg>`;
}

/* ---------- event card ---------- */
export function eventCard(ev, o = {}) {
  const d = dateParts(ev.date), np = placeCount(ev), lv = levelsOf(ev), acc = accessInfo(ev), color = CAT_COLOR[ev.category];
  const feats = [];
  if (lv.length > 1) feats.push(`<span class="pill">${icon('layers')}${lv.length} ${plural(lv.length, 'уровень', 'уровня', 'уровней')}</span>`);
  if (acc.elev || acc.ramps) feats.push(`<span class="pill ok">${icon('access')}Без ступеней</span>`);
  if (ev.notice) feats.push(`<span class="pill warn">${icon('bell')}Объявление</span>`);
  return `<article class="ev-card${o.wide ? ' wide' : ''}" style="--cat:${color}">
    <a class="ev-media" href="#event-${esc(ev.id)}" aria-label="${esc(ev.name)}">
      ${planSVG(ev, { cls: 'mini' })}
      ${d ? `<span class="ev-date"><b>${d.day}</b><span>${esc(d.mon)}</span></span>` : ''}
      <span class="ev-cat">${icon(CAT_ICON[ev.category] || 'pin')}${esc(CATS[ev.category])}</span>
      ${!ev.published ? '<span class="ev-draft pill bad">Черновик</span>' : ''}
    </a>
    <div class="ev-body">
      <h3><a href="#event-${esc(ev.id)}">${esc(ev.name)}</a></h3>
      <p class="ev-where">${icon('pin')}<span>${esc([ev.place, ev.city].filter(Boolean).join(', ') || 'Место не указано')}</span></p>
      <p class="ev-when tnum">${icon('clock')}<span>${esc(fmtDate(ev.date, { day: 'numeric', month: 'long' }) || 'Дата не указана')} · ${timeRange(ev)}</span></p>
      <div class="ev-feats"><span class="pill">${icon('pin')}${np} ${plural(np, 'площадка', 'площадки', 'площадок')}</span>${feats.join('')}</div>
      <div class="ev-act">
        <a class="btn sm" href="#ev-${esc(ev.id)}">${icon('route')}Маршрут</a>
        <a class="btn sm sec" href="#event-${esc(ev.id)}">${icon('cube')}3D-карта</a>
        ${canEdit(ev) ? `<a class="btn sm ghost" href="#edit-${esc(ev.id)}">${icon('edit')}</a>` : ''}
      </div>
    </div>
  </article>`;
}

export function icsFor(ev) {
  const d = ev.date.replace(/-/g, ''), tm = (m) => String(Math.floor(m / 60)).padStart(2, '0') + String(m % 60).padStart(2, '0') + '00';
  const e = ev.endT != null && ev.endT > ev.start ? ev.endT : Math.min(ev.start + 120, 1439);
  const x = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => '\\' + c).replace(/\r?\n/g, '\\n');
  const now = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Festmarshrut//RU', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT', 'UID:' + ev.id + '@festmarshrut', 'DTSTAMP:' + now, 'DTSTART:' + d + 'T' + tm(ev.start), 'DTEND:' + d + 'T' + tm(e), 'SUMMARY:' + x(ev.name), 'LOCATION:' + x([ev.place, ev.city].filter(Boolean).join(', ')), 'DESCRIPTION:' + x([ev.desc, ev.link].filter(Boolean).join(' ')), 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
}

/** lazy 3D loader; null when WebGL is unavailable */
let mvMod = null;
export async function loadMapView() {
  if (!mvMod) mvMod = await import('../three/MapView.js');
  return mvMod.webglSupported() ? mvMod.MapView : null;
}
export const theme = () => (document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
