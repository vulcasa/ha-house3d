# M6.1 acceptance report — House 3D in the disposable Home Assistant sandbox

- **Runs:** Run 1 on 2026-12-09 18:02–18:20 CST, Run 2 on 2026-12-09 18:23–18:29 CST, Run 3 on
  2026-12-09 18:31–18:35 CST (UTC+8), read-only sandbox.
- **Sandbox:** <http://192.168.2.64:8124/> — Home Assistant **2026.12.1**, container `house3d-ha-sandbox`
  (`18a8f7dff487…`), started `2026-12-09T05:54:45Z`.
- **Accounts:** `house3d-admin` (owner/admin, `zh-Hans`) and `family` (non-admin, `system-users`).
  Passwords and tokens are deliberately not recorded here.
- **Browser:** headless Chrome 158.0.8127.108 over CDP, 1440×900 (and 1440×813 for the lead's
  1184×757 panel measurement), SwiftShader; CDP `hassTokens` injection for the owner; `family` was
  logged in through the real login form in Run 1 and the still-valid session token was reused in Run 2.
- **Builds:** Run 1 started on `7f98b2e03df6` and ended on `56d48934fd3a` (another agent installed the
  blank-page fix mid-run); Run 2 tested `6b7419738ccc`; **Run 3 tested `4536e7536890`** (resource
  `/local/house3d/panel.js?v=4536e7536890`), the build with the `:is(house3d-card, house3d-panel)`
  shadow-root scoping fix. The sandbox has a seeded plan named **"Sandbox Home"** (`house3d_format: 1`).

## Final verdict (after Run 3, build 4536e7536890)

| # | Item | Verdict | Key evidence |
|---|---|---|---|
| 1 | Resource registered: one, module | **PASS** | Settings → Dashboards → Resources shows one row `/local/house3d/panel.js?v=4536e7536890`, type **JavaScript 模块**; `lovelace/resources/list` agrees. |
| 2 | `/house-3d` shows header + 3D stage | **PASS** | Fresh tab: header `Sandbox Home`, 3D canvas 960×844 (900 px viewport) / 960×757 (813 px) with WebGL; console clean. |
| 3 | Card fills the panel view (no letterboxing/strip) | **PASS (caveat)** | Fill fixed: card = view = 1184×844 at 1440×900 and 1184×757 at 1440×813; stage 960×844/757 on the left; panel 224×780/693 at x=1216, inside the clip. Rooms and devices are reachable (both scroll). **Caveat:** the scenes row is not scrollable and the last scene, “Away”, is off-screen at x≈1451 — a small remaining defect. See Run 3. |
| 4 | Editor overlay opens, covers, plan visible, closes | **PASS** | Overlay 0,0,1440,900, plan 155 shapes, close returns to viewer. |
| 5 | Scan overlay opens/closes, no console errors | **PASS** | Overlay 0,0,1440,900; closes; no errors. |
| 6 | Kiosk hides/restores HA sidebar and header | **PASS** | Sidebar 255→0 + `display:none`, header 56→0; restored on second tap. |
| 7 | Non-admin sees the real plan, cannot save | **PASS** | `family` sees **"Sandbox Home"**, `is_admin: false`; save → `unauthorized`. |
| 8 | zh-Hans UI Chinese; `?lang=en` English | **PASS** | zh: Chinese UI; en: `appLang=en`, English strings, no Chinese. |
| 9 | `panel_custom` YAML path | **NOT TESTED** | Needs a `configuration.yaml` edit + restart; sandbox read-only. |
| 10 | Install → upgrade → reload | **NOT TESTED** | No controlled upgrade performed. |
| 11 | Corrupt-plan recovery | **NOT TESTED** | Would write `house3d-data`; sandbox read-only. |
| 12 | Server-side resource/dashboards/configs | **PASS** | Resource matches build; three dashboards/flags; house-3d panel view + `custom:house3d-card`; family reads "Sandbox Home"; scans dashboard `require_admin`. |

**Release status: nearly ready.** All the original blockers are fixed: the page renders, the card
fills the panel, the controls are back on-screen, `?lang=en` works, and `family` sees the seeded plan.
One small layout defect remains (the scenes row clips “Away” and cannot scroll), and items 9–11 are
still unexercised. **9 PASS (item 3 with the scenes caveat), 0 FAIL, 3 NOT TESTED.**

