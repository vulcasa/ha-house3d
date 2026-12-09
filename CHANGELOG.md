# Changelog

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

## v0.2.2 — 2026-12-09

- **First save on a HACS install works.** The hidden `house3d-data` / `house3d-scans` dashboards
  were only created by `setup_dashboard.py`; a HACS/panel_custom install hit Home Assistant's
  "Unknown config specified: house3d-data" (and a false "plan changed elsewhere" before it). The
  app now creates the dashboards itself on first save/scan, does not treat an empty store as a
  conflict, and retries once if the dashboard registry races the write.
