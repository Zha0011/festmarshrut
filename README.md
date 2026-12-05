# Wander & Discover (W&D) — события и 3D-карта района EXPO

(formerly «Astana Smart District», «Фестмаршрут 2.0»)

## «Мой план» на 3D-карте (`#explore/plan`)

Планировщик прошлой версии W&D теперь работает прямо на 3D-карте района.

- **Остановки.** Кнопка «+ В план» есть у каждого сеанса в карточке события, у помещения и у здания. В плане до 8 остановок, все на один день.
  - Сеанс до 2 часов (доклад, церемония): надо прийти к началу, по умолчанию закладывается весь сеанс.
  - Сеанс длиннее (выставка, хакатон): открыт «с… до…», по умолчанию 30 минут.
  - В одном зале одна остановка: второй сеанс заменяет первый.
- **Настройки.** Откуда (моё местоположение, точка на карте или центр карты), начало, сколько у вас времени, режим маршрута (8 режимов), «Самый быстрый порядок» или «Мой порядок» со стрелками, «Распределить всё время автоматически», минуты на остановке (− / +), «Вернуться к старту».
- **Данные о человеке** (возраст, рост, вес, способ передвижения, без ступеней, передышки) берутся из профиля. Гость заполняет их в панели.
- **Результат.** Итог и «В запасе / Перебор», таймлайн, темп с разложением по множителям, объяснение режима («длиннее на 40 м, но без лестниц»), «Как успеть» с кнопкой «Убрать», расписание с временем прихода. На карте трубка маршрута и номера остановок.
- **Демо-прогулка.** Точка идёт по плану с выбранной скоростью. Каждые 5 минут ходьбы скорость замеряется. Если вы не успеваете, появляется «Предлагаем новый маршрут» и кнопка «Принять».
- **Пройти в 3D.** Прогулка начинается в старте плана, компас ведёт к следующей остановке («до: Тьюринг-арена · 2 из 4»).
- План сохраняется в браузере: в аккаунте или в записи гостя, ключ `expo-district`.

Код: `src/nav/plan.js` (модель плана), `src/views/plan.js` (панель), `src/nav/legs.js` (остановки для компаса). Изменения движка `src/nav/engine.js` обратно совместимы:
- готовая модель графа;
- старт с любого узла;
- окна времени плана `S.win`;
- `S.ord = 'mine'`;
- `autoVis()`.

Тесты: `tests/plan.test.js`. Дизайн и план: `docs/superpowers/`.

A static web app about one real place: the EXPO tech district in Astana. The homepage lists what is happening there; every event opens on a 3D map built from OpenStreetMap, gets a route to its building, floor and room, and can be walked in third person, by day or on a snowy winter night. The older «festival with its own map» screens (map editor, «Пульт дня», planner) are archived for organizers. No server, no API keys, no paid services — data lives in `localStorage`, exactly like v1.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # engine tests (node --test)
npm run build      # → dist/
npm run preview    # serve dist/ locally
```

Requires Node 20+. Dependencies: `three` (runtime), `vite` (dev only).

## Deploy to GitHub Pages

`vite.config.js` uses `base: './'`, so `dist/` works from any sub-path.

- **Option A (Actions):** commit `.github/workflows/deploy.yml`, then set Settings → Pages → Source: *GitHub Actions*. Each push to `main` tests, builds and deploys.
- **Option B (manual):** run `npm run build` and publish the contents of `dist/` (for example on a `gh-pages` branch).

Nothing has been pushed or deployed by this work.

## Structure

```
index.html            shell, header, SVG icon sprite
src/main.js           hash router: '' = homepage, #explore[/events|places|route|my|ev-<id>] = map; legacy links resolved by core/routes.js
src/core/             model.js (schema v2, normalisation, validation, store), storage.js (auth, prefs), routes.js (legacy redirects), util.js
src/data/             expo.js (EXPO district + AITU: IT FEST 2026, navigator, 3 demo events), demo.js («Горизонт» 2026), legacy.js (v1 events)
src/nav/engine.js     routing graph: Dijkstra, permutation optimiser, walk simulation, re-planning
src/nav/directions.js A* point-to-point directions + turn-by-turn instructions (district)
src/district/         osm-expo.json (OSM snapshot), district.js (graph, context), places.js (key buildings + DEMO room lists, no OSM import), interiors.js, events.js, geo.js
scripts/osm-import.mjs  Overpass → snapshot importer
src/three/            MapView (scene, cameras, floors, picking), builders / districtBuilders (geometry), interiorBuilders (furnished DEMO rooms),
                      env.js (environment presets), sky.js (sky dome, snowfall, city window shader), walk.js + character.js + collide.js
                      (third-person walking), route, labels, world (terrain, walls)
