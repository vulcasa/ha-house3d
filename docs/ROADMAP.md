# Roadmap — from "author's own house" to "a house you can hand to someone else"

Baseline: `422a8ec` (2026-12-02), fork `vulcasa/ha-house3d`, upstream `kichappa/ha-house3d` (MIT).

The 3D half of this project is close to product quality: a demand-driven render loop, dynamic
resolution, static batching, a GL fault ladder, and every Adreno 530 workaround carrying the failure
it prevents in a comment. The gaps are in the *other* half — storage concurrency, permission
fallbacks, install/upgrade, tests, and about 1,400 lines of a native-shell past that is dead (or
worse, simulates a feature). This roadmap closes that half in dependency order, and only then adds
features.

## Status (product-line fork, 2026-12-09)

This fork is being taken as its own product line: **native panel/card embedding, Chinese-first UI**.
The first structural slice is in:

| Item | State |
|---|---|
| M4.1 panel/card embedding | **done** — `panel.js` registers `<house3d-card>` and `<house3d-panel>`; HA injects `hass`; editor/scan open as overlays; `setup_dashboard.py` writes the card + module resource; kiosk works same-document |
| M3.2 i18n | **framework + zh done** — `web/src/i18n.js` with auto-translation in `h()`, viewer/editor/scan covered; deep Tuya/validation strings remain; language follows `hass.language`, `?lang=` overrides |
| M1.2 non-admin read | **partial** — `house3d-data` is created readable by all users; write stays admin-gated |
| M0 CI | pending — build passes, `check_plan` still manual |

Order from here: M1 (data safety) → M4.2 (HACS packaging) → M3.3/M3.4 (units, a11y) → M2 (performance) →
M5 (remove the native-shell residue). See [PANEL.zh-CN.md](PANEL.zh-CN.md) for the embedding design.

Guiding rule: **never regress the four properties that make it work** — no backend, one static
build, render on demand, and no HTML sinks. Everything below is additive or local.

---

## M0 — Foundation (0.5 day)

Nothing here is user-visible; it is what makes the rest verifiable.

| ID | Change | Acceptance |
|---|---|---|
| M0.1 | `.github/workflows/ci.yml`: build web + demo, run `tools/check_plan.py web/public/plans/demo.json`, `python -m compileall tools`, `ruff`, `shellcheck` | CI green on `main`; a broken plan or a syntax error fails the PR |
| M0.2 | `docs/ARCHITECTURE.md` (entry points, data flow, where the plan lives), `CONTRIBUTING.md`, this file | A newcomer can run the demo and the editor from the doc alone |
| M0.3 | Issue/PR templates + labels: `data-loss`, `perf`, `ha-compat`, `i18n`, `good first issue` | The M1/M2 items exist as issues with file:line and acceptance criteria |
| M0.4 | `npm run check` = build + `check_plan`; document the venv for the Python tools | One command answers "is this branch sane?" |

---

## M1 — Data safety and trust (≈4.5 days)

Every item here is a path where a user can silently lose work or see a lie. This block is the
reason to do the fork at all.

