# Architecture

House 3D is a Home Assistant frontend module: one JavaScript file (`house3d.js`) that registers
`<house3d-card>` (a Lovelace card) and `<house3d-panel>` (a `panel_custom` page). No iframe, no
backend; Home Assistant's own `hass` object is the only connection to the devices.

## Entry points

| File | What it starts |
|---|---|
| `web/src/panel-entry.js` | The embedded entry (HACS build). Registers the two custom elements, hands them `hass`, mounts `main.js` inside the element's shadow root. |
| `web/src/main.js` | `start()`: loads the plan, builds the store, the 3D world and the control panel; owns `reloadPlan()` / `teardownView()` (everything a view creates must be disposed there). |
| `web/index.html` | Standalone page (dev server, the iframe build) running the same `main.js`. |
| `web/src/demo/*` | The live demo (`demo.html`) and local embedded dev harness (`harness.html`, mounts `<house3d-card>` in a shadow root with fake `hass`, optional `?delay=`). |
| `web/src/editor/editor.js` | The plan editor, loaded on demand (`?mode=editor` or the panel's Edit button). |
| `web/src/scan/*` | "Scan a room": photo upload (`scan.js`) + race-safe CAS job storage (`jobs.js`) that queues jobs for `tools/pipeline/worker.py`. |

## Data flow

```
plan JSON ──loadRawConfig──▶ config.js normalize() ──▶ config (levels, rooms, lights, acs…)
                                        │
                  ┌─────────────────────┼──────────────────────┐
                  ▼                     ▼                      ▼
            store.js               three/world.js          ui/panel.js
      (device state, outbox,     (rooms, furniture,        (tiles, sheets, scenes)
       holds, rollback)           lamps, AC airflow)
                  │  call('command')
                  ▼
        bridge.js ─▶ ha.js: callsFor() ─▶ micro-batch ─▶ hass.callService
                     ha.js: watch()    ◀─ state_changed ─ Home Assistant
                              │
                              └─▶ store.applyRemote(update)  (readings, capabilities, ranges)
```

* `config.js#normalize()` is the single gate for a plan: it validates, fills defaults, lifts
  floor fixtures onto raised floors and returns the structure everything else reads. The same
  function runs under Node, which is how `tools/check_plan.py` and the unit tests use it.
* `store.js` keeps one command in flight per device (`outbox`), merges what changes meanwhile,
  holds a local change against stale remote values (`intent`), and rolls back the keys a failed
  call carried (`detail.failed`, set by `ha.js#keysForCall`).
* `ha.js#command()` queues single-call commands for one tick and sends commands that differ only in
  their entity as one `entity_id: [...]` call (`groupCalls`, `flushBatch`). If a batch fails, each
  entity is retried alone so only the refusing devices roll back.
* `ha.js#watch()` pushes `lights`, `acs`, `features`, `caps` (a light's `supported_color_modes`) and
  `ranges` (a climate unit's `min_temp` / `max_temp`) into `store.applyRemote`. A plan item with an
  empty `capabilities` list is a deliberate plain on/off and is not widened.

## Storage

| Where | What |
|---|---|
| Lovelace dashboard `house3d-data` (hidden, admin-created on first save) | The plan, its previous version and the save token used for compare-and-swap (`saveStoredPlan({ base })` refuses a save over a plan that changed elsewhere). |
| Lovelace dashboard `house3d-scans` | Scan jobs (photos live in HA's media folder). |
| `localStorage` of the device | Layout / graphics preferences, the editor draft, the last device state (`house-control:state:v1`). |

## Build outputs

| Command (in `web/`) | Output | Used for |
|---|---|---|
| `npm run build` | `dist/` (chunks + `panel.js`) | Manual install under `/config/www/house3d`. |
| `npm run build:hacs` | `dist-hacs/house3d.js` | One self-contained file (HACS release asset): CSS inlined, `inlineDynamicImports`. CI asserts it references no other asset. |
| `npm run build:demo` | `dist-demo/` | GitHub Pages demo. |

Targets are `safari17` and `chrome103` (old Android tablets in the HA app).
`three` is pinned to an exact version: `three/shaderpatch.js` string-matches three.js internals and
`tests/shaderpatch.test.js` fails when an anchor stops matching.

## Editor modules

`editor.js` (3,452 LOC, down from 4,537) owns the top-level editor state and gesture orchestration;
pure rules, drawing helpers and self-contained inspector blocks live beside it:

| Module | Contents |
|---|---|
| `editor/placement.js` | `placementIssues(ctx)`: overlap, outside the room, through / too close to a wall, door and window clearance, stacked laundry. Mirrors `tools/check_plan.py` rules 1, 2 and the cheap part of 3 / 4. |
| `editor/snapping.js` | `snapToWallFace` (wall-mounted pieces) and `snapBackToWall` (a bed, sofa, desk… settles flush against the wall behind it), wall thickness constants. |
| `editor/svg-marks.js` | SVG marks for the 2D plan: device glyphs, shower pieces, cabinet module strip, room-part outline. |
| `editor/underlay.js` | Floor-plan image underlay encoding, placement/fit/two-point calibration math and inspector card. |
| `editor/cabinet-ui.js` | Parametric cabinet defaults, run-joining, depth keep-back and inspector block. |
| `editor/inspector-sections.js` | Specialised room & device inspector blocks (raised floor, stacked laundry, vacuum, curtain, presence, follow, TV remote, safety confirmation). |
| `editor/connections.js` | Device pickers (Home Assistant entities). |

## Tools

`tools/ha_client.py` is the one stdlib WebSocket client (https, Supervisor `/core/websocket`,
reverse-proxy subpaths, ping/pong, EOF detection). `setup_dashboard.py`,
`set_frontend_resource.py`, `tv_setup.py` and `pipeline/worker.py` use it.
`tools/check_plan.py` validates a plan (every floor on its own) and shares geometry constants with
`editor/placement.js`; keep the two in step.
