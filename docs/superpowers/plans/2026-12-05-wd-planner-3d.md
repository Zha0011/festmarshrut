# W&D Planner in the 3D District Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A «План» tab on the 3D EXPO map: several events/places → best order, time forecast by personal pace, timeline, «Как успеть», demo walk with re-planning, 3D walk along the plan; site renamed W&D.

**Architecture:**
- `RouteEngine` (src/nav/engine.js) gets small backward-compatible options so it runs on the shared district model `nav.M`.
- A DOM-free module `src/nav/plan.js` turns district sessions/places into engine state.
- A panel module `src/views/plan.js` renders the tab inside `explore.js` and drives `MapView` (route tube, numbered rings, walker dot, walk mode).

**Tech Stack:** Vite 8, three.js 0.187, vanilla ES modules, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-05-wd-planner-3d-design.md`

## Global Constraints

- Keep all 36 existing tests green.
- The A→B «Маршрут» tab must keep working unchanged.
- Never mutate the shared `nav.M` nodes.
- No straight-line stand-ins: an unreachable stop gets a reason.
- The plan module is loaded lazily (`import()`); first map load must not grow.
- Max 8 stops in a plan.
- Session ≤ 120 min → `fx = start`, minutes = session length. Longer → `open = start, close = end`, minutes = 30. Room → `node.v || 20`. Building → 20.
- One stop per node. A plan is for one date.
- Default start time:
  - today: now rounded up to 5 min;
  - another day: earliest session start − 20 min;
  - no sessions: 10:00 (600).
- `ret` defaults to `false`. A start more than 60 m from a path is an error.
- Plan storage: `getStore().plans['expo-district']`.
- Russian UI copy.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Two sessions in the same room → the second replaces the first with a message, never two stops on one node (Task 2 test).
2. A session on another date → not added, plan untouched (Task 2 test).
3. Restored plan whose node no longer exists (user event deleted) → stop dropped silently, no crash (Task 2 test).
4. «Мой порядок» + re-planning during the demo keeps the user's order of the remaining stops (Task 1 test).
5. Auto time with a limit too small even at 5 min per stop → minutes stay at the 5-min floor path, no infinite loop, no negative minutes (Task 1 test).

---

### Task 1: Engine options

**Files:**
- Modify: `src/nav/engine.js` (constructor, `baseOpts`, `simulate`, `best`, `optimize`, `project`, `tick`, `replanCalc`, `compute`; new `win(p)`, `autoVis()`)
- Test: `tests/plan.test.js` (new)

**Interfaces:**
- Produces:
  - `new RouteEngine(ev, S, M?)`.
  - `S.gate` / `S.exit` may be any id in `M.NODES`.
  - `S.win: {[id]: {fx?:number, open?:number, close?:number}}`.
  - `S.ord: 'auto'|'mine'` (default `'auto'`).
  - `S.auto: boolean`.
  - `eng.win(p) -> {fx, open, close}`, where `S.win[p]` overrides node values.
  - `eng.autoVis() -> void`, which mutates `S.vis`.

- [ ] **Step 1: Write the failing tests** in `tests/plan.test.js`. Setup: `getDistrict()`, `makeNav(ev)`, and a state factory with:
  - `sel: []`, `vis: {}`, `start: 600`, `limit: 600`, `ret: false`;
  - `closed` and `off`: empty Sets;
  - `mode: 'fast'`, `ord: 'auto'`, `auto: false`, `win: {}`;
  - profile defaults;
  - `gate`: a non-gate outdoor node (`nav.nearest(442, 330).id`).

  Tests:
  - `engine reuses a prebuilt model and starts from any node`: `eng.M === nav.M`; `eng.S.gate` unchanged after the constructor.
  - `session windows come from the plan, not the shared model`: `win['mvc-arena'] = {fx: 900}`, start 600 → the leg to `mvc-arena` has `wait > 0` and arrival+wait === 900 ±0.01; `nav.M.NODES['mvc-arena'].fx` stays `undefined`.
  - `a window after closing marks the stop missed`: `win['aitu-hall'] = {open: 540, close: 560}`, start 600 → `res.missed` includes `'aitu-hall'`.
  - `my order is kept as given`: sel `['aitu-353','mvc-hall1','aitu-hall']`, `ord:'mine'` → `res.order` deep-equals sel and `tried === 1`; with `'auto'`, `res.end` ≤ the mine `res.end`.
  - `re-planning in my order keeps the user's order`: `ord:'mine'`, `startWalk(0.5)`, tick until `L.cand` or 600 iterations → if `cand`, its `plan.order` is a subsequence of the original sel order.
  - `auto time fills the limit`: 3 stops, `limit: 180`, `auto: true`, `compute()` → `res.total` ≤ 180.01 and ≥ 170; every `vis` ≥ 5.
  - `auto time with an impossible limit stays at the floor`: `limit: 5` → `compute()` returns; every `vis[p]` ≥ 5 and is an integer.

- [ ] **Step 2: Run** `npm test` → the new tests FAIL (constructor resets gate / no `win`).

