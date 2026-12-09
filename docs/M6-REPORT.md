# M6.1 acceptance report — House 3D in the disposable Home Assistant sandbox

- **Run:** 2026-12-09 18:02–18:20 CST (UTC+8), autonomous, read-only sandbox.
- **Sandbox:** <http://192.168.2.64:8124/> — Home Assistant **2026.12.1**, container `house3d-ha-sandbox`
  (`18a8f7dff487…`, `ghcr.io/home-assistant/home-assistant:stable`, started `2026-12-09T05:54:45Z`).
- **Accounts:** `house3d-admin` (owner/admin, `zh-Hans`) and `family` (non-admin, `system-users`).
  Passwords and tokens are deliberately not recorded here.
- **Browser:** headless Chrome 158.0.8127.108 over CDP, 1440×900, SwiftShader; CDP `hassTokens`
  injection for the owner and the real login form for `family`.
- **Build at the start:** `7f98b2e03df6` (installed `/local/house3d/`, resource
  `/local/house3d/panel.js?v=7f98b2e03df6`).
- **Build at the end:** `56d48934fd3a` (resource `/local/house3d/panel.js?v=56d48934fd3a`).

> **The sandbox changed while I was testing.** Another agent installed two newer builds during the run:
> `7f98b2e03df6` → `1eaff8471fbe` (18:05) → `56d48934fd3a` (18:08). Only `/config/www/house3d` and the
> resource URL changed; the container, HA version and accounts did not. `56d48934fd3a` is built from
> `feat/blank` commit `3a12aca` *"Fix blank House 3D dashboard inside Home Assistant"*, which is **not on
> `feat/m6`**. Results below say which build each PASS/FAIL applies to; the release build on `feat/m6`
> (`7679ccb` → `7f98b2e03df6`) is the one that must pass.

## Checklist

