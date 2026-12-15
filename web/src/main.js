import { loadRawConfig, normalize, isLinked, warningText } from './config.js';
import { tr, t as tf } from './i18n.js';
import { createStore } from './store.js';
import { createWorld } from './three/world.js';
import { QUALITY } from './three/quality.js';
import { createPanel } from './ui/panel.js';
import { h } from './ui/dom.js';
import { phoneLayout, sameLayout } from './ui/layout.js';
import { createPullUp } from './ui/pullup.js';
import { isPhone, post, incoming, haptic } from './bridge.js';
import { bindPlan, watch, resync, findGroups, setGroup, watchSun, watchPresence, watchConnection, resyncAll, getHass, restorePreviousPlan, canon } from './ha.js';
import { ZONE_COLORS } from './three/zones.js';
import { initKiosk, toggleKiosk } from './kiosk.js';
import { layoutPin, applyUiPrefs } from './prefs.js';
applyUiPrefs(); // house3d: html.lowpower (flat controls over the 3D view) on low-power devices
import { initWake } from './wake.js';
import { watchTimers } from './timers.js';

const STAGE_INSETS = [62, 50]; // header above, panel overlap below
// house3d: respect the system's reduced-motion setting for the authored intro (the WebGL camera
// wall-sink lives in three/, edited elsewhere; the intro is the part this entry point can skip).
const reduceMotion = (() => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; } })();

// house3d: the mount point. Resolved in start(), not when this module is evaluated: a single-file
// HACS build inlines this module into panel-entry, where the top-level code runs before the card
// element exists (and before Home Assistant creates it). panel-entry calls start(<its #app>) once
// the element is connected; the standalone page has no boot app and lets start() find #app.
let app = null;

// Height of the status bar / Dynamic Island on a phone; 0 everywhere else.
function safeAreaTop() {
  const probe = document.body.appendChild(h('div', { style: { position: 'fixed', paddingTop: 'var(--safe-top-preview, env(safe-area-inset-top, 0px))' } }));
  const top = parseFloat(getComputedStyle(probe).paddingTop) || 0;
  probe.remove();
  return top;
}

// house3d: inside a panel/card the editor and the scan page open over the panel instead of
// navigating the Home Assistant page away (see panel-entry.js); the standalone page still uses URLs.
function openMode(mode, room) {
  const router = window.__HOUSE_ROUTER__;
  if (mode === 'scan' && router?.openScan) { router.openScan(room); return; }
  const u = new URL(location.href);
  u.searchParams.set('mode', mode);
  if (room) u.searchParams.set('room', room);
  location.href = u.toString();
}

function openEditor(options) {
  const router = window.__HOUSE_ROUTER__;
  if (router?.openEditor) { router.openEditor(options); return; }
  const u = new URL(location.href);
  u.searchParams.set('mode', 'editor');
  if (options?.section) u.searchParams.set('section', options.section);
  location.href = u.toString();
}