src/views/            home (events-first homepage), explore (map), auth, org; archived for organizers: discover, event, planner, calendar, editor
src/styles/           tokens, base, components, app, map, explore, home
public/covers/        AI-generated event covers (WebP 640/1280); public/preview-district*.webp = still of our own 3D scene
design/art-style.md   style bible used for the covers
tests/                engine, district, env, walk, routes, plan (`npm test`)
```

## Data model (schema v2)

The v1 format is extended, not replaced, and v1 events/files still load through `clean()`.

- Additions: `floors[]`, `buildings[]` (rect, rotation, `levels:[lo,hi]`), `zones[]` and `props[]`.
- Per node: `floor`, `b` (building), `type`, `hours`, `acts` and `access`.
- Per edge: `kind` (`path` | `road` | `corridor` | `stairs` | `elevator` | `ramp`).
- Stairs, elevators and ramps are ordinary edges in the same graph, so shortest and step-free routes come from one algorithm.
- Export format: `{ format: "festroute-event", version: 2, event }`.

## Implemented and verified in the browser (Chrome, desktop and 375 px mobile, light and dark)

- **Discover:** live 3D hero, search, category/period/city filters, popular and upcoming sections.
- **Event page:** auto-rotating 3D cover, floor switcher, schedule, places by floor, accessibility summary, `.ics` export.
- **3D planner:**
  - Orbit/zoom/pan, perspective/isometric, cutaway, exploded floors, floor rail and inspector.
  - Route tube with checkpoints; multi-floor routes. In the demo, "Без лестниц" switches the route from stairs to the elevator.
  - Fixed-time waits, closures, organizer notices.
- **Walk mode:** WASD/mouse, collisions, compass to the next checkpoint, changing floors by stairs/elevator (E/Q), exit with Esc.
- **Organizer:**
  - Sign-up, dashboard, copy from template, JSON import (v1 and v2), publish blocked by validation errors.
  - Editor with place/gate/point/path/stairs/elevator/ramp/link/building/zone/prop tools, move/resize/rotate, floors, inspector, undo/redo.
  - 3D tab with drag-to-move.
  - Event-day panel: close places and passages, notices; visitors' routes update.
- **Fallback:** without WebGL the planner and event page show the SVG plan with floor switching.

## Final quality pass (December 2026)

Everything below was checked in the in-app browser (Chromium) at desktop width and in 375 px mobile emulation, light and dark UI themes, day and night presets. Numbers are from `renderer.info` on an M-series Mac; «ms» is CPU submit time per `render()` call, not GPU time.

- **Homepage** (`src/views/home.js`, route `#`). Hero «Что происходит в технорайоне Астаны» with «Открыть 3D-карту», the main events (today first, real before DEMO) with cover, category, date, time, venue (building · floor · room), sessions and «На карте», a filterable «Скоро в районе» grid (today, tomorrow, week, free, paid, category), and a preview still rendered from our own scene. The page does not load three.js or the OSM snapshot (home chunk 8.6 kB).
- **Header:** Главная · Карта · События · Места · Мои события · Профиль/Войти (organizers also get «Организатору»). Header links switch the map panel without rebuilding the 3D scene.
- **Legacy maps archived, nothing deleted.** `resolveLegacy()` (`src/core/routes.js`, unit-tested): visitors opening `#events`, `#calendar`, `#archive` go to the homepage; other festivals' `#ev-*` / `#event-*` go to `#explore`; district events go to `#explore/ev-<id>`. Organizers keep the old screens (`#events`/`#archive` = discover, planner, editor, «Пульт дня»).
- **Map panel:** tabs События · Места · Маршрут · Мои; the accuracy legend moved to «Места». Controls: search, home, my location, cutaway, environment (☀/❄), «+» create event, «Прогуляться».
- **Environment presets** (`src/three/env.js`): «День» and «Зимняя ночь», switched in place over ~1.2 s (no rebuild). Night = dark-blue sky with stars and moon, snow on ground, roofs and trees, warm streetlight pools, lit windows (procedural on context buildings, warm glow behind key-building curtain walls), lit sphere frame and LED belts, GPU snowfall (one draw call). New presets are one object each.
- **Third-person walk** (`walk.js`, `character.js`, `collide.js`): own low-poly character (no downloaded assets) with distance-driven walk/run cycle, idle breathing, turn lean, jump. WASD + mouse, Shift run, Space jump, V first/third person, E/Q floors, Esc pause menu; joystick + touch look + jump button on phones. Collisions with key-building walls (entry only through door gaps), context buildings, water, lamps and furnished rooms; the camera is pulled in by walls taller than its line of sight. 62° lens while walking. Spawns: AITU entrance, Nur Alem, МВЦ entrance, central plaza, or the start of the current route. HUD: floor, nearby room, DEMO badge indoors, compass with distance/time to the destination, «Вы на месте».
- **Interiors** (`interiorBuilders.js`, built lazily per building and floor): full-height glass or solid walls, door openings with headers and room signs, type-tinted floors, instanced furniture kits (lecture, classroom, coworking, café, reception, office), ceilings and light panels while walking. All layouts are labelled DEMO.
- **Rendering fixes:** flat ground layers are painted in a fixed render order without depth writes (see the technical pass below), transparent objects sorted into buckets, the shadow box follows the view, context edges fade with distance, cutaway builds only the selected building's interiors. Fixed in this pass: per-floor material clones dropped the environment flags, so key buildings never got snow or night lighting.
- **Measured:** overview 119 draw calls / 310 k triangles (day), 121 / 366 k (night); AITU floor 3 open: 80 calls; walking outdoors: 136 calls. 10 day↔night switches and 5 walk enter/exit cycles leave geometry, texture and shader counts unchanged (interiors are cached after first build).
- **Event covers** are AI-generated illustrations (FLUX.2 Klein 4B, run locally in ComfyUI, prompts follow `design/art-style.md`) and the homepage says so. They are not photos of the venues.