- [ ] **Step 3: Implement.**
  - Constructor: `this.M = M || buildModel(ev)`; reset `S.gate` only if `!this.M.NODES[S.gate]`.
  - `win(p)`: `S.win?.[p]` merged over `{fx, open, close}` of the node. Use it in `simulate`, `project`, `tick` instead of `NODES[p].fx/open/close`.
  - `baseOpts`: for `'mine'`, `sel = S.sel.filter(p => M.PLACES.includes(p)).slice(0, 8)`.
  - `best`: `if (this.S.ord === 'mine') return this.simulate(pl, o)`.
  - `optimize`: `tried: ord==='mine' ? 1 : fact(n)`.
  - `replanCalc`: base order filter keeps `base` order when `'mine'`.
  - `autoVis()`: port of the W&D algorithm (see the spec, Engine §5), with initial weight `w(p) = S.vis[p] || 20`.
  - `compute()`: call `autoVis()` first if `S.auto && !this.L`.

- [ ] **Step 4: Run** `npm test` → all pass (36 + new).
- [ ] **Step 5: Commit** `feat(engine): prebuilt model, plan windows, my order, auto time`.

### Task 2: Plan model (`src/nav/plan.js`)

**Files:**
- Create: `src/nav/plan.js`
- Test: `tests/plan.test.js` (append)

**Interfaces:**
- Consumes: Task 1 state fields; `nav.resolve`, `nav.buildingNode`, `nav.nearest`; `getDistrictEvent`, `todayISO` from `src/district/events.js`.
- Produces:
  - `emptyPlan() -> Plan`, where `Plan = {date:string|null, stops:Stop[], from:Place|null, start:number|null, limit:number, mode:string, ord:'auto'|'mine', auto:boolean, ret:boolean}`.
  - `Stop = {node:string, title:string, ev?:string, i?:number, win?:{fx}|{open,close}, min:number}`.
  - `addStop(plan, nav, item) -> {ok:boolean, msg?:string, replaced?:string}`, where `item` is one of:
    - `{ev, i}` (session);
    - `{node}` (room);
    - `{b}` (building).
  - `removeStop(plan, node)`, `moveStop(plan, node, dir)`.
  - `defaultStart(plan, now=new Date()) -> number`.
  - `engineState(plan, profile, nav) -> {S, err?:string}`. `S` is Task 1 state with `gate` = resolved start; `err` is set when the start is more than 60 m away.
  - `restorePlan(raw, nav) -> Plan`: drops stops whose node is missing.

- [ ] **Step 1: Write the failing tests:**
  - `a short session must be reached by its start`: `addStop` for itfest session 1 («Церемония открытия», 09:00–10:00) → `win` deep-equals `{fx: 540}`, `min` = 60, `node` = `'mvc-arena'`.
  - `a long session is a window with 30 minutes`: session «Робо-полигон» (10:30–20:00) → `win` deep-equals `{open: 630, close: 1200}`, `min` = 30.
  - `same room: second session replaces the first`: add «Церемония открытия», then «Доклады» (also `mvc-arena`) → `stops.length` = 1; `replaced` is the first title; `ok` is true.
  - `another day is refused`: add an itfest session (2026-12-04), then a `demo-alem-talk` session (2026-12-08) → `ok` false, `msg` contains «4 декабря», `stops.length` = 1.
  - `the ninth stop is refused`: 8 distinct rooms via `{node}` → the 9th returns `ok` false.
  - `default start`: same-date plan with `now` = 2026-12-04 10:07 → 610; other date → earliest `fx/open` − 20; empty plan → 600.
  - `restore drops unknown nodes`: a raw plan with stops `['mvc-arena', 'no-such-node']` → 1 stop.
  - `far start is an error`: `from: {x: -5000, y: -5000}` → `engineState().err` is truthy.

- [ ] **Step 2: Run** `npm test` → FAIL (module missing).
- [ ] **Step 3: Implement `src/nav/plan.js`** per the interfaces and the spec table. Building and point sessions resolve through `nav.resolve(place)`; a point more than 60 m from a path → `ok:false`. `engineState` fills profile fields from `profile` (DEFP keys) and sets `vis[node] = stop.min`, `win[node] = stop.win`, `sel` in stop order.
- [ ] **Step 4: Run** `npm test` → pass.
- [ ] **Step 5: Commit** `feat(plan): district plan model`.

### Task 3: Shared timeline/pace HTML

**Files:**
- Create: `src/ui/timeline.js` (move `scaleHTML(legs,start,limit,now,N)`, `paceHTML(p)`, `verdict(diff)` from `src/views/planner.js:744-793`)
- Modify: `src/views/planner.js` (import them)

**Interfaces:**
- Produces: `scaleHTML`, `paceHTML`, `verdict` with identical signatures.

- [ ] **Step 1: Move the functions**, export them, and import them in planner.js. Nothing else changes.
- [ ] **Step 2: Run** `npm test && npm run build` → pass, no unresolved imports.
- [ ] **Step 3: Commit** `refactor: share timeline and pace markup`.