// house3d (debug): a small fixed FPS readout at the top-right of the 3D stage.
// It sits in the DOM (not in the canvas), so it never shifts layout; `pointer-events: none` keeps
// it out of the way and the timer only reads world.stats() — it never calls wake(), so the
// demand-driven render loop still idles (and the badge then shows "—").
// ?fps=0 hides it; a software rasteriser gets a "软件渲染" label (see three/quality.js).
function mountFpsBadge(world, panel) {
  if (new URLSearchParams(location.search).get('fps') === '0') return () => {};
  const text = h('span', { i18n: false }, 'FPS — · — ms · — calls');
  const badge = h('div', { i18n: false, role: 'status', 'aria-live': 'off', style: {
    position: 'fixed',
    top: 'calc(env(safe-area-inset-top, 0px) + 62px)',
    right: '8px',
    zIndex: '3', // above .stage (1) and .tint (2), below .top (5) and sheets/menus
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 9px',
    borderRadius: '999px',
    border: '1px solid rgba(255, 255, 255, 0.16)',
    background: 'rgba(10, 14, 26, 0.82)',
    color: '#dfe7f7',
    font: '600 10.5px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontVariantNumeric: 'tabular-nums',
    letterSpacing: '0.01em',
    whiteSpace: 'nowrap',
    pointerEvents: 'none',
    userSelect: 'none',
    boxShadow: '0 4px 14px rgba(0, 0, 0, 0.35)',
  } }, text);
  if (QUALITY.software) {
    const soft = h('span', { i18n: false, style: { color: '#ffcf6b' } }, `· ${tr('Software rendering')}`);
    badge.append(soft);
  }
  badge.title = `house3d debug · quality: ${QUALITY.low ? 'low' : 'high'} (${QUALITY.source})`
    + ` · GPU: ${QUALITY.gpu || 'unknown'}`
    + ' · "—" while idle (the stage only draws when something changes) · ?fps=0 hides this';
  badge.dataset.quality = QUALITY.low ? 'low' : 'high';
  // Inside the card, not a sibling of it: .card sets isolation:isolate, so a badge appended to
  // #app would sit in the root stacking context and float above the card's sheets/ring/confirm.
  // In the card's context z-index 3 is above .stage (1) and .tint (2), below .sheet (4), .top (5)
  // and the dialogs (40/50); it is still under #app, so it works in the HA shadow root too.
  const host = panel.canvas.closest('.card') || app;
  host.append(badge);

  // Keep it over the stage's right edge (on a wide layout the control panel starts there);
  // on a phone the stage is full width, so this is simply 8 px from the window's right.
  const place = () => {
    const r = panel.canvas.getBoundingClientRect();
    const right = r.width ? Math.max(8, window.innerWidth - r.right + 8) : 8;
    badge.style.right = `${Math.round(right)}px`;
  };
  const observer = new ResizeObserver(place);
  observer.observe(panel.canvas);
  window.addEventListener('resize', place, { passive: true });

  const update = () => {
    const s = world.stats();
    text.textContent = s.idle || s.fps == null
      ? 'FPS — · — ms · — calls'
      : `FPS ${s.fps} · ${s.ms} ms · ${s.calls} calls`;
  };
  place();
  update();
  const timer = setInterval(update, 500); // ~2×/s; reading stats only, never waking the renderer
  // house3d: the badge belongs to one viewer (main.js remounts it after a plan save); give the
  // timer, the observer and the listener back instead of stacking a second badge on every rebuild.
  return () => {
    clearInterval(timer);
    observer.disconnect();
    window.removeEventListener('resize', place);
    badge.remove();
  };
}

function fatal(title, error, actions = []) {
  console.error(error);
  const code = h('code', String(error?.message || error));
  const row = actions.length ? h('div.fatal-actions', actions.map((action) => h('button.btn', {
    onclick: async () => {
      try { await action.run(); } catch (e) { code.textContent = String(e?.message || e); }
    },
  }, action.label))) : null;
  app.replaceChildren(h('div.fatal', h('h1', title),
    'The floor plan could not be loaded. Restore the previous version, open the demo home, or reload.',
    code, row));
  post('ready', { error: String(error?.message || error) });
}

/** Puts Home Assistant's previous plan back and reloads; the current one is kept as the new previous. */
async function restoreAndReload() {
  await restorePreviousPlan();
  location.reload();
}

// house3d: the viewer that is mounted now, and how to take it apart again. Saving in the editor
// changes the plan in Home Assistant, which the running viewer knows nothing about; closing the
// editor re-reads the plan and rebuilds the viewer from it (reloadPlan below). The old world,
// its watchers and its listeners are released first, so a save-and-close cannot stack a second
// renderer, timer or badge on the first.
let mounted = null;
let reloading = false;
let mountedKiosk = false;

async function boot() {
  let raw;
  let config;
  try {
    raw = structuredClone(await loadRawConfig());
    config = normalize(raw);
  } catch (error) {
    fatal('Could not open this home', error, [
      { label: 'Restore previous', run: restoreAndReload },
      { label: 'Open the demo home', run: async () => { location.search = '?plan=demo'; } },
      { label: 'Reload', run: async () => location.reload() },
    ]);
    return;
  }
  mountView(raw, config);
}

/** Takes the mounted viewer apart: its world, every watcher and listener it added. */
function teardownView() {
  const view = mounted;
  mounted = null;
  if (!view) return;
  for (const off of view.offs.splice(0)) { try { off(); } catch { /* already gone */ } }
  for (const observer of view.observers.splice(0)) { try { observer.disconnect(); } catch { /* already gone */ } }
  try { view.world?.dispose(); } catch (error) { console.warn('[house3d] could not free the old view', error); }
}