## Technical pass (5 December 2026)

Measured in the in-app browser (Chromium, M-series Mac, map pane 1164 × 802 at device pixel ratio 2) unless noted.

**«Прогуляться» start.** Root causes: the start was an `async` import with no guard, so a double click created two controllers and two HUDs (the orphan HUD kept window key listeners that swallowed WASD and Esc after exit); quick clicks closed the menu before it opened; there was no loading state and errors were unhandled. Now `MapView.enterWalk()` is single-flight (one promise, cancellable by exit), the controller cleans up after itself if its constructor fails, the button shows «Подготовка прогулки…» and errors show a message. Check: 10 rounds of single/double/triple clicks on the button and spawns → 10 walks, always exactly 1 HUD, 0 HUDs after exit, 0 leftover listeners.

**Walk mode.**
- The floor cut now applies only to the building you are in. Before, entering any building hid the upper floors and roofs of *every* building and switched dozens of materials to transparent (shader rebuilds). Measured: entering and leaving AITU ghosts 0 groups, +1 shader program (first interior material).
- Interiors are no longer all built when the walk starts: the nearest ones within 90 m are built one at a time in idle callbacks, and their walls are added to the collision grid (no full grid rebuild). Walk start: **56 ms → 18.5 ms**. A lazy interior build costs ~10 ms CPU plus ~20 ms for its first render (GPU upload).
- No allocations per frame in the walk loop; connectors and rooms are indexed once instead of scanning every edge and node 6× a second; `matchMedia` is no longer called per frame.
- Quality tier (`src/three/quality.js`, unit-tested): `low` (touch, small screen, ≤ 4 cores, ≤ 4 GB, software GL) keeps the old lite path; `medium` = 1024 shadow map, 2000 snowflakes, pixel ratio ≤ 1.5; `high` = 2048, 3000, ≤ 2. Dynamic resolution lowers the pixel ratio in 0.25 steps only when real frame intervals average over 1.2× the budget, and climbs back with back-off. On this Mac it never triggered (frames stayed within budget), so it is verified by unit tests and code path only.
- **Honest numbers.** Render-only cost at the AITU spawn (day, median of 120 GPU-synced renders): before 16.5 ms at ratio 2 / 7.85 ms at ratio 1; after 16.4 ms / 6.6 ms, 129 draw calls, 303 k triangles. So the GPU cost of this view did **not** improve; the gains are the start time, no transparency switches and rebuilds, and fewer CPU hitches. Real frame intervals while running for 6 s (rAF, ratio 2): day avg 14.3 ms, p95 20.3 ms, 1 frame over 33 ms; night avg 12.9 ms, p95 17.2 ms, 1 frame over 33 ms. Context buildings and trees are still one merged mesh / one instanced mesh, so they are not frustum-culled.

