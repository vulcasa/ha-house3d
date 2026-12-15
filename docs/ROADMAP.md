# Roadmap — a product line, not a demo

Baseline: `422a8ec` (upstream `kichappa/ha-house3d`, MIT). Fork: `vulcasa/ha-house3d`.
Every improvement found in code review lives here, inside the milestone it belongs to — there is no
separate backlog document.

Status: ✅ done in this fork · ▶ next · ◻ planned · 🔀 a small fix worth sending upstream.
Effort is for one person who knows the code.

## Strategy

Taken as an own product line: **native embedding (panel/card, no iframe), Chinese-first UI,
installable like any frontend plugin**. Two consequences:

- The fork may diverge where it must (i18n, panel entry, HACS packaging); small, isolated fixes are
  still sent upstream so `main` can keep tracking `kichappa/main`.
- "Done" means *a household can install it, read it in Chinese, and never lose a plan* — not "the
  demo looks good".

Non-negotiable properties, preserved by every item below: no backend, one static build, render on
demand, no HTML sinks ([`dom.js`](../web/src/ui/dom.js)).

---

## Recorded production defects (2026-12-10, fixed in v0.2.4)

Reported against a real install and fixed together in v0.2.4; kept here as the acceptance record.
The custom cabinet MVP shipped in the same release.

| ID | Defect | Where | Acceptance |
|---|---|---|---|
| B1 | A room with `floorRaise` set to **stone** still renders the raised platform top as **oak**. | platform mesh/material in [`house.js`](../web/src/three/house.js), raised-floor work | The platform top uses the room's own floor material (stone), and the step edge stays a solid side. Demo plan can reproduce with a stone room + `floorRaise`. |
| B2 | Two devices placed exactly on top of each other in the editor: only the top one can be selected, the lower one is unreachable. | hit-testing / `select()` in [`editor.js`](../web/src/editor/editor.js) | A second click (or Alt+click, or the Items list) cycles to the device below; the lower device can be selected, moved and deleted without moving the upper one. |
| B3 | Furniture only exposes **width**; there is no depth/length control, although the 3D builders already take a depth. | furniture inspector in [`editor.js`](../web/src/editor/editor.js), `FURNITURE_TYPES`, `docs/plan-format.md` | Every depth-aware furniture type gets a `depth` field (default = its catalogue depth), editable in the inspector, saved/exported, honoured by 3D/footprint/SVG and `check_plan.py`. |
| B4 | After **Save & apply** and closing the editor, the viewer still shows the old plan; a manual page refresh is needed. | editor close → viewer rebuild (`main.js`, `panel-entry.js`, `world`) | Closing the editor re-reads the saved plan and rebuilds the current floor/rooms/devices without a browser refresh (camera may reset); an open editor's unsaved changes must not leak in. |
| B5 | The **“N” north marker** can appear inside/through the house model instead of sitting clear of it. | `northMark` sprite in [`world.js`](../web/src/three/world.js) (positioned on the base edge, `depthWrite:false`) | The N sits outside the footprint / is hidden when the model covers it (depth test or HUD corner), never drawn over walls or furniture from normal camera angles. |
| B6 | **Shower glass door** can only be placed against a wall; it always snaps to the nearest wall. | `WALL_FURNITURE` / `snapFurnitureToWall` ([`furniture.js`](../web/src/three/furniture.js), [`editor.js`](../web/src/editor/editor.js)) | The glass door can be placed **freestanding** (e.g. between shower and room) and freely rotated, without wall snapping; wall snapping stays available for the shower head and other wall pieces. |
| B7 | The editor gives no **placement-conflict feedback** for furniture (overlap, through a wall, outside the room, blocking a door/window, invalid stacking). | editor validation/status around [`editor.js`](../web/src/editor/editor.js); rules already exist in [`check_plan.py`](../tools/check_plan.py) | While placing/dragging/after a change, conflicting pieces are highlighted and the status line names the reason (overlap, wall, outside room, door clearance, stack); the hint is non-blocking, readable on phone, and the same rules as `check_plan.py` keep the two from disagreeing. |
| B8 | The **kitchen** furniture always builds wall/upper cabinets; there is no base-only version. | `kitchen` builder in [`furniture.js`](../web/src/three/furniture.js), kitchen inspector | A kitchen can be created **without wall cabinets** (base run + worktop only), either as its own type or an `uppers: false` / “吊柜” toggle, with the same width/depth/height fields, 3D, plan footprint, export and `check_plan.py` support. |
| B9 | The kitchen counter is not **parametric** enough: worktop height/thickness, cooktop and sink are fixed by the builder. | `kitchen` builder/inspector | The kitchen exposes at least: worktop height (0.85–1.0 m) and thickness/overhang, cooktop (`none` / gas / induction), sink (`none` / single / double) and optionally a backsplash; all fields persist through save/export/import and are honoured by 3D, footprint and `check_plan.py`. Defaults reproduce today's kitchen. |
| B10 | `agent/plan-edit.js` does not know the new furniture fields (`depth`, `uppers`, `counter*`, `cooktop`, `sink`, `backsplash`), so an AI `replace_floor_plan` would silently drop them. | [`plan-edit.js`](../web/src/agent/plan-edit.js) `FURNITURE_KEYS` + guide | The whitelist and the AI guide include every new field, with a round-trip test proving an AI edit keeps a parametric kitchen and depth unchanged. |

---

## M0 — Foundation (≈1.5 days; partly done)

| ID | Item | Status | Acceptance |
|---|---|---|---|
| M0.1 | CI: web build, `build:demo`, `tools/check_plan.py web/public/plans/demo.json`, `python -m compileall tools`, `ruff`, `shellcheck` | ✅ | A broken plan or a syntax error fails the PR |
| M0.2 | `docs/ARCHITECTURE.md` (entry points, data flow, storage) + `CONTRIBUTING.md` (dev loop, demo, PR rules) | ✅ ([ARCHITECTURE.md](ARCHITECTURE.md), [CONTRIBUTING.md](../CONTRIBUTING.md)) | A newcomer runs viewer, editor and demo from the doc alone |
| M0.3 | Issue/PR templates and labels: `data-loss`, `perf`, `ha-compat`, `i18n` | ◻ | Every M1/M2 item exists as an issue with evidence and acceptance |
| M0.4 | Docs for the new embedding: [`PANEL.zh-CN.md`](PANEL.zh-CN.md), screenshots, README install section | ✅ | Reader can install the card *and* the YAML panel without reading source |
| M0.5 | Local harness for the embedded build (a page that injects a fake `hass`, optionally delayed) kept in `web/` as a dev fixture | ✅ ([`web/harness.html`](../web/harness.html), [`web/src/demo/harness.js`](../web/src/demo/harness.js), `npm run test:e2e`, `npm run bench`) | Harness committed and used by the bench and language tests |
| M0.6 | **Disposable Home Assistant sandbox**: `docker compose` on the existing Docker host (Hermes, 192.168.2.64) with a throwaway `config/` volume, the `demo:` integration plus a few template lights/switches, port 8124, and a `sandbox/reset.sh` that wipes and recreates it. Never pointed at the production plan or devices. | ✅ | `docker compose up` gives a clean HA in minutes; reset returns it to the same state; no production data in the volume |