/**
 * Re-reads the stored plan and rebuilds the viewer on the level it is showing, without a page
 * reload: rooms, furniture, devices and the control panel all come from the plan Home Assistant
 * has now. Nothing is taken from an editor: if the stored plan is the one already on screen (the
 * editor was closed without saving, or not changed) nothing is rebuilt, so unsaved edits cannot
 * leak in. Camera and zoom reset with the new world; the floor on show is kept.
 * Called by panel-entry.js when it closes the editor overlay; safe to call at any time.
 */
export async function reloadPlan() {
  if (reloading || !mounted) return false;
  reloading = true;
  const before = mounted;
  try {
    let raw;
    try {
      raw = structuredClone(await loadRawConfig());
    } catch (error) {
      // Home Assistant refused the read: keep showing the old plan rather than a blank stage.
      before.panel?.toast?.(tf('Could not re-read the plan: {error}', { error: error?.message || error }));
      return false;
    }
    if (mounted !== before) return false; // something else remounted while we read
    if (canon(raw) === canon(before.raw)) return false; // nothing was saved
    const config = normalize(raw);
    mountView(raw, config, before.world?.level);
    return true;
  } catch (error) {
    console.warn('[house3d] could not rebuild the view from the saved plan', error);
    mounted?.panel?.toast?.(tf('Could not rebuild the view: {error}', { error: error?.message || error }));
    return false;
  } finally {
    reloading = false;
  }
}