**First / third person** (`walk.js`). Same scene, same character and movement code. «От первого лица» / «От третьего лица» button or V. In first person the camera sits at eye level (1.62 m), the body is hidden (`visible = false`, no transparency), the body turns with the view, and the camera follows the eye without lag. The switch is a 0.35 s blend and keeps position. On desktop a click captures the mouse (Pointer Lock); if the browser refuses (embedded frames), dragging still looks around. Esc opens a pause menu (Продолжить, Сменить вид, Выйти из прогулки) and stops movement; when the browser releases the mouse on Esc, the menu opens too.

**Controls.**
- Map: left drag pans (a click still selects), right drag or Shift/Ctrl + drag rotates, wheel zooms; W A S D / arrows pan (speed follows the zoom), Q / E rotate. Keys are ignored in inputs, text areas and dialogs; arrows are taken only when nothing else has focus; keys reset on window blur; map keys are off while walking and in the editor.
- Walk: WASD, mouse, Shift, Space, V, E/Q, Esc. Touch controls unchanged.

**Building flicker.** Measured with a near-plane test: render twice with the near plane ×1 and ×1.6 and count changed pixels.

| View | Before | After (day / night) | Root cause |
|---|---|---|---|
| Alem far | 0.33 % | 0.02 / 0.01 % | ground-floor slab top and ground plane both at y = 0 |
| Alem close | 4.22 % | 0 / 0 % | same |
| AITU | 0.59 % | 0 / 0 % | same, seen through the glass |
| C3 | 0.11 % | 0 / 0 % | polygon offset of ground layers punching through interior floors at grazing angles |
| МВЦ area | 0.14 % | 0.02 / 0.02 % | duplicate OSM buildings |
| ERC | 1.73 % | 0.01 / 0.01 % | wall boxes lengthened by 0.26 m overlapped as two coplanar glass panes |

Fixes: the district ground plane is drawn first, 5 cm below everything (`GROUND_Y`); ground layers do not write depth and are painted bottom-up by render order (no polygon offset); wall boxes end exactly at their vertices and corners get posts (`cornerPosts`); `dedupeContext()` drops an OSM building that sits inside an equal-or-taller copy (2 dropped, unit-tested); the glass frame's bottom band no longer shares faces with the mullions.

**Character.** Black knit beanie (all seasons), black track jacket with a collar and zip and three white stripes along each sleeve from shoulder to wrist (on the upper-arm and forearm segments, so they bend with the arm; none on the body), black track pants, black trainers with dark soles. Same joints and procedural animation as before; the soles stay at y ≈ 0.

**Routes** (`explore.js`, `directions.js`). Three steps: 1 «Откуда» (my location, a map point, or search; if left empty the centre of the map is used and the result says so), 2 «Куда» (search for buildings, rooms, stops, events, named OSM buildings; for a building, pick a floor and room, or leave «Ближайший вход в здание»), 3 one «Построить маршрут» button. The result shows time, distance, turns, start and finish, the buildings passed, floor changes highlighted in the steps, start/finish markers, and a camera fit of the whole route (bounding-circle fit for the lens). «Начать прогулку по маршруту» starts the walk at the route start with the compass. Unroutable cases explain themselves: same start and end, a point more than 60 m from any mapped path (no straight-line stand-in), no connected path, stairs only with «Без лестниц».

