# Changelog

## v0.3.0 — 2026-12-15

- **Batched service calls (M1.11)**: "All off", scenes and room switches send one
  `entity_id: [...]` call per identical service call instead of one request per device; a failed
  batch is retried per entity so only the devices that refused roll back.
- **Live capabilities (M1.7)**: a light's brightness / white / colour controls and a climate unit's
  set-point range follow what Home Assistant reports, not what the plan recorded when it was linked.
- **Furniture snaps to walls (M5.3)**: dragging a bed, sofa, desk, wardrobe, TV stand… settles its
  back flush against the wall behind it (Alt-drag to place freely).
- **`check_plan.py` checks every floor** (messages say `floor <id>`), with a two-floor fixture.
- Editor: `placement.js`, `snapping.js`, `svg-marks.js`, `underlay.js`, `cabinet-ui.js` and
  `inspector-sections.js` split out of `editor.js` (4,537 → 3,452 lines).
- **Scan job reliability (M1.9) & ML pin (M4.7)**: `worker.py` claims jobs with a 5-minute lease
  renewed in the background, reclaims expired leases, and both `worker.py` and `scan/jobs.js`
  use verify-and-retry writes (`rev`) to survive concurrent browser/worker updates; `vggt` pinned
  to commit `a288dd0f14786c93483e45524328726ab7b1b4ce`.
- **Dev harness, E2E smoke & benchmark (M0.5 / M2.8)**: committed `web/harness.html`
  (`npm run dev:harness`), zero-dependency headless Chrome CDP smoke test (`npm run test:e2e`),
  and WebGL benchmark runner (`npm run bench`, baselines recorded in `docs/PERF.zh-CN.md`).
- **M6.2 sandbox rollout & rollback rehearsal** recorded in `docs/PRODUCTION-TEST.zh-CN.md`.
- Fixes from the audit: view teardown no longer leaks timers/listeners, AI plan edits keep kitchen /
  wall-cabinet / device fields, robot vacuums stand on raised floors, `devices-test.json` validates.
- Tooling: `tools/ha_client.py` (one WebSocket client), unit tests (`npm test`, `unittest`), CI runs
  them and the HACS single-file check; `three` pinned to 0.186.1; `docs/ARCHITECTURE.md`, `CONTRIBUTING.md`.

## v0.2.5 — 2026-12-10

- **Wall clearance relaxed to 1 cm** (was 6 cm) for furniture in both the editor hints and
  `check_plan.py`; a bed or sofa can sit close to the wall again.
- **Furniture spanning merged rooms** is accepted: the editor's placement check now tests the union
  of the room's rectangles instead of each rectangle separately, so a piece across the seam of a
  merged “客厅” no longer reports “sticks out of the room”. Wall clearance and door checks still use
  the real room walls (internal seams are not walls).

## v0.2.4 — 2026-12-10

- **Custom cabinet builder (MVP)**: one `cabinet` furniture type with six families, module strip
  (door / drawer / open), widths/plinth/worktop/colour/handle, procedural 3D carcass, editor panel
  and a showroom plan.
- **B1** raised platforms use the room's own floor material (stone stays stone); a `partOf` bay keeps
  its own flooring too.
- **B2** overlapping devices can be cycled by tapping again / Alt+click; the lower one is selectable.
- **B3** every depth-aware furniture piece has an editable `depth` (clamped per type).
- **B4** closing the editor after a save rebuilds the viewer without a page refresh.
- **B5** the “N” north marker stays outside the footprint and is depth-hidden when the house covers it.
- **B6** shower glass door is freestanding (no wall snapping).
- **B7** editor placement-conflict hints (overlap/outside/through wall/door/stack) without blocking save.
- **B8** kitchen `uppers` toggle (base run without wall cabinets).
- **B9** parametric kitchen worktop height/thickness/overhang, cooktop, sink, backsplash.
- **B10** AI plan edits keep the new furniture fields (cabinet, depth, kitchen parameters).

## v0.2.3 — 2026-12-10

- **Plan files in the phone/panel editor**: Home → 户型文件 → 导入/导出, same JSON as the desktop buttons.
- **Raised floors per room** (`floorRaise`, metres): bay windows and platforms get a real step; floor
  furniture and devices rise with the platform, walls/ceilings/doors stay put.
- **Robot vacuum** (`vacuum.*`) and **motorised curtains** (`cover.*`, modes center/left/right) with
  3D models, animations, tiles/sheets and editor inspectors.
- **Bathroom furniture**: wall-mounted shower head and transparent shower glass door.
- **Stacked washer/dryer** (`stackedOn`): the dryer sits on the washer on a 2 cm kit.
- **Dashboard switching**: returning to House 3D inside Home Assistant no longer needs a refresh; the
  new card adopts the running viewer. The first mount also publishes the editor router again.
- check_plan knows the new furniture/device types and stacked pairs.

## v0.2.2 — 2026-12-09

- **First save on a HACS install works.** The hidden `house3d-data` / `house3d-scans` dashboards
  were only created by `setup_dashboard.py`; a HACS/panel_custom install hit Home Assistant's
  "Unknown config specified: house3d-data" (and a false "plan changed elsewhere" before it). The
  app now creates the dashboards itself on first save/scan, does not treat an empty store as a
  conflict, and retries once if the dashboard registry races the write.

## v0.2.1 — 2026-12-09

- HACS packaging: one self-contained `house3d.js` (~1.5 MB, ~385 KB gzip), release workflow,
  install guide in [docs/HACS.zh-CN.md](docs/HACS.zh-CN.md).
- Fix the custom-repository URL in the HACS guide (this fork, `vulcasa/ha-house3d`).

## v0.2.0 — 2026-12-09

First HACS-ready build of the product-line fork.

- Native embedding: `<house3d-card>` / `<house3d-panel>`, no iframe; editor and scan open as overlays.
- Chinese UI (781 dictionary entries) with `?lang=zh|en`; follows `hass.language` otherwise.
- Plan safety: compare-and-swap saves, unsaved drafts, restore-previous, recovery page, per-call rollback.
- Layout: full-bleed inside Home Assistant's shadow root, sized from the card; split/table layouts.
- Performance: capped light slots, idle AC airflow, per-floor furniture/zones, lazy bloom target,
  push state updates, cheaper timer discovery; debug FPS badge; software-GPU fallback.
- Readability: explicit text colour / dark colour-scheme, independent of the HA theme;
  lower lamp glare (measured −41% mean luminance at night).
- M6.1 acceptance 12/12 on the disposable HA sandbox ([docs/M6-REPORT.md](docs/M6-REPORT.md)).