function mountView(raw, config, level = null) {
  teardownView();
  const view = { raw, config, store: null, panel: null, world: null, offs: [], observers: [] };
  mounted = view;
  // Every window/document listener this mount adds is given back by teardownView().
  const on = (target, type, fn, opts) => {
    target.addEventListener(type, fn, opts);
    view.offs.push(() => target.removeEventListener(type, fn, opts));
  };

  const store = createStore(config);
  view.store = store;
  view.offs.push(() => store.dispose());
  bindPlan(config);
  const linked = [...config.lights, ...config.acs].some(isLinked);
  // Never invent a starting state for real hardware: it reports its own.
  if (!store.restored && !linked) {
    // First launch: start with something worth looking at.
    const first = config.scenes.find((s) => s.id === 'cozy') || config.scenes[1] || config.scenes[0];
    if (first) store.applyScene(first.id);
    if (config.acs[0]) store.setAC(config.acs[0].id, { on: true, target: 23 });
  }

  let world;
  const panel = createPanel(app, config, store, {
    onFocus: (target) => world?.focus(target),
    onMenu: (anchor, reason) => {
      if (reason === 'escape') post('close');
      else if (reason === 'scan') openMode('scan', panel.room !== 'all' ? panel.room : null);
      else if (reason === 'kiosk') {
        const { on, ok } = toggleKiosk();
        panel.setKioskIcon(on);
        panel.toast(!ok ? 'Could not find Home Assistant’s bars here (open it from the House 3D dashboard)'
          : on ? 'Full screen on this device · tap again to leave' : 'Full screen off');
      }
      else if (reason === 'layout') panel.openSheet({ kind: 'display' }); // layout, graphics, refresh
      else openEditor(); // house3d: the menu button opens the plan editor
    },
  });
  view.panel = panel;
  view.offs.push(() => panel.dispose());

  try {
    world = createWorld(panel.canvas, config, store, {
      level: level || savedLevel(config),
      onLevel(id) {
        panel.levelShown(id);
        try { localStorage.setItem(levelKey(config), id); } catch { /* private mode */ }
      },
      onHover: panel.showTooltip,
      onView: panel.viewMoved,
      onPick: (target) => handlePick(target),
      onAmbiguous: (targets, at, mode) => panel.choose(targets, at, (t) => (mode === 'hold' ? holdTarget(t) : handlePick(t)), {
        onHover: (t) => { if (t?.kind === 'light') world.highlight(t.id, 1.2); },
      }),
      // house3d: press and hold in 3D = the same detailed controls as holding a tile
      onHold: (target) => holdTarget(target),
    });
    function holdTarget(target) {
        if (target.kind === 'ac' || target.kind === 'group') { panel.openSheet({ kind: target.kind, id: target.id }); return; } // house3d: a zone = its group's sheet
        const cfg = store.lightCfg.get(target.id);
        if (cfg.dumb || (cfg.plate && !isLinked(cfg))) { handlePick(target); return; } // nothing to adjust: show its switch
        panel.openSheet({ kind: 'light', id: target.id });
    }
    function handlePick(target) {
        if (!target) return;
        if (target.kind === 'light') {
          const cfg = store.lightCfg.get(target.id);
          // house3d: a dumb device shows which wall plate powers it, instead of switching.
          if (cfg.dumb) {
            const src = cfg.poweredBy && store.lightCfg.get(cfg.poweredBy);
            if (src) world.highlight(src.id);
            panel.toast(src ? tf('{name} is powered by {source}{plain}', {
              name: cfg.name, source: src.name, plain: isLinked(src) ? '' : tr(' (a plain switch)'),
            }) : tf('{name}: no switch or outlet set for it yet (editor → Powered by)', { name: cfg.name }));
            return;
          }
          if (cfg.plate && !isLinked(cfg)) {
            world.highlight(cfg.id, 2);
            const powers = config.lights.filter((l) => l.poweredBy === cfg.id).map((l) => l.name);
            panel.toast(tf('{name} is a plain switch{powers}', { name: cfg.name, powers: powers.length ? tf(' for {names}', { names: powers.join(', ') }) : '' }));
            for (const l of config.lights) if (l.poweredBy === cfg.id) world.highlight(l.id, 2);
            return;
          }
          panel.confirmPower(cfg, !store.state.lights[target.id].on, () => {
            haptic('light');
            store.toggleLight(target.id);
            // Switching a plate shows what it powers.
            for (const l of config.lights) if (l.poweredBy === target.id) world.highlight(l.id, 2);
          });
        }
        else if (target.kind === 'ac') panel.openSheet(target);
        else if (target.kind === 'room') panel.selectRoom(target.id);
    }
  } catch (error) {
    fatal('3D view failed to start', error);
    return;
  }

  panel.attach(world);
  view.world = world;
  // house3d: a plan from a newer version still opens; say what was not drawn exactly instead of
  // leaving the user to wonder. The editor repeats it in its status line.
  if (config.warnings?.length) {
    const more = config.warnings.length > 1 ? ` (+${config.warnings.length - 1})` : '';
    panel.toast(`⚠ ${warningText(config.warnings[0])}${more}`);
    console.warn('[house3d] plan warnings', config.warnings);
  }
  // house3d: this device's full-screen choice; it registers a page-level `pagehide` listener, so
  // only the first mount does it.
  if (!mountedKiosk) { mountedKiosk = true; initKiosk(); }

  // house3d: people seen by presence sensors
  view.offs.push(watchPresence(config, (id, s) => world.setPresence(id, s)));

  // house3d: auto-off timers (a plug's own, a countdown number, an automation): tiles, sheets and
  // a badge in 3D. Two items on one entity (a bike and its charger's plug) get one badge, on the device.
  let badgeOf = new Map();
  view.offs.push(watchTimers(config, {
    sources(src) {
      panel.setTimerSources(src);
      const byEntity = new Map();
      for (const [id, s] of src) byEntity.set(s.entity, [...(byEntity.get(s.entity) || []), id]);
      badgeOf = new Map();
      for (const ids of byEntity.values()) {
        const devices = ids.filter((id) => !config.lights.find((l) => l.id === id)?.plate);
        for (const id of devices.length ? devices : ids) badgeOf.set(id, true);
      }
    },
    tick(active) {
      panel.setTimers(active);
      world.setTimers(new Map([...active].filter(([id]) => badgeOf.has(id))));
    },
  }));

  // house3d: sunlight from Home Assistant's sun.sun (?sun=azimuth,elevation tries a position)
  const sunQ = new URLSearchParams(location.search).get('sun');
  if (sunQ) { const [az, el] = sunQ.split(',').map(Number); world.setSun({ azimuth: az, elevation: el }); } else view.offs.push(watchSun((s) => world.setSun(s)));

  // house3d: an unreachable Home Assistant gets a bar, and everything is re-read on reconnect.
  view.offs.push(watchConnection((online) => {
    panel.setOffline(!online && Boolean(getHass()));
    if (online && getHass()) resyncAll();
  }));

  // house3d: Home Assistant groups -> rounded floor zones + chips (hover shows, tap switches).
  const groups = findGroups(config).map((g, i) => ({ ...g, color: ZONE_COLORS[i % ZONE_COLORS.length] }));
  if (groups.length) {
    world.setGroups(groups);
    panel.setGroups(groups, {
      toggle: (g, on) => setGroup(g.id, on).catch((e) => panel.toast(`${g.name}: ${e.message || e}`)),
      show: (g, on) => world.showGroup(g.id, on),
    });
  }

  // A phone stacks the stage over the controls; a wide or folded one (iPhone Duo) may put
  // them side by side or break them at the fold (ui/layout.js). The native app reports
  // the fold whenever the hinge moves.
  const root = document.documentElement;
  // ?fold=455,0,40,669 stands in for a half-folded iPhone Duo's fold (x,y,width,height) in a browser.
  const [fx, fy, fw, fh] = (new URLSearchParams(location.search).get('fold') || '').split(',').map(Number);
  let fold = window.__HOUSE_BOOT__?.fold || (fh ? { x: fx, y: fy, width: fw, height: fh } : null);
  let layout = null;
  let wasWide = (app.getBoundingClientRect().width || innerWidth) >= 600;
  // house3d: stacked, the controls pull up to the full height by their grip (ui/pullup.js).
  const card = panel.canvas.closest('.card');
  const pull = isPhone ? createPullUp({ root, card, header: card.querySelector('.top'), stage: card.querySelector('.stage'),
    panel: card.querySelector('.panel'), sheet: card.querySelector('.sheet') }) : null;
  if (pull) view.offs.push(() => pull.dispose());
  function applyLayout() {
    if (!isPhone) return;
    // Inside Home Assistant the card is narrower than the window (sidebar + panel padding): size
    // the layout from the element we actually fill, or the split gives the controls far too little.
    const box = app.getBoundingClientRect();
    const width = Math.round(box.width) || innerWidth;
    const height = Math.round(box.height) || innerHeight;
    const next = phoneLayout(width, height, fold, layoutPin());
    const wide = width >= 600;
    // Opening a Duo replays the sweep the panel plays when it appears.
    if (layout && wide && !wasWide && !reduceMotion) world.intro();
    wasWide = wide;
    if (sameLayout(layout, next)) return;
    const moved = layout && layout.kind !== next.kind;
    layout = next;
    pull?.setEnabled(next.kind === 'stack');
    root.classList.toggle('split', next.kind === 'split');
    root.classList.toggle('table', next.kind === 'table');
    for (const [name, px] of [['--split-start', next.start], ['--split-end', next.end]]) {
      if (px == null) root.style.removeProperty(name);
      else root.style.setProperty(name, `${Math.round(px)}px`);
    }
    if (moved) { panel.relayout(); applyInsets(); }
  }
  incoming.setFold = (rect) => { fold = rect || null; applyLayout(); };
  // house3d: the header's layout button pins side-by-side or stacked (remembered per browser).
  on(window, 'house3d:layout', applyLayout);
  on(window, 'resize', applyLayout);
  applyLayout();

  // On a phone the header sits lower (status bar) but is closer to the model; with the
  // stage to itself (beside the controls, or above the fold) nothing covers its foot.
  // The floor buttons of a home on several floors sit under the model: it moves up clear of them.
  const floorsInset = config.levels.length > 1 ? 44 : 0;
  function applyInsets() {
    if (isPhone) world.setInsets(50 + safeAreaTop(), (layout?.kind === 'stack' ? 36 : 0) + floorsInset);
    else world.setInsets(STAGE_INSETS[0], STAGE_INSETS[1] + floorsInset);
  }
  applyInsets();
  const stageObserver = new ResizeObserver(() => (isPhone ? applyInsets() : world.resize()));
  stageObserver.observe(panel.canvas);
  const layoutObserver = new ResizeObserver(applyLayout);
  layoutObserver.observe(app);
  view.observers.push(stageObserver, layoutObserver);

  const show = () => { world.setRunning(true); if (!reduceMotion) world.intro(); };
  const hide = () => { world.setRunning(false); };
  incoming.shown = show;
  incoming.hidden = () => { hide(); panel.closeSheet(); if (panel.room !== 'all') panel.selectRoom('all'); };
  incoming.setNotch = (x) => panel.setNotch(x);
  if (isPhone) {
    // Swiping in from the left edge goes back from a device sheet, as it does everywhere on iOS
    // (beside the 3D stage, from the sheet's own left edge).
    let edge = null;
    on(window, 'pointerdown', (ev) => {
      const left = layout?.kind === 'split' ? layout.end : 0;
      edge = ev.clientX >= left && ev.clientX - left < 28 ? { x: ev.clientX, y: ev.clientY } : null;
    }, true);
    on(window, 'pointerup', (ev) => {
      const swiped = edge && ev.clientX - edge.x > 56 && Math.abs(ev.clientY - edge.y) < 80;
      edge = null;
      if (swiped && panel.closeSheet()) haptic('light');
    }, true);
    on(window, 'pointercancel', () => { edge = null; }, true);
  }
  incoming.applyRemote = (update) => store.applyRemote(update);
  store.onSettled = resync; // a settled command: show what the device really did
  view.offs.push(watch((update) => store.applyRemote(update))); // live Home Assistant state
  incoming.adopt = (state) => store.adopt(state);
  incoming.share = () => store.share();
  incoming.openDevice = (id) => {
    if (store.acCfg.has(id)) panel.openSheet({ kind: 'ac', id });
    else if (store.lightCfg.has(id)) panel.openSheet({ kind: 'light', id });
    else if (config.rooms.some((r) => r.id === id)) { panel.closeSheet(); panel.selectRoom(id); }
  };

  store.onDeviceError = (id, message) => {
    const name = store.lightCfg.get(id)?.name || store.acCfg.get(id)?.name || id;
    panel.toast(`${name}: ${message}`);
    haptic('error');
  };
  // The loop pauses whenever the page is hidden; any sign of life resumes it.
  const resume = () => { if (!document.hidden && !world.isRunning()) world.setRunning(true); };
  on(document, 'visibilitychange', () => (document.hidden ? hide() : resume()));
  for (const type of ['focus', 'pageshow', 'pointermove', 'pointerdown']) on(window, type, resume, { passive: true });

  const opened = window.__HOUSE_BOOT__?.openDevice || new URLSearchParams(location.search).get('device');
  if (store.acCfg.has(opened)) panel.openSheet({ kind: 'ac', id: opened });
  else if (store.lightCfg.has(opened)) panel.openSheet({ kind: 'light', id: opened });

  show();
  view.offs.push(mountFpsBadge(world, panel));
  post('ready', { summary: store.summary() });
  // handy in the dev console; panel-entry.js calls reloadPlan() after the editor saved and closed.
  window.__house = { store, world, panel, config, reloadPlan };
}