---

## M1 — Data safety and trust (≈4.5 days; one item done)

The block that decides whether this can be recommended to a family. Each item is a path where work
can be lost or the UI can lie.

| ID | Item | Status | Evidence | Effort |
|---|---|---|---|---|
| M1.1 | Installer guard: refuse unless the target is missing/empty/has `index.html`; stage into `<dir>.new` and swap; `--force`; same for `install.ps1` | ✅ 🔀 | [`install.sh`](../tools/install.sh) `rm -rf "$TARGET"` on the mounted-folder branch | 0.5 d |
| M1.2 | Plan load must not be silent: distinguish `config_not_found` (demo fallback) from permission/network (retry + banner, never demo); do not substitute the demo plan on a transient WS error | ✅ | [`ha.js`](../web/src/ha.js#L306-L315) swallows every error; storage dashboard is now readable by all users (write stays admin-gated), which removes the guaranteed non-admin case | 0.5 d left |
| M1.3 | Save = compare-and-swap: keep the hash of the loaded plan, re-read before writing, abort with "changed elsewhere"; add a `rev` and have the AI/scan writers re-read | ✅ 🔀 | [`editor.js`](../web/src/editor/editor.js) `save()`; correct pattern already in [`tv_setup.py`](../tools/tv_setup.py#L637-L649) | 1 d |
| M1.4 | Editor draft: autosave `localStorage` on the existing debounce + `pagehide`, offer "restore unsaved changes" | ✅ | no `beforeunload`/`pagehide` in the editor | 0.5 d |
| M1.5 | Recovery UI: `fatal()` page and editor get "restore previous plan" (`house3d_plan_prev` is already written) + "open the demo" | ✅ | [`ha.js`](../web/src/ha.js#L317-L326) writes `prev`, nothing reads it | 0.5 d |
| M1.6 | Per-call rollback: `command()` records which keys each service call covers and rejects with `detail.failed`; the branch in `store.rollback` becomes live | ✅ 🔀 | [`ha.js`](../web/src/ha.js#L208-L216), [`store.js`](../web/src/store.js#L161-L171) | 0.5 d |
| M1.7 | Device truth over plan metadata: remote readings bypass `sanitizeLight`/`clamp` (a thermostat at 32 °C must not display 30 °C forever); refresh `capabilities`/`min`/`max` from `supported_color_modes`/`min_temp` on watch | ✅ (`watch()` reports `caps`/`ranges`, `store.applyRemote` updates the plan item; an empty `capabilities` list stays a plain on/off) | [`store.js`](../web/src/store.js) `writeAC` clamps remote values; plan `capabilities` is frozen at link time | 0.5 d |
| M1.8 | Offline banner: use `hass.connection` state, dim controls, resync on reconnect | ✅ | [`ha.js`](../web/src/ha.js#L11-L19) ignores socket state | 0.5 d |
| M1.9 | Scan jobs: lease + heartbeat, reclaim stale `processing`, retry `update_job`; replace the dashboard read-modify-write race between browser and worker (per-job keys or compare-and-abort); `apartment.json` fallback removed and `https`/add-on path added ✅ | ✅ 🔀 (`worker.py` `claim_job` + 5 min lease + background lease renewal + `reclaim()` + verify-and-retry `mutate_scans`; `scan/jobs.js` `writeJobs` CAS verify-and-retry; tested in `tools/test_tools.py` & `web/tests/scan-jobs.test.js`) | [`worker.py`](../tools/pipeline/worker.py), [`jobs.js`](../web/src/scan/jobs.js) | 1 d |
| M1.10 | `setup_dashboard.py`: keep other views ✅, exit non-zero on failure ✅; `--dry-run` that prints the resource URL and view diff; derive `?v=` from the *installed* build (a machine without `web/dist` silently uses `?v=1`) | ✅ | [`setup_dashboard.py`](../tools/setup_dashboard.py) | 3 h left |
| M1.11 | Scenes and "all on/off" batch: one `light.turn_off` with an entity list instead of N calls | ✅ `ha.js#command` queues single-call commands for a tick and `groupCalls`/`flushBatch` send identical calls as one `entity_id: [...]`; a failed batch is retried per entity so only refusing devices roll back (`web/tests/batch-caps.test.js`) | [`store.js`](../web/src/store.js) `applyScene`/`setAllLights` loop per device | 0.5 d |

Exit: kill HA → banner and recovery; two tabs saving → second refused with a path back; wrong install
path → refused; a corrupt plan → one click from the previous version.

---

## M2 — Deliver the 60 fps promise (≈3.5 days)

"Never idles, or idles at the most expensive setting" — each fix is small and independently shippable.

| ID | Item | Status | Evidence | Effort |
|---|---|---|---|---|
| M2.1 | Light budget: window fills/beams out of the `lit` count (own fixed slots, fade by window area), cap the high-water mark, reset it when graphics change | ✅ (cap; window light still counts toward it) | [`world.js`](../web/src/three/world.js#L437-L450) `slotCount = Math.max(...)` | 0.5 d |
| M2.2 | AC airflow animates at 15–20 fps on low power or stops after N seconds without interaction | ✅ | [`ac.js`](../web/src/three/ac.js#L139-L143) returns active while `power > 0`; first launch switches one on | 0.5 d |
| M2.3 | Wake only on a real resume (`if (!world.isRunning())`) | ✅ 🔀 | [`main.js`](../web/src/main.js) `resume` + [`world.js`](../web/src/three/world.js#L1256) | 15 min |
| M2.4 | Free what is unused: drop the composer when `glow` turns off; fix the impossible `G.glowLite && composer` in the GPU ladder | ✅ 🔀 | [`world.js`](../web/src/three/world.js#L1101-L1104), [`world.js`](../web/src/three/world.js#L478-L484) | 30 min |
| M2.5 | Per-floor visibility: hide furniture below the shown floor; build group zones lazily per level and cache | ✅ | [`world.js`](../web/src/three/world.js#L181-L186), [`world.js`](../web/src/three/world.js#L1203-L1210) | 1 d |
| M2.6 | Render targets: allocate the crossfade target lazily, add hysteresis (sharpen after ~300 ms still, soften after 2 moving frames) | ✅ | [`glow.js`](../web/src/three/glow.js) allocates two full-size depth targets | 1 d |
| M2.7 | Startup cost: pre-filter automatic-timer discovery by linked device, cache configs, cap concurrency (currently every automation's config, every 10 min) | ✅ | [`timers.js`](../web/src/timers.js) `findTimers` | 0.5 d |
| M2.8 | Benchmark guard: a real-device run of `world.bench(4)` recorded per release (headless rAF is throttled — a 3 s headless run gave 8 frames — so an fps gate in CI would be noise) | ▶ (`npm run bench` + Mac ANGLE Metal `high`/`low` baseline recorded in [`PERF.zh-CN.md`](PERF.zh-CN.md); wall-tablet row ready for real device) | benchmark recorded on the wall tablet per release; draw calls compared | 1 d |
| M2.9 | State delivery: subscribe to `state_changed` over `hass.connection` (keep the 250 ms poll as fallback for the demo), pause polls while `document.hidden`, resync on return, keep the unsubscribes | ✅ | [`ha.js`](../web/src/ha.js#L223-L259) scans every device 4×/s forever; render stops when hidden but polls do not | 1–2 d |

Exit: with an AC on the page reaches idle; `world.debugState()` (new) exposes `running`, `awake`,
`slotCount`, draw calls for tests; bench within 5 % of baseline.

---

## M3 — Format, language, accessibility (≈6 days; i18n foundation done)

| ID | Item | Status | Evidence | Effort |
|---|---|---|---|---|
| M3.1 | Plan format v2: write `house3d_format: 1` beside `house3d_plan`, `migrate()` on load; unknown enum values become warnings + fallback type so the editor can always save a repair | ✅ | [`ha.js`](../web/src/ha.js) `PLAN_FORMAT`, [`config.js`](../web/src/config.js) `migrate()`/`normalize()` warnings; unknown light/AC/opening/floor/wall fall back, rect/room errors still throw | 1.5 d |
| M3.2 | **Language** — foundation ✅: `i18n.js`, auto-translation in `h()`, zh catalog for viewer/editor/scan, localised durations, `?lang=`/`hass.language`/browser resolution, CJK font stack | ✅ | [`i18n.js`](../web/src/i18n.js), [`dom.js`](../web/src/ui/dom.js) | — |
| M3.3 | Language completion: remaining `textContent` strings (scan job status, editor validation messages, Tuya login details); editor deep tooltips; a "missing key" report in dev; pseudo-locale smoke test | ✅ | [`i18n.js`](../web/src/i18n.js) + dynamic `t()`/`tf()` in panel/editor/scan/connections; headless DOM has no English chrome left (only user data/entity ids) | 1.5 d |
| M3.4 | Live language switch without a reload (today `tr()` runs at render time): either re-render on `hass.language` change or show "reload to apply" explicitly | ▶ partial | [`i18n.js`](../web/src/i18n.js) `onLangChange` + [`panel-entry.js`](../web/src/panel-entry.js) one-tap bar; a full re-render of the panel plus an open editor is not safe mid-edit | 0.5 d |
| M3.5 | Guard against translating user data: document the rule; optionally mark `h()` children as data (`{data: true}`) for plan/entity names that could collide with a UI key | ✅ | [`dom.js`](../web/src/ui/dom.js) `{ i18n: false }`; applied to panel tiles/rooms/scenes/sheets/groups and editor rows/headings; [`PANEL.zh-CN.md`](PANEL.zh-CN.md) | 0.5 d |
| M3.6 | Units at the boundary: convert climate `current_temperature`/`temperature`/targets with the entity unit; keep the plan in °C | ✅ 🔀 | [`ha.js`](../web/src/ha.js) `climateUnit`/`toCelsius`/`fromCelsius`; read and `set_temperature` both converted | 0.5 d |
| M3.7 | A11y: real buttons/keyboard on editor rows, `role="dialog"` + focus trap for sheets, `role="status"` on status/toast, `prefers-reduced-motion` for walls/glow/presence/timer rings | ✅ partial 🔀 | rows answer Enter/Space; sheets/confirm are dialogs with focus in/out and Escape; status/toast/offline are aria-live; CSS motion off and the 3D intro skipped, the WebGL camera wall-sink remains in `three/` | 1 d |
| M3.8 | (Optional) follow `hass.themes.darkMode` / `--primary-color` for chrome; the 3D scene stays authored-dark | ◻ skipped | The chrome is authored-dark over a dark stage; a light variant is a broad CSS pass, not low-risk. Decision 16 below | 0.5 d |

Exit: unknown plan field opens, warns and is saveable; switching HA to `zh-Hans` translates the whole
UI; `?lang=zh` works in the demo; no English left in the viewer/editor chrome; screen-reader pass on
the panel and editor.

---

## M4 — Distribution (≈8–10 days; embedding done)

| ID | Item | Status | Evidence / notes | Effort |
|---|---|---|---|---|
| M4.1 | **Native embedding** — `panel.js` registers `<house3d-card>` and `<house3d-panel>`, HA injects `hass`, editor/scan open as overlays, kiosk is same-document, CSS scoped, `setup_dashboard.py` writes the card + module resource | ✅ | [`panel-entry.js`](../web/src/panel-entry.js), [`setup_dashboard.py`](../tools/setup_dashboard.py), [`PANEL.zh-CN.md`](PANEL.zh-CN.md) | — |
| M4.2 | Embedding follow-ups: tear down editor/scan window listeners and timers on overlay close (one leak per open); card sizing outside a panel view; document the module-URL contract (the actual HA check is M6) | ✅ | `bootEditor`/`bootScan` return `dispose()`; `panel-entry.js` calls it before removing the overlay and on `disconnectedCallback` (timers, intervals, rAF, window listeners, `ResizeObserver`s, preview world, in-flight scan uploads). `<house3d-card>` falls back to `min(70vh, 640px)` (and `calc(100vh - 64px)` under `max-height: 560px`) when its parent has no height; panel view unchanged. Module-URL contract in [`PANEL.zh-CN.md`](PANEL.zh-CN.md). The HA-side acceptance stays M6 | 1 d |
| M4.3 | HACS packaging: `hacs.json`, frontend resource name, release workflow that builds `dist` and attaches it, `?v=<release tag>` | ✅ | today install needs SSH/Samba + a Python token | 2 d |
| M4.4 | Photo pipeline as an add-on (Dockerfile + `config.yaml`, host network, GPU notes) or a documented compose file | ◻ | "pip install torch, edit env vars, run a worker by hand" | 3 d |
| M4.5 | Releases: tags, `CHANGELOG.md`, upgrade notes, screenshots; make "did the update work?" answerable | ✅ | version is a build hash | 0.5 d |
| M4.6 | Kiosk hardening: prefer HA's kiosk-mode integration when present; keep the shadow-DOM injection as fallback and stop when the DOM shape changes (already returns false) | ◻ | [`kiosk.js`](../web/src/kiosk.js) depends on `home-assistant-main`/`hui-root` internals | 0.5 d |
| M4.7 | Tooling hygiene: pin `vggt @ git+…@<sha>`, `transformers`, model `revision`s; one stdlib `tools/ha_client.py` shared by setup/worker/tv (worker today has no `https`); `ruff` over `tools/` | ✅ (`tools/ha_client.py`, `ruff`, `unittest`, version bounds, `--model-revision` flags, and `vggt @ a288dd0f...` pinned in `tools/pipeline/requirements.txt`) | [`tools/ha_client.py`](../tools/ha_client.py), [`tools/pipeline/requirements.txt`](../tools/pipeline/requirements.txt) | 1 d |

---

## M5 — Finish or remove the half-features (variable)

| ID | Item | Status | Notes | Effort |
|---|---|---|---|---|
| M5.1 | **AI/MCP**: remove `agent/console.js`, `?mode=agent`, `island/`, `widgets.js`, the never-called `planMenu()` and the eager `createAgent()` — or implement a real endpoint. As shipped, the console fabricates a `trycloudflare` address and activity log and claims "private by design". Keep `plan-edit.js`: pure, validated, and the right base for the scan proposal path. | ✅ | Deleted `agent/console.js` + `console.css`, `agent/tools.js`, `island/` and `widgets.js`; dropped `?mode=agent`/`?mode=island`, `planMenu()`/`DEMO_PLANS`, `incoming.agent`/`agentLive`, `post('openAgent')`, the dead native menu and ⌘, block, `publishWidgets`, the AI badge/toast and their CSS. `plan-edit.js` kept with a comment. `npm run build` + `build:demo` pass; headless `index.html?lang=zh` and the panel harness render (6 scenes, 30 tiles) with no fatal. | 0.5 d |
| M5.2 | Editor correctness: an undo step boundary at save; arrow-nudge moves the room's riders and openings like dragging does; `partOf` restricted to the same floor (today a part silently adopts the main room's floor); unique scene ids | ✅ | [`editor.js`](../web/src/editor/editor.js) `snapshot()` key never expires, the nudge path skips riders; `config.js` does not `unique(scene.id)` | 1 d |
| M5.3 | Editor completeness: floor-plan image underlay with two-point scale calibration (cheapest way to model a real flat), multi-select + copy/paste across floors, room area labels, snap furniture backs to walls | ✅ (underlay, room areas, cross-floor copy, multi-select; furniture back-snapping ✅: `editor/snapping.js#snapBackToWall`, `web/tests/snapping.test.js`) | [`config.js`](../web/src/config.js) `underlayOf()` + warning; [`editor.js`](../web/src/editor/editor.js) image import (1600 px, retried until under 1.5 MB), two-point scale, fit/opacity/lock/show/remove, room areas on plan and status line, copy room/part/light/AC/furniture/opening to another floor (new ids, one undo), Shift/⌘ multi-select with multi-drag and one-step Delete. `npm run build` passes; headless harness: import (15 KB from a 1000×700 PNG), calibration 6 → 10.818 m wide around the first point, undo/redo/save, broken src warned + ignored + kept through save, lock disables the three edit buttons, hide removes the layer, area 20.0 / 32.0 / 56.0 m², copy lands at the same rect with no duplicate ids and one undo, part copies with its main room, multi-select lists 3, drags all by exactly 1 m, deletes in one undo. Furniture back-snapping followed in v0.3 (Alt-drag = free) | 4 d |
| M5.4 | Polygon rooms / angled walls — deferred; changes plan model, wall generation, opening parameterisation and hit-testing | ◻ | only if real plans demand it | 5 d |
| M5.5 | TV setup as a documented recipe (or blueprint) for common TV/soundbar/backlight combinations; the Python CLI stays the source of truth | ✅ | [`TV.md`](TV.md): prerequisites, dry-run/`--apply`/`--config`/`list`/`remove`, both screen-reading modes and `probe`, the four volume routes, the helpers/webhook/automations/script, per-lamp transitions (KAJPLATS/Tapo), security (`local_only`, git-ignored settings) and troubleshooting. Linked from the README's TV section; the README keeps the short version. | 1 d |
| M5.6 | Scan page polish: job status in Chinese, "no worker seen for N minutes" using a heartbeat (overlaps M1.9), retry button | ✅ | [`scan.js`](../web/src/scan/scan.js): job pills (`queued`/`processing`/`done`/`error` → 排队中/处理中/已完成/失败), photo count, date line and the upload/queue messages all go through [`i18n.js`](../web/src/i18n.js) (`t()` for the sentences with numbers). [`worker.py`](../tools/pipeline/worker.py) writes `worker: { id, at }` into the `house3d-scans` dashboard (read-modify-write, best effort, throttled — see decisions), so the page shows "worker 最近在线：40 秒前" or the >3-minute warning. An `error` job gets a `重试` button that clears `error`/`started`/`worker` (and a stale `finished`), bumps `retries` and sets `status: queued` in the same read-modify-write, admin-gated and disabled while its write is in flight. `dispose()` teardown unchanged. Headless zh-Hans run on `web/dist` (Chrome 158, port 8096) asserted the four Chinese statuses, the old-heartbeat warning, the fresh "最近在线" line, and a simulated retry: disabled while writing, saved `queued` with `retries=1` and the four stale fields gone | 0.5 d |

---

## M6 — Staging acceptance and production rollout (last)

Deliberately last, and **the production instance is never the test bed**. Everything is accepted on
the disposable sandbox (M0.6) — no real plan, no real devices, safe to break and reset — and only a
build that already passed goes to production. This is a release gate: if it finds design work, that
work goes back into M1/M2 as a priority fix and the checklist runs again.

| ID | Item | Status | Acceptance |
|---|---|---|---|
| M6.1 | **Smoke checklist, on the sandbox**: the module resource appears under Settings → Dashboards → Resources; the card fills the panel view; the editor and scan overlays cover the page and close cleanly; kiosk hides the sidebar/header on the supported HA release; a non-admin user sees the real plan (not the demo); the UI follows the user's language; `panel_custom` YAML path works; an install → upgrade → reload cycle picks up the new build; a corrupt plan recovers from `house3d_plan_prev` | ✅ | Checklist passes on the M0.6 sandbox for every release; results recorded in the release notes; failures block the release |
| M6.2 | **Production rollout, read-only checks only**: `setup_dashboard.py --dry-run` first (resource URL + view diff); back up the current `/config/www/house3d` directory and the `house-3d` dashboard config; deploy; then open the dashboard, confirm the resource URL, language, no console errors and one real switch; documented one-command rollback (restore the directory + dashboard config). No destructive tests, no plan edits, no non-admin experiments on production. | ▶ sandbox rehearsed (2026-12-15: `0c0e948e5368 ↔ dbd75707c03b`, see [`PRODUCTION-TEST.zh-CN.md`](PRODUCTION-TEST.zh-CN.md); production read-only check & `v0.3.0` tag pending user run) | Deploy and rollback both rehearsed on the sandbox first; production verification touches nothing but reads |

---

## Next Roadmap — Phase 4 (Not Done / Do Later)

Carry-over items from Phases 1–3 executed in Phase 4, plus lower-priority backlog items intentionally deferred ("Do Later").

### Phase 4 — Executed

| ID | Ref | Item | Status | Notes / Acceptance | Effort |
|---|---|---|---|---|---|
| P4.1 | M6.2 | **Sandbox rollout & rollback rehearsal + `v0.3.0` HACS release prep**: rehearse `setup_dashboard.py --dry-run`, backup, deploy and one-command rollback on the M0.6 sandbox ([`PRODUCTION-TEST.zh-CN.md`](PRODUCTION-TEST.zh-CN.md)), then run read-only verification on production and tag `v0.3.0` | ▶ sandbox rehearsed ✅ (production read-only check & tag left for user) | Sandbox deploy (`0c0e948e5368 -> dbd75707c03b`), rollback (`-> 0c0e948e5368`) and re-deploy all verified; `snowluma` untouched | 0.5–1 d |
| P4.2 | M0.5 + Editor | **Browser E2E harness & remaining `editor.js` split**: commit a local embedded/editor dev harness with headless browser smoke tests, then extract `underlay.js`, `cabinet-ui.js`, and `inspector-sections.js` out of [`editor.js`](../web/src/editor/editor.js) | ✅ (`web/harness.html`, `web/tests/e2e-smoke.mjs`, `editor.js` 4,537 → 3,452 LOC; 46 unit tests + headless Chrome E2E pass with 0 exceptions) | Every extracted module covered by Node unit tests + real Chrome CDP E2E smoke test | 2–3 d |
| P4.3 | M1.9 + M4.7 | **Scan job reliability & ML pin**: add lease + heartbeat reclaim for stale `processing` scan jobs, remove `house3d-scans` read-modify-write race between browser and worker, and pin exact `vggt @ git+…@<sha>` in [`tools/pipeline/requirements.txt`](../tools/pipeline/requirements.txt) | ✅ (`worker.py` `claim_job`/5 min lease/renewal/`mutate_scans`; `scan/jobs.js` CAS retry; `vggt @ a288dd0f...`; tested in `tools/test_tools.py` & `web/tests/scan-jobs.test.js`) | Stale job auto-reclaimed; concurrent browser/worker writes survive lost-update races | 1 d |
| P4.4 | M2.8 | **Performance benchmark runner & baseline**: add `npm run bench` (`web/tests/bench.mjs`) and record `v0.3.0` `high`/`low` baselines in [`PERF.zh-CN.md`](PERF.zh-CN.md) | ▶ runner + Mac ANGLE baseline ✅ (wall-tablet row ready for user's physical device) | `high`: 159 calls / 1.0 ms cpuMed; `low`: 153 calls / 1.0 ms cpuMed / 4/4 fastShaders | 0.5 d |

### Do Later / Deferred Backlog

| Ref | Item | Status | Reason / Trigger | Effort |
|---|---|---|---|---|
| M4.6 | **Kiosk hardening**: prefer HA's `kiosk-mode` integration when installed; keep shadow-DOM injection as fallback | ◻ do later | Trigger when HA frontend DOM changes break current shadow-DOM hiding | 0.5 d |
| M4.4 | **Photo pipeline packaging**: package `tools/pipeline/` as an HA add-on or documented GPU Docker Compose setup | ◻ do later | Remote worker script works for now; package once pipeline stabilizes | 3 d |
| M0.3 | **GitHub Issue / PR templates & labels** (`data-loss`, `perf`, `ha-compat`, `i18n`) | ◻ do later | Useful once external contributors or wider issue tracking begins | 0.5 d |
| M3.4 / M3.7 | **UI/A11y remaining polish**: live language switch without reload bar; modal focus trap; WebGL camera `prefers-reduced-motion` | ▶ partial / do later | Current reload bar and dialog semantics cover daily use | 1 d |
| Cabinet v2 | **Custom cabinet phase 2** (Decision 52): interactive door/drawer animation and reusable cabinet presets | ◻ do later | MVP shipped in v0.2.4; animation/presets are visual polish | 1–2 d |
| M5.4 | **Polygon rooms / angled walls** | ◻ deferred | High impact across geometry, walls, openings and hit-testing; only if real plans require it | 5 d |
| Storage | **Dedicated HA custom integration `Store`** for plan persistence | ◻ deferred | Long-term safeguard if Lovelace storage ever rejects unknown keys; JSON export + `house3d_plan_prev` mitigate today | 2–3 d |
| M3.8 | **Light-theme chrome following HA `darkMode`** | ◻ skipped | Intentionally skipped (Decision 27); 3D stage is authored-dark | — |

---

## Cross-cutting risks

| Risk | Mitigation | Status |
|---|---|---|
| The plan lives in an undocumented Lovelace config blob; a future HA may validate or strip unknown keys | keep `house3d_plan_prev`, add JSON export/import, document the path (HA backups include `.storage`); long term a tiny integration with `Store` | ◻ |
| Fork diverges on panel entry / i18n and can no longer merge upstream | land the 🔀 items first, keep big work on `local/*` branches, rebase monthly, keep `main` = upstream | ✅ branch `feat/panel-zh` |
| `three` shader patches (the 42→58 fps win) break on upgrade; currently caret range | exact pin + shader-anchor test asserting `fastShaderState` | ✅ 🔀 (`three` pinned to `0.186.1` + `web/tests/shaderpatch.test.js` in CI) |
| Panel CSS or `html` classes leak into Home Assistant | scoped CSS; `html`/`body` rules only on the standalone page; verified in the HA sandbox in M6.1 | ✅ (check in M6.1) |
| Translation shows English mid-sentence | `t()` templates for dynamic text; missing-key report; zh screenshots in docs | ✅ partial |
| Photo pipeline needs an NVIDIA GPU most HA boxes lack | remote-worker mode as the default; add-on only for GPU hosts | ◻ |
| Testing against the production HA could damage the real plan or dashboards | all smoke tests run on the M0.6 sandbox; production only gets a rehearsed deploy + read-only checks and a documented rollback (M6.2) | ✅ decided |

---

## Sequence

**Sprint 1 — trust (M1).** M1.1 install guard · M1.3 save CAS · M1.4 draft · M1.5 recovery · M1.6
rollback · M1.8 banner · M1.9 scan lease · M1.10 version from installed build. Exit: no path loses
a plan or wipes `www`.

**Sprint 2 — finish the product surface (M4.2 + M4.3 + M3.3).** Overlay teardown ·
HACS packaging + release workflow · remaining Chinese strings · M3.4 language change. Exit: install
and upgrade without SSH; UI fully Chinese; docs/screenshots current.

**Sprint 3 — performance + format (M2 + M3.1 + M5.1).** Lights budget · AC idle · pointermove · composer ·
floors/zones · event-driven state (M2.9) · bench guard · plan format v2 · remove the native-shell residue. Exit: the README's
fps claims are reproducible in CI; the plan format can evolve; no dead "AI" surface.

Then: M3.6–M3.8 (units/a11y/theme), M4.4 photo add-on, M5.2–M5.3 editor work.

**Release gate — M6.** Only after Sprints 1–3: run the checklist on the sandbox, rehearse deploy and
rollback there, then roll out to production with `--dry-run`, a backup and read-only checks. Results
are recorded per release; anything found goes back to M1/M2 before tagging.

---

## Upstream PR queue

Small, isolated, low-conflict — send these so `main` stays close to upstream.

| # | PR | Files | LOC |
|---|---|---|---|
| 1 | Installer guard + staged swap | `tools/install.sh`, `tools/install.ps1` | ~30 |
| 2 | GPU ladder condition + free composer when glow is off | `web/src/three/world.js` | ~6 |
| 3 | `setRunning` no-op when already running | `web/src/main.js`, `web/src/three/world.js` | ~2 |
| 4 | Hide furniture on floors below the shown one | `web/src/three/world.js` | ~3 |
| 5 | AC airflow idles on low power | `web/src/three/ac.js` | ~10 |
| 6 | Plan fallback `demo.json` + `https` in the worker WS client | `tools/pipeline/worker.py` | ~15 |
| 7 | Rollback only the keys whose call failed | `web/src/ha.js`, `web/src/store.js` | ~25 |
| 8 | Pre-filter automatic timers by linked device, cache configs | `web/src/timers.js` | ~40 |
| 9 | Pin `three`, surface `fast shaders n/4` in the Display sheet | `web/package.json`, `web/src/three/world.js`, `web/src/ui/panel.js` | ~15 |
| 10 | `check_plan.py` + `compileall` + `ruff` in CI | `.github/workflows/` | ~30 |
| 11 | Device readings are not clamped by plan metadata | `web/src/store.js` | ~20 |

Fork-only until mature: panel entry, i18n, plan format v2, editor underlay.

---

---

## Decisions taken while unattended (2026-12-09, 12:00–14:00)

Made without asking, by design of that run; all are reversible and listed here so they can be
overruled with one line.

1. **Save conflict** is a bar at the foot of the editor with "重新载入" and "仍要覆盖", not a modal.
   The app deliberately has no blocking dialogs; keeping "overwrite" reachable avoids a dead end
   when the user really does want their version.
2. **Drafts** are offered on open (restore / discard), never applied automatically: a silent change
   to what is on screen is worse than one extra tap. A restored draft stays unsaved and is labelled
   as such.
3. **Restore previous** takes two presses (4 s window) and then reloads, so an accidental click
   cannot overwrite a plan; the current version becomes the new "previous", so it is reversible.
4. **Offline** shows a bar and keeps the controls usable on the last known state; blocking a wall
   panel because HA rebooted would be worse than a stale lamp state. Everything is re-read on
   reconnect.
5. **A store that cannot be read is not "no plan yet"**: it now opens the recovery page (restore
   previous / demo / reload) instead of silently showing the demo home. An empty store still opens
   the demo, which is what a first install needs.
6. **`setup_dashboard.py --dry-run` still needs a token**, because showing the diff means reading
   the current dashboard. A missing build id is a hard failure (no silent `?v=1`).
7. **CI lint scope**: ruff only checks syntax/undefined-name level rules (E9/F63/F7/F82); the tools
   predate a linter and a full run would be noise, not a gate.
8. **Device truth wins**: values Home Assistant reports are no longer filtered by the plan's
   `capabilities` or clamped to its `min/max`; the plan only gates what the tile offers. A lamp that
   gained colour or a thermostat at 32 °C now displays what it really is.
9. **Visual tuning (user request)**: the sun disc sprite was removed (it sat in the sky and
   distracted from the model; the directional light and shadows stay), and lamps were turned down
   globally: `LAMP_GAIN 0.58`, emissive `0.33 + 0.60·level^0.7`, hover `0.15`, bloom strength `0.16` at
   threshold `1.15`, exposure `0.94`. History: 0.85/0.30/0.98 still read as dazzling; a 960×1000
   night crop measured −41% mean luminance and near-white pixels fell 4,290 → 428 with the final
   values. `?lamp=0.6` scales it live for taste. Easy to
   tweak back in `lights.js` / `world.js`.
10. **Stricter plan validation**: duplicate scene ids and a `partOf` across floors are now errors.
   A legacy plan that relied on either will now fail validation (with the recovery page / editor
   message); the editor no longer offers cross-floor parts. This is the one change that can reject
   an existing plan, hence the note.
11. **Overlay teardown rides on a returned `dispose()`**, not `options.onDispose`: `bootEditor` and
    `bootScan` return the function and `panel-entry.js` stores it per overlay, so the router owns the
    lifecycle and there is only one place that can forget to call it. Teardown happens *before* the
    overlay leaves the DOM, and a disconnect while the module is still loading disposes the late
    arrival instead of leaking it. Unsaved editor work is still written to the local draft on a
    disconnect (same behaviour as closing).
12. **Closing the scan page aborts an upload in progress** rather than finishing it in the
    background: a half-uploaded room would queue a job the user never confirmed. Files already
    uploaded stay in the media folder (the worker ignores orphan photos); nothing is queued.
13. **Card sizing is CSS-only** (`min-height` fallback) instead of a JS "is the parent sized?"
    probe: no measurement, no resize observer, no layout thrash, and a panel view is decided by the
    browser (a definite parent height makes `height:100%` win). The fallback is capped at `70vh`
    so it can never be taller than the panel area it would sit in.
14. **`plan-edit.js` stays although nothing imports it now.** It is pure, validated and tested
    logic, and the scan page is meant to propose plan edits through it; deleting it would throw away
    the only safe writer for that path. It carries a one-line comment saying why it is kept; if the
    scan proposal never lands, it is one file to delete.
15. **The AI toast variant went with the badge.** `panel.toast(text, ai)` and its purple styling
    were only reachable from the removed agent's `onAction`, so keeping the second parameter would
    have left a fake "AI did this" channel with no producer. `toast(text)` is unchanged for every
    live caller.
16. **The TV doc follows the code where comments disagree**: a KAJPLATS gets a minimum fade of
    `KAJ_FADE = 0.25 s`, while the automations' descriptions and the TV sheet's note say 0.4 s. The
    doc states 0.25 s and points at the guarded step script; changing the constant is a product
    decision, not something to hide in prose. The tool stays the source of truth and the README keeps
    its short recipe, linking to [`TV.md`](TV.md) for the long form.

### Continued (M5.6 run)

17. **The worker heartbeat is a throttled dashboard write, at most one a minute**, not one per poll.
    The page only warns after three minutes and the poll is every 20 s, so a write every poll would
    put the jobs dashboard in Home Assistant's `.storage` (SD-card wear on the usual HA box) and
    reload every open dashboard for no visible gain. The write is best effort and
    read-modify-write: a save that fails never stops a scan, and `views`, `jobs` and any other key
    of the dashboard config survive. No new dashboard is created — the heartbeat rides in the
    existing `house3d-scans` config.
18. **The heartbeat timestamp is local time without an offset**, exactly like the `created` /
    `started` / `finished` values the worker already writes and the page already parses. The worker
    PC and the tablet are in the same house, so this is consistent; if a worker ever runs in another
    timezone the relative hint is off by the difference, and the fix belongs with the other job.
19. **`重试` is offered for `error` jobs only, not for a long-`queued` one.** Re-queueing a queued job
    changes nothing the worker acts on: a job stays `queued` only because no worker is polling, and
    the heartbeat warning already says exactly that. An `error` job has a failed run to clear, so the
    button clears `error`/`started`/`worker` and a stale `finished` from an earlier success (which
    would contradict `queued`), bumps `retries`, and keeps the rest of the job untouched.
20. **Status words are dictionary keys under their raw values** (`queued`, `processing`, `done`,
    `error`), so `tr(j.status)` is the whole mapping and a status the page has never seen still
    shows its raw word instead of disappearing.

### M3 run

21. **Plan format metadata is a sibling, not an envelope**: `house3d_format: 1` sits beside
    `house3d_plan` / `house3d_plan_prev`, so every older reader (and `tools/tv_setup.py`, which
    copies the config dict) keeps working unchanged. `migrate(plan, format)` is a pass-through
    switch today; a future format adds a case there. An unknown newer format still opens: the
    unknown enum values fall back with a warning instead of failing the dashboard and the save.
22. **Warnings, not a hard stop**: an unknown light/AC/opening/floor/wall value is drawn with the
    closest safe value and reported in the editor's status line (and its phone issue bar) and as a
    boot toast. The editor keeps the original enum in its copy of the plan, so saving does not
    silently rewrite it to the fallback. Only structurally undrawable plans (bad/missing rect,
    unknown room reference, empty rect, dup ids) still throw.
23. **Units**: the plan, the UI and the engine stay °C. A °F (or K) install is converted at the
    Home Assistant boundary on read and on `set_temperature`; climate min/max imported by the
    editor's device picker are converted too. The panel still labels the value °C even on a °F
    install, because the plan is °C — showing °F there would need a per-user display preference,
    which this milestone does not add.
24. **Live language switch is a reload bar, not a re-render** (M3.4 partial): every string is
    placed with `tr()` when its element is built, and an open editor holds dozens of closures and
    in-flight gestures. Re-creating the panel and editor mid-edit risked losing focus/drafts, so a
    fixed `语言已更改 · 点击应用` bar (above the panel and any overlay) reloads on one tap. The old
    language is never silently kept: the bar is shown on every real `hass.language` change.
25. **User data opt-out**: `h(..., { i18n: false }, name)` skips dictionary lookup for that
    element's text and spoken attributes. It is used for plan/room/device/scene names in panel
    tiles, room/scene buttons, sheet titles, group names, editor rows and headings. Built-in
    default floor names are the one exception: `floorText()` translates only the fixed defaults
    (`Ground floor`…), never a name the user typed.
26. **Accessibility is scoped, not a rewrite**: rows became keyboard-operable in place, sheets and
    confirmations got dialog semantics and focus in/out, status/toast became live regions. No
    focus trap was added (Escape and the close button are the way out), and reduced motion skips
    the authored 3D intro and CSS animation; the WebGL camera wall-sink lives in `three/`, which is
    edited in the main worktree, so that one motion path is left for that branch.
27. **M3.8 skipped on purpose**: a light chrome over the authored-dark 3D stage needs a full CSS
    palette pass and a contrast review, not a one-line `darkMode` switch. It is not low-risk while
    `three/` is being edited elsewhere; the dark UI remains the only themed surface this release.

### M5.3 run

28. **The underlay lives inside the plan** as a JPEG data URL, not as a second file, a media folder or
    `localStorage`: save, export, import, the autosaved draft and the snapshot undo then carry it with
    no second fetch path and no way for the picture and the rooms to drift apart (or be lost
    separately). The cost is plan size, which is why the next decision bounds it.
29. **Downscaled to 1600 px on the long side and JPEG 0.85, retried smaller** (0.85/0.8/0.7 of that
    size, quality 0.8/0.75/0.7) until the encoded copy is under 1.5 MB, then refused with a size
    message; transparent PNGs are flattened onto white, not black. A 4 MB photo therefore never
    enters the plan, and an unusual photo still has a path in. The imported size is shown next to the
    thumbnail so the price is visible.
30. **Only `data:image/*` sources are accepted**, and a broken or oversized `src` or a missing
    x/z/w/h is ignored with a warning instead of failing the plan. The editor keeps the original
    `underlay` in its own copy of the plan, so opening and saving a plan from a newer build does not
    silently delete what this build cannot draw — the same "warnings, not a hard stop" rule as M3.2.
31. **One underlay per plan, drawn on every floor**: the same footprint usually repeats upstairs and
    an optional plan-level field is what older readers can ignore. A per-floor image would need a
    keyed map and a level picker; this is the smallest shape that models a real flat.
32. **Two-point calibration scales around the first clicked point**, not the centre or the top-left:
    the rooms already traced over that spot stay put, and the second point lands where the user
    clicked it. The height follows the stored `h`, so setting `w` also fixes the aspect ratio.
33. **"Fit to floor" contains, never stretches**: it preserves the image's aspect ratio and centres it
    in the floor's bounding box. Stretching to the bounds would lie about proportions, and tracing is
    the point of the feature.
34. **The lock protects the picture's edit controls** (replace, fit, calibrate disabled), not the plan:
    the image is always `pointer-events: none`, so there is no other interaction to protect. Opacity
    and show stay available because they only change the view.
35. **Areas count a room group once** (main rectangle plus its `partOf` parts), are shown for the
    selected room in the inspector and under its dimensions on the plan, and the status line adds the
    current floor's and the whole home's total — one decimal, m².
36. **Cross-floor copy keeps the coordinates**, so an upstairs copy lands directly over the room
    below; every id is regenerated (rooms, parts, lights, ACs; furniture and openings have no ids),
    furniture and openings inside the rectangle come with the room, a part comes with its main room,
    and device links are deliberately dropped: the copy is another room with its own devices, and two
    plan items linked to one entity would make one lamp appear in two rooms. The copy is selected on
    the target floor and the whole copy is one undo step.
37. **A single lamp or AC with no room under it on the target floor is refused** with a message and no
    undo step, instead of being left hanging in mid-air; furniture and openings have no room
    dependency and may be copied anywhere.
38. **Multi-select is implemented, with a deliberately small surface**: Shift/⌘-click on the plan or in
    the list, current floor only, no keyboard-only multi-select, no multi-nudge or multi-rotate, and
    deleting a room still leaves its furniture and openings in place (exactly as deleting a room on
    its own already does). `sel` remains the primary item, so the inspector, every shortcut and the
    phone layout keep working unchanged; the inspector lists the secondary selection above the
    primary item's screen.
39. **Pointer capture is now wrapped in `try/catch`** (desktop and phone plan handlers). A synthetic
    pointer, or one the browser has already released, must not abort a gesture before it starts; the
    headless tests drive the plan that way and this is the honest fix rather than a test-only path.
40. **The underlay is not drawn in 3D** (out of scope, as agreed): it is a tracing aid for the plan
    editor, and putting a photo on the 3D floor is a texture/UV feature, not an editor one.
41. **One narrow test hook**: `window.__editor.underlayFile(file)` does exactly what the import button
    does with the chosen file, because a headless browser cannot drive a file picker. It is the only
    new API surface and it disappears with `dispose()` along with the rest of `__editor`.
42. **Rooms are drawn translucent while the image is shown** (`fill-opacity: 0.5` on the room
    rectangle): the image still sits under the rooms in z-order, but an opaque floor would hide the
    very scan the user is tracing — the first screenshot of this run showed a completely invisible
    image once rooms covered it. It changes nothing when there is no visible underlay, and the
    furniture, labels and selection outlines stay fully opaque.

43. **The sandbox image was loaded, not pulled.** Home Assistant's `stable` layers are
    zstd-compressed and Docker 20.10 on Hermes fails with `archive/tar: invalid tar header`; the
    layers were decompressed and rebuilt into a legacy `docker load` archive (amd64 manifest
    digest in `sandbox/README.zh-CN.md`). A newer Docker or a registry mirror that serves
    uncompressed layers would avoid this. The sandbox credentials live only in
    `~/house3d-sandbox/.env` (600) on Hermes; the repository has the seed config, never the secrets.

44. **A dashboard card lives in a shadow root, and the embedded entry now assumes that.** Home
    Assistant renders `custom:house3d-card` inside its own shadow tree: `document.getElementById`
    cannot see `#app`, document styles do not cross the boundary, and `html.ios` selectors never
    match there. `panel-entry.js` therefore passes the mount point and the module base URL, mirrors
    the stylesheet into the card's root, and restates the full-bleed layout as `:host` rules
    (`:host #app`, not `:host > #app`, which did not apply in the harness). The standalone page and
    the overlays keep the document path.

45. **Colour is owned by the app, not inherited from Home Assistant.** The viewer is in a shadow
    root and the overlays on HA's body, so on a light HA theme (the user's Windows Chrome) they
    inherited black text over our dark stage. `color: var(--text)` and `color-scheme: dark` are now
    explicit on the host, `#app`, `.card`, `.card-clip` and `.house3d-overlay`; controls inherit,
    selects/options/inputs get dark defaults. Verified with a forced black body colour: every text
    node stays `rgb(243,245,250)`, scheme `dark`.
46. **A debug FPS badge is on by default for now.** `FPS · ms · draw calls` top-right, 0.5 s updates,
    `?fps=0` hides it; it never wakes the demand-driven loop and shows `—` when idle. Software
    rasterisers force the low preset and are labelled. The camera-settle shadow-map redraw was
    removed: shadows are fixed relative to the model, so a stop no longer costs ~675 draw calls.

47. **HACS installs create their own storage.** `setup_dashboard.py` used to be the only thing that
    created `house3d-data`/`house3d-scans`; a HACS install then failed the first save with "Unknown
    config specified". `ensureDashboard()` now creates the missing dashboard (admin only), an empty
    store is not a save conflict (the editor was showing the bundled demo), and a write that still
    races the frontend's registry is retried once. Verified by deleting the sandbox store, saving
    from the editor, and seeing the dashboard recreated with the plan.

48. **Returning to the dashboard adopts the running app; it does not boot a second one.** Home
    Assistant removes a dashboard's cards when the user leaves and builds *new* elements when they
    come back, while `main.js#start()` is a page-level singleton: the new `<house3d-card>` got an
    empty `#app`, `start()` returned immediately, and the stage stayed black until a full refresh.
    Measured on the sandbox before the fix: the new card was 1184×701 with an empty `#app`, but its
    `canvas`/canvas rect were `null`, `world.isRunning` was still `true` and the frame counter was
    frozen at the last detached frame (the old card, with the canvas, was outside the document).
    `panel-entry.js` now keeps the live `#app`, moves it into the newly created card, re-injects the
    shadow-root stylesheet, re-measures the canvas and wakes the demand-driven loop; a disconnect
    stops drawing without disposing the world, so a later visit is cheap. Verified on the sandbox
    over three `/home` ↔ `/house-3d` SPA round trips, a same-element detach/reattach and a direct
    refresh: 704×701 canvas and renderer, frames advance after each return, `isRunning` false while
    away and true on return, no WebGL context loss, no console exceptions; standalone
    `local/house3d/index.html` still renders. Daylight needs no code change: the directional sun
    (2.9 intensity at the live `sun.sun` position, `castShadow`, allocated 2048² shadow map) follows
    `sun.sun` (a forced state update reached `world.setSun(210°, 15°)`) and `?sun=az,el`;
    screenshots at `?sun=100,8` and `?sun=270,50` show different window light patches and furniture
    shadows with the lamps off; from the same camera the stage's mean luminance was 58.6 with the
    sun at 50° vs 29.1 with it below the horizon (52% of pixels >20 brighter, 10.5% vs 0.2% above
    120), so the daylight is clearly doing the work rather than a weak fill. The scene audit found
    no sprite anywhere near the sun (35 sprites, only the north "N" marker visible, the rest hidden
    lamp timers), so the sun disc is still absent as intended and was not re-added.

49. **SPA navigation keeps one 3D world.** Home Assistant builds a new card on every return
    (it does not reuse the element); the new host adopts the running `#app`, router, styles and
    observers, and the old host may no longer stop the loop. The first mount also publishes
    `__HOUSE_ROUTER__` now that mounting goes through the same `#activate()` path.
50. **Raised floors are a room property** (`floorRaise`): platform + step in 3D, floor furniture and
    devices lifted, walls/ceilings/openings unchanged; plan view shows a dashed inset and the height.
51. **Devices are not all lamps.** `vacuum` and `curtain` keep their own plan fields (`dock`, `mode`,
    `length`, `height`) and HA domains (`vacuum.*`, `cover.*`), but stay out of All on/off and the
    lights count. Laundry stacking is `stackedOn` on the upper unit; only its height comes from the
    stack, positions stay independent.

52. **Custom cabinets are one type, not a catalogue of shapes.** `cabinet` carries a family,
    dimensions, plinth/worktop colours/handle and a left-to-right `modules[]` strip; the same pure
    layout feeds 3D, the plan view, the editor, `check_plan.py` and AI edits. Door animation and
    presets stay phase 2.

## Definition of done (personal product line)

Installed from HACS; Chinese by default with English available; no save/install path can lose a plan;
the wall tablet reaches idle with an AC running; two editors cannot silently overwrite each other; a
corrupt plan is one click from recovery; CI runs build + plan check + a bench guard on every PR; there
is no feature in the UI that cannot work; M6 passes on the sandbox; and a production rollout has a
rehearsed, one-command rollback.