**Hints.** One small card at a time, shown once (`festroute-hints` in localStorage): looking around the map, walking (including V for first person), building a route.

**Not done / limits.** Context buildings and trees are not split into culling tiles. The GPU cost of the walk view at ratio 2 is unchanged. Pointer Lock could not be verified in the embedded browser pane (it refuses the request); the drag fallback was verified. Interiors remain DEMO layouts.

## Astana Smart District — real EXPO map (`#explore`)

The district map is built from **OpenStreetMap**, not drawn by hand. `scripts/osm-import.mjs` runs one read-only Overpass query and bakes a static snapshot into `src/district/osm-expo.json`, so the app needs no network, no API key and no paid service at runtime.

```bash
node scripts/osm-import.mjs            # refresh the snapshot (Overpass, with mirror fallback)
node scripts/osm-import.mjs --raw f.json   # or rebuild from a saved Overpass response
```

- **Projection.** Local equirectangular projection centred on the EXPO site (`src/district/geo.js`). The plan is 1000 × 620 units = 1600 × 992 m.
- **What the snapshot holds:**
  - 158 building footprints with height, levels, colour and material tags;
  - streets by class with real widths, crossings, land use (parks, water, parking, plazas), trees, bus stops and building entrances;
  - a pedestrian graph of 2 672 nodes and 3 402 edges built from footways, paths, crossings, steps and service roads. Edge lengths are in metres; lighting and steps flags are kept.
- **Key buildings** are matched by OSM id (`src/district/district.js`):
  - AITU = pavilion C1 (relation 8448517);
  - pavilions C2, C3 and C4 (Astana Hub, per astanahub.com);
  - Alem.ai / the Nur Alem sphere (way 454857501);
  - МВЦ EXPO (way 454853233, `amenity=exhibition_centre`, Мәңгілік Ел 53/1).
- **Rendering** (`src/three/districtBuilders.js` + `builders.js`):
  - context buildings are one merged, vertex-coloured mesh plus an edge overlay;
  - streets are mitred ribbons with zebra crossings and centre lines;
  - key buildings are extruded from their real polygons, with curtain-wall mullions;
  - the sphere is a glass shell with a geodesic (icosphere) frame, belts and a glass cone base;
  - reflections come from a generated `RoomEnvironment` with ACES tone mapping. No downloaded 3D assets or textures are used.
- **Explore screen** (`src/views/explore.js`): События, Места, Маршрут and Мои tabs, search, filters (today, tomorrow, week, free, paid and 11 categories), building, room and event cards, «Войти внутрь» with a floor rail, and event markers clustered per building when zoomed out. On phones the panel becomes a bottom sheet, and the camera keeps focused objects above it.
- **Directions** (`src/nav/directions.js`): A* (admissible straight-line heuristic, same result as Dijkstra) on the OSM graph plus indoor graphs.
  - Start from your location (Geolocation; outside the district you get a message, not a fake route), a building, a room, a bus stop or a clicked map point.
  - Results show distance, time, the number of turns, turn-by-turn steps (turns at junctions, crossings, entering a building, stairs or lift to a floor) and the buildings along the way.
  - The route is drawn as an animated line with start and finish markers. «Весь маршрут» fits the camera, «Сбросить» clears the route, and «Без лестниц» switches to step-free routing.
- **Events** (`src/district/events.js`): title, description, cover (compressed to ≤ ~200 kB), date, time, category, price, organizer, contact, registration link and sessions tied to a room, a building or a map point. Users publish, edit and delete only their own events.
- **Tests:** `tests/district.test.js` covers the projection, OSM polygons and accuracy labels, rooms inside their buildings, stop → room reachability, A* = Dijkstra ≥ straight line, steps and step-free routing, and event validation, ownership and date filters.

### Data sources and accuracy labels

