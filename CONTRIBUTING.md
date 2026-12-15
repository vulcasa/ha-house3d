# Contributing

## Set up

```sh
cd web
npm ci
npm run dev          # the app at http://localhost:5199/ (PORT=... to change it)
npm run dev:demo     # the same with the simulated Home Assistant (demo.html)
npm run dev:harness  # embedded <house3d-card> shadow-root harness (harness.html?delay=150&lang=zh)
```

Python 3.8+ (stdlib only) for `tools/`; Node 20+ for `web/` and for `tools/check_plan.py`, which
runs the app's `normalize()` through `node`.

## Before you push

```sh
cd web && npm test                                   # node:test unit tests
cd web && npm run test:e2e                           # headless Chrome E2E smoke (harness + editor + scan)
cd web && npm run bench                              # WebGL high/low benchmark via harness.html
cd web && npm run build && npm run build:demo && npm run build:hacs
python3 -m unittest discover -s tools -p 'test_*.py' -v
for p in web/public/plans/*.json; do python3 tools/check_plan.py "$p"; done
```

CI (`.github/workflows/ci.yml`) runs the same, plus `shellcheck` on the installer and sandbox
scripts, and checks that the HACS build is a single file.

## Rules of the house

* **A plan edit goes through `normalize()`.** New plan fields: add them to `config.js`
  (validation + default), `agent/plan-edit.js` (the field whitelists, or the field is silently
  dropped by AI edits), `docs/plan-format.md` and a test.
* **Every user-visible string goes through the dictionary** (`i18n.js`). `tests/ha-timers-store.test.js`
  fails on a `tr()` / `tf()` literal without a Chinese entry.
* **Whatever a view creates, it disposes.** Timers, window listeners and subscriptions of a view
  are registered so `teardownView()` can free them; `reloadPlan()` rebuilds the view after every
  editor save.
* **Validators stay in step.** A rule changed in `editor/placement.js` is changed in
  `tools/check_plan.py` (and the other way round); `tools/test_tools.py` runs the checker on every
  bundled plan and on `tools/fixtures/`.
* **Old tablets matter.** Anything that animates forever must stop on `QUALITY.low`; polling pauses
  while `document.hidden`.
* **Tests that touch real Home Assistant use the sandbox** (`sandbox/README.zh-CN.md`), never the
  production instance.
* Do not commit tokens, proxy addresses or credentials.

## Pull requests

One topic per PR, with its test. Describe what a user sees change, and which of the commands above
you ran. Roadmap items (`docs/ROADMAP.md`) are marked ✅ only with the evidence next to them.
