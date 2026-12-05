/* Point-to-point directions on the district graph: A* (straight-line heuristic,
   admissible because no edge costs less than its plan length), then turn-by-turn
   instructions from the geometry of the found path. Nothing is invented: if the
   graph has no path, the answer says so instead of drawing a straight line. */
import { buildModel, edgeCost, noStairsMode } from './engine.js';

const TURN_DEG = 38;
const GENERIC = /^(Дорожка|Проход|Коридор|Пешеходная дорожка|Вело-пешеходная дорожка|Тротуар|Проезд|Пешеходный переход|К лестнице|К лифту|К остановке|Кольцевой коридор)$/;

export function makeNav(ev) {
  const M = buildModel(ev);
  const deg = {};
  M.EDGES.forEach((e) => { deg[e.a] = (deg[e.a] || 0) + 1; deg[e.b] = (deg[e.b] || 0) + 1; });
  const adjCache = new Map();
  const adjFor = (stepFree, mode) => {
    const k = (stepFree ? 1 : 0) + ':' + mode;
    if (adjCache.has(k)) return adjCache.get(k);
    const adj = {};
    for (const id in M.NODES) adj[id] = [];
    M.EDGES.forEach((e) => {
      if ((stepFree || noStairsMode(mode)) && e.st) return;
      const c = edgeCost(e, mode);
      adj[e.a].push([e.b, c, e.id]);
      adj[e.b].push([e.a, c, e.id]);
    });
    adjCache.set(k, adj);
    return adj;
  };
  const outdoorIds = Object.keys(M.NODES).filter((id) => !M.NODES[id].b && M.NODES[id].k !== 'gate');

  function astar(a, b, { stepFree = false, mode = 'fast' } = {}) {
    if (!M.NODES[a] || !M.NODES[b]) return null;
    const adj = adjFor(stepFree, mode), B = M.NODES[b];
    const h = (id) => { const n = M.NODES[id]; return Math.hypot(n.x - B.x, n.y - B.y) * M.sc; };
    const g = { [a]: 0 }, pr = {}, pe = {}, closed = new Set();
    const heap = [[h(a), a]];
    const push = (it) => { heap.push(it); for (let i = heap.length - 1; i > 0;) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; }
      }
      return top;
    };
    let visited = 0;
    while (heap.length) {
      const [, u] = pop();
      if (closed.has(u)) continue;
      closed.add(u);
      visited++;
      if (u === b) break;
      for (const [x, c, id] of adj[u]) {
        const ng = g[u] + c;
        if (ng < (g[x] ?? Infinity) - 1e-9) { g[x] = ng; pr[x] = u; pe[x] = id; push([ng + h(x), x]); }
      }
    }
    if (g[b] == null) return null;
    const nodes = [b], edges = [];
    for (let c = b; c !== a; c = pr[c]) { edges.unshift(pe[c]); nodes.unshift(pr[c]); }
    const dist = edges.reduce((s, id) => s + M.EB[id].len, 0);
    return { nodes, edges, dist, cost: g[b], visited };
  }

  /** nearest outdoor graph node to a plan point */
  function nearest(x, y) {
    let best = null, bd = Infinity;
    for (const id of outdoorIds) { const n = M.NODES[id], d = (n.x - x) ** 2 + (n.y - y) ** 2; if (d < bd) { bd = d; best = id; } }
    return best ? { id: best, d: Math.sqrt(bd) * M.sc } : null;
  }
  /** a node that stands for a building: its ground-floor node closest to (x, y) */
  function buildingNode(bid, x, y) {
    const b = ev.buildings.find((q) => q.id === bid);
    if (!b) return null;
    let best = null, bd = Infinity;
    Object.values(M.NODES).forEach((n) => {
      if (n.b !== bid || n.floor !== b.levels[0] || n.k === 'place') return;
      const d = (n.x - x) ** 2 + (n.y - y) ** 2;
      if (d < bd) { bd = d; best = n.id; }
    });
    return best;
  }
  /** resolve {node} | {b} | {x, y} into a graph node (+ off-graph walk in metres) */
  function resolve(p, toward) {
    if (!p) return null;
    if (p.node && M.NODES[p.node]) return { id: p.node, off: 0 };
    const tw = toward ? M.NODES[toward] : null;
    if (p.b) { const id = buildingNode(p.b, tw ? tw.x : 500, tw ? tw.y : 310); return id ? { id, off: 0 } : null; }
    if (Number.isFinite(p.x)) { const n = nearest(p.x, p.y); return n ? { id: n.id, off: n.d, x: p.x, y: p.y } : null; }
    return null;
  }

  function route(from, to, opts = {}) {
    const A0 = resolve(from), B0 = resolve(to, A0 && A0.id);
    if (!A0 || !B0) return { err: 'Не удалось найти точку на карте.' };
    const A = from.b ? resolve(from, B0.id) : A0;
    if (A.id === B0.id && (A.off || 0) + (B0.off || 0) < 5) return { err: 'Начало и конец маршрута совпадают — выберите другую точку.', code: 'same' };
    /* no straight-line stand-ins: a point far from every mapped path cannot be routed honestly */
    const far = Math.max(A.off || 0, B0.off || 0);
    if (far > 60) return { err: `${(A.off || 0) > 60 ? 'Начальная' : 'Конечная'} точка в ${Math.round(far)} м от ближайшей пешеходной дорожки на карте OpenStreetMap. Выберите точку ближе к дорожке, вход в здание или остановку.`, code: 'far' };
    const r = astar(A.id, B0.id, opts);
    if (!r) {
      const any = opts.stepFree ? astar(A.id, B0.id, { mode: 'fast' }) : null;
      return { err: any ? 'Без лестниц туда не пройти: на пути есть только ступени. Снимите галочку «Без лестниц» или выберите другой вход.' : 'По данным карты между этими точками нет связанного пешеходного пути (например, точка на закрытой территории).', code: any ? 'steps' : 'nopath' };
    }
    const v = opts.v || 75; // m/min ≈ 4.5 km/h
    const off = (A.off || 0) + (B0.off || 0);
    const steps = instructions(r, A, B0);
    return { ...r, from: A, to: B0, off, total: r.dist + off, min: Math.max(1, Math.round((r.dist + off) / v + r.edges.filter((id) => M.EB[id].kind === 'elevator').length * 0.5)), steps, along: along(r) };
  }

  function heading(p, q) { return Math.atan2(q.y - p.y, q.x - p.x); }
  function instructions(r, A, B) {
    const N = r.nodes.map((id) => M.NODES[id]), E = r.edges.map((id) => M.EB[id]);
    const out = [];
    const bname = (id) => { const b = ev.buildings.find((q) => q.id === id); return b ? b.short || b.name : 'здание'; };
    const fl = (n) => `${(n.floor || 0) + 1} этаж`;
    if (A.off > 3) out.push({ icon: 'walk', text: `Дойдите до ближайшей дорожки`, dist: A.off });
    out.push({ icon: 'start', text: `Старт: ${N[0].name && N[0].k !== 'cross' ? N[0].name : N[0].b ? bname(N[0].b) + ', ' + fl(N[0]) : 'выбранная точка'}`, dist: 0 });
    let cur = null;
    const flush = () => { if (cur && cur.dist > 0.5) out.push(cur); cur = null; };
    for (let i = 0; i < E.length; i++) {
      const e = E[i], a = N[i], b = N[i + 1];
      if (e.vertical) {
        flush();
        const up = (b.floor || 0) > (a.floor || 0);
        let j = i;
        while (j + 1 < E.length && E[j + 1].vertical && E[j + 1].kind === e.kind) j++;
        const tgt = N[j + 1];
        out.push({ icon: e.kind === 'elevator' ? 'elevator' : 'stairs', text: `${e.kind === 'elevator' ? 'Лифт' : e.kind === 'ramp' ? 'Пандус' : 'Лестница'} ${up ? 'вверх' : 'вниз'} на ${fl(tgt)}`, dist: E.slice(i, j + 1).reduce((s, x) => s + x.len, 0) });
        i = j;
        continue;
      }
      const enter = !a.b && b.b, exit = a.b && !b.b;
      if (enter || exit) {
        flush();
        out.push({ icon: enter ? 'enter' : 'exit', text: enter ? `Войдите в ${bname(b.b)}` : `Выйдите из ${bname(a.b)}`, dist: e.len });
        continue;
      }
      /* turn at node a (only at junctions, or where the street name changes) */
      let turn = '';
      if (i > 0 && !E[i - 1].vertical) {
        const p = N[i - 1];
        let d = ((heading(a, b) - heading(p, a)) * 180) / Math.PI;
        d = ((d + 540) % 360) - 180;
        const junction = (deg[a.id] || 0) >= 3;
        if (junction && Math.abs(d) > TURN_DEG) turn = d > 0 ? (Math.abs(d) > 120 ? 'sharp-right' : 'right') : Math.abs(d) > 120 ? 'sharp-left' : 'left';
        else if (junction && Math.abs(d) > 18 && cur && e.name && cur.name !== e.name) turn = d > 0 ? 'slight-right' : 'slight-left';
      }
      const nm = e.name && !GENERIC.test(e.name) ? e.name : '';
      if (e.name === 'Пешеходный переход' && cur && !turn) { flush(); out.push({ icon: 'crossing', text: 'Перейдите дорогу по пешеходному переходу', dist: e.len }); continue; }
      if (!cur || turn || (nm && cur.name !== nm)) {
        flush();
        const verb = { left: 'Поверните налево', right: 'Поверните направо', 'sharp-left': 'Резко налево', 'sharp-right': 'Резко направо', 'slight-left': 'Держитесь левее', 'slight-right': 'Держитесь правее' }[turn] || (out.length > 1 ? 'Продолжайте' : 'Идите');
        cur = { icon: turn || 'straight', name: nm, text: nm ? `${verb}: ${nm}` : turn ? verb + (a.b ? ' в коридоре' : '') : a.b ? `${verb} по коридору` : `${verb} прямо`, dist: 0 };
      }
      cur.dist += e.len;
    }
    flush();
    const last = N[N.length - 1];
    if (B.off > 3) out.push({ icon: 'walk', text: 'Сойдите с дорожки к точке на карте', dist: B.off });
    out.push({ icon: 'finish', text: `Вы на месте: ${last.k === 'place' || last.k === 'gate' ? last.name : last.b ? bname(last.b) + ', ' + fl(last) : 'точка на карте'}`, dist: 0 });
    /* fold short walking pieces (< 15 m) into the following step, so a zig-zag over a
       plaza reads as one instruction; the distance is kept */
    const res = [];
    for (let i = 0; i < out.length; i++) {
      const s = out[i], nx = out[i + 1];
      const walkish = (x) => x && ['straight', 'left', 'right', 'slight-left', 'slight-right', 'sharp-left', 'sharp-right'].includes(x.icon);
      if (walkish(s) && nx && nx.icon !== 'finish' && s.dist < 15) { nx.dist += s.dist; continue; }
      if (s.icon === 'straight' && res.length && res[res.length - 1].icon === 'straight') { res[res.length - 1].dist += s.dist; continue; }
      res.push(s);
    }
    return res;
  }

  /** buildings along the way: entered key buildings and named context buildings within ~25 m */
  function along(r) {
    const seen = new Map();
    r.nodes.forEach((id) => { const n = M.NODES[id]; if (n.b) { const b = ev.buildings.find((q) => q.id === n.b); if (b) seen.set(b.id, b.short || b.name); } });
    const ctx = ev.context ? ev.context.blds.filter((b) => b.name) : [];
    const pad = 25 / M.sc;
    r.nodes.forEach((id, i) => {
      if (i % 3) return;
      const n = M.NODES[id];
      if (n.b) return;
      ctx.forEach((b) => { if (n.x > b.bb[0] - pad && n.x < b.bb[2] + pad && n.y > b.bb[1] - pad && n.y < b.bb[3] + pad) seen.set('c' + b.id, b.name); });
      ev.buildings.forEach((b) => { if (n.x > b.x - b.w / 2 - pad && n.x < b.x + b.w / 2 + pad && n.y > b.y - b.h / 2 - pad && n.y < b.y + b.h / 2 + pad) seen.set(b.id, b.short || b.name); });
    });
    return [...seen.values()];
  }

  /** a drawable leg for MapView.setRoute (same shape RouteEngine.legGeo makes) */
  function leg(r) {
    const segs = [];
    for (let i = 1; i < r.nodes.length; i++) { const e = M.EB[r.edges[i - 1]]; segs.push({ a: M.NODES[r.nodes[i - 1]], b: M.NODES[r.nodes[i]], bn: r.nodes[i], len: e.len, eid: e.id }); }
    return { to: r.nodes[r.nodes.length - 1], nodes: r.nodes, edges: r.edges, dist: r.dist, segs };
  }

  return { M, astar, nearest, resolve, route, buildingNode, leg };
}