| Label | What it means | Examples |
|---|---|---|
| **REAL** (`OSM` badge) | taken from OpenStreetMap or an official site | footprints, street network, stops, AITU/C2–C4/МВЦ levels and addresses, Alem.ai = 8 floors (alem.ai), Astana Hub in C3.5/C4.5/C4.6 (astanahub.com), IT FEST 2026 times (itfest.kz/en/schedule) and AITU room names (itfest.kz/map) |
| **APPROXIMATE** | estimated where OSM has no value | sphere diameter ≈ 80 m and top ≈ 100 m, per-level heights of the sphere, heights of buildings without a `height` tag (from levels) |
| **DEMO** | invented for the demo and labelled in the UI | positions of all rooms inside buildings (no public floor plans), unnamed filler rooms, 4 demo events («Astana Hub Demo Day», «День открытых дверей AITU», lecture in Alem.ai, robotics expo) |

Map data © OpenStreetMap contributors, licensed under ODbL 1.0 (https://www.openstreetmap.org/copyright). The attribution is shown on the map and in building cards. Building photos are not included because no images with a verified open licence were added.

## EXPO district and AITU — older schematic map (src/data/expo.js)

- **The district is generated once and shared by 5 events.** It contains:
  - AITU block C1: atrium plus C1.1, C1.2 and C1.3, 4 floors each, with stairs and a lift;
  - МВЦ EXPO (2 levels), the Nur Alem sphere (4 levels, new `sphere` building kind), the Congress Centre, Astana Hub and the C2/C3 business blocks;
  - the ring alley, the Мангилик Ел avenue, the «EXPO» bus stop and the parking.
- **IT FEST 2026 «Human + AI» (4 December 2026)** replaces the v1 schematic and keeps the same id.
  - Times come from itfest.kz/en/schedule.
  - AITU rooms come from itfest.kz/map: CTF in C1.1 Open Space, CP CUP in 221–245 and 353/357, cinema in the assembly hall, Minds and Machines in the C1.2 coworking, Designathon in the C1.3 gym.
  - Halls inside МВЦ are not published, so their positions are approximate. The CyberSport room is not published either.
- **The navigator event always uses today's date.** Three invented events (open day, Hub Demo Day, Game Jam) are marked as demos in their descriptions.
- **The layout is schematic, not a survey.** Building order around the sphere, sizes and room positions are approximate.
- **Routing respects opening hours.** For places with `hours` such as «10:30–18:00», the route waits for opening and flags arrivals after closing.

## Known limitations / not done

- Export download, `.ics` download and "share link" were not clicked in the browser; export is covered by a unit test.
- Touch joystick and pinch were not tested on a real phone, only in mobile emulation. Walk-mode movement was verified by driving the controller in scripts (the browser pane throttles animation frames), not by a person playing it.
- Streetlights are placed procedurally every ~35 m along lit OSM roads; they are decorative, not real lamp positions. Snow is a material/colour effect, not geometry.
- The character is a stylised primitive model with procedural animation, not motion capture.
- Frame time was measured as CPU submit time; GPU time and real-phone frame rates were not measured.
- Only the default browser engine was tested (no Safari/Firefox pass).
- In 3D, only nodes with markers (places, gates) and buildings can be dragged; path points are moved on the 2D plan.
- Interiors are DEMO: there are no public floor plans, so rooms sit along one generated corridor spine per floor. The wide petal pavilions are only partly filled.
- `#ev-itfest-2026` (and `/walk`, `/3d`) now redirects to `#explore/ev-itfest-2026` on the real district map. The schematic IT FEST map in `src/data/expo.js` is kept but no longer reachable through that link.
- District events are stored in this browser only. Ownership checks are client-side and cannot stop a user who edits localStorage; a backend with row-level security (for example Supabase RLS) is needed for real multi-user publishing.
- Many OSM bus stops have no name, so they are labelled by distance and direction from the sphere. There is no transit timetable.
- Accounts are local to the browser (v1 behaviour); there is no backend sync.
- The three.js chunk is ~706 kB (186 kB gzip) and the OSM snapshot chunk ~597 kB (141 kB gzip). Both load only when the map opens.