Items 2, 3 and 8 were re-verified on `4536e7536890`; items 1, 4–7 and 12 carry over from Run 2 (the
Run 3 change is layout CSS only).

## Run 2 (build 6b7419738ccc)

- **When:** 2026-12-09 18:23–18:29 CST.
- **HA:** 2026.12.1; **build:** `6b7419738ccc` (`build.txt` and the resource URL match).
- **Plan store:** `house3d-data` contains `house3d_format: 1`, `house3d_plan.name = "Sandbox Home"`.
- **Console (fresh tab):** one `[house3d] quality: high` info log, zero exceptions, zero failed
  requests. (On a reused tab Chrome replays the previous document's old `7f98b2e03df6` log entries via
  `Log.enable`; those are stale and are **not** errors from this build.)
- **Screenshots:** `/tmp/m6-shots/02-run2-viewer-fresh.png`, `03-run2-813.png`,
  `04-run2-editor.png`, `05-run2-scan.png`, `06-run2-kiosk-on.png`, `07-run2-family.png`,
  `08-run2-en.png`, `08-run2-zh.png`, `01-run2-resources.png`.

### Item 2 — PASS

Fresh tab, 1440×900, owner: `/house-3d` loads (redirects to `/house-3d/house`), plan **"Sandbox Home"**,
header `Sandbox Home / 0 / 13 盏灯亮着`, 3D canvas 1184×960, `WebGL` true. One info log, no exceptions.

### Item 3 — FAIL (regression): letterboxing fixed, controls clipped