### Task 4: «План» panel in the 3D map

**Files:**
- Create: `src/views/plan.js`
- Modify:
  - `src/views/explore.js`:
    - `TABS`;
    - `render()`;
    - `eventCard` / `nodeCard` / `buildingCard` («+ В план» buttons);
    - `onClick` / `onChange` / `onInput` delegation;
    - `app.hooks.route` tab `plan`;
    - `destroy()`.
  - `src/core/routes.js` (allow `#explore/plan`).
  - `src/styles/explore.css` (panel styles).

**Interfaces:**
- Consumes:
  - Task 1: `RouteEngine(ev,S,M)`, `explain`, `metrics`, `paceParts`.
  - Task 2: all exports.
  - Task 3: `scaleHTML`, `paceHTML`, `verdict`.
  - `MapView`: `setRoute(legs)`, `setStates({sel,order})`, `fitBox`, `setWalker`.
  - Explore: `beginWalk({start})`.
- Produces: `class PlanUI { constructor(x: Explore); html(): string; add(item): void; click(el): boolean; change(el): boolean; sync(): void; stopDemo(): void; destroy(): void }`. `click`/`change` return `true` when they handled the event.

- [ ] **Step 1: Build the panel** in this order:
  - stops list (time window, minutes −/+, ↑↓ when «Мой», ×);
  - «Откуда» chips (geo / map point / centre);
  - start time and limit inputs;
  - mode select (`MODES`);
  - order chips («Самый быстрый порядок» / «Мой порядок»);
  - auto checkbox;
  - «Вернуться к старту»;
  - «О вас» `<details>` (age, height, weight, mobility, step-free, rest) bound to `getStore()`;
  - result: summary (`verdict`), `scaleHTML`, `paceHTML`, `explain` card, «Как успеть» with an «Убрать» button, unreachable list, schedule rows with arrival times;
  - buttons «Пройти в 3D», «Демо-прогулка», «Весь план», «Очистить».
- [ ] **Step 2: Map sync.**
  - After each compute: `view.setRoute(eng.legs())` and `view.setStates({ sel: new Set(nodes), order: res.order })`.
  - Leaving the tab restores the A→B route state (`setRoute` of `rt.res` or `null`).
  - Save the plan on every change.
- [ ] **Step 3: Wire explore.js.** «+ В план» calls `planUI.add(item)`, shows a toast with `msg`/`replaced`, and switches to the plan tab. PlanUI is created lazily via `import('./plan.js')`.
- [ ] **Step 4: Run** `npm run build`. Then `npm run dev`; in the browser: add 3 IT Fest sessions → order, timeline and route tube with numbers; switch to «Мой порядок» and use ↑; turn on auto; limit 30 → «Как успеть»; mode «Без лестниц». Console has no errors.
- [ ] **Step 5: Commit** `feat: plan tab in the 3D district map`.

### Task 5: Demo walk with re-planning, and 3D walk along the plan

**Files:**
- Modify: `src/views/plan.js`

- [ ] **Step 1: «Демо-прогулка».**
  - Speed slider 50–130 % (default 80).
  - `eng.startWalk(f)`, then a 250 ms timer with `eng.tick(0.25 * rate)` (rate select ×10/×30/×60, default ×30).
  - Each tick: `view.setWalker(eng.walkerPos())`, status line (`L.msg`, measured km/h, projected end), and re-render of the timeline with `now`.
  - When `L.cand` appears, show «Предлагаем новый маршрут» with the drop list and «Принять» (`eng.applyCand()`, then `setRoute`).
  - «Стоп» calls `eng.stopWalk()`.
- [ ] **Step 2: «Пройти в 3D».** `stopDemo()`, `view.setRoute(legs)`, then `x.beginWalk({ start: legs[0].nodes[0] })`.
- [ ] **Step 3: Browser check:** demo at 60 % → a suggestion appears and «Принять» shortens the plan; «Пройти в 3D» → the compass shows the first stop; leaving `#explore` clears the timer (no console errors).
- [ ] **Step 4: Commit** `feat: demo walk with re-planning and 3D walk along the plan`.

### Task 6: W&D brand, README

**Files:**
- Modify: `index.html` (title, `.brand` link with the WD SVG from `git show bc38bff:index.html` line 431), `src/styles/*.css` only if the logo needs sizing, `README.md` (title «Wander & Discover (W&D) — события и 3D-карта района EXPO», section «План на 3D-карте»).

- [ ] **Step 1: Edit**, then run `npm run build` and check the header in the browser.
- [ ] **Step 2: Commit** `feat: Wander & Discover brand`.

### Task 7: Final verification and PR

- [ ] Run `npm ci && npm test && npm run build` → all pass; record the counts.
- [ ] Browser check at desktop and 375 px, light/dark: the full spec checklist (§ Проверка) plus reload restores the plan.
- [ ] Push `feature/wd-planner-3d` and open a PR to `main` with the test output.