// The floor a home on several floors was last looked at, kept per home.
const levelKey = (config) => `house.level:${config.name}`;
function savedLevel(config) {
  try { return localStorage.getItem(levelKey(config)); } catch { return null; }
}

initWake(); // Browser Mod's black screen: wake it from inside this frame, never act on the wake-up tap

let started = false;

/**
 * Mount the app. `mount` is the element to render into when embedded (panel-entry passes the card's
 * own #app, which lives in Home Assistant's shadow root); the standalone page passes nothing and
 * the page's #app is used. Only the first call does anything, so a second card/resource cannot
 * create a second 3D world.
 */
export function start(mount) {
  if (started) return;
  started = true;
  app = mount || window.__HOUSE_BOOT__?.app || document.getElementById('app');
  if (isPhone) document.documentElement.classList.add('ios');

  // ?safeTop=62&safeBottom=34 stands in for a phone's safe areas when its layout is looked at in a browser.
  for (const edge of ['top', 'bottom']) {
    const px = Number(new URLSearchParams(location.search).get(edge === 'top' ? 'safeTop' : 'safeBottom'));
    if (isPhone && px) document.documentElement.style.setProperty(`--safe-${edge}-preview`, `${px}px`);
  }

  const mode = window.__HOUSE_BOOT__?.mode || new URLSearchParams(location.search).get('mode') || 'panel';
  if (mode === 'editor') {
    document.documentElement.classList.add('mode-editor');
    import('./editor/editor.js').then((m) => m.bootEditor(app)).catch((e) => fatal('Editor failed to start', e));
  } else if (mode === 'scan') {
    document.documentElement.classList.add('mode-scan');
    import('./scan/scan.js').then((m) => m.bootScan(app)).catch((e) => fatal('Scan page failed to start', e));
  } else {
    boot();
  }
}

// Standalone (index.html and the demo's app.html) starts itself. The embedded module is inlined
// into panel-entry by the HACS build; that entry point calls start() after the card has mounted.
if (!window.__HOUSE3D_EMBEDDED__) start();