At **1440×900**: `hui-view` and `<house3d-card>` and `.card` are all **1184×844** — the 440 px
letterboxing is gone. At **1440×813** (the lead's 1184×757 case): all three are **1184×757** — also
fixed. But the content does not fit:

| Node | 1440×900 | 1440×813 |
|---|---|---|
| `.card` / view | 1184×844 | 1184×757 |
| `.stage` | **1184×960** | **1184×960** |
| `.panel` | y=**982**, h=16 | y=**982**, h=16 |
| `.rooms` | y=**1056** | y=**1056** |

`.card-clip` has `overflow: clip`, the page has no scroll (`body.scrollHeight = 900`), so the scenes,
rooms and device controls are entirely off-screen and unreachable. The screenshot shows only the 3D
model and the header.

**Why:** the card lives in `hui-card`'s shadow root and the full stylesheet is mirrored into that root.
The base `.stage` rule applies, but the split-layout rules are written as `html.ios.split .stage` /
`html.ios.split .panel`; a shadow tree cannot match an `html` ancestor outside it, so they never apply.
Verified in the page:

```js
stage.matches('html.ios.split .stage')  // false
panel.matches('html.ios.split .panel')  // false
stage.getRootNode() !== document        // true
// stage 1184×960, panel top 926px, --split-start 960px
```

The result is a full-width, 960 px-tall stage with the panel positioned at `top ≈ 926` inside an
844/757 px clip. Fix by giving the shadow copy host-based layout rules (`:host(.split) …`) or by
setting the split class/state on the card itself, so the stage takes the card's height and the panel
stays visible. Evidence: `/tmp/m6-shots/evidence/run2-rootcause.json`, `run2-fresh.json`, `run2-813.json`.

### Item 4 — PASS

Gear (`编辑户型与设备`) opens `.house3d-overlay[data-mode=editor]` at **0,0,1440,900**, `position: fixed`,
z-index 2147483000; the plan SVG is 1440×784 with 155 shapes; `关闭` removes the overlay and the viewer
returns. No errors. Screenshot `04-run2-editor.png`.

### Item 5 — PASS

Camera (`拍照扫描`) opens `.house3d-overlay[data-mode=scan]` at **0,0,1440,900**, `position: fixed`;
`← 返回仪表盘` closes it; no console errors. Screenshot `05-run2-scan.png`.

### Item 6 — PASS

Before: sidebar `flex`/255 px, HA header `block`/56 px, `--ha-sidebar-width: calc(256px + 0px)`.
After full-screen: sidebar `none`/0, header `none`/0, kiosk stylesheet present, var `0px`. Second tap:
sidebar `flex`/255, header `block`/56, stylesheet removed. Screenshot `06-run2-kiosk-on.png`.

### Item 7 — PASS

Using the `family` session created by Run 1's real login form (token still valid): `auth/current_user`
→ `Family`, `is_admin: false`, `is_owner: false`. The viewer shows **"Sandbox Home"** (not "Demo Home"),
the sidebar lists **House 3D**, and the scan dashboard is absent. `lovelace/config` for `house3d-data`
returns the seeded plan; a save of that same config as `family` returns:

```json
{ "code": "unauthorized", "message": "Unauthorized" }
```

Screenshot `07-run2-family.png`; evidence `run2-family.json`, `run2-family-save.json`.

### Item 8 — PASS

- `?lang=zh`: `appLang=zh-Hans`, `dataset.lang=zh`, Chinese UI (`一层`, `盏灯亮着`, `全部开启`).
- `?lang=en`: even though `hass.language=zh-Hans`, `appLang=en`, `storedLang=en`, `dataset.lang=en`,
  `chinese=false`, and the UI is English (`lights on`, `All on`, `All off`, `Whole home · 0 of 13 on`).
  Plan/room names remain user data (English), as designed.

Screenshots `08-run2-zh.png`, `08-run2-en.png`; evidence `run2-admin.json`.

### Item 1 / 12 — PASS

Resources: UI shows one row `/local/house3d/panel.js?v=6b7419738ccc` (type module); WS returns the same
single entry. Dashboards: `house-3d` (sidebar, non-admin), `house3d-data` (hidden, non-admin),
`house3d-scans` (hidden, `require_admin: true`). `lovelace/config` for `house-3d`: one `type: panel`
view with `custom:house3d-card`. `house3d-data` is readable by `family` (the "Sandbox Home" plan) but
not writable (`unauthorized`); the scans dashboard is admin-only. The HA 2026.12.1 caveat from Run 1
still applies: `require_admin` is not enforced on the `lovelace/config` websocket read, only on save.

## Run 3 (build 4536e7536890)

- **When:** 2026-12-09 18:31–18:35 CST.
- **HA:** 2026.12.1; **build:** `4536e7536890` (`build.txt` and the resource URL match).
- **Plan store:** `house3d-data` → `house3d_format: 1`, `house3d_plan.name = "Sandbox Home"`.
- **Console:** 4 `[house3d] quality: high` info logs (one per navigation), **0 exceptions, 0 failed
  requests**.
- **Screenshots:** `/tmp/m6-shots/02-run3-viewer-900.png`, `03-run3-813.png`,
  `03-run3-devices-scrolled.png`, `03-run3-scenes-scrolled.png`, `08-run3-en.png`, `08-run3-zh.png`.

### Item 3 — PASS on the fill, one scenes-row defect remains

At **1440×900**: `hui-view`, `<house3d-card>`, `.card` and `.card-clip` are all **1184×844**. The
stage is **960×844 at x=256** (left half), the panel is **224×780 at x=1216** (right edge 1440); both
are inside the clip and the viewport. At **1440×813** the same layout is **1184×757**, stage
**960×757**, panel **224×693** at x=1216 — this matches the lead's 1184×757/960×757/224×693 numbers.
The scenes, rooms, device list and header are visible; the 3D stage no longer overflows.

Reachability tests:

| Control | Result |
|---|---|
| Rooms | `.rooms` is `overflow-x:auto` (scrollWidth 468 / client 240); scrolled to the end, the last room **“Kitchen”** sits at x=1393–1440; clicking it moves the active state to Kitchen and the tiles update (5). **Reachable.** |
| Devices | `.devices` is `overflow-y:auto` (scrollHeight 1491 / client 541); scrolled to the bottom, the last tile **“Fridge”** is at y=729, fully inside the panel and viewport. **Reachable.** |
| Scenes | `.scenes` is `overflow-x:visible` (scrollWidth 253 / client 208). **“Night”** starts at x=1409 (partly clipped) and **“Away”** is at x=1451–1485 — entirely outside the 1440 viewport. The page, panel and scenes row do not scroll (`scrollX=0`, `panel.scrollLeft=0`, `scenes.scrollLeft=0`), so **“Away” cannot be tapped.** |

**Remaining defect:** the scenes row needs `overflow-x:auto` (or the panel must be wider). The narrow
224 px panel is a layout-math artefact: `phoneLayout()` is fed `innerWidth` (1440) and produces
`--split-start: 960`, but the card is only 1184 wide, so the panel gets 1184−960 = **224 px**, below the
layout's own `PANEL_MIN` (360). Computing the split from the card's 1184 px width would give
`start=704`, panel **480 px**, which fits all six scenes (and the two-column device tiles without the
current “C… / Fa…” truncation). Either fix clears the defect; the card-width fix is the cleaner one.

### Item 2 — PASS

Fresh tab at 1440×900: `/house-3d` loads, plan **“Sandbox Home”**, header `Sandbox Home / 0 / 13 盏灯亮着`,
3D canvas **960×844**, WebGL true. One info log, no exceptions, no failed requests.

### Item 8 — PASS (sanity)

`?lang=en`: `appLang=en`, `storedLang=en`, `chinese=false`, English strings (`lights on`, `All on`,
`Whole home`). `?lang=zh`: `appLang=zh-Hans`, Chinese strings. Unchanged from Run 2.

## Run 1 (build 7f98b2e03df6) — original checklist, for the record

Run 1 started on `7f98b2e03df6`; another agent installed `1eaff8471fbe` (18:05) and `56d48934fd3a`
(18:08) mid-run. The original table below records that state. Items 2, 3, 7 and 8 are superseded by
Run 2 and Run 3; items 4–6 were only reachable on the fix build.

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | Resource registered: one, module | **PASS** | One row, `type: module` (URL tracked the installed build). |
| 2 | `/house-3d` shows header + 3D stage | **FAIL on `7f98b2e03df6`**, PASS on `56d48934fd3a` | Blank card (0×0, empty `#app`) on the release build; rendered after the fix. Console below. |
| 3 | Card fills the panel view | **FAIL** | Card 1184×844 but inner `.card` 440×800 centred; `.stage` 440×408. |
| 4 | Editor overlay | **PASS** (on `56d`) | Full-page overlay, plan visible, clean close. |
| 5 | Scan overlay | **PASS** (on `56d`) | Full-page overlay, clean close, no errors. |
| 6 | Kiosk | **PASS** (on `56d`) | Sidebar 255→0, header 56→0; restored. |
| 7 | Non-admin real plan | **FAIL** | Login and save refusal passed, but `house3d-data` was empty → "Demo Home". |
| 8 | Language | **FAIL** | zh worked; `?lang=en` was overridden by `hass.language`. |
| 9–11 | — | **NOT TESTED** | Read-only sandbox. |
| 12 | Server-side | **PASS** | Resource/dashboards/configs as designed. |

**Run 1 blank-page evidence (build `7f98b2e03df6`):**

```
error: D: 户型 "demo" 不是有效的 JSON：Unexpected token '<', "<!DOCTYPE "... is not valid JSON
    at ho (/local/house3d/assets/icons-C9uKtq6l.js:1:18683)
    at async Zo (/local/house3d/assets/main-DGpjHS_P.js:12:50350)

Uncaught (in promise) TypeError: Cannot read properties of null (reading 'replaceChildren')
    at rt (/local/house3d/assets/main-DGpjHS_P.js:12:50054)
    at Zo (/local/house3d/assets/main-DGpjHS_P.js:12:50372)
```

`document.getElementById('app')` was `null` while `card.querySelector('#app')` existed (shadow root);
`GET /house-3d/plans/demo.json` returned **200 `text/html`** (HA's SPA fallback). Screenshot
`/tmp/m6-shots/02-blank-7f98b2e03df6.png`, captured by replaying the sandbox's own
`/config/www/house3d.backup-7f98b2e03df6` through CDP request interception.

## Remaining issues (after Run 3)

1. **Scenes row clips “Away” (item 3 caveat).** The card now fills the panel and the controls are
   on-screen; rooms and devices scroll correctly. The `.scenes` row has `overflow-x: visible`, so on the
   224 px panel “Night” is partly and “Away” is fully outside the 1440 px viewport, with no scroll
   container. Fix by making `.scenes` scrollable or by computing the split from the card's width so the
   panel is 480 px rather than 224 px. This is the only remaining layout defect.
2. **Items 9–11 are still not tested** (`panel_custom` YAML + restart, install/upgrade/reload,
   corrupt-plan recovery). They need a disposable sandbox where config/restart/data writes are allowed.

The blank page, 440 px letterboxing, the clipped control panel, `?lang=en` and the missing real plan are
**fixed** in `4536e7536890`.

## What the lead should fix before release

1. **Clear the scenes-row defect (small):** either give `.scenes` an `overflow-x:auto` lane, or compute
   the split from the card's width (1184 px → panel 480 px, `start=704`) instead of `innerWidth`
   (1440 px → `start=960`, panel 224 px). The card-width fix also removes the truncated device labels
   (“C… / Fa…”) caused by the 100 px tiles.
2. **Run items 9–11** in a disposable sandbox and record the results in this report.
3. Re-check item 3 after the scenes fix; items 2, 7 and 8 are confirmed and need no rework.

## Notes and minor observations

- The console is clean in a fresh tab on both `6b7419738ccc` and `4536e7536890` (Run 3: four quality
  info logs, zero exceptions). The old `7f98b2e03df6` error visible in a reused tab is Chrome replaying
  the previous document's log entries; it is not produced by the new builds.
- `?lang=en` now wins over `hass.language`; plan/room names stay as user data in both languages.
- `house-3d` is a panel view with `custom:house3d-card`; `house3d-data` and `house3d-scans` are storage
  dashboards with no views (used as key/value stores), as designed.
- The resource URL and `build.txt` match at the end of Run 3 (`4536e7536890`). Install first, then
  `setup_dashboard.py`, as documented.
- Run 3 confirms the lead's measurements at 1440×813 exactly (card 1184×757, stage 960×757, panel
  224×693 at x=1216) and scales correctly at 1440×900 (card 1184×844, stage 960×844, panel 224×780).

## Evidence

Run 3 screenshots:

| Path | What |
|---|---|
| `/tmp/m6-shots/02-run3-viewer-900.png` | viewer at 1440×900: card 1184×844, stage 960×844, panel 224×780 |
| `/tmp/m6-shots/03-run3-813.png` | viewer at 1440×813: card 1184×757, stage 960×757, panel 224×693; scenes row clipped |
| `/tmp/m6-shots/03-run3-devices-scrolled.png` | device list scrolled to the last tile (reachable) |
| `/tmp/m6-shots/03-run3-scenes-scrolled.png` | scenes row after an attempted scroll: “Away” stays off-screen |
| `/tmp/m6-shots/08-run3-en.png`, `08-run3-zh.png` | English and Chinese UI |

Run 2 screenshots:

| Path | What |
|---|---|
| `/tmp/m6-shots/01-run2-resources.png` | one module row, `?v=6b7419738ccc` |
| `/tmp/m6-shots/02-run2-viewer-fresh.png` | 3D stage filling the panel; controls clipped (Run 2 defect) |
| `/tmp/m6-shots/03-run2-813.png` | same at 1440×813 / panel 1184×757 |
| `/tmp/m6-shots/04-run2-editor.png` | editor overlay |
| `/tmp/m6-shots/05-run2-scan.png` | scan overlay |
| `/tmp/m6-shots/06-run2-kiosk-on.png`, `06-run2-kiosk-off.png` | kiosk on/off |
| `/tmp/m6-shots/07-run2-family.png` | `family` sees "Sandbox Home" |
| `/tmp/m6-shots/08-run2-zh.png`, `08-run2-en.png` | Chinese and English UI |

Run 1 screenshots: `/tmp/m6-shots/01-resources.png`, `02-blank-7f98b2e03df6.png`,
`02-house-3d-viewer.png`, `03-card-size.png`, `04-editor-overlay.png`, `05-scan-overlay.png`,
`06-kiosk-on.png`, `06-kiosk-off.png`, `07-family-viewer.png`, `08-zh-Hans.png`, `08-en.png`.

Machine-readable captures: `/tmp/m6-shots/evidence/` — Run 3 (`run3.json`, `run3-reach.json`,
`run3-scroll.json`, `run3-scenes.json`, `run3-away.json`), Run 2 (`run2-admin.json`, `run2-fresh.json`,
`run2-813.json`, `run2-rootcause.json`, `run2-family.json`, `run2-family-save.json`,
`run2-resources.json`, `run2-ws-state.json`, `run2-ws2.json`) and Run 1 (`replay-old.json`,
`replay-plans.json`, `ui-checks.json`, `check1b.json`, `check3b.json`, `check8b.json`,
`family-login.json`, `family-ws.json`, `family-scans.json`, `offline-check.json`).