| # | Item | Result | Evidence |
|---|---|---|---|
| 1 | Resource registered in Settings → Dashboards → Resources: one, module | **PASS** | UI (`/config/lovelace/resources`) shows exactly one row: `/local/house3d/panel.js?v=56d48934fd3a`, type **JavaScript 模块** (module). `lovelace/resources/list` returns the same single entry (`type: "module"`). Screenshot `/tmp/m6-shots/01-resources.png`. |
| 2 | `/house-3d` opens and shows the House 3D view (header + 3D stage) | **FAIL on the release build `7f98b2e03df6`** — **PASS on the in-sandbox fix `56d48934fd3a`** | Release build: blank card, card rect **0×0**, `#app` empty; console errors below; screenshot `/tmp/m6-shots/02-blank-7f98b2e03df6.png`. Fix build: header `Demo Home` + `0 / 13 盏灯亮着`, 3D canvas **440×408**, WebGL true, plan `Demo Home`; screenshot `/tmp/m6-shots/02-house-3d-viewer.png`. |
| 3 | Card fills the panel view (no letterboxing/strip) | **FAIL** | Viewport 1440×900; the HA panel area (`hui-view`) is **1184×844** at (256,56) and the `<house3d-card>` host is 1184×844, but the inner `.card` is **440×800** at (628,78) — centred with ~365 px empty on each side. `.stage` is 440×408. Computed `.card { width: 440px; max-width: 100% }`; `?platform=web` does not change it (still 440 px). Screenshot `/tmp/m6-shots/03-card-size.png`; `/tmp/m6-shots/evidence/check3b.json`. |
| 4 | Editor overlay: gear opens it, it covers the page, plan visible, closing returns to the viewer | **PASS** (on `56d48934fd3a`) | Gear (`aria-label="编辑户型与设备"`) → `.house3d-overlay[data-mode=editor]` rect **0,0,1440,900**, `position: fixed`, inset 0, z-index 2147483000; plan SVG 1440×784 with 155 shapes. Close (`关闭`) removes the overlay, clears `mode-editor`, viewer visible again. No console errors. Screenshot `/tmp/m6-shots/04-editor-overlay.png`. |
| 5 | Scan overlay opens (camera button) and closes; no console errors | **PASS** (on `56d48934fd3a`) | Camera (`aria-label="拍照扫描"`) → `.house3d-overlay[data-mode=scan]` rect **0,0,1440,900**, `position: fixed`; scan page text in Chinese; `← 返回仪表盘` closes it and the viewer returns. No console errors or failed requests. Screenshot `/tmp/m6-shots/05-scan-overlay.png`. |
| 6 | Kiosk hides HA's sidebar/header and toggling back restores them | **PASS** (on `56d48934fd3a`) | Before: sidebar `display:flex`, width **255**; HA header `display:block`, height **56**; `--ha-sidebar-width: calc(256px + 0px)`. After the full-screen button: sidebar `display:none`, width **0**; header `display:none`, height **0**; kiosk stylesheet present; var **0px**. After a second tap: sidebar flex/255, header block/56, var restored, kiosk stylesheet removed. Screenshots `/tmp/m6-shots/06-kiosk-on.png`, `06-kiosk-off.png`. |
| 7 | Non-admin `family`: can log in, sees the House 3D dashboard and the real plan, cannot save | **FAIL** (login/permissions pass; real plan fails) | Real login form succeeded: user `Family`, `is_admin: false`, `is_owner: false`; sidebar lists **House 3D** and not the scan dashboard; card renders. But the plan is **"Demo Home"**, not a real plan: `house3d-data` has no stored config (`config_not_found`, "No config found."), so the app falls back to the bundled demo. No plan is stored in this sandbox, and the brief forbids plan edits, so the "real plan" sub-check cannot pass here (fixture gap, not permissions). Save refusal is correct: `lovelace/config/save` as `family` → `{ "code": "unauthorized", "message": "Unauthorized" }` (HA's handler is `@require_admin`); `saveStoredPlan` also checks `hass.user.is_admin`. Screenshot `/tmp/m6-shots/07-family-viewer.png`. |
| 8 | Language: `house3d-admin` is zh-Hans and the UI is Chinese; `?lang=en` renders English | **FAIL** (zh passes, `?lang=en` does not) | zh: `hass.language = zh-Hans`, UI Chinese (`一层 / 全部 / 整屋 / 盏灯亮着 …`), `#app[lang=zh-Hans]`; screenshot `/tmp/m6-shots/08-zh-Hans.png`. `?lang=en`: URL keeps `?lang=en`, `localStorage['house3d.lang'] = "en"`, but `document.documentElement.dataset.lang = "zh"` and **all UI text stays Chinese** (no English words). Cause: `panel-entry.js` calls `setLang(hass.language)` when HA hands over `hass`, after the module has resolved `?lang`, so zh-Hans overrides en. Screenshot `/tmp/m6-shots/08-en.png`; `/tmp/m6-shots/evidence/check8b.json`. |
| 9 | `panel_custom` YAML path | **NOT TESTED** | Would require a `configuration.yaml` edit and an HA restart; the sandbox was read-only for this run. |
| 10 | Install → upgrade → reload cycle | **NOT TESTED** | Read-only run; I did not perform a controlled upgrade. (I observed another agent's installs and the resource URL following the build, but that is not an acceptance test.) |
| 11 | Corrupt plan recovery from `house3d_plan_prev` | **NOT TESTED** | Would write `house3d-data`; the sandbox must not be changed. There is no stored plan to corrupt anyway. |
| 12 | Server-side: resource, dashboards, dashboard configs, plan read by `family`, `house3d-scans` admin-only | **PASS** (with one platform caveat) | `lovelace/resources/list`: exactly one, `module`, `?v=56d48934fd3a` = `build.txt`. `lovelace/dashboards/list`: `house-3d` (sidebar, non-admin), `house3d-data` (hidden, non-admin), `house3d-scans` (hidden, **require_admin: true**). `lovelace/config` `house-3d`: one `type: panel` view with `custom:house3d-card`. `house3d-data`: `config_not_found` (no plan stored) and the same answer for `family` (read allowed, nothing to read); family save → `unauthorized`. `house3d-scans`: family is redirected from `/house3d-scans` to `/home/overview` by the frontend. Caveat: HA 2026.12.1 does not enforce `require_admin` on the `lovelace/config` websocket *read* (only on save), so a non-admin with a websocket client can read scan-job data if it is ever stored there — an HA platform behaviour, not a House 3D change. |

**Tally:** 5 PASS (1, 4, 5, 6, 12), 4 FAIL (2, 3, 7, 8), 3 NOT TESTED (9, 10, 11). Items 4–6
could only be exercised on the fix build; on the release build they were unreachable because the card
was blank.

## Blocking issues

1. **Blank `/house-3d` on the release build (headline).** On `7f98b2e03df6` the card mounts but
   renders nothing: `<house3d-card>` is 0×0, `#app` is an empty `<div>`, and the module throws.

   ```
   error: D: 户型 "demo" 不是有效的 JSON：Unexpected token '<', "<!DOCTYPE "... is not valid JSON
       at ho (/local/house3d/assets/icons-C9uKtq6l.js:1:18683)
       at async Zo (/local/house3d/assets/main-DGpjHS_P.js:12:50350)

   Uncaught (in promise) TypeError: Cannot read properties of null (reading 'replaceChildren')
       at rt (/local/house3d/assets/main-DGpjHS_P.js:12:50054)
       at Zo (/local/house3d/assets/main-DGpjHS_P.js:12:50372)
   ```

   DOM on the failing build: `document.getElementById('app')` → `null`, while
   `card.querySelector('#app')` → an empty div (the card lives in `hui-card`'s shadow root).
   The plan request resolves the wrong URL: `./plans/demo.json` from `/house-3d/house` becomes
   `GET /house-3d/plans/demo.json` → **200 `text/html`** (HA's SPA fallback), so `res.json()` throws.
   Screenshot `/tmp/m6-shots/02-blank-7f98b2e03df6.png`.

   The fix is already committed on `feat/blank` as **`3a12aca`** and installed here as `56d48934fd3a`:
   it publishes the card's `#app` and the `panel.js` base to `main.js`/`config.js` and mirrors the
   stylesheet into the shadow root. With it the page renders (screenshot
   `/tmp/m6-shots/02-house-3d-viewer.png`) and the release blocker becomes "land the fix, rebuild,
   re-run this checklist on `feat/m6`".

2. **The card does not fill the panel view.** The card host fills 1184×844, but the inner `.card`
   stays 440×800 and is centred instead of stretching to the panel. Item 3.

3. **`?lang=en` is ignored.** `localStorage` says `en`, the UI stays Chinese because
   `setLang(hass.language)` runs after the module resolved the query. Item 8.

4. **No real plan is stored, so the non-admin "real plan" test cannot pass.** `house3d-data` is empty
   (`config_not_found`); the viewer shows the bundled demo. The M6.1 fixture needs a plan saved once
   as admin before the `family` check; item 7 and the "plan readable by family" half of item 12 are
   blocked by this, not by permissions.

5. **Three checklist items were not exercised** (9 `panel_custom` YAML, 10 upgrade cycle, 11 corrupt
   plan recovery). They need a disposable sandbox where config edits/restarts/data writes are allowed.

## What the lead should fix before release

1. **Land `3a12aca` on `feat/m6`** (merge `feat/blank` or cherry-pick), rebuild `web/dist`, run the
   install + `setup_dashboard.py` sequence, and confirm the resource `?v=` equals `build.txt` and the
   page has no console errors. Re-run items 2 and 4–8 on that build.
2. **Make `.card` fill a panel view** (width 100% when it is inside `<house3d-card>`/`<house3d-panel>`;
   keep the 440 px phone shape only for the standalone/phone layout). Item 3 currently fails at
   1440×900.
3. **Fix the language precedence**: an explicit `?lang=` must not be overwritten by
   `hass.language` on mount (apply `?lang` after, or skip `setLang(hass.language)` when the query is
   present). Item 8.
4. **Seed a real plan** in `house3d-data` on the sandbox (save once as `house3d-admin`), then re-run
   the `family` check: it must show the real plan, not demo, and still be refused on save.
5. **Run items 9–11** on a disposable sandbox: YAML `panel_custom` + restart, install/upgrade/reload
   with the `?v=` change, and corrupt-plan recovery from `house3d_plan_prev`.
6. Consider the `house3d-scans` read exposure: HA only enforces `require_admin` for the frontend and
   for writes. If scan jobs are sensitive, do not rely on the dashboard flag for read protection.

## Notes and minor observations

- No failed requests, no 4xx/5xx and no console exceptions on `56d48934fd3a` during the viewer,
  editor, scan and kiosk checks (only two `[house3d] quality: high` info logs).
- On one load the "Home Assistant 连接中断 · 显示最后已知状态" bar appeared although
  `hass.connection.connected` was true; four later samples had it hidden, so it looks like a startup
  race, not a persistent failure. Not counted as a failed item.
- `house-3d` is a panel view with `custom:house3d-card`; `house3d-data` and `house3d-scans` are
  storage dashboards with no views yet (they are used as key/value stores), as designed.
- The resource URL and `build.txt` matched at the end (`56d48934fd3a`); during the other agent's
  installs the resource followed the build only after `setup_dashboard.py` was re-run, which is the
  documented order (install first, then refresh the resource).

## Evidence

Screenshots (outside the repo):

| Path | What |
|---|---|
| `/tmp/m6-shots/01-resources.png` | Settings → Dashboards → Resources, one module row |
| `/tmp/m6-shots/01-dashboards.png` | the three House 3D dashboards and their flags |
| `/tmp/m6-shots/02-blank-7f98b2e03df6.png` | blank `/house-3d` on the release build |
| `/tmp/m6-shots/02-house-3d-viewer.png` | viewer on `56d48934fd3a` (header + 3D stage) |
| `/tmp/m6-shots/03-card-size.png` | 440 px card inside a 1184 px panel area |
| `/tmp/m6-shots/04-editor-overlay.png` | editor overlay covering the page |
| `/tmp/m6-shots/05-scan-overlay.png` | scan overlay |
| `/tmp/m6-shots/06-kiosk-on.png`, `06-kiosk-off.png` | sidebar/header hidden and restored |
| `/tmp/m6-shots/07-family-viewer.png` | `family` sees House 3D (demo plan) |
| `/tmp/m6-shots/08-zh-Hans.png`, `08-en.png` | Chinese UI; `?lang=en` still Chinese |

Machine-readable captures: `/tmp/m6-shots/evidence/` (`replay-old.json`, `replay-plans.json`,
`ui-checks.json`, `check1b.json`, `check3b.json`, `check8b.json`, `family-login.json`,
`family-ws.json`, `family-scans.json`, `offline-check.json`).

How the release-build blank was captured without touching the sandbox: the container keeps
`/config/www/house3d.backup-7f98b2e03df6`; I replayed those bytes over CDP `Fetch` request
interception (the installed build and the resource stayed untouched), then loaded `/house-3d` with the
owner token. The plan request was captured directly as `GET /house-3d/plans/demo.json` → 200
`text/html`.
