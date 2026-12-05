/* Route engine — the v1 algorithms (Dijkstra per mode + exhaustive search over the
   visiting order + "how to fit" subset search + live walk simulation with re-planning),
   refactored from globals into a class and extended with:
     • several entrances (start gate / finish gate),
     • floors: vertical edges (stairs / elevator / ramp) live in the same graph,
       their length includes the climb, so time and distance stay honest,
     • accessible modes drop stairs; ramps and elevators remain. */

import { MODES, VERTICAL, kindOf, absZ, typeOf, TYPES, FLOOR_H } from '../core/model.js';
import { fact, fmtD, plural, kmh } from '../core/util.js';

export const ELEVATOR_M = 18; // metre-equivalent of waiting for and riding the elevator, per floor

export function buildModel(ev) {
  const sc = ev.widthM / 1000;
  const NODES = {};
  ev.nodes.forEach((n) => {
    NODES[n.id] = { ...n, floor: n.floor || 0, type: n.k === 'place' ? typeOf(n) : n.type, name: n.n || (n.k === 'gate' ? 'Вход' : n.k === 'place' ? 'Площадка' : 'Точка') };
    NODES[n.id].short = n.s || NODES[n.id].name.slice(0, 12);
    /* opening hours «10:30–18:00»: arriving earlier means waiting, arriving after closing means missing it */
    const hm = /(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/.exec(n.hours || '');
    if (hm) { NODES[n.id].open = +hm[1] * 60 + +hm[2]; NODES[n.id].close = +hm[3] * 60 + +hm[4]; }
    NODES[n.id].icon = n.k === 'place' ? TYPES[NODES[n.id].type].icon : n.k === 'gate' ? 'flag' : 'pin';
  });
  const GATES = ev.nodes.filter((n) => n.k === 'gate').map((n) => n.id);
  const PLACES = ev.nodes.filter((n) => n.k === 'place').map((n) => n.id);
  const EDGES = ev.edges
    .map((e, id) => {
      const A = NODES[e.a], B = NODES[e.b];
      if (!A || !B) return null;
      const kind = kindOf(e, A, B), dz = Math.abs(absZ(A) - absZ(B)), plan = Math.hypot(A.x - B.x, A.y - B.y) * sc;
      let len = e.len;
      if (!len) len = kind === 'elevator' ? ELEVATOR_M * Math.max(1, Math.round(dz / FLOOR_H)) : kind === 'stairs' ? Math.hypot(plan, dz * 1.6) : Math.hypot(plan, dz);
      len = Math.max(1, Math.round(len));
      const st = kind === 'stairs';
      return { ...e, id, kind, st, vertical: VERTICAL.has(kind), name: e.name || (st ? 'Лестница' : kind === 'elevator' ? 'Лифт' : kind === 'ramp' ? 'Пандус' : 'Дорожка'), len, slope: st || kind === 'elevator' ? 0 : (dz / len) * 100 };
    })
    .filter(Boolean);
  const EB = {};
  EDGES.forEach((e) => (EB[e.id] = e));
  const HASZ = ev.nodes.some((n) => n.z || n.floor);
  return { ev, sc, NODES, GATES, PLACES, EDGES, EB, HASZ, multiFloor: new Set(ev.nodes.map((n) => n.floor || 0)).size > 1 };
}

/* ---------- pace ---------- */
/** W&D: situations that slow the pace — [label, pace multiplier, needs rest stops] */
export const COND = {
  pregnant: ['Беременность', 0.85, 1],
  heart: ['Сердце или давление', 0.85, 1],
  breath: ['Астма или одышка', 0.85, 1],
  joints: ['Боль в суставах, травма ноги', 0.8, 0],
  kids: ['С маленькими детьми', 0.8, 0],
  vision: ['Плохое зрение', 0.9, 0],
  bags: ['С тяжёлыми сумками', 0.9, 0],
};
const MIN_V = 25; // m/min = 1.5 km/h: the slowest pace the forecast assumes
export const needsRest = (cond) => (Array.isArray(cond) ? cond : []).some((c) => COND[c] && COND[c][2]);

export function paceParts(p) {
  const r = [];
  const a = +p.age || 30, h = +p.h || 170, w = +p.w || 70;
  r.push(['Возраст ' + a, a < 12 ? 0.8 : a < 60 ? 1 : a < 75 ? 0.85 : 0.7]);
  r.push(['Рост ' + h + ' см, длина шага', Math.min(1.12, Math.max(0.85, h / 170))]);
  const bmi = w / (h / 100) ** 2;
  r.push(['Индекс массы тела ' + bmi.toFixed(1), bmi > 35 ? 0.8 : bmi > 30 ? 0.88 : 1]);
  const M = { free: ['Без ограничений', 1], slow: ['Медленный шаг', 0.7], chair: ['Коляска', 0.85], pram: ['Детская коляска', 0.85] };
  r.push(M[p.mob] || M.free);
  r.push(['Толпа на мероприятии', 0.8]);
  if (p.mode === 'rest') r.push(['Передышки на скамейках', 0.85]);
  (Array.isArray(p.cond) ? p.cond : []).forEach((c) => { if (COND[c]) r.push([COND[c][0], COND[c][1]]); });
  let v = 80; // m/min
  r.forEach((x) => (v *= x[1]));
  if (v < MIN_V) {
    r.push(['Не медленнее 1,5 км/ч', MIN_V / v]);
    v = MIN_V;
  }
  return { v, parts: r, stepFree: !!p.stepFree || p.mob === 'chair' || p.mob === 'pram' };
}

/* how "expensive" an edge is per mode (time is always counted by the real length) */
const rough = (e) => e.surf && e.surf !== 'smooth';
export function edgeCost(e, mode) {
  let k = 1;
  const sl = e.slope || 0;
  switch (mode) {
    case 'comfort': k *= 1 + sl * 0.15; if (e.st) k *= 2.5; if (rough(e)) k *= 1.2; break;
    case 'nostairs': if (sl > 8) k *= 4; else k *= 1 + sl * 0.05; break;
    case 'rest': if (!e.bench && !e.vertical) k *= 1.6; break;
    case 'cargo': if (rough(e)) k *= e.surf === 'tile' ? 1.5 : 2.2; if (e.curb) k *= 1.7; if (e.st) k *= 4; k *= 1 + sl * 0.06; break;
    case 'evening': if (!e.lit) k *= 3; break;
    case 'pram': if (e.narrow) k *= 3; if (e.curb) k *= 2; if (sl > 6) k *= 2.5; if (e.surf === 'grass' || e.surf === 'gravel') k *= 1.8; break;
    case 'safe': if (e.quiet) k *= 3; if (e.xnl) k *= 2.5; if (!e.lit) k *= 1.3; break;
  }
  return e.len * k;
}
export const noStairsMode = (m) => m === 'nostairs' || m === 'pram';

/** Dijkstra context: adjacency for one (stepFree, closed, mode) combination with a per-source cache */
export function makeCtx(M, stepFree, closed, mode) {
  mode = mode || 'fast';
  const adj = {};
  for (const id in M.NODES) adj[id] = [];
  M.EDGES.forEach((e) => {
    if (closed.has(e.id) || ((stepFree || noStairsMode(mode)) && e.st)) return;
    const c = edgeCost(e, mode);
    adj[e.a].push([e.b, c, e.len, e.id]);
    adj[e.b].push([e.a, c, e.len, e.id]);
  });
  const cache = {};
  const dj = (src) => {
    if (cache[src]) return cache[src];
    const d = {}, dd = {}, pr = {}, pe = {}, done = new Set();
    for (const k in M.NODES) d[k] = Infinity;
    d[src] = 0;
    dd[src] = 0;
    /* binary heap of [cost, id] (lazy deletion) */
    const h = [[0, src]];
    const push = (it) => {
      h.push(it);
      for (let i = h.length - 1; i > 0;) {
        const p = (i - 1) >> 1;
        if (h[p][0] <= h[i][0]) break;
        [h[p], h[i]] = [h[i], h[p]];
        i = p;
      }
    };
    const pop = () => {
      const top = h[0], last = h.pop();
      if (h.length) {
        h[0] = last;
        for (let i = 0; ;) {
          const l = 2 * i + 1, r = l + 1;
          let m = i;
          if (l < h.length && h[l][0] < h[m][0]) m = l;
          if (r < h.length && h[r][0] < h[m][0]) m = r;
          if (m === i) break;
          [h[m], h[i]] = [h[i], h[m]];
          i = m;
        }
      }
      return top;
    };
    while (h.length) {
      const [du, u] = pop();
      if (done.has(u) || du > d[u]) continue;
      done.add(u);
      for (const [x, c, l, id] of adj[u])
        if (d[u] + c < d[x] - 1e-9) {
          d[x] = d[u] + c;
          dd[x] = dd[u] + l;
          pr[x] = u;
          pe[x] = id;
          push([d[x], x]);
        }
    }
    return (cache[src] = { d, dd, pr, pe });
  };
  return {
    sp(a, b) {
      if (!M.NODES[a] || !M.NODES[b]) return null;
      const r = dj(a);
      if (r.d[b] === Infinity) return null;
      const n = [b], ed = [];
      let c = b;
      while (c !== a) {
        ed.unshift(r.pe[c]);
        c = r.pr[c];
        n.unshift(c);
      }
      return { d: r.dd[b], c: r.d[b], nodes: n, edges: ed };
    },
  };
}

/** route a beats route b: fewer missed starts, then less lateness, then an earlier finish */
function better(a, b) {
  return a.missed.length < b.missed.length || (a.missed.length === b.missed.length && (a.lateSum < b.lateSum - 1e-6 || (Math.abs(a.lateSum - b.lateSum) < 1e-6 && a.end < b.end - 1e-6)));
}
export function perms(a) {
  if (a.length < 2) return [a.slice()];
  const out = [];
  a.forEach((x, i) => {
    for (const p of perms(a.slice(0, i).concat(a.slice(i + 1)))) out.push([x, ...p]);
  });
  return out;
}

/* ---------- metrics & explanation ---------- */
const pct = (x) => Math.round(x) + '%', mtr = (x) => Math.round(x) + ' м';
const nSt = (n) => n + ' ' + plural(n, 'лестница', 'лестницы', 'лестниц');

export function metrics(M, legs) {
  const R = { dist: 0, stairs: 0, elev: 0, ramps: 0, floors: 0, maxSlope: 0, up: 0, down: 0, rough: 0, curb: 0, unlit: 0, narrow: 0, bench: 0, quiet: 0, xnl: 0, walk: 0 };
  legs.forEach((g) => {
    R.walk += g.walk || 0;
    (g.edges || []).forEach((id, i) => {
      const e = M.EB[id];
      if (!e) return;
      R.dist += e.len;
      if (e.st) R.stairs++;
      else if (e.kind !== 'elevator') R.maxSlope = Math.max(R.maxSlope, e.slope || 0);
      if (e.kind === 'elevator') R.elev++;
      if (e.kind === 'ramp') R.ramps++;
      const A = M.NODES[g.nodes[i]], B = M.NODES[g.nodes[i + 1]];
      if (A.floor !== B.floor) R.floors++;
      const za = absZ(A), zb = absZ(B);
      if (zb > za) R.up += zb - za;
      else R.down += za - zb;
      if (rough(e)) R.rough += e.len;
      if (e.curb) R.curb++;
      if (!e.lit && !e.vertical && e.kind !== 'corridor') R.unlit += e.len;
      if (e.narrow) R.narrow += e.len;
      if (e.bench) R.bench += e.len;
      if (e.quiet) R.quiet += e.len;
      if (e.xnl) R.xnl++;
    });
  });
  R.dist = Math.round(R.dist);
  return R;
}
export function caveats(M, R) {
  const c = [];
  if (R.stairs) c.push(nSt(R.stairs));
  if (M.HASZ && R.maxSlope >= 3) c.push('уклон до ' + pct(R.maxSlope));
  if (R.rough) c.push('неровное покрытие ' + mtr(R.rough));
  if (R.curb) c.push(R.curb + ' ' + plural(R.curb, 'бордюр', 'бордюра', 'бордюров'));
  if (R.unlit) c.push('без освещения ' + mtr(R.unlit));
  if (R.narrow) c.push('узкие проходы ' + mtr(R.narrow));
  if (R.quiet) c.push('безлюдные участки ' + mtr(R.quiet));
  if (R.xnl) c.push(R.xnl + ' ' + plural(R.xnl, 'переход', 'перехода', 'переходов') + ' без светофора');
  return c;
}
/** "why this route" — compares the chosen mode against the fastest one (v1 logic) */
export function explain(M, mode, R, F) {
  const restT = Math.round(R.walk + 2 * Math.floor(R.dist / 300));
  const timeLine = mode === 'rest' ? `Пешком ≈ ${fmtD(R.walk)} с учётом передышек на скамейках.` : `Пешком ≈ ${fmtD(R.walk)}, с короткими остановками ≈ ${fmtD(restT)}.`;
  const cav = caveats(M, R);
  const vert = R.floors ? ` Смена этажей: ${R.floors}${R.elev ? ', лифт ' + R.elev : ''}${R.ramps ? ', пандус ' + R.ramps : ''}${R.stairs ? '' : ''}.` : '';
  if (mode === 'fast') return { head: `Самый короткий путь: ${(R.dist / 1000).toFixed(2).replace('.', ',')} км`, text: timeLine + vert, list: cav.length ? ['На пути: ' + cav.join(', ') + '.', 'Если это неудобно, выберите другой режим.'] : [] };
  const good = [], sl = M.HASZ, acc = ['comfort', 'nostairs', 'pram', 'cargo'].includes(mode);
  const cmp = (a, b, zero, less) => (a === 0 ? (b > 0 || acc ? zero : null) : a < b ? less : null);
  const add = (x) => { if (x) good.push(x); };
  if (acc) add(cmp(R.stairs, F.stairs, 'без лестниц', nSt(R.stairs) + ' вместо ' + F.stairs));
  if (sl && acc) add(R.maxSlope < F.maxSlope - 0.4 || R.maxSlope < 5 ? 'с уклоном до ' + pct(R.maxSlope) : null);
  if (mode === 'rest') add(R.dist ? 'скамейки вдоль ' + pct((R.bench / R.dist) * 100) + ' пути' + (F.dist && F.bench / F.dist < R.bench / R.dist - 0.01 ? ' (вместо ' + pct((F.bench / F.dist) * 100) + ')' : '') : null);
  if (mode === 'cargo' || mode === 'pram' || mode === 'comfort') {
    add(R.rough === 0 ? (F.rough ? 'по ровному покрытию' : null) : R.rough < F.rough ? 'неровного покрытия ' + mtr(R.rough) + ' вместо ' + mtr(F.rough) : null);
    add(R.curb === 0 ? (F.curb ? 'без бордюров' : null) : R.curb < F.curb ? R.curb + ' бордюр. вместо ' + F.curb : null);
  }
  if (mode === 'pram') add(R.narrow === 0 ? (F.narrow ? 'без узких проходов' : null) : R.narrow < F.narrow ? 'узких проходов ' + mtr(R.narrow) + ' вместо ' + mtr(F.narrow) : null);
  if (mode === 'evening') add(R.unlit === 0 ? 'только по освещённым дорожкам' : R.unlit < F.unlit ? 'неосвещённых участков ' + mtr(R.unlit) + ' вместо ' + mtr(F.unlit) : null);
  if (mode === 'safe') {
    add(R.quiet === 0 ? (F.quiet ? 'без безлюдных участков' : 'по людным аллеям') : R.quiet < F.quiet ? 'безлюдных участков ' + mtr(R.quiet) + ' вместо ' + mtr(F.quiet) : null);
    add(R.xnl === 0 ? (F.xnl ? 'все переходы со светофором' : null) : R.xnl < F.xnl ? 'переходов без светофора ' + R.xnl + ' вместо ' + F.xnl : null);
  }
  if (!good.length) {
    [[R.stairs < F.stairs, nSt(R.stairs) + ' вместо ' + F.stairs], [sl && R.maxSlope < F.maxSlope - 0.4, 'уклон до ' + pct(R.maxSlope) + ' вместо ' + pct(F.maxSlope)], [R.rough < F.rough - 5, 'неровного покрытия ' + mtr(R.rough) + ' вместо ' + mtr(F.rough)], [R.unlit < F.unlit - 5, 'неосвещённых участков ' + mtr(R.unlit) + ' вместо ' + mtr(F.unlit)], [R.quiet < F.quiet - 5, 'безлюдных участков ' + mtr(R.quiet) + ' вместо ' + mtr(F.quiet)], [R.narrow < F.narrow - 5, 'узких проходов ' + mtr(R.narrow) + ' вместо ' + mtr(F.narrow)], [R.curb < F.curb, 'бордюров ' + R.curb + ' вместо ' + F.curb]].forEach(([ok, t]) => { if (ok && good.length < 2) good.push(t); });
  }
  const dd = R.dist - F.dist, dt = Math.round(R.walk - F.walk);
  let head;
  if (dd > 5) head = `Этот маршрут длиннее на ${mtr(dd)}${dt > 0 ? ' (+' + fmtD(dt) + ')' : ''}${good.length ? ', но ' + good.join(', ') : ''}.`;
  else if (dd < -5) head = `Этот маршрут на ${mtr(-dd)} короче самого быстрого варианта${good.length ? ' и идёт ' + good.join(', ') : ''}.`;
  else head = good.length ? `Путь совпадает по длине с самым быстрым и идёт ${good.join(', ')}.` : `На этой карте нет участков, которых стоит избегать в режиме «${MODES[mode][0]}», поэтому путь совпадает с самым быстрым.`;
  return { head: 'Почему этот путь', text: head + ' ' + timeLine + vert, list: cav.length ? ['Что осталось на пути: ' + cav.join(', ') + '.'] : [] };
}

/* ---------- the engine ---------- */
export class RouteEngine {
  /**
   * @param {object} ev cleaned event
   * @param {object} S  planner state: sel, vis, start, limit, ret, closed:Set, off:Set, mode,
   *                    age, h, w, mob, rest, stepFree, gate, exit
   */
  constructor(ev, S, M) {
    /* M: a prebuilt model (the district map shares one with the 3D view) */
    this.M = M || buildModel(ev);
    this.S = S;
    this.cur = null;
    this.L = null;
    /* the start may be any node of the graph (a gate, or a point the visitor picked) */
    if (!this.M.NODES[S.gate]) S.gate = this.M.GATES[0] || null;
    if (!this.M.NODES[S.exit]) S.exit = S.gate;
  }
  /** time window of a stop: the plan's own (S.win) wins over the place's schedule */
  win(p) {
    const n = this.M.NODES[p], w = this.S.win && this.S.win[p];
    return w ? { fx: w.fx, open: w.open, close: w.close } : { fx: n.fx, open: n.open, close: n.close };
  }
  /** stops in the visitor's order («Мой порядок») or in the graph's order (the optimiser decides).
      A stop may be any node: a room, or a building entrance chosen on the district map. */
  ordered(ids) {
    const { NODES, PLACES } = this.M, ok = ids.filter((p) => NODES[p]);
    return this.S.ord === 'mine' ? ok : PLACES.filter((p) => ok.includes(p)).concat(ok.filter((p) => !PLACES.includes(p)));
  }
  get ready() {
    return !!(this.M.GATES.length && this.M.PLACES.length);
  }
  pace() {
    return paceParts(this.S);
  }
  baseOpts(mode) {
    const S = this.S, pc = this.pace(), m = mode || S.mode;
    return {
      origin: S.gate, exit: S.exit || S.gate, start: S.start, v: pc.v, limit: S.limit, ret: S.ret, rest: S.rest || needsRest(S.cond),
      sel: this.ordered(S.sel).slice(0, 8),
      stepFree: pc.stepFree || noStairsMode(m), mode: m, ctx: makeCtx(this.M, pc.stepFree, S.closed, m),
    };
  }
  simulate(order, o) {
    const { NODES } = this.M, S = this.S;
    let t = o.start, pos = o.origin, walk = 0, wait = 0, visit = 0, rest = 0, lateSum = 0;
    const legs = [], missed = [];
    order.forEach((p, i) => {
      const r = o.ctx.sp(pos, p), wm = r.d / o.v, arr = t + wm, W = this.win(p), fx = W.fx;
      let w = 0, lb = 0;
      if (fx != null) {
        if (arr <= fx + 0.01) w = Math.max(0, fx - arr);
        else { lb = arr - fx; missed.push(p); lateSum += lb; }
      } else if (W.open != null) {
        if (arr < W.open) w = W.open - arr;
        else if (W.close != null && arr > W.close) { lb = arr - W.close; missed.push(p); lateSum += lb; }
      }
      const vd = S.vis[p], rs = o.rest && i % 2 === 1 && i < order.length - 1 ? 5 : 0;
      legs.push({ to: p, nodes: r.nodes, edges: r.edges, dist: r.d, walk: wm, dep: t, arr, wait: w, vd, rest: rs, lb });
      t = arr + w + vd + rs;
      pos = p;
      walk += wm; wait += w; visit += vd; rest += rs;
    });
    if (o.ret && pos !== o.exit) {
      const r = o.ctx.sp(pos, o.exit);
      if (r) {
        const wm = r.d / o.v;
        legs.push({ to: o.exit, exit: true, nodes: r.nodes, edges: r.edges, dist: r.d, walk: wm, dep: t, arr: t + wm, wait: 0, vd: 0, rest: 0, lb: 0 });
        walk += wm;
        t += wm;
      }
    }
    return { legs, end: t, total: t - o.start, missed, lateSum, walk, wait, visit, rest, order };
  }
  best(pl, o) {
    if (this.S.ord === 'mine') return this.simulate(pl, o);
    let b = null;
    for (const p of perms(pl)) {
      const r = this.simulate(p, o);
      if (!b || better(r, b)) b = r;
    }
    return b;
  }
  /** W&D variants: the k best orders (first = best()), each a different order; my order → one */
  top(pl, o, k = 3) {
    if (this.S.ord === 'mine') return [this.simulate(pl, o)];
    const t = [];
    for (const p of perms(pl)) {
      const r = this.simulate(p, o);
      if (t.length === k && !better(r, t[k - 1])) continue;
      let i = t.length;
      while (i > 0 && better(r, t[i - 1])) i--;
      t.splice(i, 0, r);
      if (t.length > k) t.pop();
    }
    return t;
  }
  optimize(o) {
    const reach = [], unr = [];
    o.sel.forEach((p) => {
      if (!this.S.off.has(p) && o.ctx.sp(o.origin, p) && (!o.ret || o.ctx.sp(p, o.exit))) reach.push(p);
      else unr.push(p);
    });
    /* variants 1/2/3: S.alt picks which one is shown, walked and explained */
    const alts = this.top(reach, o, 3), alt = Math.max(0, Math.min(alts.length - 1, this.S.alt | 0));
    const res = alts[alt], over = res.total > o.limit + 0.5;
    let sug = null;
    if ((over || res.missed.length) && reach.length > 1 && reach.length <= 7) {
      for (let m = 1; m < (1 << reach.length) - 1; m++) {
        const sub = reach.filter((_, i) => (m >> i) & 1), r = this.best(sub, o);
        if (r.missed.length || r.total > o.limit + 0.5) continue;
        if (!sug || r.visit > sug.visit || (r.visit === sug.visit && r.total < sug.total)) sug = r;
      }
      if (sug) sug.drop = reach.filter((p) => !sug.order.includes(p));
    }
    return { res, reach, unr, over, sug, alts, alt, tried: this.S.ord === 'mine' ? 1 : fact(reach.length) };
  }
  why(p, o) {
    const S = this.S;
    if (S.off.has(p)) return 'площадка временно закрыта организатором';
    if (makeCtx(this.M, o.stepFree, new Set(), S.mode).sp(o.origin, p)) return 'проход перекрыт организаторами';
    if (makeCtx(this.M, false, new Set()).sp(o.origin, p)) return o.stepFree ? 'туда ведут только ступени' : 'в режиме «' + MODES[S.mode][0] + '» туда нет пути без лестниц';
    return 'нет пути';
  }
  /** «Распределить всё время»: minutes per stop grow in proportion until the plan fills the limit
      (min 5 min), never adding missed starts; then spare minutes are handed out one by one (W&D) */
  autoVis() {
    const S = this.S, o = this.baseOpts();
    const pl = o.sel.filter((p) => !S.off.has(p) && o.ctx.sp(o.origin, p) && (!o.ret || o.ctx.sp(p, o.exit)));
    if (!pl.length) return;
    /* a session is never given more time than it lasts (S.cap, minutes per stop) */
    const cap = (p) => (S.cap && S.cap[p]) || Infinity;
    const w = {};
    pl.forEach((p) => (w[p] = Math.min(cap(p), S.vis[p] || 20)));
    pl.forEach((p) => (S.vis[p] = w[p]));
    const order = this.best(pl, o).order;
    const set = (k) => pl.forEach((p) => (S.vis[p] = Math.min(cap(p), Math.max(5, Math.floor(w[p] * k)))));
    set(0);
    const m0 = this.simulate(order, o).missed.length;
    const ok = () => { const r = this.simulate(order, o); return r.total <= o.limit + 0.01 && r.missed.length <= m0; };
    if (!ok()) return; // even 5 minutes everywhere does not fit: keep the floor
    let lo = 0, hi = 40;
    set(hi);
    if (ok()) lo = hi;
    else for (let i = 0; i < 32; i++) { const k = (lo + hi) / 2; set(k); if (ok()) lo = k; else hi = k; }
    set(lo);
    for (let grew = true, guard = 0; grew && guard < 2000; guard++) {
      grew = false;
      for (const p of order) { if (S.vis[p] >= cap(p)) continue; S.vis[p]++; if (ok()) grew = true; else S.vis[p]--; }
    }
  }
  compute() {
    if (!this.ready) { this.cur = null; return; }
    if (this.S.auto && !this.L) this.autoVis();
    const o = this.baseOpts();
    this.cur = { o, r: this.optimize(o), f: this.S.mode === 'fast' ? null : this.optimize(this.baseOpts('fast')) };
  }
  legGeo(g) {
    const { NODES, EB, EDGES } = this.M;
    g.segs = [];
    for (let i = 1; i < g.nodes.length; i++) {
      const a = g.nodes[i - 1], b = g.nodes[i];
      const e = (g.edges && EB[g.edges[i - 1]]) || EDGES.filter((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a)).sort((x, y) => x.len - y.len)[0];
      g.segs.push({ a: NODES[a], b: NODES[b], bn: b, len: e.len, eid: e.id });
    }
    return g;
  }
  /** position along a leg (metres walked) → plan point + floor interpolation */
  posAt(g, al) {
    let acc = 0;
    for (const s of g.segs) {
      if (al <= acc + s.len) {
        const f = s.len ? (al - acc) / s.len : 1;
        return { x: s.a.x + (s.b.x - s.a.x) * f, y: s.a.y + (s.b.y - s.a.y) * f, f, seg: s, rem: acc + s.len - al };
      }
      acc += s.len;
    }
    const n = this.M.NODES[g.to];
    return { x: n.x, y: n.y, f: 1, seg: null, node: n, rem: 0 };
  }
  legs() {
    if (this.L) return this.L.legs;
    if (!this.cur) return [];
    return this.cur.r.res.legs.map((g) => this.legGeo({ ...g }));
  }

  /* ---------- live walk (demo simulation, v1 behaviour) ---------- */
  startWalk(factor) {
    this.compute();
    if (!this.cur || !this.cur.r.res.legs.length) return false;
    const o = this.cur.o;
    this.L = {
      t: o.start, start0: o.start, deadline: o.start + this.S.limit, i: 0, ph: 'walk', along: 0, left: 0, f: factor, vp: o.v, vm: null, wd: 0, wt: 0,
      meas: [], done: [], legs: this.cur.r.res.legs.map((g) => this.legGeo({ ...g })), run: true, cand: null,
      msg: 'Прогулка началась. Ассистент замеряет скорость каждые 5 минут ходьбы.', end: null,
    };
    return true;
  }
  stopWalk() {
    this.L = null;
    this.compute();
  }
  project(v) {
    const L = this.L, { NODES } = this.M;
    let t = L.t;
    const late = [];
    for (let k = L.i; k < L.legs.length; k++) {
      const g = L.legs[k];
      if (k === L.i && L.ph !== 'walk') {
        t += L.left + (L.ph === 'wait' ? g.vd + g.rest : L.ph === 'visit' ? g.rest : 0);
        continue;
      }
      t += (k === L.i ? g.dist - L.along : g.dist) / v;
      if (g.exit) continue;
      const { fx, open: op } = this.win(g.to);
      if (fx != null) {
        if (t < fx) t = fx;
        else if (t > fx + 0.5) late.push([g.to, t - fx]);
      } else if (op != null && t < op) t = op;
      t += g.vd + g.rest;
    }
    return { end: t, late };
  }
  replanCalc(v, sel, full) {
    const L = this.L, g = L.legs[L.i];
    if (!g) return null;
    let origin, start, keep, prefix = null;
    if (L.ph === 'walk') {
      const p = this.posAt(g, L.along);
      origin = p.seg ? p.seg.bn : g.to;
      start = L.t + p.rem / v;
      keep = L.i;
      prefix = { pt: { x: p.x, y: p.y, floor: p.seg ? p.seg.b.floor : 0, z: p.seg ? p.seg.b.z : 0 }, a: p.seg ? p.seg.a : null, f: p.f, rem: p.rem };
    } else {
      origin = g.to;
      start = L.t + L.left + (L.ph === 'wait' ? g.vd + g.rest : L.ph === 'visit' ? g.rest : 0);
      keep = L.i + 1;
    }
    const base = sel || L.legs.slice(keep).map((x) => x.to);
    const rem = this.ordered(base).filter((p) => !L.done.includes(p) && !(L.ph !== 'walk' && p === g.to));
    const o = Object.assign(this.baseOpts(), { origin, start, v, sel: rem });
    o.limit = L.deadline - start;
    const r = this.optimize(o);
    let plan = r.res, drop = r.unr.slice();
    if (!full && (r.over || r.res.missed.length) && r.sug) {
      plan = r.sug;
      drop = drop.concat(r.sug.drop);
    }
    if (prefix && !plan.legs.length) return null;
    return { plan, drop, keep, prefix, origin, i: L.i, ph: L.ph };
  }
  applyCand() {
    const L = this.L, c = L.cand;
    if (!c) return;
    const nl = c.plan.legs.map((g) => this.legGeo({ ...g }));
    if (c.prefix && nl.length) {
      const g = nl[0];
      if (c.prefix.rem > 0.01) {
        /* the walker is mid-edge: keep a synthetic segment from the current spot */
        const A = c.prefix.a, B = this.M.NODES[c.origin];
        const pt = A ? { ...B, x: c.prefix.pt.x, y: c.prefix.pt.y, z: (A.z || 0) + ((B.z || 0) - (A.z || 0)) * c.prefix.f, floor: c.prefix.f < 0.5 ? A.floor : B.floor, _lerp: { a: A, b: B, f: c.prefix.f } } : c.prefix.pt;
        g.segs.unshift({ a: pt, b: B, bn: c.origin, len: c.prefix.rem });
        g.dist += c.prefix.rem;
        g.dep = L.t;
        g.walk = g.arr - g.dep;
      }
    }
    L.legs = L.legs.slice(0, c.keep).concat(nl);
    if (c.prefix) L.along = 0;
    if (L.i >= L.legs.length && L.ph === 'walk') L.ph = 'done';
    L.msg = 'Маршрут перестроен' + (c.drop.length ? ': без «' + c.drop.map((p) => this.M.NODES[p].name).join('», «') + '»' : '') + '.';
    this.S.sel = this.S.sel.filter((p) => !c.drop.includes(p));
    L.cand = null;
    return true;
  }
  measure() {
    const L = this.L, v = L.wd / L.wt;
    L.vm = v;
    L.meas.push({ t: L.t, v });
    L.wd = L.wt = 0;
    const pr = this.project(v);
    L.cand = null;
    if (pr.end > L.deadline + 0.5 || pr.late.length) L.cand = this.replanCalc(v);
  }
  tick(dt) {
    const L = this.L, { NODES } = this.M;
    let guard = 0;
    while (dt > 1e-9 && L.ph !== 'done' && guard++ < 60) {
      const g = L.legs[L.i];
      if (!g) { L.ph = 'done'; break; }
      if (L.ph === 'walk') {
        const v = L.vp * L.f, need = Math.max(0, (g.dist - L.along) / v), s = Math.min(dt, need);
        L.along += v * s; L.wd += v * s; L.wt += s; L.t += s; dt -= s;
        if (L.wt >= 5) this.measure();
        if (L.legs[L.i] !== g) continue;
        if (L.along >= g.dist - 1e-6) {
          L.along = g.dist;
          if (g.exit && L.i === L.legs.length - 1) { L.ph = 'done'; break; }
          if (g.exit) { L.i++; L.along = 0; continue; }
          const W = this.win(g.to), fx = W.fx ?? W.open;
          if (fx != null && L.t < fx) { L.ph = 'wait'; L.left = fx - L.t; }
          else { L.ph = 'visit'; L.left = g.vd; }
        }
      } else {
        const s = Math.min(dt, L.left);
        L.left -= s; L.t += s; dt -= s;
        if (L.left <= 1e-9) {
          if (L.ph === 'wait') { L.ph = 'visit'; L.left = g.vd; }
          else if (L.ph === 'visit' && g.rest) { L.done.push(g.to); L.ph = 'rest'; L.left = g.rest; }
          else {
            if (L.ph === 'visit') L.done.push(g.to);
            L.i++; L.along = 0;
            L.ph = L.i < L.legs.length ? 'walk' : 'done';
          }
        }
      }
    }
    if (L.ph === 'done' && L.end == null) L.end = L.t;
    if (L.cand && (L.ph === 'done' || L.cand.i !== L.i || L.cand.ph !== L.ph)) L.cand = L.ph === 'done' ? null : this.replanCalc(L.vm || L.vp);
  }
  /** current walker position (plan point + floor + node refs for 3D interpolation) */
  walkerPos() {
    const L = this.L;
    if (!L) return null;
    const g = L.legs[Math.min(L.i, L.legs.length - 1)];
    if (!g) return null;
    if (L.ph === 'walk' || L.ph === 'done') {
      const p = this.posAt(g, L.ph === 'done' ? g.dist : L.along);
      return p.seg ? { a: p.seg.a, b: p.seg.b, f: p.f } : { a: p.node, b: p.node, f: 0 };
    }
    const n = this.M.NODES[g.to];
    return { a: n, b: n, f: 0 };
  }
  liveChange() {
    const c = this.replanCalc(this.L.vm || this.L.vp, this.S.sel, true);
    if (c) {
      this.L.cand = c;
      this.applyCand();
    }
  }
}

export const describeVertical = (M, e, fromId) => {
  const A = M.NODES[fromId], B = M.NODES[e.a === fromId ? e.b : e.a];
  const dir = B.floor > A.floor ? 'вверх' : B.floor < A.floor ? 'вниз' : '';
  const what = e.kind === 'elevator' ? 'Лифт' : e.kind === 'ramp' ? 'Пандус' : 'Лестница';
  return { what, dir, to: B.floor, from: A.floor };
};
export { kmh };
