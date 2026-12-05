/* Shared markup of the planners (archived festival planner and «Мой план» on the district map):
   the v1 timeline, the pace breakdown and the limit verdict. */
import { esc, fmtD, clock, kmh } from '../core/util.js';
import { TYPES } from '../core/model.js';
import { paceParts } from '../nav/engine.js';
import { icon } from './ui.js';

export function verdict(diff) {
  return Math.abs(diff) < 0.5 ? ['ok', 'Точно в срок'] : diff > 0 ? ['ok', 'В запасе ' + fmtD(diff)] : ['bad', 'Перебор ' + fmtD(-diff)];
}
export function paceHTML(p) {
  const pc = paceParts(p);
  return `<div class="pace-hd"><span>Ваш темп на мероприятии</span><b class="tnum">${kmh(pc.v)}</b></div><ul class="tnum">${pc.parts.map((x) => `<li><span>${esc(x[0])}</span><span>×${x[1].toFixed(2).replace('.', ',')}</span></li>`).join('')}</ul>${pc.stepFree ? `<div class="pace-sf">${icon('access')}Маршрут строится без ступеней</div>` : ''}`;
}
/* the v1 timeline: visits as blocks, walking dashed, waiting hatched, overflow red */
export function scaleHTML(legs, start, limit, now, N) {
  const segs = [];
  let end = start;
  legs.forEach((g) => {
    if (g.arr - g.dep > 0.05) segs.push({ s: g.dep, e: g.arr, k: 'walk', lb: 'пешком ' + fmtD(g.arr - g.dep) });
    if (g.wait > 0.05) segs.push({ s: g.arr, e: g.arr + g.wait, k: 'wait', lb: 'ожидание ' + fmtD(g.wait) });
    if (!g.exit) {
      const vs = g.arr + g.wait;
      segs.push({ s: vs, e: vs + g.vd, k: 'visit', lb: N[g.to].short, full: N[g.to].name, c: (TYPES[N[g.to].type] || TYPES.other).color });
      if (g.rest) segs.push({ s: vs + g.vd, e: vs + g.vd + g.rest, k: 'rest', lb: 'отдых' });
      end = vs + g.vd + g.rest;
    } else end = g.arr;
  });
  const mx = Math.max(end - start, limit, 1), LIM = start + limit, pc = (m) => Math.max(0, Math.min(100, ((m - start) / mx) * 100));
  const parts = [];
  segs.forEach((sg) => {
    if (sg.s < LIM - 1e-9 && sg.e > LIM + 1e-9) {
      parts.push({ ...sg, e: LIM });
      parts.push({ ...sg, s: LIM, over: 1, cut: 1 });
    } else parts.push({ ...sg, over: sg.s >= LIM - 1e-9 ? 1 : 0 });
  });
  let h = '<div class="scale"><div class="track">';
  if (end > LIM + 0.5) h += `<div class="overz" style="left:${pc(LIM).toFixed(2)}%;right:0"></div>`;
  parts.forEach((p) => {
    const l = pc(p.s), w = pc(p.e) - l;
    if (w <= 0.05) return;
    const past = now != null && p.e <= now + 1e-6;
    h += `<div class="sg ${p.k}${p.over ? ' over' : ''}${past ? ' past' : ''}" style="left:${l.toFixed(2)}%;width:${w.toFixed(2)}%${p.c ? ';--c:' + p.c : ''}" title="${clock(p.s)}–${clock(p.e)} · ${esc(p.full || p.lb)}">${p.k === 'visit' && !p.cut && w > 10 ? `<span>${esc(p.lb)}</span>` : ''}</div>`;
  });
  const lp = pc(LIM);
  h += `<div class="limk${lp > 70 ? ' r' : ''}" style="left:${lp.toFixed(2)}%"><b>лимит ${clock(LIM)}</b></div>`;
  if (now != null) h += `<div class="nowk" style="left:${pc(now).toFixed(2)}%" title="сейчас ${clock(now)}"></div>`;
  const step = [10, 15, 20, 30, 60, 120, 240].find((s) => mx / s <= 5) || 480;
  h += '</div><div class="tticks">';
  for (let m = 0; m <= mx + 0.01; m += step) {
    const p = pc(start + m);
    if (p > 86 && m > 0) break;
    h += `<span style="left:${p.toFixed(2)}%">${clock(start + m)}</span>`;
  }
  h += `<span class="end" style="left:100%">${clock(start + mx)}</span></div></div>`;
  h += `<div class="tl-lg"><span><i class="v"></i>Визит</span><span><i class="w"></i>Переход</span><span><i class="t"></i>Ожидание</span>${segs.some((s) => s.k === 'rest') ? '<span><i class="r"></i>Отдых</span>' : ''}${end > LIM + 0.5 ? '<span><i class="o"></i>Перебор</span>' : ''}</div>`;
  return h;
}
