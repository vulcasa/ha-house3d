// house3d: the embedded entry — a Home Assistant panel or Lovelace card, no iframe.
//
// Home Assistant hands the element its live `hass` object (and updates it on every state change),
// so the app borrows it the same way the iframe build borrowed its parent's. Two tags are
// registered:
//
//   <house3d-panel>  for `panel_custom` with `embed_iframe: false`
//   <house3d-card>   for a dashboard card: `type: custom:house3d-card` (what tools/setup_dashboard.py writes)
//
// The editor and the photo-scan page open as full-screen overlays above the panel, so the panel
// only has to mount the viewer once and the Home Assistant page is never navigated away from.
//
// Build: `web/vite.config.js` emits `panel.js` (stable name) + hashed chunks. Serve it as a frontend
// module resource: `/local/house3d/panel.js?v=<build>`.

import css from './style.css?inline';
import { setLang, currentLang, onLangChange, tr, forcedLang } from './i18n.js';

// A single-file HACS build inlines main.js into this module, so its top-level code is evaluated
// when the bundle loads — before Home Assistant has created <house3d-card>. Tell it not to boot
// itself here; #mount calls start() with the card's own mount point once the element is connected.
window.__HOUSE3D_EMBEDDED__ = true;

// The full-bleed layout in style.css is keyed off `html.ios` / `html.split`, which do not exist
// inside Home Assistant's shadow root. Re-state the essential layout as :host rules for the copy
// that lives in the shadow tree; the document copy ignores them.
const EMBEDDED_CSS = `
/* Scoped to our element, not :host: the stylesheet is injected into the shadow root that HOLDS
   the card, so :host is Home Assistant's wrapper (hui-card), not <house3d-card>. */
:is(house3d-card, house3d-panel) { display: block; }
/* house3d: state the dark stage's text colour in the shadow tree too. :root only matches the
   document, so without this a light Home Assistant theme leaves inherited black text on our
   dark blue background (white on macOS, where the user's HA theme is dark). */
:is(house3d-card, house3d-panel),
:is(house3d-card, house3d-panel) #app,
:is(house3d-card, house3d-panel) .card,
:is(house3d-card, house3d-panel) .card-clip {
  color: var(--text, #f3f5fa);
  color-scheme: dark;
}
:is(house3d-card, house3d-panel) #app { padding: 0; place-items: stretch; }
:is(house3d-card, house3d-panel) .card {
  --stage-h: var(--split-start, min(470px, 52%));
  --safe-top: env(safe-area-inset-top, 0px);
  --safe-bottom: env(safe-area-inset-bottom, 0px);
  width: auto; height: auto; border-radius: 0; box-shadow: none;
}
:is(house3d-card, house3d-panel) .card-clip { border-radius: 0; box-shadow: none; }
:is(house3d-card, house3d-panel) .notch { display: none; }
:is(house3d-card, house3d-panel) .top { padding: calc(var(--safe-top) + 6px) 18px 0 20px; }
:is(house3d-card, house3d-panel) .stage::after { height: calc(var(--safe-top) + 96px); }
:is(house3d-card, house3d-panel) .panel { container-type: inline-size; }
:is(house3d-card, house3d-panel).split .stage { inset: 0 auto 0 0; width: var(--split-start); height: auto; }
:is(house3d-card, house3d-panel).split .stage canvas {
  -webkit-mask-image: linear-gradient(90deg, #000 0%, #000 90%, transparent 100%);
  mask-image: linear-gradient(90deg, #000 0%, #000 90%, transparent 100%);
}
:is(house3d-card, house3d-panel).split .panel, :is(house3d-card, house3d-panel).split .sheet {
  inset: calc(var(--safe-top) + 64px) 0 0 var(--split-end);
  padding-right: max(16px, calc(var(--safe-right) + 6px));
}
:is(house3d-card, house3d-panel).split .sheet { padding-left: 20px; padding-right: max(20px, calc(var(--safe-right) + 8px)); }
:is(house3d-card, house3d-panel).split .devices { margin-right: min(-16px, calc(-6px - var(--safe-right))); padding-right: max(16px, calc(var(--safe-right) + 6px)); }
:is(house3d-card, house3d-panel).split .panel-toast { left: calc(var(--split-end) + 16px); right: max(16px, var(--safe-right)); }
:is(house3d-card, house3d-panel).table .stage canvas {
  -webkit-mask-image: linear-gradient(180deg, #000 0%, #000 92%, transparent 100%);
  mask-image: linear-gradient(180deg, #000 0%, #000 92%, transparent 100%);
}
:is(house3d-card, house3d-panel).table .panel, :is(house3d-card, house3d-panel).table .sheet { top: calc(var(--split-end) + 12px); }
`;