| ID | Change | Evidence | Effort |
|---|---|---|---|
| M1.1 | Installer guard: refuse unless target is missing/empty/has `index.html`; stage into `<dir>.new` and swap; `--force` for the deliberate case; same for `install.ps1` | [`install.sh`](../tools/install.sh#L16-L27) `rm -rf "$TARGET"` on the mounted-folder branch | 0.5 d |
| M1.2 | Plan load must not be silent: classify `config_not_found` (fall back to demo) vs permission/network (retry + banner, never substitute demo). Cheapest fix: create `house3d-data` with `require_admin: False` (writes are already gated by `hass.user.is_admin` in [`ha.js`](../web/src/ha.js#L317-L320)) | [`ha.js`](../web/src/ha.js#L306-L315) swallows every error; [`setup_dashboard.py`](../tools/setup_dashboard.py#L81-L90) makes storage admin-only while the visible panel is not | 0.5–1 d |
| M1.3 | Save = compare-and-swap + draft: keep the canonical hash of what was loaded, re-read before writing, abort with "changed elsewhere"; autosave to `localStorage` on the existing debounce and `pagehide`; add "Restore previous" (the data already exists as `house3d_plan_prev`) to the editor and to the `fatal()` page | [`editor.js`](../web/src/editor/editor.js#L2022-L2039), [`ha.js`](../web/src/ha.js#L317-L326); the correct pattern already ships in [`tv_setup.py`](../tools/tv_setup.py#L637-L649) | 1.5 d |
| M1.4 | Per-call rollback: `command()` records which keys each service call covers and rejects with `detail.failed`, making the existing branch in `store.rollback` live | [`ha.js`](../web/src/ha.js#L208-L216) never produces `detail.failed`; [`store.js`](../web/src/store.js#L161-L171) reads it | 0.5 d |
| M1.5 | Connection state: use `hass.connection` to show "Home Assistant unreachable — last known state", dim controls, resync everything on reconnect | [`getHass()`](../web/src/ha.js#L11-L19) ignores socket state; polling a frozen `hass.states` looks like a quiet house | 0.5 d |
| M1.6 | Scan jobs: lease + heartbeat, reclaim stale `processing`, retry `update_job`; fix the missing fallback plan (`apartment.json` → `demo.json`) and add `https` to the worker's WS client | [`worker.py`](../tools/pipeline/worker.py#L104-L137), [`worker.py`](../tools/pipeline/worker.py#L20-L30), [`scan.js`](../web/src/scan/scan.js#L32-L37) | 1 d |

Exit criteria: kill HA while the panel is open → banner, controls disabled, auto-recovery; two tabs
saving → the second is refused with a recovery path; a wrong install path → refused; no path leads
to a demo home without saying so.

---

## M2 — Deliver the 60 fps promise (≈3 days)

All of these are "the stage never idles, or idles at the most expensive setting" bugs. Each fix is
small and independently shippable; together they are what the README already claims.

| ID | Change | Evidence | Effort |
|---|---|---|---|
| M2.1 | Light budget: keep window fills/beams out of the `lit` count (own fixed slots, fade by window area), cap the high-water mark, reset it when graphics change | [`world.js`](../web/src/three/world.js#L437-L450) `slotCount = Math.max(...)`, driven by daylight point/spot lights | 0.5 d |
| M2.2 | AC airflow: animate at 15–20 fps on low power, or stop after N seconds without interaction | [`ac.js`](../web/src/three/ac.js#L139-L143) returns "active" while `power > 0`; first launch switches one on ([`main.js`](../web/src/main.js#L85)) | 0.5 d |
| M2.3 | Wake only on a real resume: `if (!world.isRunning()) world.setRunning(true)` | [`main.js`](../web/src/main.js#L316-L319) + [`world.js`](../web/src/three/world.js#L1256) cause 4 full-resolution frames per `pointermove` | 15 min |
| M2.4 | Free what is not used: drop the composer when `glow` turns off; fix the GPU ladder's impossible condition `G.glowLite && composer` | [`world.js`](../web/src/three/world.js#L1101-L1104), [`world.js`](../web/src/three/world.js#L478-L484) | 30 min |
| M2.5 | Per-floor visibility: hide furniture on floors below; build group zones lazily per shown level and cache them | [`world.js`](../web/src/three/world.js#L181-L186), [`world.js`](../web/src/three/world.js#L1203-L1210) | 1 d |

Exit criteria: with an AC on, the page reaches a real idle (assert via a new `world.debugState()`
exposing `running`, `awake`, `slotCount`, `drawCalls`); `world.bench(4)` on `demo.json` stays within
5 % of the baseline on the Full preset and improves on Low.

---

## M3 — Format, language, accessibility (≈5–6 days)

| ID | Change | Why | Effort |
|---|---|---|---|
| M3.1 | Plan format v2: write `{format: 1, plan, saved, by}` in `house3d-data`; `migrate()` on load; unknown enum values become warnings + fallback type so the editor can always save a repair | `demo.json` has `"version": 1` but nothing reads it ([`plan-edit.js`](../web/src/agent/plan-edit.js#L341) only preserves it); one unknown `type` makes the dashboard fatal *and* blocks saving | 1.5 d |
| M3.2 | i18n: `t()` + `en` catalog + `zh` catalog, `hass.language` fallback, per-plan room names untouched | ~200 hard-coded English strings; HA users expect translatable UI | 2–3 d |
| M3.3 | Units at the boundary: convert climate `current_temperature`/`temperature`/targets with the entity's unit; keep the plan in °C | [`ha.js`](../web/src/ha.js#L80-L83) passes raw values while sensors convert ([`ha.js`](../web/src/ha.js#L105-L108)); US installs show "72.0 °C" | 0.5 d |
| M3.4 | A11y pass: real `<button>`s or keydown on editor rows, `role="dialog"` + focus trap on sheets, `role="status"` on status/toast, `prefers-reduced-motion` for wall sinking/glow/presence/timer rings | Keyboard + screen-reader users are a real HA audience | 1 d |
| M3.5 | (Optional) follow `hass.themes.darkMode` / `--primary-color` for the UI chrome; the 3D scene stays authored-dark | Kiosk currently looks pasted-on next to HA | 0.5 d |

Exit criteria: a plan with an unknown `type` opens, warns, and is still saveable; switching HA to
`zh-Hans` translates the panel and editor; `?lang=zh` works in the demo.

---

## M4 — Distribution (≈8–10 days)

This is the difference between "clone, SSH, run Python with a token" and "install like any HACS
frontend".

| ID | Change | Notes | Effort |
|---|---|---|---|
| M4.1 | Replace the iframe panel with `panel_custom` (`embed_iframe: false`) or a Lovelace card element that receives `hass` as a property; delete the parent-DOM kiosk injection | Removes the same-origin requirement ([`getHass()`](../web/src/ha.js#L11-L19)), the `ha-drawer`/`hui-root` CSS surgery ([`kiosk.js`](../web/src/kiosk.js#L10-L44)), and one cache-busting step | 3 d |
| M4.2 | HACS packaging: `hacs.json`, frontend resource name, release workflow that builds `dist` and attaches it, `?v=<version>` from the release tag | Users stop needing Samba/SSH; upgrades become "update in HACS + reload HA" | 2 d |
| M4.3 | Photo pipeline as a Home Assistant add-on (Dockerfile + `config.yaml`, host network, GPU notes) or a documented `docker compose` for the GPU box | Today it is "pip install torch, edit env vars, run a worker by hand" | 3 d |
| M4.4 | Releases: tags, `CHANGELOG.md`, screenshots from `docs/media`, upgrade notes | Cache busting and "did the update work?" both become answerable | 0.5 d |

---

## M5 — Finish or remove the half-features (variable)

| ID | Decision | Effort |
|---|---|---|
| M5.1 | **AI/MCP layer.** Remove `agent/console.js`, the `?mode=agent` console, `island/`, `widgets.js`, the never-called `planMenu()` and the `createAgent()` boot call — or implement a real endpoint. As shipped, the console fabricates a `trycloudflare` address and activity log and claims "private by design"; that is worse than absent. Keep `agent/plan-edit.js`: it is a pure, validated plan-operation layer and the right base for the photo proposal path. | 0.5 d to remove / 5 d to implement |
| M5.2 | **Editor completeness:** floor-plan image underlay with two-point scale calibration (the cheapest way to model a real apartment), multi-select + copy/paste across floors, room area labels, "snap to wall" for furniture backs. | 4 d |
| M5.3 | **Polygon rooms / angled walls.** Deliberately deferred: it changes the plan model, wall generation, opening parameterisation and hit-testing. Only worth it if real plans demand it. | 5 d |
| M5.4 | **TV setup** as a documented recipe (or an HA blueprint) for the common TV/soundbar/backlight combinations; keep the Python CLI as the source of truth. | 1 d |

---

## What must not be "modernised"

1. The demand-driven render loop with `wake()`/`awake` and dynamic resolution
   ([`world.js`](../web/src/three/world.js#L939-L1026)). It is why the tablet survives 24/7.
2. Optimistic writes + hold + settle-resync ([`store.js`](../web/src/store.js#L86-L127)). Fix the
   gaps *inside* it; do not replace it with a state library.
3. No `innerHTML` anywhere ([`dom.js`](../web/src/ui/dom.js#L4-L24)). The plan JSON crosses devices
   and users; this is the property that matters.
4. One validator, shared by the 3D layer, the editor and `check_plan.py`
   ([`config.js`](../web/src/config.js#L149)). Keep one source of truth.
5. `tv_setup.py`'s dry-run + ownership markers + re-read-before-write
   ([`tv_setup.py`](../tools/tv_setup.py#L873-L881), [`tv_setup.py`](../tools/tv_setup.py#L637-L649)).
   It should be the template for every other writer, not the exception.

---

## Upstream PR queue

Small, isolated, low-conflict — send these first so the fork stays close to upstream.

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

Fork-only (upstream after they mature): `panel_custom` entry, i18n, plan format v2, editor underlay.

---

## Risks

| Risk | Mitigation |
|---|---|
| The plan lives in an undocumented Lovelace config blob; a future HA may validate or strip unknown keys | Keep `house3d_plan_prev`, add JSON export/import in the editor, document the path so HA backups (which include `.storage`) cover it; long term move to `panel_custom` + a tiny custom integration with `Store` |
| Fork diverges on `panel_custom` / i18n and can no longer merge upstream | Land the 10 small PRs first, keep big changes on a `local/*` branch, rebase monthly, keep `main` = upstream |
| `three` shader patches (the 42→58 fps win) break on a three upgrade | Exact pin + a headless shader-compile smoke asserting `fastShaderState` is fully true |
| `panel_custom` CSS bleed breaks the dark stage | Scope every style under the custom element; keep the iframe path behind `?embed=1` for one release |
| Photo pipeline needs an NVIDIA GPU most HA boxes lack | Document the remote-worker mode as the default; the add-on is for people with a GPU host |

---

## First 7 days

| Day | Work |
|---|---|
| 1 | M0.1–M0.3 (CI, templates, this roadmap committed), open M1/M2 issues |
| 2 | M1.1 installer guard + PR #1; M2.3 + M2.4 one-liners |
| 3 | M1.2 plan-load classification + storage visibility; M1.4 rollback keys |
| 4 | M1.3 save CAS + draft + restore-previous |
| 5 | M1.5 disconnect banner; M2.1 light budget |
| 6 | M2.2 AC idle, M2.5 floors; benchmark before/after, record numbers |
| 7 | M1.6 scan lease; open the next 5 upstream PRs; write the release notes |

Definition of done for a personal-use fork: installed via HACS, UI in Chinese, no save/install path
can lose data, the tablet reaches idle with the AC on, saves are conflict-safe, and a corrupt plan
is one click away from recovery.