function injectStyles(host) {
  // The document copy paints the overlays (they live on document.body) and defines the CSS
  // variables that inherit into the card.
  if (!document.getElementById('house3d-style')) {
    const style = document.createElement('style');
    style.id = 'house3d-style';
    style.textContent = css;
    document.head.appendChild(style);
  }
  // Home Assistant renders dashboard cards inside a shadow root, and document styles do not
  // cross that boundary. Without a copy in the card's own root the element has no size and the
  // 3D stage never shows, so mirror the stylesheet into the root that holds the card.
  const root = host?.getRootNode?.();
  if (root && root !== document && root.querySelector && !root.querySelector('#house3d-style')) {
    const style = document.createElement('style');
    style.id = 'house3d-style';
    style.textContent = css + EMBEDDED_CSS;
    root.appendChild(style);
  }
}

// house3d: Home Assistant tears a dashboard's cards down when the user leaves the dashboard and
// builds NEW elements when they come back (same element reuse is not guaranteed). main.js can only
// boot once per page, so the new card must adopt the running #app instead of asking for a second
// 3D world: otherwise it creates an empty #app, start() is a no-op, and the stage stays black.
let liveApp = null;
let liveHost = null;
let liveMounted = false; // main.js has been imported for liveApp

class House3DPanel extends HTMLElement {
  #hass = null;
  #app = null;
  #started = false;
  #mounted = false;
  #mountTimer = 0;
  #overlay = null;
  #dispose = null;
  #config = null;
  #route = null;
  #langBar = null;
  #langOff = null;
  #mirror = null;
  #mirrorFn = null;

  set hass(hass) {
    this.#hass = hass || null;
    if (!hass) return;
    // The rest of the app reads Home Assistant through ha.js#getHass(), which looks here first.
    window.__HASS__ = hass;
    if (hass.language && !forcedLang) setLang(hass.language); // ?lang= is an explicit override
    // Home Assistant may set properties before or after the element is connected: mount on the
    // first hass either way, so the viewer never starts against the demo plan.
    if (this.isConnected) this.#mount();
  }

  get hass() { return this.#hass; }

  set narrow(value) { this.toggleAttribute('narrow', Boolean(value)); }

  set route(value) { this.#route = value; }

  /** Lovelace cards get their YAML/visual-editor options here; none are needed yet. */
  setConfig(config) { this.#config = config || {}; }

  connectedCallback() {
    // Also on a reconnect: Home Assistant may move the card to another shadow root, and the
    // stylesheet copy has to exist in the root that holds it now.
    injectStyles(this);
    if (this.#started) { this.#activate(); return; }
    this.#started = true;
    // `panel_custom` (embed_iframe: false) puts the element directly under <ha-panel-custom>,
    // whose height is auto; without a height the viewer is a 0 px strip. A dashboard card lives
    // in a sized card wrapper instead, so only the panel case needs the viewport height.
    if (this.closest('ha-panel-custom')) {
      this.classList.add('house3d-panel-view');
      this.style.height = '100vh';
      this.style.minHeight = '100vh';
    }
    // Coming back to the dashboard does not reuse the element: take the running app with us and
    // skip the boot (a second 3D world would need a second WebGL context, and main.js cannot
    // start twice). The old host keeps its #app reference, which #activate() moves back if
    // Home Assistant ever re-attaches the old element instead.
    if (liveApp) {
      this.#app = liveApp;
      this.#mounted = liveMounted;
      this.#activate();
      return;
    }
    this.#app = document.createElement('div');
    this.#app.id = 'app';
    this.#app.lang = currentLang() === 'zh' ? 'zh-Hans' : 'en';
    this.appendChild(this.#app);
    liveApp = this.#app;
    liveHost = this;
    // Same wiring as a reconnect: this publishes __HOUSE_ROUTER__ (the menu button needs it on the
    // very first load too), mirrors the layout classes, starts the language listener and mounts.
    this.#activate();
    // The timer keeps the standalone demo and a page that framed the module without Home Assistant
    // working (they get the demo plan); #mount() is a no-op once #activate() has started it.
    this.#mountTimer = setTimeout(() => this.#mount(), 1500);
  }

  /**
   * Make this element the live host of the already-running app: move #app in (if another card or a
   * previous mount still holds it), restore the per-host wiring and measure/wake the 3D world.
   * Idempotent, so a plain reconnect of the same element only re-measures.
   */
  #activate() {
    if (!this.#app) return;
    liveApp = this.#app;
    liveHost = this;
    if (this.#app.parentNode !== this) this.appendChild(this.#app);
    if (this.#hass) {
      window.__HASS__ = this.#hass;
      if (this.#hass.language && !forcedLang) setLang(this.#hass.language);
    }
    window.__HOUSE_BOOT__ = { ...(window.__HOUSE_BOOT__ || {}), app: this.#app };
    window.__HOUSE_ROUTER__ = {
      openEditor: (options) => this.#open('editor', options),
      openScan: (room) => this.#open('scan', { room }),
    };
    this.#watchClasses();
    if (!this.#langOff) this.#langOff = onLangChange(() => this.#showLangBar());
    // A card left before the delayed boot ran (standalone/demo): boot into the same #app now.
    if (!this.#mounted) this.#mount();
    this.#wakeWorld();
  }

  /** The world outlives the element on SPA navigation: measure it again and restart the loop. */
  #wakeWorld(tries = 0) {
    const world = window.__house?.world;
    if (!world) {
      // main.js may still be loading the plan for the first mount (or the boot was started by
      // #mount just above); keep checking while this card is on screen.
      if (tries < 600 && this.isConnected) requestAnimationFrame(() => this.#wakeWorld(tries + 1));
      return;
    }
    // The card is in a newly built part of Home Assistant's shadow tree: the canvas may have the
    // old size or none at all. resize() re-measures it, re-centres the camera and wakes the loop.
    world.setRunning(true);
    world.resize();
    requestAnimationFrame(() => { if (this.isConnected) world.resize(); });
  }

  // :host(.split) / :host(.table) need the classes on the element: inside Home Assistant's
  // shadow root the html-level classes are invisible to the stylesheet.
  #watchClasses() {
    const mirror = this.#mirrorFn || (this.#mirrorFn = () => {
      for (const name of ['split', 'table', 'lowpower']) this.classList.toggle(name, document.documentElement.classList.contains(name));
    });
    mirror();
    this.#mirror?.disconnect();
    this.#mirror = new MutationObserver(mirror);
    this.#mirror.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  #mount() {
    if (this.#mounted) return;
    this.#mounted = true;
    liveMounted = true;
    clearTimeout(this.#mountTimer);
    // main.js mounts into this.#app instead of looking up `#app` in the document: the card sits
    // in Home Assistant's shadow root, where document.getElementById() cannot see it. The module
    // base is the panel.js URL, so plans/ are fetched from /local/house3d/ rather than from the
    // dashboard's route (/house-3d/plans/demo.json is Home Assistant's HTML fallback).
    window.__HOUSE_BOOT__ = { ...(window.__HOUSE_BOOT__ || {}), app: this.#app };
    window.__HOUSE3D_BASE__ = new URL('.', import.meta.url).href;
    import('./main.js')
      .then((module) => module.start(this.#app))
      .catch((error) => {
        this.#app.textContent = `House 3D could not start: ${error?.message || error}`;
        console.error('[house3d] panel failed to start', error);
      });
  }

  disconnectedCallback() {
    clearTimeout(this.#mountTimer);
    this.#close();
    this.#langOff?.();
    this.#langOff = null;
    this.#langBar?.remove();
    this.#langBar = null;
    this.#mirror?.disconnect();
    this.#mirror = null;
    // Leaving the dashboard detaches the card but keeps the page (and the world) alive. Stop
    // drawing while nothing is on screen; #activate() restarts it if this element is re-attached,
    // and a fresh card for the next visit adopts the app instead. Only the host may stop the
    // loop: an old element disconnecting after its successor adopted the app must not.
    if (liveHost === this) {
      liveHost = null;
      window.__house?.world?.setRunning(false);
    }
  }

  /** house3d: "Language changed · tap to apply" above the panel and any open overlay. */
  #showLangBar() {
    if (!this.isConnected || !this.#mounted) return; // the first mount still renders in the new language
    const text = tr('Language changed · tap to apply');
    if (this.#langBar) { this.#langBar.textContent = text; return; }
    const bar = document.createElement('button');
    bar.type = 'button';
    bar.className = 'house3d-lang-bar';
    bar.textContent = text;
    bar.addEventListener('click', () => location.reload());
    document.body.appendChild(bar);
    this.#langBar = bar;
  }

  async #open(kind, options) {
    if (this.#overlay) return;
    const overlay = document.createElement('div');
    overlay.className = 'house3d-overlay';
    overlay.dataset.mode = kind;
    document.body.appendChild(overlay);
    this.#overlay = overlay;
    document.documentElement.classList.add(kind === 'editor' ? 'mode-editor' : 'mode-scan');
    // The 3D stage behind the overlay needs no frames while it is covered.
    window.__house?.world?.setRunning(false);
    const close = () => this.#close();
    try {
      // Both modules return a dispose() that frees their timers, listeners, observers and the
      // preview world; it is called before the overlay is removed (and again on disconnect).
      let dispose = null;
      if (kind === 'editor') {
        const module = await import('./editor/editor.js');
        dispose = await module.bootEditor(overlay, { onLeave: close, ...(options || {}) });
      } else {
        const module = await import('./scan/scan.js');
        dispose = await module.bootScan(overlay, {
          onLeave: close,
          onEdit: (next) => { close(); this.#open('editor', next); },
        });
      }
      // Closed while the module was still loading: nothing may be left behind.
      if (this.#overlay !== overlay) { try { dispose?.(); } catch { /* already gone */ } return; }
      this.#dispose = typeof dispose === 'function' ? dispose : null;
    } catch (error) {
      close();
      window.__house?.panel?.toast?.(String(error?.message || error), true);
      console.error(`[house3d] ${kind} failed to start`, error);
    }
  }

  #close() {
    const overlay = this.#overlay;
    if (!overlay) return;
    // house3d: the editor saves the plan into Home Assistant; the viewer behind it was built from
    // the plan as it was when the page loaded and would keep showing the old rooms and devices
    // until a page refresh. Closing the editor asks main.js to re-read the stored plan and rebuild
    // the level (it compares that plan with the one on screen, so closing without a save — and an
    // editor's unsaved changes — rebuild nothing).
    const wasEditor = overlay.dataset.mode === 'editor';
    // Clear the fields first, so the teardown cannot re-enter this close or run twice.
    this.#overlay = null;
    const dispose = this.#dispose;
    this.#dispose = null;
    try { dispose?.(); } catch (error) { console.warn('[house3d] overlay teardown failed', error); }
    overlay.remove();
    document.documentElement.classList.remove('mode-editor', 'mode-scan');
    window.__house?.world?.setRunning(true);
    // Only while this card is still on the page: leaving the dashboard closes the overlay too.
    if (wasEditor && this.isConnected) void window.__house?.reloadPlan?.();
  }
}

class House3DCard extends House3DPanel {}

if (!customElements.get('house3d-panel')) customElements.define('house3d-panel', House3DPanel);
if (!customElements.get('house3d-card')) customElements.define('house3d-card', House3DCard);

// Makes the card appear in the dashboard's "Add card" picker.
window.customCards = window.customCards || [];
window.customCards.push({
  type: 'house3d-card',
  name: 'House 3D',
  description: 'A live 3D model of your home, with your real lights and devices.',
  preview: false,
  documentationURL: 'https://github.com/kichappa/ha-house3d',
});
