// Home editor (a window on the Mac, full screen on the iPhone): a top-down plan you can drag
// things around on, an inspector for the selected item, a live 3D preview and the links to
// real devices. On a phone the same pieces are laid out for a finger: the plan fills the
// screen, the inspector is a sheet from the bottom, pinch zooms and drag pans.
import editorCss from './editor.css?inline';
import { normalize, loadRawConfig, LIGHT_KINDS, FLOOR_KINDS, isLinked, levelsOf, RESTING, surfaceUnder, hasFixedColour, ledState, warningText, underlayOf, UNDERLAY_MAX_BYTES, clampFloorRaise, LAUNDRY_TYPES, LAUNDRY_HEIGHT } from '../config.js';
import { createWorld } from '../three/world.js';
import { FURNITURE_TYPES, WALL_FURNITURE, footprint, depthLimits, KITCHEN_SPEC, COOKTOPS, SINKS } from '../three/furniture.js';
// house3d CABINET (docs/CABINET.zh-CN.md): one logical block, see the CABINET section below.
import { CABINET_FAMILIES, CABINET_KINDS, CABINET_LIMITS, cabinetFamily, cabinetLayout, cabinetModules, cabinetDefaultItem } from '../three/cabinet.js';
import { h, clamp } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { tr, t as tf } from '../i18n.js';
import { isNative, isPhone, call, post, haptic, incoming, canCommand } from '../bridge.js';
import { createConnections } from './connections.js';
import { getHass, canon, loadPlanMeta, restorePreviousPlan } from '../ha.js';
import { QUALITY, pinnedQuality, pinQuality } from '../three/quality.js';

const SVG = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...kids.filter((k) => k != null));
  return el;
};

const KEYS = { room: 'rooms', light: 'lights', ac: 'acs', furniture: 'furniture', opening: 'openings', scene: 'scenes' };
const KIND_LABEL = { room: 'Room', light: 'Light', ac: 'Air conditioner', furniture: 'Furniture', opening: 'Door or window', scene: 'Scene' };
const TITLES = { room: 'Rooms', light: 'Lights', ac: 'Air conditioners', furniture: 'Furniture', opening: 'Doors & windows', scene: 'Scenes' };
const FLOOR_FILL = { oak: '#4a3d2e', walnut: '#3c2f28', tile: '#39424b', stone: '#30353c' };
const WALLS = ['north', 'east', 'south', 'west'];
const LEVEL_NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor', 'Fifth floor'];
const DEFAULT_FLOOR_NAMES = new Set([...LEVEL_NAMES, 'Basement']);
const floorText = (name) => (DEFAULT_FLOOR_NAMES.has(name) ? tr(name) : name);
// house3d: plan enum values are shown as words, not as the raw plan ids.
const TYPE_LABEL = {
  ceiling: 'Ceiling light', pendant: 'Pendant light', spots: 'Spots', floor: 'Floor lamp', table: 'Table lamp',
  strip: 'Light strip', switch: 'Wall switch', outlet: 'Outlet', ceilingFan: 'Ceiling fan', fan: 'Fan',
  tv: 'TV', soundbar: 'Soundbar', speaker: 'Speaker', appliance: 'Appliance', washer: 'Washer', dryer: 'Dryer',
  fridge: 'Fridge', presence: 'Presence sensor', bike: 'Bike', floorFan: 'Floor fan', thermostat: 'Thermostat',
  vacuum: 'Robot vacuum', curtain: 'Curtain',
  sofa: 'Sofa', armchair: 'Armchair', coffeeTable: 'Coffee table', tvStand: 'TV stand', sideboard: 'Sideboard',
  diningSet: 'Dining set', island: 'Kitchen island', kitchen: 'Kitchen counter', bed: 'Bed', nightstand: 'Nightstand',
  dresser: 'Dresser', plant: 'Plant', vanity: 'Vanity', bathtub: 'Bathtub', toilet: 'Toilet', desk: 'Desk',
  wardrobe: 'Wardrobe', bookshelf: 'Bookshelf', stairs: 'Stairs', rug: 'Rug',
  cabinet: 'Custom cabinet',
  showerHead: 'Shower head', showerGlass: 'Shower glass door',
};
const WALL_LABEL = { north: 'North', south: 'South', east: 'East', west: 'West' };
const SCENE_LABEL = { sun: 'Sun', sofa: 'Sofa', film: 'Film', moon: 'Moon', door: 'Door', table: 'Table', bed: 'Bed', tv: 'TV', power: 'Power', sparkles: 'Sparkles' };
const FLOOR_LABEL = { oak: 'Oak', walnut: 'Walnut', tile: 'Tile', stone: 'Stone' };
const OPENING_LABEL = { door: 'Door', open: 'Open passage', window: 'Window' };
const typeLabel = (type) => tr(TYPE_LABEL[type] || type || '');
const wallLabel = (wall) => tr(WALL_LABEL[wall] || wall || '');
const openingLabel = (type) => tr(OPENING_LABEL[type] || type || '');
const HANDLES = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const MIN_ROOM = 0.6; // metres, either way
const SCENE_ICONS = ['sun', 'sofa', 'film', 'moon', 'door', 'table', 'bed', 'tv', 'power', 'sparkles'];
const REGIONS = [
  ['eu', 'Central Europe'], ['eu-w', 'Western Europe'], ['us', 'Western America'], ['us-e', 'Eastern America'],
  ['cn', 'China'], ['in', 'India'], ['sg', 'Singapore'],
];

const round = (v, step = 0.05) => Math.round(v / step) * step;
const fix = (v) => Math.round(v * 1000) / 1000;
// house3d: standalone, leaving the editor goes back to the dashboard URL. Embedded in a panel the
// router passes `onLeave`, which removes the overlay and resumes the viewer instead.
let leaveEditor = null;
let disposePreview = null;
let flushDraft = null;
// One listener for the page: it always writes the draft of the editor that is open now.
window.addEventListener('pagehide', () => { try { flushDraft?.(); } catch { /* best effort */ } });
const closeEditor = () => {
  if (leaveEditor) {
    const leave = leaveEditor;
    leaveEditor = null;
    try { flushDraft?.(); } catch { /* keep closing */ }
    flushDraft = null;
    try { disposePreview?.(); } catch { /* nothing else to free */ }
    disposePreview = null;
    leave();
    return;
  }
  const u = new URL(location.href);
  u.searchParams.delete('mode');
  u.searchParams.delete('section');
  location.href = u.toString();
};
// house3d: plan symbols for wall plates and devices (lucide icons drawn into the SVG plan).
const GLYPH_TYPES = ['switch', 'outlet', 'ceilingFan', 'fan', 'tv', 'speaker', 'appliance', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan', 'vacuum'];
const FACING_TYPES = ['speaker', 'tv', 'fan', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan', 'curtain'];
// footprint [width, depth] of devices drawn as boxes on the plan (matches three/lights.js)
const BOX_TYPES = {
  fridge: () => [0.7, 0.68], washer: () => [0.6, 0.6], dryer: () => [0.6, 0.6], bike: () => [0.62, 1.86], floorFan: () => [0.38, 0.22],
  tv: (l) => [(l.length ?? 1.25) + 0.03, 0.1], appliance: (l) => [l.length ?? 0.4, l.length ?? 0.4], speaker: () => [0.22, 0.2],
  curtain: (l) => [l.length ?? 1.6, 0.16],
}; // drawn with an arrow on the side they face (the soundbar too)
function planGlyph(name, x, y, size, counterRot = 0) {
  // The icon's shapes are copied into a plain <g> (scaled from lucide's 24-unit box, centred on
  // x, y). A nested <svg> is placed differently by Chrome/Edge and Firefox at this tiny scale.
  const src = icon(name, 24, 2.2);
  const g = document.createElementNS(SVG, 'g');
  const k = size / 24;
  g.setAttribute('transform', `rotate(${counterRot} ${x} ${y}) translate(${x - 12 * k} ${y - 12 * k}) scale(${k})`);
  g.setAttribute('class', 'p-glyph');
  for (const [a, v] of [['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2.2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) g.setAttribute(a, v);
  g.append(...[...src.childNodes]);
  return g;
}
// house3d: plan marks for the wall-mounted bathroom pieces, in the piece's own local metres.
const WALL_MARK = { stroke: 'rgba(255, 255, 255, 0.55)', 'stroke-width': 0.022, fill: 'none', 'pointer-events': 'none' };
function showerHeadMarks(w, d) {
  const r = Math.min(w / 2, 0.16);
  const y = d / 2 - r - 0.02;
  return [
    sv('line', { ...WALL_MARK, x1: 0, y1: -d / 2 + 0.02, x2: 0, y2: y - r }),
    sv('circle', { ...WALL_MARK, cx: 0, cy: y, r }),
    sv('circle', { cx: 0, cy: -d / 2 + 0.07, r: 0.035, fill: 'rgba(255, 255, 255, 0.4)', stroke: 'none', 'pointer-events': 'none' }),
  ];
}
function showerGlassMarks(w) {
  return [
    sv('line', { ...WALL_MARK, stroke: 'rgba(200, 232, 248, 0.85)', 'stroke-width': 0.035, x1: -w / 2, y1: 0, x2: w / 2, y2: 0 }),
    // the swing of the hinged leaf, into the room
    sv('path', { d: `M${w / 2} 0A${w} ${w} 0 0 1 ${-w / 2} ${w}`, fill: 'none', stroke: 'rgba(255, 255, 255, 0.2)', 'stroke-width': 0.018, 'stroke-dasharray': '0.08 0.06', 'pointer-events': 'none' }),
    sv('circle', { cx: w / 2 - 0.07, cy: 0, r: 0.03, fill: 'rgba(255, 255, 255, 0.55)', stroke: 'none', 'pointer-events': 'none' }),
    sv('circle', { cx: -w / 2 + 0.025, cy: 0, r: 0.022, fill: 'rgba(255, 255, 255, 0.45)', stroke: 'none', 'pointer-events': 'none' }),
  ];
}
// house3d CABINET: the module strip on the plan. Dividers between the front slices; an open niche
// gets a lighter band (drawers are not drawn at plan scale). Local metres, like the rect above.
function cabinetMarks(item) {
  const L = cabinetLayout(item);
  const out = [];
  for (const m of L.modules) {
    if (m.kind !== 'open') continue;
    out.push(sv('rect', {
      x: m.x0 - L.width / 2 + 0.012, y: -L.depth / 2 + 0.012,
      width: Math.max(0.01, m.w - 0.024), height: Math.max(0.01, L.depth - 0.024),
      fill: 'rgba(255, 255, 255, 0.11)', stroke: 'none', 'pointer-events': 'none',
    }));
  }
  for (const m of L.modules.slice(1)) {
    out.push(sv('line', {
      x1: m.x0 - L.width / 2, y1: -L.depth / 2, x2: m.x0 - L.width / 2, y2: L.depth / 2,
      stroke: 'rgba(255, 255, 255, 0.28)', 'stroke-width': 0.018, 'pointer-events': 'none',
    }));
  }
  return out;
}

// The outline of a union of rectangles [x, z, w, d]: every edge piece not shared with another
// rectangle of the same union, as [x1, z1, x2, z2] lines.
function unionOutline(rects) {
  const out = [];
  const E = 1e-6;
  for (const [x, z, w, d] of rects) {
    const edges = [[x, z, x + w, z, 'h', -1], [x, z + d, x + w, z + d, 'h', 1], [x, z, x, z + d, 'v', -1], [x + w, z, x + w, z + d, 'v', 1]];
    for (const [ax, az, bx, bz, o, side] of edges) {
      const c = o === 'h' ? az : ax;
      let pieces = [[o === 'h' ? ax : az, o === 'h' ? bx : bz]];
      for (const [qx, qz, qw, qd] of rects) {
        // a neighbour on the other side of this edge covers part of it
        const touches = o === 'h' ? (side < 0 ? Math.abs(qz + qd - c) < E : Math.abs(qz - c) < E)
          : (side < 0 ? Math.abs(qx + qw - c) < E : Math.abs(qx - c) < E);
        if (!touches) continue;
        const [lo, hi] = o === 'h' ? [qx, qx + qw] : [qz, qz + qd];
        pieces = pieces.flatMap(([p0, p1]) => [[p0, Math.min(p1, lo)], [Math.max(p0, hi), p1]].filter(([u, v]) => v - u > E));
      }
      for (const [p0, p1] of pieces) out.push(o === 'h' ? [p0, c, p1, c] : [c, p0, c, p1]);
    }
  }
  return out;
}

// house3d: shortcut names for this computer (the handlers accept Ctrl and ⌘ alike)
const MAC = /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);
const K = MAC
  ? { cmd: '⌘', alt: '⌥', shift: '⇧', del: '⌫', redo: '⇧⌘Z', plus: '⌘' }
  : { cmd: 'Ctrl+', alt: 'Alt', shift: 'Shift+', del: 'Delete', redo: 'Ctrl+Y', plus: 'Ctrl+' };

const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item';

// house3d: the stylesheet travels inside the module (`?inline`) instead of as a separate file,
// so a build that ships one JavaScript file has no side-car CSS to fetch. The editor is a
// document-level overlay, so one <style> in the document head covers it; inject it once.
const EDITOR_STYLE_ID = 'house3d-editor-style';
function injectEditorCss() {
  if (document.getElementById(EDITOR_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = EDITOR_STYLE_ID;
  style.textContent = editorCss;
  document.head.appendChild(style);
}

export async function bootEditor(root, options = {}) {
  injectEditorCss();
  leaveEditor = options.onLeave || null;
  // house3d: everything this boot adds to the window or schedules is registered here, so closing
  // the overlay can give it all back. panel-entry calls the dispose() this returns (also from
  // disconnectedCallback). The module-level pagehide listener belongs to the page, not to this
  // editor, and is deliberately left alone.
  let disposed = false;
  const disposers = [];   // () => removeEventListener(...)
  const observers = [];   // ResizeObservers to disconnect
  const onceTimers = new Set();
  const onWindow = (type, fn, opts) => {
    window.addEventListener(type, fn, opts);
    disposers.push(() => window.removeEventListener(type, fn, opts));
  };
  const watch = (observer, target) => { observer.observe(target); observers.push(observer); return observer; };
  const once = (fn, ms) => {
    const id = setTimeout(() => { onceTimers.delete(id); if (!disposed) fn(); }, ms);
    onceTimers.add(id);
    return id;
  };
  const prevOpenSection = incoming.openSection;
  const prevPlanArrived = incoming.planArrived;
  let doc = structuredClone(await loadRawConfig());
  for (const key of Object.values(KEYS)) doc[key] ||= [];

  // "connections", "service:smartlife|homeassistant|hue|homekit": where the editor opens
  // (HOUSE_OPEN_EDITOR, or the Mac's Settings window through incoming.openSection).
  const sectionSel = (at) => (at === 'connections' ? { kind: 'connections' }
    : at.startsWith('service:') ? { kind: 'service', service: at.slice(8) }
      : at === 'tuya' ? { kind: 'service', service: 'smartlife' } : { kind: 'home' });
  let sel = sectionSel(options.section || window.__HOUSE_BOOT__?.section || new URLSearchParams(location.search).get('section') || '');
  // house3d: the secondary selection ({kind, index} entries) beside the primary `sel`.
  let multi = [];
  let dirty = false;
  // Compare-and-swap base: the plan as this editor loaded it. A save that finds a different plan
  // stored refuses instead of overwriting someone else's work.
  let baseCanon = canon(doc);
  let planMeta = null; // { saved, by, hasPrevious }, read once for the version section
  loadPlanMeta().then((meta) => {
    planMeta = meta;
    if (sel.kind === 'home') renderInspector();
  }).catch(() => {});
  let world = null;
  disposePreview = () => { world?.dispose?.(); world = null; };
  let phone = null; // the iPhone's layout and gestures, set up by buildPhoneLayout()
  // A draft left by a previous session: restore it into the editor (still unsaved) or throw it away.
  function showDraftBar(draft) {
    const bar = h('div.draft-bar',
      h('span.draft-text', draft.at
        ? tf('Unsaved draft from {when}', { when: new Date(draft.at).toLocaleString() })
        : tr('An unsaved draft')),
      h('button.btn', { onclick: () => { clearDraft(); bar.remove(); toast(tr('Draft discarded')); } }, 'Discard'),
      h('button.btn.primary', { onclick: () => applyDraft(draft, bar) }, 'Restore'));
    root.appendChild(bar);
  }

  function applyDraft(draft, bar) {
    multi = [];
    doc = draft.doc;
    for (const key of Object.values(KEYS)) doc[key] ||= [];
    checkLevel();
    nameInput.value = doc.name || 'Home';
    dirty = true;
    lastSnapshotKey = null;
    bar.remove();
    renderSidebar();
    renderPlan();
    renderInspector();
    validate();
    schedulePreview(0);
    toast(tr('Draft restored — not saved to Home Assistant yet'));
  }

  // Restoring the stored previous plan overwrites the current one: two presses, no modal.
  let restoreArmed = 0;
  function restorePrevious() {
    if (!canCommand()) { toast(tr('Open this page from Home Assistant to restore the previous version'), true); return; }
    if (Date.now() - restoreArmed > 4000) {
      restoreArmed = Date.now();
      toast(tr('Press “Restore previous” again: the current plan will be replaced'), true);
      return;
    }
    restoreArmed = 0;
    restorePreviousPlan().then(() => location.reload()).catch((e) => toast(e.message || String(e), true));
  }

  let previewLights = true;
  let level = levelsOf(doc)[0].id; // the floor being edited
  let view = null; // the part of the plan on show, a box in metres, or null to fit the floor
  const undo = [];
  const redo = [];
  // Unsaved work survives a reload: a draft is written while editing and offered on the next open.
  const DRAFT_KEY = 'house3d.draft';
  let draftTimer = 0;
  const writeDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = 0;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), doc })); } catch { /* private mode */ }
  };
  const clearDraft = () => {
    clearTimeout(draftTimer);
    draftTimer = 0;
    try { localStorage.removeItem(DRAFT_KEY); } catch { /* private mode */ }
  };
  const readDraft = () => {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
  };
  const tuya = {
    info: window.__HOUSE_BOOT__?.tuya || { configured: false, accessId: '', region: 'eu' },
    account: window.__HOUSE_BOOT__?.smartLife || { connected: false, userCode: '', account: '' },
    devices: null, busy: false, error: null, qr: null,
    get linked() { return this.account.connected || this.info.configured; },
  };
  const links = createConnections({
    rerender: () => {
      renderSidebar();
      if (['connections', 'service', 'light', 'ac'].includes(sel.kind)) renderInspector();
    },
    toast,
    usedBy: () => links.usedMap(doc),
    // On the iPhone the connection screens are native ones, shown over the editor.
    onOpen: (service) => (isPhone && service ? post('openConnection', { service })
      : select(service ? { kind: 'service', service } : { kind: 'connections' })),
  });
  // house3d: a scan proposal (from the photo pipeline) to review: ?proposal=<job id>, or
  // ?proposalUrl=<json> for a local file. Nothing changes until "Apply selected".
  let proposal = null;
  (async () => {
    const q = new URLSearchParams(location.search);
    const jobId = options.proposal || q.get('proposal');
    try {
      if (q.get('proposalUrl')) proposal = await (await fetch(q.get('proposalUrl'))).json();
      else if (jobId && getHass()) {
        const cfg = await getHass().callWS({ type: 'lovelace/config', url_path: 'house3d-scans' });
        proposal = (cfg.jobs || []).find((j) => j.id === jobId)?.proposal || null;
      }
    } catch (e) { toast(tf('Could not load the scan proposal: {error}', { error: e.message || e }), true); }
    if (proposal) {
      for (const m of proposal.moves || []) m.take ??= m.views >= 2;
      for (const a of proposal.adds || []) a.take ??= false;
      select({ kind: 'proposal' });
    }
  })();

  // Smart Life signed in or out on its own screen: the overview and the pickers follow.
  const smartLifeChanged = () => links.refreshInfo().then(() => links.load({ quiet: true }));

  /* ---------- layout ---------- */

  const nameInput = h('input.title-input', { value: doc.name || 'Home', spellcheck: 'false', 'aria-label': 'Home name' });
  nameInput.addEventListener('input', () => { snapshot('name'); doc.name = nameInput.value; touch({ inspector: sel.kind === 'home' }); });
  const status = h('div.status', { role: 'status', 'aria-live': 'polite' });
  const saveBtn = h('button.btn.primary', { onclick: save }, icon('check', 15, 2.4), 'Save & apply');
  const hint = h('div.hint', 'Tap to select · drag what is selected · drag its round handle to turn it · pinch to zoom');
  // house3d (B2): shown while the selected item is one of several stacked on the same spot, so the
  // user knows a second tap reaches the one below.
  const pickHint = h('div.pick-hint', { role: 'status', 'aria-live': 'polite' });
  const levelBar = h('div.levels', { role: 'tablist', 'aria-label': 'Floors' });
  // An empty floor says how to start it.
  const emptyCard = h('div.empty-card');
  const toastEl = h('div.toast', { role: 'status', 'aria-live': 'polite' });

  const sidebar = h('aside.side');
  const plan = sv('svg', { class: 'plan', tabindex: 0 });
  const inspector = h('div.inspector');
  const previewHost = h('div.preview');
  const previewToggle = h('button.chip', { onclick: () => { previewLights = !previewLights; schedulePreview(0); } });

  if (isPhone) buildPhoneLayout();
  else root.replaceChildren(h('div.editor',
    h('header.bar',
      h('div.bar-title', icon('home', 17), nameInput),
      h('div.bar-actions',
        h('button.btn', { title: 'Back to the dashboard', onclick: () => {
          if (!dirty || confirmLeave()) closeEditor();
        } }, '← Dashboard'),
        h('button.btn', { title: tf('Undo ({key})', { key: `${K.cmd}Z` }), onclick: () => stepHistory(undo, redo) }, 'Undo'),
        h('button.btn', { title: tf('Redo ({key})', { key: K.redo }), onclick: () => stepHistory(redo, undo) }, 'Redo'),
        h('button.btn', { onclick: importPlan }, 'Import…'),
        h('button.btn', { onclick: exportPlan }, 'Export…'),
        saveBtn)),
    sidebar,
    h('main.canvas', plan, levelBar, emptyCard, addBar(), zoomBar(), pickHint),
    h('aside.right', h('div.preview-wrap', previewHost, previewToggle), inspector),
    h('footer.foot', status),
    toastEl));

  // Leaving with unsaved changes takes a second press within 4 s (no blocking dialogs).
  let leaveArmed = 0;
  function confirmLeave() {
    if (Date.now() - leaveArmed < 4000) return true;
    leaveArmed = Date.now();
    toast('Unsaved changes — press again to leave without saving', true);
    return false;
  }

  /* ---------- history ---------- */

  let lastSnapshotKey = null;
  function snapshot(key = null) {
    if (key && key === lastSnapshotKey) return; // coalesce a drag or a burst of typing into one step
    lastSnapshotKey = key;
    undo.push(JSON.stringify(doc));
    if (undo.length > 100) undo.shift();
    redo.length = 0;
  }

  function stepHistory(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(doc));
    doc = JSON.parse(from.pop());
    lastSnapshotKey = null;
    multi = [];
    checkLevel();
    if (sel.index != null && !doc[KEYS[sel.kind]]?.[sel.index]) sel = { kind: 'home' };
    if (sel.kind === 'level' && !levelList().some((l) => l.id === sel.id)) sel = { kind: 'home' };
    nameInput.value = doc.name || '';
    touch();
  }

  // house3d perf: while a drag is in progress only the plan follows the pointer, at most once a
  // frame. The list, the inspector, validation and the 3D preview catch up when it ends (endDrag):
  // rebuilding all of them on every pointer move cost ~11 ms a move on a desktop, ~100 on a phone.
  // Typing in the inspector (or moving one of its sliders) is treated the same way: the plan follows
  // at once, the list, validation and the preview after a short pause (flushTyping).
  let liveFrame = 0;
  let liveDirty = false;
  let typingTimer = 0;
  const livePlan = () => { if (!liveFrame) liveFrame = requestAnimationFrame(() => { liveFrame = 0; renderPlan(); }); };
  function flushTyping() {
    if (!typingTimer) return;
    clearTimeout(typingTimer);
    typingTimer = 0;
    renderSidebar();
    validate();
    schedulePreview();
  }
  function touch({ inspector: redrawInspector = true } = {}) {
    pruneMulti();
    dirty = true;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(writeDraft, 500);
    if (drag) { liveDirty = true; livePlan(); return; }
    if (!redrawInspector) {
      livePlan();
      clearTimeout(typingTimer);
      typingTimer = setTimeout(() => { typingTimer = -1; flushTyping(); }, 200);
      return;
    }
    if (liveFrame) { cancelAnimationFrame(liveFrame); liveFrame = 0; }
    clearTimeout(typingTimer);
    typingTimer = 0;
    renderSidebar();
    // Validate first: the plan's conflict highlight (B7) reads the result (it is cheap, current
    // floor only, and this path runs when a drag ends or typing pauses — never per frame).
    validate();
    renderPlan();
    if (redrawInspector) renderInspector();
    schedulePreview();
  }

  function select(next) {
    // Picking anything plainly starts over: a secondary selection only lives beside one primary.
    multi = [];
    // Something on another floor (picked in the list or a scene's rules): that floor comes up.
    const item = next.index != null ? doc[KEYS[next.kind]]?.[next.index] : null;
    const on = item && levelOf(next.kind, item);
    const jumped = Boolean(on && on !== level);
    if (jumped) { level = on; view = null; world?.setLevel(level); wakePreview(); }
    sel = next;
    lastSnapshotKey = null;
    renderSidebar();
    if (jumped) validate(); // the placement hints are per floor (B7)
    renderPlan();
    renderInspector();
    if (isPhone) phone.selected(next);
  }

  // house3d: a secondary selection beside `sel`. Shift / ⌘-click adds or removes an item, dragging
  // any selected item moves them all, Delete removes them all in one step, and the inspector lists
  // them. `sel` stays the primary item, so the inspector and every shortcut keep working as before.
  const multiAt = (kind, index) => multi.findIndex((m) => m.kind === kind && m.index === index);
  const isMulti = (kind, index) => multiAt(kind, index) >= 0;
  const pickedCount = () => multi.length + (sel.index != null ? 1 : 0);
  const pickedList = () => {
    const out = sel.index != null ? [{ kind: sel.kind, index: sel.index }] : [];
    for (const m of multi) if (!out.some((x) => x.kind === m.kind && x.index === m.index)) out.push(m);
    return out;
  };
  // Items are addressed by array index, so a list that was rebuilt can leave them stale.
  function pruneMulti() { multi = multi.filter((m) => doc[KEYS[m.kind]]?.[m.index]); }
  function toggleMulti(kind, index) {
    const item = doc[KEYS[kind]]?.[index];
    if (!item || kind === 'scene') return;
    if (!here(kind, item)) { toast('That is on another floor', true); return; }
    const i = multiAt(kind, index);
    if (i >= 0) multi.splice(i, 1);
    else if (!(sel.kind === kind && sel.index === index)) multi.push({ kind, index });
    lastSnapshotKey = null;
    renderSidebar();
    renderPlan();
    renderInspector();
  }

  function toast(text, bad = false) {
    if (disposed) return;
    // Static messages are translated here; dynamic ones are already built with tf().
    toastEl.textContent = typeof text === 'string' ? tr(text) : String(text ?? '');
    toastEl.className = `toast show${bad ? ' bad' : ''}`;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => { toastEl.className = 'toast'; }, 2600);
  }

  /* ---------- floors ---------- */

  const levelList = () => levelsOf(doc);
  const firstLevel = () => levelList()[0].id;
  const levelName = (id) => levelList().find((l) => l.id === id)?.name || id;
  const roomLevel = (id) => doc.rooms.find((r) => r.id === id)?.level ?? firstLevel();
  const levelRooms = (id = level) => doc.rooms.filter((r) => (r.level ?? firstLevel()) === id);
  // house3d: a room's floor can be raised (floorRaise, metres). The value is kept in the raw plan;
  // everything that has to be drawn or typed is clamped through these helpers, so an invalid value
  // from an old file can never put the floor through the ceiling.
  const levelWallHeight = (id) => {
    const raw = levelList().find((l) => l.id === id)?.wallHeight ?? doc.wallHeight;
    const h = Number(raw);
    return Number.isFinite(h) && h > 0 ? h : 2.6;
  };
  const roomRaise = (r) => clampFloorRaise(Number(r?.floorRaise) || 0, levelWallHeight(r?.level ?? firstLevel()));
  const raiseAtPoint = ([px, pz], lid = level) => {
    let best = 0;
    for (const r of doc.rooms) {
      if ((r.level ?? firstLevel()) !== lid) continue;
      const [x, z, w, d] = r.rect;
      if (px >= x - 1e-6 && px <= x + w + 1e-6 && pz >= z - 1e-6 && pz <= z + d + 1e-6) best = Math.max(best, roomRaise(r));
    }
    return best;
  };
  // What the furniture under a lamp stands on: its top already includes the raised floor it is on.
  const furnitureRaise = (f) => raiseAtPoint(f.pos, f.level ?? level);
  // The floor an item is on; null for a scene, which is for the whole home.
  function levelOf(kind, item) {
    if (kind === 'light' || kind === 'ac') return roomLevel(item.room);
    if (kind === 'room' || kind === 'furniture' || kind === 'opening') return item.level ?? firstLevel();
    return null;
  }
  const here = (kind, item) => { const l = levelOf(kind, item); return l == null || l === level; };
  // New things on a home with floors say which one they are on.
  const stamp = (item) => (Array.isArray(doc.levels) && doc.levels.length ? { ...item, level } : item);
  // The floor right under the one being edited, drawn faintly to line things up with.
  function below(id = level) {
    const list = levelList();
    const i = list.findIndex((l) => l.id === id);
    return i > 0 ? list[i - 1] : null;
  }
  const outline = (rooms) => rooms.length && {
    minX: Math.min(...rooms.map((r) => r.rect[0])), minZ: Math.min(...rooms.map((r) => r.rect[1])),
    maxX: Math.max(...rooms.map((r) => r.rect[0] + r.rect[2])), maxZ: Math.max(...rooms.map((r) => r.rect[1] + r.rect[3])),
  };

  function checkLevel() {
    if (!levelList().some((l) => l.id === level)) level = firstLevel();
  }

  function setLevel(id) {
    if (id === level || !levelList().some((l) => l.id === id)) return;
    level = id;
    view = null;
    multi = [];
    const item = sel.index != null ? doc[KEYS[sel.kind]]?.[sel.index] : null;
    if (item && !here(sel.kind, item)) sel = { kind: 'home' };
    if (sel.kind === 'level') sel = { kind: 'level', id };
    lastSnapshotKey = null;
    renderSidebar();
    // The placement hints are per floor (B7): re-check before drawing the new one.
    validate();
    renderPlan();
    renderInspector();
    world?.setLevel(level); wakePreview();
    haptic('tick');
  }

  // Before the floors change, everything says which one it is on (without "levels" in the
  // plan, or "level" on an item, it is on the first floor, and the first may be about to change).
  function pinLevels() {
    const first = firstLevel();
    for (const key of ['rooms', 'furniture', 'openings']) for (const item of doc[key]) item.level ??= first;
  }

  // Back to a home on one floor: the plan looks as if it never had floors.
  function unpinLevels() {
    delete doc.levels;
    for (const key of ['rooms', 'furniture', 'openings']) for (const item of doc[key]) delete item.level;
    level = firstLevel();
  }

  function addLevel(where = 'above') {
    snapshot();
    if (!Array.isArray(doc.levels) || !doc.levels.length) {
      const name = levelList()[0].name;
      doc.levels = [{ id: 'ground', name }];
      level = 'ground';
    }
    pinLevels();
    const ids = new Set(doc.levels.map((l) => l.id));
    let n = doc.levels.length + 1;
    while (ids.has(`floor${n}`)) n++;
    const id = `floor${n}`;
    const name = where === 'below' ? 'Basement' : LEVEL_NAMES[doc.levels.length] || tf('Floor {n}', { n: doc.levels.length + 1 });
    doc.levels.splice(where === 'below' ? 0 : doc.levels.length, 0, { id, name });
    level = id;
    view = null;
    sel = { kind: 'level', id };
    world?.dispose();
    world = null;
    touch();
    toast(tf('{name} added', { name }));
  }

  function removeLevel(id) {
    if (levelList().length < 2) return;
    multi = [];
    snapshot();
    pinLevels();
    const gone = new Set(levelRooms(id).map((r) => r.id));
    dropRooms(gone);
    doc.furniture = doc.furniture.filter((f) => f.level !== id);
    doc.openings = doc.openings.filter((o) => o.level !== id);
    const name = levelName(id);
    doc.levels = doc.levels.filter((l) => l.id !== id);
    if (doc.levels.length === 1) unpinLevels();
    checkLevel();
    sel = { kind: 'home' };
    view = null;
    touch();
    toast(tf('{name} removed · {undo} brings it back', { name, undo: isPhone ? tr('Undo') : `${K.cmd}Z` }));
  }

  function moveLevel(id, step) {
    pinLevels();
    const list = doc.levels;
    const i = list.findIndex((l) => l.id === id);
    const j = i + step;
    if (i < 0 || j < 0 || j >= list.length) return;
    snapshot();
    [list[i], list[j]] = [list[j], list[i]];
    touch();
  }

  // An opening on a wall only one room of the floor has (an outside wall).
  function outside(o, rooms) {
    const mid = [(o.from[0] + o.to[0]) / 2, (o.from[1] + o.to[1]) / 2];
    const on = (r) => {
      const [x, z, w, d] = r.rect;
      const inX = mid[0] >= x - 1e-3 && mid[0] <= x + w + 1e-3;
      const inZ = mid[1] >= z - 1e-3 && mid[1] <= z + d + 1e-3;
      return inX && inZ && (Math.abs(mid[0] - x) < 1e-3 || Math.abs(mid[0] - x - w) < 1e-3
        || Math.abs(mid[1] - z) < 1e-3 || Math.abs(mid[1] - z - d) < 1e-3);
    };
    return rooms.filter(on).length < 2;
  }

  // The rooms of the floor below, copied up: the same walls, windows and inner doors.
  function copyRoomsFromBelow(id = level) {
    const from = below(id);
    if (!from) return;
    snapshot();
    pinLevels();
    const rooms = levelRooms(from.id);
    for (const r of rooms) {
      doc.rooms.push({ id: uniqueId(`${r.id}.${id}`.replace(/[^a-z0-9.]+/gi, '')), name: r.name, rect: [...r.rect], floor: r.floor, level: id });
    }
    for (const o of doc.openings.filter((x) => x.level === from.id)) {
      if (o.type === 'door' && outside(o, rooms)) continue; // the front door stays downstairs
      doc.openings.push({ ...structuredClone(o), level: id });
    }
    view = null;
    touch();
    toast(tf('{n} rooms copied from {name}', { n: rooms.length, name: from.name }));
  }

  // One room as big as the floor below (or the whole home), to divide up.
  function fillLevel(id = level) {
    snapshot();
    pinLevels();
    const b = outline(below(id) ? levelRooms(below(id).id) : doc.rooms) || { minX: 0, minZ: 0, maxX: 6, maxZ: 4 };
    doc.rooms.push({
      id: uniqueId('room'), name: 'New room', rect: [b.minX, b.minZ, fix(b.maxX - b.minX), fix(b.maxZ - b.minZ)], floor: 'oak',
      ...(Array.isArray(doc.levels) ? { level: id } : {}),
    });
    sel = { kind: 'room', index: doc.rooms.length - 1 };
    view = null;
    touch();
  }

  /* ---------- floor-plan image (underlay) ---------- */

  // house3d: a photo of the real plan, drawn under the rooms to trace over. It lives in the plan
  // itself (a JPEG data URL), so saving, exporting, importing, the draft and undo all carry it with
  // no second file. Only one image per plan: it is the same footprint on every floor.
  const planUnderlay = () => underlayOf(doc.underlay);
  const underlayBytes = (src) => Math.max(0, Math.round(((src.length - src.indexOf(',') - 1) * 3) / 4));
  const underlaySizeText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
  // The largest side of the stored copy: a 12-megapixel photo becomes a couple of hundred
  // kilobytes, which is what keeps the plan small enough to live in Home Assistant's config.
  const UNDERLAY_PX = 1600;

  function encodeUnderlay(img) {
    const k = Math.min(1, UNDERLAY_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    // Progressively smaller and softer, so an unusual (very detailed) photo still fits the plan.
    for (const [scale, quality] of [[1, 0.85], [0.85, 0.8], [0.7, 0.75], [0.55, 0.7]]) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#fff'; // a transparent PNG flattens onto white, not black
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/jpeg', quality);
      if (underlayBytes(src) <= UNDERLAY_MAX_BYTES) return { src, aspect: img.naturalWidth / img.naturalHeight };
    }
    return null;
  }

  // Where a new image goes: over the rooms of the floor (or the whole home) if there are any,
  // otherwise a 6 m wide picture in the middle of the plan. Aspect ratio is always kept.
  function placeUnderlay(aspect) {
    const b = outline(levelRooms()) || outline(doc.rooms) || { minX: 0, minZ: 0, maxX: 6, maxZ: 4 };
    const bw = Math.max(0.5, b.maxX - b.minX);
    const bd = Math.max(0.5, b.maxZ - b.minZ);
    const h = Math.min(bd, bw / aspect);
    const w = h * aspect;
    return { x: fix(b.minX + (bw - w) / 2), z: fix(b.minZ + (bd - h) / 2), w: fix(w), h: fix(h) };
  }

  async function loadUnderlayFile(file) {
    if (!file || !/^image\//.test(file.type || '')) {
      toast('Choose an image file', true);
      return false;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('not an image'));
        el.src = url;
      });
      const enc = encodeUnderlay(img);
      if (!enc) {
        toast(tf('The image is too large to store (over {size}); try a smaller one', { size: underlaySizeText(UNDERLAY_MAX_BYTES) }), true);
        return false;
      }
      snapshot();
      doc.underlay = { ...placeUnderlay(enc.aspect), src: enc.src, opacity: 0.55 };
      view = null;
      touch();
      toast(tf('Image added ({size}) — set its scale with two points', { size: underlaySizeText(underlayBytes(enc.src)) }));
      return true;
    } catch {
      toast('That file is not an image', true);
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function importUnderlay() {
    const u = planUnderlay();
    if (u?.locked) { toast('Unlock the image first', true); return; }
    const input = h('input', { type: 'file', accept: 'image/*' });
    input.addEventListener('change', () => { if (input.files?.[0]) loadUnderlayFile(input.files[0]); });
    input.click();
  }

  function removeUnderlay() {
    snapshot();
    delete doc.underlay;
    endCalibrate();
    touch();
    toast('Floor-plan image removed');
  }

  function fitUnderlayToFloor() {
    const u = planUnderlay();
    if (!u) return;
    if (u.locked) { toast('Unlock the image first', true); return; }
    const b = outline(levelRooms()) || outline(doc.rooms);
    if (!b) { toast('Draw a room (or copy one) first', true); return; }
    const bw = b.maxX - b.minX;
    const bd = b.maxZ - b.minZ;
    const k = Math.min(bw / u.w, bd / u.h);
    const w = fix(u.w * k);
    const hh = fix(u.h * k);
    snapshot();
    doc.underlay = { ...doc.underlay, w, h: hh, x: fix(b.minX + (bw - w) / 2), z: fix(b.minZ + (bd - hh) / 2) };
    touch();
    toast(tf('Image fitted to {name}', { name: levelName(level) }));
  }

  /* Two-point scale: click two points on the image (a wall's two ends), type its real length, and
     the image is scaled around the first point. Rooms already drawn keep their place; the second
     point lands where it belongs. */
  let calibrating = null; // { points: [[x, z], ...] }
  let calBar = null;

  function startCalibrate() {
    const u = planUnderlay();
    if (!u) return;
    if (u.locked) { toast('Unlock the image first', true); return; }
    if (u.hidden) { toast('Show the image first', true); return; }
    calibrating = { points: [] };
    if (!calBar) {
      calBar = h('div.draft-bar.underlay-bar');
      root.appendChild(calBar);
    }
    plan.classList.add('calibrating');
    paintCalBar();
    renderPlan();
    toast('Click two points on the image (both ends of a wall)');
  }

  function endCalibrate() {
    calibrating = null;
    calBar?.remove();
    calBar = null;
    plan.classList.remove('calibrating');
    renderPlan();
  }

  function calibratePoint(ev) {
    const p = planPoint(ev);
    if (calibrating.points.length >= 2) calibrating.points = [];
    calibrating.points.push([p[0], p[1]]);
    paintCalBar();
    renderPlan();
  }

  function paintCalBar() {
    if (!calBar || !calibrating) return;
    const n = calibrating.points.length;
    const nodes = [h('span.draft-text', n < 2
      ? tf('Click two points on the image ({n}/2)', { n })
      : tr('How far apart are those two points in real life?'))];
    if (n >= 2) {
      const input = h('input.dist-input', { type: 'number', min: 0.1, step: 0.05, placeholder: '3.60', 'aria-label': 'Real distance, m' });
      const apply = () => applyCalibration(Number(input.value));
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); apply(); } });
      nodes.push(input,
        h('button.btn.primary', { onclick: apply }, 'Apply'),
        h('button.btn', { onclick: () => { calibrating.points = []; paintCalBar(); renderPlan(); } }, 'Redo'));
    }
    nodes.push(h('button.btn', { onclick: endCalibrate }, 'Cancel'));
    calBar.replaceChildren(...nodes);
    if (n >= 2) calBar.querySelector('input')?.focus();
  }

  function applyCalibration(metres) {
    const u = planUnderlay();
    if (!u || !calibrating || calibrating.points.length < 2) return;
    const [p0, p1] = calibrating.points;
    const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (!(metres > 0) || d < 1e-3) { toast('Enter the real distance, in metres', true); return; }
    const k = metres / d;
    const w = fix(u.w * k);
    const hh = fix(u.h * k);
    snapshot();
    doc.underlay = { ...doc.underlay, x: fix(p0[0] - (p0[0] - u.x) * k), z: fix(p0[1] - (p0[1] - u.z) * k), w, h: hh };
    endCalibrate();
    touch();
    toast(tf('Image scaled to {w} × {h} m', { w, h: hh }));
  }

  function underlaySection() {
    const u = planUnderlay();
    if (!u) {
      return section('Floor-plan image',
        h('p.note', 'Import a photo or scan of your floor plan: it is drawn under the rooms so you can trace over it. It is stored inside the plan (JPEG, up to 1.5 MB).'),
        h('button.btn.wide', { onclick: importUnderlay }, icon('image', 14, 2.2), 'Import image'));
    }
    const opacity = h('input', { type: 'range', min: 10, max: 100, step: 5, value: String(Math.round(u.opacity * 100)) });
    opacity.addEventListener('input', () => {
      snapshot('underlayOpacity');
      doc.underlay.opacity = Number(opacity.value) / 100;
      touch({ inspector: false });
    });
    return section('Floor-plan image',
      h('div.underlay-head',
        h('img.underlay-thumb', { src: u.src, alt: 'Floor-plan image' }),
        h('div', h('b', tf('{w} × {h} m', { w: fix(u.w), h: fix(u.h) })),
          h('span', tf('{size} stored in the plan', { size: underlaySizeText(underlayBytes(u.src)) })))),
      h('label.field', h('span', 'Opacity, %'), opacity),
      bind('Show the image', h('input', { type: 'checkbox' }), {
        get: () => !u.hidden,
        set: (on) => { if (on) delete doc.underlay.hidden; else doc.underlay.hidden = true; },
        event: 'change',
      }),
      bind('Lock the image (no importing, fitting or calibrating)', h('input', { type: 'checkbox' }), {
        get: () => u.locked,
        set: (on) => { if (on) doc.underlay.locked = true; else delete doc.underlay.locked; },
        event: 'change',
      }),
      h('div.fields',
        h('button.btn', { disabled: u.locked, onclick: fitUnderlayToFloor }, icon('fit', 14, 2.2), 'Fit to floor'),
        h('button.btn', { disabled: u.locked, onclick: startCalibrate }, icon('ruler', 14, 2.2), 'Two-point scale')),
      h('div.fields',
        h('button.btn', { disabled: u.locked, onclick: importUnderlay }, icon('image', 14, 2.2), 'Replace image'),
        confirmButton(tf('Remove the image'), removeUnderlay)),
      h('p.note', 'Two-point scale: click both ends of a wall you know, then type its real length. The image is scaled around the first point, so rooms you already drew stay put.'));
  }

  function renderLevels() {
    const list = levelList();
    levelBar.replaceChildren(
      ...list.map((l) => h(`button.level-tab${l.id === level ? '.active' : ''}`, {
        role: 'tab', 'aria-selected': String(l.id === level), 'i18n': false,
        title: l.id === level ? tf('{name} · click for its settings', { name: l.name }) : tf('Edit {name}', { name: l.name }),
        onclick: () => { if (l.id === level) select({ kind: 'level', id: l.id }); else setLevel(l.id); },
      }, floorText(l.name), h('span.n', levelRooms(l.id).length))),
      h('button.level-add', { title: 'Add a floor', 'aria-label': 'Add a floor', onclick: () => addLevel() }, icon('plus', 14, 2.4), isPhone ? null : 'Floor'));
    if (renderLevels.shown !== level) { // a forced layout on every render otherwise
      renderLevels.shown = level;
      levelBar.querySelector('.active')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    }

    const empty = !levelRooms().length;
    emptyCard.hidden = !empty;
    if (empty) {
      const under = below();
      emptyCard.replaceChildren(h('b', tf('{name} is empty', { name: levelName(level) })),
        h('p', under ? tf('Copy the rooms of {name}, or start with one room as big as it and divide it up.', { name: under.name }) : tr('Add a room to start.')),
        h('div.empty-actions',
          under ? h('button.btn.primary', { onclick: () => copyRoomsFromBelow() }, icon('copy', 14, 2.2), tf('Copy {name}', { name: under.name })) : null,
          h('button.btn', { onclick: () => fillLevel() }, icon('room', 14, 2.2), under ? 'One big room' : 'Add a room')));
    }
  }

  /* ---------- view: what part of the plan is on show ---------- */

  function bounds() {
    const b = outline(levelRooms()) || outline(below() ? levelRooms(below().id) : []) || outline(doc.rooms);
    if (b) return b;
    // Nothing drawn yet: fit the imported image, so tracing can start at a sensible zoom.
    const u = planUnderlay();
    return u ? { minX: u.x, minZ: u.z, maxX: u.x + u.w, maxZ: u.z + u.h } : { minX: 0, minZ: 0, maxX: 6, maxZ: 4 };
  }

  // The floor fitted into the plan's box, clear of the bars over it.
  function fitBox() {
    const b = bounds();
    const rect = plan.getBoundingClientRect();
    const W = rect.width || 390;
    const H = rect.height || 600;
    // On a phone the sides stay clear of the system's back gesture, so the handles there can be grabbed.
    const pad = isPhone ? { top: 64, side: 34, bottom: 24 } : { top: 64, side: 56, bottom: 84 };
    const scale = Math.max(1, Math.min((W - pad.side * 2) / (b.maxX - b.minX), (H - pad.top - pad.bottom) / (b.maxZ - b.minZ)));
    const w = W / scale;
    const hh = H / scale;
    const midY = pad.top + (H - pad.top - pad.bottom) / 2;
    return { x: (b.minX + b.maxX) / 2 - w / 2, y: (b.minZ + b.maxZ) / 2 - midY / scale, w, h: hh };
  }

  const box = () => view || fitBox();

  function applyView() {
    if (view) {
      // The plan's box changed shape (a sheet came up, the window was resized): keep the middle and the zoom.
      const rect = plan.getBoundingClientRect();
      const hh = rect.width ? view.w * rect.height / rect.width : view.h;
      view = { ...view, y: view.y + (view.h - hh) / 2, h: hh };
    }
    const v = box();
    plan.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
  }
  watch(new ResizeObserver(() => applyView()), plan);

  // Zooms by `factor` (above 1 is closer) keeping the plan point under (cx, cy) where it is.
  function zoomAt(factor, cx, cy) {
    const rect = plan.getBoundingClientRect();
    const v = box();
    const fit = fitBox();
    const w = clamp(v.w / factor, 1.6, Math.max(fit.w * 3, 30));
    const hh = w * rect.height / rect.width;
    const fx = (cx - rect.left) / rect.width;
    const fy = (cy - rect.top) / rect.height;
    view = { x: v.x + fx * v.w - fx * w, y: v.y + fy * v.h - fy * hh, w, h: hh };
    applyView();
  }
  function zoomBy(factor) {
    const rect = plan.getBoundingClientRect();
    zoomAt(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }
  // Shows the whole floor again.
  function reveal() { view = null; applyView(); }

  // How many metres a few screen pixels are: snapping reaches as far.
  const pixels = (px) => px / (plan.getScreenCTM()?.a || 60);

  function zoomBar() {
    return h('div.zoom',
      h('button', { title: tf('Zoom in ({keys})', { keys: `${K.plus}+ ${MAC ? tr('pinch') : 'Ctrl+scroll'}` }), 'aria-label': 'Zoom in', onclick: () => zoomBy(1.35) }, icon('zoomIn', 16, 2)),
      h('button', { title: 'Zoom out', 'aria-label': 'Zoom out', onclick: () => zoomBy(1 / 1.35) }, icon('zoomOut', 16, 2)),
      h('button', { title: tf('Show the whole floor ({key})', { key: `${K.cmd}0` }), 'aria-label': 'Show the whole floor', onclick: reveal }, icon('fit', 16, 2)));
  }

  // What can be added, for the bar under the plan (Mac) and the Add sheet (phone).
  function addable() {
    return [
      ['room', 'room', 'Room', () => add('room')],
      ['light', 'bulb', 'Lamp', () => add('light')],
      ['switch', 'switch', 'Switch', () => add('light', { type: 'switch' })],
      ['outlet', 'outlet', 'Outlet', () => add('light', { type: 'outlet' })],
      ['device', 'appliance', 'Device', () => add('light', { type: 'ceilingFan' })],
      ['ac', 'ac', 'Air conditioner', () => add('ac')],
      ['door', 'opening', 'Door', () => add('opening', { type: 'door' })],
      ['window', 'window', 'Window', () => add('opening', { type: 'window' })],
      ['stairs', 'stairs', 'Stairs', () => add('furniture', { type: 'stairs' })],
      ['cabinet', 'box', 'Custom cabinet', () => add('furniture', { type: 'cabinet' })],
      ['furniture', 'furniture', 'Furniture', () => add('furniture')],
    ];
  }

  function addBar() {
    return h('div.add-bar', addable().map(([key, name, label, run]) => h('button', {
      title: tf('Add {what}', { what: tr(label) }), 'data-add': key, onclick: () => { run(); },
    }, icon(name, 18, 1.9), h('span', key === 'ac' ? 'AC' : label))));
  }

  /* ---------- validation + preview ---------- */

  // house3d (B7): placement conflicts for the floor being edited. The geometry mirrors
  // tools/check_plan.py: walls are centred on the room lines (0.10 m outside, 0.05 m between rooms)
  // and every piece is centred on `pos`, faces +z before `rot`. This is a non-blocking hint, run
  // after add / drag / inspector changes; it never touches `valid`, so Save & apply always works.
  // It is deliberately the high-value subset — overlap, outside the room, through / too close to a
  // wall, door and window clearance, and invalid stacked laundry. Facing, reachability, wall plates
  // and opening-on-a-wall checks stay in check_plan.py (they are whole-plan checks, not per-drag).
  const EXT_HALF = 0.1;
  const INT_HALF = 0.05;
  const WALL_CLEAR = 0.01;
  const OVERLAP_EPS = 0.005;
  const DOOR_CLEAR = 0.7;
  const WINDOW_NEAR = 0.35;
  // Pieces that belong against a wall in check_plan.py's rule 1 (broader than the editor's
  // snapping set: a wardrobe or a TV stand is expected to touch its wall, it just is not snapped
  // there by the mouse).
  const PLAN_WALL_MOUNTED = new Set(['tv', 'tvStand', 'dresser', 'wardrobe', 'kitchen', 'bookshelf', 'sideboard',
    'vanity', 'toilet', 'showerHead', 'cabinet']);

  let placementList = [];
  let placementBad = new Set();
  let placementMsg = new Map();

  const rectPoly = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

  function roomAtPoint([px, pz], rooms) {
    return rooms.find((r) => px >= r.rect[0] - 1e-6 && px <= r.rect[0] + r.rect[2] + 1e-6
      && pz >= r.rect[1] - 1e-6 && pz <= r.rect[1] + r.rect[3] + 1e-6) || null;
  }
  const sameRoomGroup = (a, b) => (a.partOf || a.id) === (b.partOf || b.id);

  // The span of an opening / room edge on a wall running along `axis` at coordinate `c`.
  function edgeSpan(x1, z1, x2, z2, axis, c) {
    if (axis === 'x' && Math.abs(z1 - c) < 1e-6 && Math.abs(z2 - c) < 1e-6) return [Math.min(x1, x2), Math.max(x1, x2)];
    if (axis === 'z' && Math.abs(x1 - c) < 1e-6 && Math.abs(x2 - c) < 1e-6) return [Math.min(z1, z2), Math.max(z1, z2)];
    return null;
  }

  // The wall segments around one room: split at openings and at neighbouring rooms, so each piece
  // knows whether it is an outside wall (0.10 m half), an interior one (0.05), or an open edge.
  function roomWalls(room, rooms, opens) {
    const [x, z, w, d] = room.rect;
    const out = [];
    const edges = [
      ['x', z, x, x + w, [0, 1]], ['x', z + d, x, x + w, [0, -1]],
      ['z', x, z, z + d, [1, 0]], ['z', x + w, z, z + d, [-1, 0]],
    ];
    for (const [axis, c, a, b, n] of edges) {
      const cuts = new Set([a, b]);
      for (const o of opens) {
        const span = edgeSpan(o.from[0], o.from[1], o.to[0], o.to[1], axis, c);
        if (span) for (const v of span) if (v > a + 1e-6 && v < b - 1e-6) cuts.add(v);
      }
      for (const q of rooms) {
        if (q === room) continue;
        const [qa, qb] = axis === 'x' ? [q.rect[0], q.rect[0] + q.rect[2]] : [q.rect[1], q.rect[1] + q.rect[3]];
        for (const v of [qa, qb]) if (v > a + 1e-6 && v < b - 1e-6) cuts.add(v);
      }
      const sorted = [...cuts].sort((p, q) => p - q);
      for (let i = 0; i < sorted.length - 1; i++) {
        const s = sorted[i];
        const e = sorted[i + 1];
        if (e - s < 1e-6) continue;
        const mid = (s + e) / 2;
        const pt = axis === 'x' ? [mid, c] : [c, mid];
        const other = roomAtPoint([pt[0] - n[0] * 0.03, pt[1] - n[1] * 0.03], rooms);
        const kind = !other ? 'exterior' : sameRoomGroup(other, room) ? 'same' : 'interior';
        let opening = null;
        for (const o of opens) {
          const span = edgeSpan(o.from[0], o.from[1], o.to[0], o.to[1], axis, c);
          if (span && span[0] - 1e-6 <= mid && mid <= span[1] + 1e-6) opening = o.type;
        }
        const half = kind === 'same' || opening === 'open' ? 0 : kind === 'exterior' ? EXT_HALF : INT_HALF;
        out.push({ axis, c, a: s, b: e, n, half, kind, opening });
      }
    }
    return out;
  }

  // Local [half width, z min, z max] of a piece before `rot` (check_plan.py body()).
  function bodyOf(f) {
    const [w, d] = footprint(f);
    const hw = w / 2;
    let z0 = -d / 2;
    let z1 = d / 2;
    if (f.type === 'desk') z1 = 0.72;      // its chair
    if (f.type === 'island') z1 = 0.79;    // its stools
    return [hw, z0, z1];
  }
  function polyOf(f) {
    const [hw, z0, z1] = bodyOf(f);
    const a = ((f.rot || 0) * Math.PI) / 180;
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [[-hw, z0], [hw, z0], [hw, z1], [-hw, z1]]
      .map(([lx, lz]) => [f.pos[0] + lx * c + lz * s, f.pos[1] - lx * s + lz * c]);
  }
  function polyInside(poly, [x, z, w, d], eps = 1e-6) {
    return poly.every(([px, pz]) => px >= x - eps && px <= x + w + eps && pz >= z - eps && pz <= z + d + eps);
  }
  // A room made of merged rectangles is one room: a piece may span the seam. Checking each
  // rectangle separately would reject a bed that crosses from one part into the other.
  function polyInRects(poly, rects, eps = 1e-6) {
    if (rects.some((rect) => polyInside(poly, rect, eps))) return true;
    const insideAny = ([x, z]) => rects.some(([rx, rz, rw, rd]) => x >= rx - eps && x <= rx + rw + eps
      && z >= rz - eps && z <= rz + rd + eps);
    // Sample the boundary densely; for a convex footprint in a union of rooms this is enough, and
    // the centroid catches a polygon bridging an L-shaped notch.
    for (let i = 0; i < poly.length; i++) {
      const [x1, z1] = poly[i];
      const [x2, z2] = poly[(i + 1) % poly.length];
      const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 0.05));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        if (!insideAny([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t])) return false;
      }
    }
    return insideAny([poly.reduce((a, [x]) => a + x, 0) / poly.length, poly.reduce((a, [, z]) => a + z, 0) / poly.length]);
  }
  // Smallest overlap depth of two convex polygons along their edge normals (<= 0: apart).
  function penetration(p, q) {
    let best = Infinity;
    for (const poly of [p, q]) {
      for (let i = 0; i < poly.length; i++) {
        const [x1, z1] = poly[i];
        const [x2, z2] = poly[(i + 1) % poly.length];
        let nx = z2 - z1;
        let nz = x1 - x2;
        const n = Math.hypot(nx, nz) || 1;
        nx /= n;
        nz /= n;
        const pa = p.map(([x, z]) => x * nx + z * nz);
        const qa = q.map(([x, z]) => x * nx + z * nz);
        best = Math.min(best, Math.min(Math.max(...pa), Math.max(...qa)) - Math.max(Math.min(...pa), Math.min(...qa)));
      }
    }
    return best;
  }
  function alongOf(poly, w) {
    const vals = poly.map((p) => (w.axis === 'x' ? p[0] : p[1]));
    return [Math.min(...vals), Math.max(...vals)];
  }
  function gapTo(poly, w) {
    return Math.min(...poly.map((p) => (w.axis === 'x' ? (p[1] - w.c) * w.n[1] : (p[0] - w.c) * w.n[0])));
  }
  function overlapsAlong(poly, w) {
    const [lo, hi] = alongOf(poly, w);
    return hi > w.a + 1e-4 && lo < w.b - 1e-4;
  }
  function tallHeight(f) {
    const own = Number(f.height);
    switch (f.type) {
      case 'wardrobe': return Number.isFinite(own) ? own : 2.1;
      case 'bookshelf': return Number.isFinite(own) ? own : 1.8;
      case 'kitchen': return f.upper === false ? 0.9 : 1.84;
      case 'fridge': return 1.92;
      case 'vanity': return 1.88;
      case 'dresser': return 1.02;
      case 'stairs': return 3;
      case 'bed': return 1.02;
      case 'plant': return Number.isFinite(own) ? own : 1.2;
      default: return 0;
    }
  }

  function placementIssues() {
    const issues = [];
    const bad = new Set();
    const msgs = new Map();
    const seen = new Set();
    const add = (key, msg) => {
      if (key) {
        bad.add(key);
        msgs.set(key, msgs.has(key) ? `${msgs.get(key)}\n${msg}` : msg);
      }
      if (seen.has(msg)) return;
      seen.add(msg);
      issues.push(msg);
    };
    const rooms = levelRooms();
    if (!rooms.length) return { issues, bad, msgs };
    const opens = doc.openings.filter((o) => here('opening', o) && Array.isArray(o.from) && Array.isArray(o.to));
    const items = [];
    doc.furniture.forEach((f, i) => {
      if (!here('furniture', f) || !Array.isArray(f.pos)) return;
      items.push({ f, i, poly: polyOf(f), name: typeLabel(f.type) });
    });

    // Rule 1: inside a room rectangle, and clear of its walls (wall-mounted pieces touch their wall).
    for (const { f, i, poly, name } of items) {
      const key = `furniture:${i}`;
      const room = roomAtPoint(f.pos, rooms);
      if (!room) { add(key, tf('{name} is outside every room on this floor', { name })); continue; }
      const rects = groupRects(room).map((r) => r.rect);
      if (!polyInRects(poly, rects)) {
        add(key, tf('{name} sticks out of {room}', { name, room: roomName(room.id) }));
      }
      const front = [Math.sin(((f.rot || 0) * Math.PI) / 180), Math.cos(((f.rot || 0) * Math.PI) / 180)];
      const wallMounted = PLAN_WALL_MOUNTED.has(f.type);
      for (const w of roomWalls(room, rooms, opens)) {
        if (w.kind === 'same' || !overlapsAlong(poly, w)) continue;
        const gap = gapTo(poly, w);
        const behind = front[0] * w.n[0] + front[1] * w.n[1] > Math.cos((1 * Math.PI) / 180);
        if (wallMounted && behind) {
          if (gap < w.half - 1e-3) add(key, tf('{name} goes through a wall', { name }));
          continue;
        }
        const need = w.half + WALL_CLEAR;
        if (gap >= need - 1e-6) continue;
        if (gap < w.half - 1e-3) add(key, tf('{name} goes through a wall', { name }));
        else add(key, tf('{name} is too close to a wall ({gap} m; keep {clear} m)', { name, gap: fix(gap), clear: WALL_CLEAR }));
      }
    }

    // Rule 2: no two footprints overlap (a rug under things is fine, as in check_plan.py RUG_OK).
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (a.f.type === 'rug' || b.f.type === 'rug') continue;
        // A wall unit above a base run shares the footprint but not the space: only flag pieces
        // whose vertical spans actually meet (same idea as check_plan.py's cabinet exception).
        const span = (f) => {
          const y = Number(f.y) || 0;
          const h = f.type === 'cabinet' ? cabinetLayout(f).height : (Number(f.height) || 1.0);
          return [y, y + h];
        };
        const [a0, a1] = span(a.f);
        const [b0, b1] = span(b.f);
        if (a1 <= b0 + 1e-3 || b1 <= a0 + 1e-3) continue;
        const depth = penetration(a.poly, b.poly);
        if (depth <= OVERLAP_EPS) continue;
        const msg = tf('{name} and {other} overlap by {depth} m', { name: a.name, other: b.name, depth: fix(depth) });
        add(`furniture:${a.i}`, msg);
        add(`furniture:${b.i}`, msg);
      }
    }

    // Rule 3: nothing but a rug inside a door's / open passage's clearance on either side.
    for (const o of opens) {
      if (o.type !== 'door' && o.type !== 'open') continue;
      const horizontal = Math.abs(o.from[1] - o.to[1]) < 1e-6;
      const [a, b] = horizontal
        ? [Math.min(o.from[0], o.to[0]), Math.max(o.from[0], o.to[0])]
        : [Math.min(o.from[1], o.to[1]), Math.max(o.from[1], o.to[1])];
      const c = horizontal ? o.from[1] : o.from[0];
      for (const sgn of [-1, 1]) {
        const probe = horizontal ? [(a + b) / 2, c + sgn * 0.03] : [c + sgn * 0.03, (a + b) / 2];
        if (!roomAtPoint(probe, rooms)) continue;
        const other = roomAtPoint(horizontal ? [(a + b) / 2, c - sgn * 0.03] : [c - sgn * 0.03, (a + b) / 2], rooms);
        const half = o.type === 'open' ? 0 : other ? INT_HALF : EXT_HALF;
        // A door (or a narrow passage) keeps the whole width clear; a wide open passage only has to
        // leave a 0.9 m lane through it, like check_plan.py.
        const zones = [];
        if (o.type === 'door' || b - a <= 1.2) {
          zones.push([a, b]);
        } else {
          for (let s = a; s + 0.9 <= b + 1e-6; s += 0.05) zones.push([s, s + 0.9]);
        }
        const blockers = items.filter(({ f }) => f.type !== 'rug');
        if (o.type === 'door' || b - a <= 1.2) {
          const d0 = c + sgn * half;
          const d1 = c + sgn * (half + DOOR_CLEAR);
          const lo = Math.min(d0, d1);
          const hi = Math.max(d0, d1);
          const zone = horizontal ? rectPoly(a, lo, b, hi) : rectPoly(lo, a, hi, b);
          for (const { i, poly, name } of blockers) {
            if (penetration(zone, poly) > OVERLAP_EPS) add(`furniture:${i}`, tf('{name} blocks a {what}', { name, what: openingLabel(o.type) }));
          }
        } else {
          // No lane: name the first piece that leaves none. Cheap because this only runs on a change.
          const d0 = c + sgn * half;
          const d1 = c + sgn * (half + DOOR_CLEAR);
          const lo = Math.min(d0, d1);
          const hi = Math.max(d0, d1);
          const free = zones.some(([s, e]) => {
            const zone = horizontal ? rectPoly(s, lo, e, hi) : rectPoly(lo, s, hi, e);
            return !blockers.some(({ poly }) => penetration(zone, poly) > OVERLAP_EPS);
          });
          if (!free) {
            const full = horizontal ? rectPoly(a, lo, b, hi) : rectPoly(lo, a, hi, b);
            for (const { i, poly, name } of blockers) {
              if (penetration(full, poly) > OVERLAP_EPS) {
                add(`furniture:${i}`, tf('{name} blocks a {what}', { name, what: openingLabel(o.type) }));
                break; // one named reason is enough
              }
            }
          }
        }
      }
    }

    // Rule 4 (the cheap part): a tall piece in front of a window.
    for (const o of opens) {
      if (o.type !== 'window') continue;
      const horizontal = Math.abs(o.from[1] - o.to[1]) < 1e-6;
      const [a, b] = horizontal
        ? [Math.min(o.from[0], o.to[0]), Math.max(o.from[0], o.to[0])]
        : [Math.min(o.from[1], o.to[1]), Math.max(o.from[1], o.to[1])];
      const c = horizontal ? o.from[1] : o.from[0];
      const sill = Number(o.sill) || 0.85;
      for (const { f, i, poly, name } of items) {
        // check_plan.py leaves plants out of the window rule (their leaves are handled separately).
        if (f.type === 'plant') continue;
        const h = tallHeight(f);
        if (!h || h <= sill + 0.1) continue;
        const [lo, hi] = alongOf(poly, { axis: horizontal ? 'x' : 'z' });
        if (hi <= a + 0.02 || lo >= b - 0.02) continue;
        const dist = Math.min(...poly.map((p) => Math.abs((horizontal ? p[1] : p[0]) - c)));
        if (dist < EXT_HALF + WINDOW_NEAR) add(`furniture:${i}`, tf('{name} stands in front of a window', { name }));
      }
    }

    // Rule 5: stacked laundry — the target must be a washer / dryer in the same room, no loops.
    const laundry = doc.lights.map((l, i) => ({ l, i })).filter(({ l }) => LAUNDRY_TYPES.includes(l.type));
    const byId = new Map(laundry.map(({ l, i }) => [l.id, { l, i }]));
    const below = new Map();
    for (const { l, i } of laundry) {
      if (l.stackedOn == null) continue;
      const base = byId.get(l.stackedOn);
      if (!base || base.l.room !== l.room) {
        if (here('light', l)) add(`light:${i}`, tf('{name} is stacked on a missing or other-room unit', { name: l.name || typeLabel(l.type) }));
        continue;
      }
      below.set(l.id, base.l.id);
    }
    const loop = new Set();
    for (const { l } of laundry) {
      if (!below.has(l.id) || loop.has(l.id)) continue;
      const path = [];
      const seenIds = new Map();
      let cur = l.id;
      while (below.has(cur) && !seenIds.has(cur)) { seenIds.set(cur, path.length); path.push(cur); cur = below.get(cur); }
      if (seenIds.has(cur)) for (const id of path.slice(seenIds.get(cur))) loop.add(id);
    }
    for (const id of loop) {
      const entry = byId.get(id);
      if (entry && here('light', entry.l)) add(`light:${entry.i}`, tf('{name} is in a stacking loop', { name: entry.l.name || typeLabel(entry.l.type) }));
    }
    return { issues, bad, msgs };
  }

  // Toggle the highlight on the plan without a full re-render (validate() may run without one).
  function paintPlacementBadges() {
    for (const g of plan.querySelectorAll('g[data-kind="furniture"], g[data-kind="light"], g[data-kind="ac"]')) {
      g.classList.toggle('bad', placementBad.has(`${g.dataset.kind}:${Number(g.dataset.index)}`));
    }
  }

  let valid = null;
  function validate() {
    try {
      valid = normalize(structuredClone(doc));
      const placement = placementIssues();
      placementList = placement.issues;
      placementBad = placement.bad;
      placementMsg = placement.msgs;
      const linked = [...doc.lights, ...doc.acs].filter(isLinked).length;
      const warnings = valid.warnings || [];
      status.className = 'status';
      const floors = levelList().length > 1 ? tf('{n} floors · ', { n: levelList().length }) : '';
      const home = homeArea();
      const line = [h('span.ok', '●'), ' ', tf('{floors}{rooms} rooms · {lights} lights · {acs} ACs · {linked} linked to real devices', {
        floors, rooms: doc.rooms.length, lights: doc.lights.length, acs: doc.acs.length, linked,
      }), home > 0 ? tf(' · {floorArea} m² on this floor · {homeArea} m² in the whole home', { floorArea: m2(floorArea()), homeArea: m2(home) }) : '',
      dirty ? h('span.dirty', ' · unsaved changes') : ''];
      if (warnings.length) {
        // house3d: a plan from a newer version opens with what could not be drawn exactly spelled out
        // here (the plan itself is still saveable; the original enum values stay in the editor's copy).
        const more = warnings.length > 1 ? ` (+${warnings.length - 1})` : '';
        line.push(h('span.warn', ` · ⚠ ${warningText(warnings[0])}${more}`));
      }
      if (placementList.length) {
        // house3d (B7): a non-blocking placement hint, never disabling Save & apply.
        const more = placementList.length > 1 ? ` (+${placementList.length - 1})` : '';
        line.push(h('span.place', ` · ⚠ ${placementList[0]}${more}`));
      }
      status.title = [...warnings.map(warningText), ...placementList].join('\n');
      status.replaceChildren(...line);
    } catch (e) {
      valid = null;
      placementList = [];
      placementBad = new Set();
      placementMsg = new Map();
      status.className = 'status bad';
      status.title = '';
      status.textContent = `⚠ ${e.message}`;
    }
    paintPlacementBadges();
    saveBtn.disabled = !valid;
    if (isPhone) phone.refresh();
  }

  function previewStore(cfg) {
    const state = { lights: {}, acs: {} };
    for (const l of cfg.lights) {
      state.lights[l.id] = { on: previewLights, brightness: 0.85, temp: 3200, color: l.color || null };
      if (hasFixedColour(l)) Object.assign(state.lights[l.id], ledState(l)); // house3d: its LED colour
    }
    // house3d perf: off even with "Lights on": a running AC animates its airflow every frame, so the
    // preview redrew ~136 draw calls 60 times a second for as long as the editor was open.
    for (const a of cfg.acs) state.acs[a.id] = { on: false, mode: 'cool', fan: 'auto', swing: 'swing', sleep: false, target: 23 };
    return { state, on: () => () => {} };
  }

  // house3d perf: the preview stops drawing once it has settled. With "Lights on" a fan or a washer
  // drum spins, and the whole house was redrawn 60 times a second for as long as the editor was
  // open. Pointing at it (orbit, zoom, pick), a resize or a floor change wakes it again.
  const NAP_AFTER = 2500;
  let previewNap = 0;
  function wakePreview() {
    if (disposed || !world) return;
    world.setRunning(true);
    clearTimeout(previewNap);
    previewNap = setTimeout(() => world?.setRunning(false), NAP_AFTER);
  }

  let previewTimer = 0;
  function schedulePreview(delay = 600) {
    if (disposed) return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(buildPreview, delay);
  }

  // house3d perf: one canvas for the editor's life. Each rebuild hands the previous world's renderer
  // (GL context, compiled shaders) to the next, which draws once before the old one is freed: no
  // shader recompiles, the bulk of a rebuild on a phone. No batching either: the preview is rebuilt
  // on every edit and merging its meshes cost half of each rebuild, while it rarely draws (it naps).
  // The canvas outlives rebuilds, so its listeners and ResizeObserver have to be taken off by hand
  // when the preview is dropped (and when the overlay closes).
  const WAKE_EVENTS = ['pointerdown', 'pointermove', 'wheel'];
  let previewCanvas = null;
  let previewObserver = null;
  function releasePreviewCanvas() {
    if (!previewCanvas) return;
    for (const type of WAKE_EVENTS) previewCanvas.removeEventListener(type, wakePreview);
    previewObserver?.disconnect();
    const i = observers.indexOf(previewObserver);
    if (i >= 0) observers.splice(i, 1);
    previewObserver = null;
    previewCanvas = null;
  }
  function previewSurface() {
    if (previewCanvas) return previewCanvas;
    previewCanvas = h('canvas');
    previewHost.replaceChildren(previewCanvas);
    for (const type of WAKE_EVENTS) previewCanvas.addEventListener(type, wakePreview, { passive: true });
    previewObserver = watch(new ResizeObserver(() => { if (world) { world.resize(); wakePreview(); } }), previewCanvas);
    return previewCanvas;
  }
  function dropPreview(content = null) {
    world?.dispose();
    world = null;
    releasePreviewCanvas();
    previewHost.replaceChildren(...(content ? [content] : []));
  }

  function buildPreview() {
    if (disposed) return;
    previewToggle.replaceChildren(icon(previewLights ? 'bright' : 'moon', 14), previewLights ? tr('Lights on') : tr('Lights off'));
    if (!valid) return;
    if (isPhone && !phone.show3D) { dropPreview(); return; }
    const old = world;
    old?.setRunning(false);
    const canvas = previewSurface();
    try {
      world = createWorld(canvas, valid, previewStore(valid), {
        level,
        renderer: old?.renderer,
        graphics: { batch: false },
        onHover() {},
        onPick(t) {
          if (!t) return;
          const index = doc[KEYS[t.kind]].findIndex((x) => x.id === t.id);
          if (index >= 0) select({ kind: t.kind, index });
        },
      });
      world.setInsets(isPhone ? 20 : 6, isPhone ? 20 : 6);
      // Animations jump to their end and it draws once (keeping the programs the old world shares
      // compiled), then it stays still until it is pointed at.
      world.settle();
      old?.dispose({ keepRenderer: true });
    } catch (e) {
      dropPreview(h('div.preview-error', String(e.message || e)));
    }
  }

  /* ---------- sidebar ---------- */

  function rowLabel(kind, item) {
    if (kind === 'room') return [`${item.partOf ? '↳ ' : ''}${item.name || item.id}`, `${fix(item.rect[2])} × ${fix(item.rect[3])} m`];
    if (kind === 'light') return [item.name || item.id, tf('{room} · {type}', { room: roomName(item.room), type: typeLabel(item.type) })];
    if (kind === 'ac') return [item.name || item.id, tf('{room} · {wall} wall', { room: roomName(item.room), wall: wallLabel(WALL_LABEL[item.wall] ? item.wall : 'north') })];
    if (kind === 'furniture') return [typeLabel(item.type), roomName(roomAt(item.pos)?.id) || '—'];
    if (kind === 'opening' && !item.to) return [openingLabel(item.type || 'door'), ''];
    if (kind === 'opening') return [openingLabel(item.type || 'door'), `${fix(Math.hypot(item.to[0] - item.from[0], item.to[1] - item.from[1]))} m`];
    return [item.name || item.id, tf('{n} rules', { n: Object.keys(item.lights || {}).length })];
  }

  const roomName = (id) => doc.rooms.find((r) => r.id === id)?.name || id || '';
  const roomAt = ([x, z]) => levelRooms().find((r) => x >= r.rect[0] && x <= r.rect[0] + r.rect[2] && z >= r.rect[1] && z <= r.rect[1] + r.rect[3]);

  // house3d: floor area. A room made of parts is counted once, over the whole group; the same
  // rectangles give the floor's and the home's totals.
  const rectArea = (r) => Math.max(0, r.rect[2]) * Math.max(0, r.rect[3]);
  const groupRects = (room) => {
    const main = room.partOf ? doc.rooms.find((r) => r.id === room.partOf) : room;
    if (!main) return [room];
    return doc.rooms.filter((r) => r.id === main.id || r.partOf === main.id);
  };
  const roomArea = (room) => groupRects(room).reduce((sum, r) => sum + rectArea(r), 0);
  const floorArea = (id = level) => doc.rooms.filter((r) => (r.level ?? firstLevel()) === id).reduce((sum, r) => sum + rectArea(r), 0);
  const homeArea = () => doc.rooms.reduce((sum, r) => sum + rectArea(r), 0);
  const m2 = (v) => (Math.round(v * 10) / 10).toFixed(1);

  // Keyboard: a div[role=button] row must answer Enter and Space like a button.
  const onActivate = (run) => (ev) => {
    if (ev.target !== ev.currentTarget) return; // a nested delete button has its own keys
    if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); run(); }
  };

  function renderSidebar() {
    const nodes = [h(`button.row.home-row${sel.kind === 'home' ? '.active' : ''}`, { onclick: () => select({ kind: 'home' }) },
      icon('home', 15), h('span.row-name', 'Home settings')),
    links.sidebarRow(sel.kind === 'connections' || sel.kind === 'service', () => select({ kind: 'connections' }))];
    if (proposal) nodes.push(h(`button.row.home-row${sel.kind === 'proposal' ? '.active' : ''}`, { onclick: () => select({ kind: 'proposal' }) },
      icon('camera', 15), h('span.row-name', 'Scan proposal'),
      h('span.pill.on', `${(proposal.moves || []).length + (proposal.adds || []).length}`)));
    const list = levelList();
    nodes.push(h('div.group', h('span', 'Floors'), h('span.n', list.length),
      h('button.add', { title: 'Add a floor', 'aria-label': 'Add a floor', onclick: () => addLevel() }, icon('plus', 14, 2.4))));
    for (const l of [...list].reverse()) {
      const active = sel.kind === 'level' && sel.id === l.id;
      nodes.push(h(`div.row.level-row${active ? '.active' : ''}${l.id === level ? '.current' : ''}`, {
        role: 'button', tabindex: 0, onclick: () => { setLevel(l.id); select({ kind: 'level', id: l.id }); },
        onkeydown: onActivate(() => { setLevel(l.id); select({ kind: 'level', id: l.id }); }),
      }, icon('layers', 14, 2), h('span.row-name', { 'i18n': false }, floorText(l.name)), h('span.row-sub', tf('{n} rooms', { n: levelRooms(l.id).length })),
      list.length > 1 ? h('button.del', { title: 'Remove this floor', 'aria-label': tf('Remove {name}', { name: l.name }), onclick: (e) => { e.stopPropagation(); removeLevel(l.id); } }, icon('close', 13, 2.4)) : null));
    }
    for (const kind of Object.keys(KEYS)) {
      const items = doc[KEYS[kind]];
      const shown = items.filter((item) => here(kind, item)).length;
      nodes.push(h('div.group',
        h('span', `${TITLES[kind]}`), h('span.n', shown),
        h('button.add', { title: tf('Add to {list}', { list: tr(TITLES[kind]) }), 'aria-label': tf('Add {what}', { what: tr(KIND_LABEL[kind]) }), onclick: () => add(kind) }, icon('plus', 14, 2.4))));
      items.forEach((item, index) => {
        if (!here(kind, item)) return;
        const [name, sub] = rowLabel(kind, item);
        const active = sel.kind === kind && sel.index === index;
        nodes.push(h(`div.row${active ? '.active' : ''}${isMulti(kind, index) ? '.multi' : ''}`, {
          role: 'button', tabindex: 0,
          onclick: (ev) => { if (ev.shiftKey || ev.metaKey) toggleMulti(kind, index); else select({ kind, index }); },
          onkeydown: onActivate(() => select({ kind, index })),
        },
          h('span.row-name', { 'i18n': false }, name),
          isLinked(item) ? h('span.linked', { title: 'Linked to a real device' }, icon('link', 12, 2.2)) : null,
          h('span.row-sub', { 'i18n': false }, sub),
          item.critical ? h('span.critical', { title: 'Critical: bulk actions leave it alone' }, icon('lock', 12, 2.2)) : null, // house3d
          h('button.del', { title: 'Remove', 'aria-label': tf('Remove {name}', { name }), onclick: (e) => { e.stopPropagation(); remove(kind, index); } }, icon('close', 13, 2.4))));
      });
    }
    const top = sidebar.scrollTop;
    sidebar.replaceChildren(...nodes);
    sidebar.scrollTop = top;
  }

  function uniqueId(base) {
    const ids = new Set([...doc.rooms, ...doc.lights, ...doc.acs, ...doc.scenes].map((x) => x.id));
    if (!ids.has(base)) return base;
    for (let i = 2; ; i++) if (!ids.has(`${base}${i}`)) return `${base}${i}`;
  }

  function add(kind, { type } = {}) {
    // On an empty floor the first room is as big as the floor below, ready to be divided.
    if (kind === 'room' && !levelRooms().length && below()) { fillLevel(); return; }
    multi = [];
    snapshot();
    const rooms = levelRooms();
    const picked = sel.index != null ? doc[KEYS[sel.kind]]?.[sel.index] : null;
    const room = (sel.kind === 'room' && picked) || (picked?.room && rooms.find((r) => r.id === picked.room)) || rooms[0];
    const center = room ? [fix(room.rect[0] + room.rect[2] / 2), fix(room.rect[1] + room.rect[3] / 2)] : [1, 1];
    const list = doc[KEYS[kind]];
    if (kind === 'room') {
      const maxX = Math.max(0, ...rooms.map((r) => r.rect[0] + r.rect[2]));
      const minZ = Math.min(...rooms.map((r) => r.rect[1]), 0);
      list.push(stamp({ id: uniqueId('room'), name: 'New room', rect: [fix(maxX), fix(rooms.length ? minZ : 0), 3, 3], floor: 'oak' }));
    } else if (kind === 'light') {
      if (!room) return toast('Add a room first', true);
      const t = type || 'ceiling';
      const names = { switch: 'Wall switch', outlet: 'Outlet', ceilingFan: 'Ceiling fan', bike: 'Bike', floorFan: 'Floor fan' };
      const base = t === 'switch' || t === 'outlet' ? t : t === 'ceiling' ? 'light' : 'device';
      // A plate starts on the room's north wall (it snaps to the nearest wall when moved).
      const pos = t === 'switch' || t === 'outlet' ? [center[0], room.rect[1]] : freeSpot(room, center);
      list.push({ id: uniqueId(`${room.id}.${base}`), name: names[t] ? tr(names[t]) : tr('New light'), room: room.id, type: t, pos, capabilities: [] });
    } else if (kind === 'ac') {
      if (!room) return toast('Add a room first', true);
      list.push({ id: uniqueId(`${room.id}.ac`), name: tf('{room} AC', { room: room.name }), room: room.id, wall: 'north', pos: [center[0], room.rect[1]], y: 2.2 });
    } else if (kind === 'furniture') {
      // house3d CABINET: a new cabinet gets the last used family's explicit defaults, so the panel
      // and the plan agree from the first frame; a hand-written plan may still omit the fields.
      const piece = stamp(type === 'stairs' ? { type, pos: center, rot: 0, width: 1, depth: 2.8 }
        : type === 'cabinet' ? { ...newCabinetItem(), pos: center, rot: 0 }
          : { type: type || 'sofa', pos: center, rot: 0 });
      if (WALL_FURNITURE.includes(piece.type) || piece.type === 'cabinet') {
        snapFurnitureToWall(piece, center);
        if (piece.type === 'cabinet') joinCabinetRun(piece);
      }
      list.push(piece);
    } else if (kind === 'opening') {
      if (!room) return toast('Add a room first', true);
      // A door on the near (south) wall; a window on the far (north) one, where the 3D model shows it.
      const half = type === 'window' ? 0.6 : 0.45;
      const z = type === 'window' ? room.rect[1] : room.rect[1] + room.rect[3];
      list.push(stamp({ type: type || 'door', from: [fix(center[0] - half), fix(z)], to: [fix(center[0] + half), fix(z)] }));
    } else if (kind === 'scene') {
      list.push({ id: uniqueId('scene'), name: tr('New scene'), icon: 'sparkles', lights: { '*': { on: false } } });
    }
    sel = { kind, index: list.length - 1 };
    if (view && !inView(list[list.length - 1])) view = null;
    touch();
    if (isPhone) phone.selected(sel);
  }

  // Whether an item's middle is in the part of the plan on show.
  function inView(item) {
    const p = item.pos || item.from || (item.rect && [item.rect[0] + item.rect[2] / 2, item.rect[1] + item.rect[3] / 2]);
    if (!p || !view) return true;
    return p[0] > view.x && p[0] < view.x + view.w && p[1] > view.y && p[1] < view.y + view.h;
  }

  // A copy of what is selected, beside it. A copied lamp or AC is not linked to the same device.
  function duplicate() {
    const kind = sel.kind;
    const item = sel.index != null ? doc[KEYS[kind]]?.[sel.index] : null;
    if (!item) return;
    multi = [];
    snapshot();
    const copy = structuredClone(item);
    if (kind === 'room') {
      copy.id = uniqueId(item.id);
      copy.name = `${item.name || item.id} 2`;
      copy.rect[0] = fix(item.rect[0] + item.rect[2]);
    } else if (kind === 'light' || kind === 'ac') {
      copy.id = uniqueId(item.id);
      for (const key of ['tuya', 'link', 'sensor']) delete copy[key];
      if (kind === 'ac') {
        const along = item.wall === 'north' || item.wall === 'south' ? 0 : 1;
        copy.pos[along] = fix(copy.pos[along] + 1.1);
      } else {
        copy.pos = [fix(item.pos[0] + 0.5), fix(item.pos[1])];
        delete copy.stackedOn; // a copy is not another unit on the same stack
      }
    } else if (kind === 'furniture') {
      copy.pos = [fix(item.pos[0] + 0.4), fix(item.pos[1] + 0.4)];
    } else if (kind === 'opening') {
      const alongX = item.from[1] === item.to[1];
      const len = Math.abs(alongX ? item.to[0] - item.from[0] : item.to[1] - item.from[1]) + 0.3;
      const k = alongX ? 0 : 1;
      copy.from[k] = fix(copy.from[k] + len);
      copy.to[k] = fix(copy.to[k] + len);
    } else if (kind === 'scene') {
      copy.id = uniqueId(item.id);
      copy.name = tf('{name} copy', { name: item.name || item.id });
    }
    doc[KEYS[kind]].push(copy);
    sel = { kind, index: doc[KEYS[kind]].length - 1 };
    touch();
    toast('Duplicated');
  }

  // Turns furniture or a lamp a quarter (or, with `step`, a little).
  function rotate(step = 90) {
    const item = sel.index != null ? doc[KEYS[sel.kind]]?.[sel.index] : null;
    if (!item || !['furniture', 'light'].includes(sel.kind)) return;
    snapshot(`rotate${sel.kind}${sel.index}`);
    item.rot = (((item.rot || 0) + step) % 360 + 540) % 360 - 180;
    touch();
  }

  // Splits a room across its longer side, with a door between the two halves.
  function splitRoom(index) {
    const room = doc.rooms[index];
    if (!room) return;
    const [x, z, w, d] = room.rect;
    if (Math.max(w, d) < MIN_ROOM * 2) { toast('Too small to split', true); return; }
    multi = [];
    snapshot();
    const across = w >= d;
    const cut = round((across ? w : d) / 2, 0.05);
    const next = structuredClone(room);
    next.id = uniqueId(room.id);
    next.name = `${room.name || room.id} 2`;
    if (across) {
      room.rect = [x, z, fix(cut), d];
      next.rect = [fix(x + cut), z, fix(w - cut), d];
    } else {
      room.rect = [x, z, w, fix(cut)];
      next.rect = [x, fix(z + cut), w, fix(d - cut)];
    }
    doc.rooms.push(next);
    const inNext = ([px, pz]) => px >= next.rect[0] && px <= next.rect[0] + next.rect[2] && pz >= next.rect[1] && pz <= next.rect[1] + next.rect[3];
    for (const dev of [...doc.lights, ...doc.acs]) if (dev.room === room.id && inNext(dev.pos)) dev.room = next.id;
    const mid = across ? [fix(x + cut), fix(z + d / 2)] : [fix(x + w / 2), fix(z + cut)];
    const door = across ? { from: [mid[0], fix(mid[1] - 0.45)], to: [mid[0], fix(mid[1] + 0.45)] } : { from: [fix(mid[0] - 0.45), mid[1]], to: [fix(mid[0] + 0.45), mid[1]] };
    doc.openings.push(stamp({ type: 'door', ...door, ...(room.level ? { level: room.level } : {}) }));
    sel = { kind: 'room', index: doc.rooms.length - 1 };
    touch();
    toast('Split in two, with a door between');
  }

  // Moves a room, and what stands in it, to another floor.
  function moveRoomToLevel(index, id) {
    const room = doc.rooms[index];
    if (!room || id === (room.level ?? firstLevel())) return;
    pinLevels();
    const [x, z, w, d] = room.rect;
    const inside = ([px, pz]) => px >= x - 1e-6 && px <= x + w + 1e-6 && pz >= z - 1e-6 && pz <= z + d + 1e-6;
    for (const f of doc.furniture) if (f.level === room.level && Array.isArray(f.pos) && inside(f.pos)) f.level = id;
    for (const o of doc.openings) if (o.level === room.level && inside(o.from) && inside(o.to)) o.level = id;
    room.level = id;
    level = id;
    view = null;
    world?.setLevel(id); wakePreview();
  }

  /* ---------- copy to another floor ---------- */

  // house3d: the same footprint often repeats upstairs. A room can be copied to another floor with
  // its lamps, ACs, furniture and openings; a single item can be copied on its own. Coordinates are
  // kept (so the copy lands over the room below) and every id is new. One undo step per copy.
  const otherLevels = () => levelList().filter((l) => l.id !== level);
  const insideRect = ([px, pz], [x, z, w, d]) => px >= x - 1e-6 && px <= x + w + 1e-6 && pz >= z - 1e-6 && pz <= z + d + 1e-6;

  // The editor's own ids plus whatever this copy has already taken.
  function idPool() {
    const taken = new Set([...doc.rooms, ...doc.lights, ...doc.acs, ...doc.scenes].map((x) => x.id));
    return (base) => {
      let id = base;
      for (let n = 2; taken.has(id); n++) id = `${base}${n}`;
      taken.add(id);
      return id;
    };
  }

  function copyRoomToLevel(index, targetId) {
    const item = doc.rooms[index];
    if (!item || targetId === level) return;
    if (!levelList().some((l) => l.id === targetId)) return;
    // A part goes with its main room: a part alone would belong to a room that is not on the
    // target floor, which the plan format forbids.
    const main = item.partOf ? doc.rooms.find((r) => r.id === item.partOf) : item;
    if (!main) return;
    const group = [main, ...doc.rooms.filter((r) => r.partOf === main.id)];
    const srcLevel = main.level ?? firstLevel();
    snapshot();
    const fresh = idPool();
    const ids = new Map(group.map((r) => [r.id, fresh(r.id === main.id ? main.id : `${main.id}.part`)]));
    const copies = group.map((r) => {
      const copy = { ...structuredClone(r), id: ids.get(r.id), level: targetId };
      if (r.partOf) copy.partOf = ids.get(r.partOf) ?? ids.get(main.id);
      else delete copy.partOf;
      return copy;
    });
    doc.rooms.push(...copies);

    // Everything that stands in the room, and every door or window in its walls, comes too.
    const groupIds = new Set(group.map((r) => r.id));
    const rects = group.map((r) => r.rect);
    const inside = (p) => rects.some((rect) => insideRect(p, rect));
    for (const kind of ['lights', 'acs']) {
      for (const dev of doc[kind].filter((d) => groupIds.has(d.room))) {
        const copy = structuredClone(dev);
        copy.id = fresh(dev.id);
        copy.room = ids.get(dev.room) || ids.get(main.id);
        // The copy is another room on another floor, not the same hardware: linking the same
        // entity twice would make one lamp appear in two rooms.
        for (const key of ['tuya', 'link', 'sensor']) delete copy[key];
        doc[kind].push(copy);
      }
    }
    for (const kind of ['furniture', 'openings']) {
      for (const f of doc[kind].filter((x) => (x.level ?? firstLevel()) === srcLevel
        && (kind === 'openings' ? inside(x.from) && inside(x.to) : Array.isArray(x.pos) && inside(x.pos)))) {
        const copy = { ...structuredClone(f), level: targetId };
        if (copy.id) copy.id = fresh(copy.id);
        doc[kind].push(copy);
      }
    }
    const mainCopy = copies[0];
    sel = { kind: 'room', index: doc.rooms.indexOf(mainCopy) };
    level = targetId;
    view = null;
    world?.setLevel(level);
    wakePreview();
    touch();
    toast(tf('{name} copied to {floor}', { name: main.name || main.id, floor: floorText(levelName(targetId)) }));
  }

  function copyItemToLevel(kind, index, targetId) {
    const item = doc[KEYS[kind]]?.[index];
    if (!item || targetId === level || !levelList().some((l) => l.id === targetId)) return;
    if (levelOf(kind, item) === targetId) return;
    let room = null;
    if (kind === 'light' || kind === 'ac') {
      // A lamp belongs to a room: without one there is nowhere for it to hang.
      room = doc.rooms.find((r) => (r.level ?? firstLevel()) === targetId && insideRect(item.pos, r.rect));
      if (!room) { toast(tf('No room on {name} at that spot; draw one first', { name: floorText(levelName(targetId)) }), true); return; }
    }
    snapshot();
    const copy = structuredClone(item);
    if (copy.id) copy.id = idPool()(copy.id);
    if (copy.room && room) copy.room = room.partOf || room.id;
    if (kind === 'light' || kind === 'ac') {
      for (const key of ['tuya', 'link', 'sensor']) delete copy[key];
    } else if (kind === 'furniture' || kind === 'opening') {
      copy.level = targetId;
    }
    doc[KEYS[kind]].push(copy);
    sel = { kind, index: doc[KEYS[kind]].length - 1 };
    level = targetId;
    view = null;
    world?.setLevel(level);
    wakePreview();
    touch();
    toast(tf('{name} copied to {floor}', { name: item.name || typeLabel(item.type) || item.id || '', floor: floorText(levelName(targetId)) }));
  }

  // The copy-to-floor buttons of the inspector, one per other floor (a home with one floor has none).
  function copySection(kind, index) {
    const others = otherLevels();
    if (!others.length) return null;
    const run = (id) => (kind === 'room' ? copyRoomToLevel(index, id) : copyItemToLevel(kind, index, id));
    return section('Copy to another floor',
      h('div.fields', others.map((l) => h('button.btn', { onclick: () => run(l.id) }, icon('copy', 14, 2.2), floorText(l.name)))),
      h('p.note', kind === 'room'
        ? 'Copies the room with its lamps, air conditioners, furniture and doors and windows, at the same coordinates. The copies are not linked to the same devices: link them on the other floor.'
        : 'Copies just this item to that floor, at the same coordinates. The copy is not linked to the same device.'));
  }

  // The middle of the room, or the nearest place around it no other lamp stands on.
  function freeSpot(room, center) {
    const [x, z, w, d] = room.rect;
    const taken = (p) => doc.lights.some((l) => here('light', l) && Math.hypot(l.pos[0] - p[0], l.pos[1] - p[1]) < 0.45);
    for (let ring = 0; ring < 4; ring++) {
      for (let k = 0; k < Math.max(1, ring * 6); k++) {
        const a = (k / Math.max(1, ring * 6)) * Math.PI * 2;
        const p = [fix(round(center[0] + Math.cos(a) * ring * 0.6)), fix(round(center[1] + Math.sin(a) * ring * 0.6))];
        if (p[0] > x + 0.2 && p[0] < x + w - 0.2 && p[1] > z + 0.2 && p[1] < z + d - 0.2 && !taken(p)) return p;
      }
    }
    return center;
  }

  function remove(kind, index) {
    multi = [];
    snapshot();
    const [gone] = doc[KEYS[kind]].splice(index, 1);
    if (kind === 'room') dropRooms(new Set([gone.id]));
    else if (kind === 'light' || kind === 'ac') forgetDevices();
    sel = { kind: 'home' };
    touch();
  }

  // Delete with a secondary selection: everything picked goes in one undo step. A room takes its
  // devices with it, exactly as removing it on its own does.
  function removePicked() {
    if (!multi.length) return false;
    const rooms = new Set();
    const lights = new Set();
    const acs = new Set();
    const furniture = new Set();
    const openings = new Set();
    const scenes = new Set();
    for (const { kind, index } of pickedList()) {
      const o = doc[KEYS[kind]]?.[index];
      if (!o) continue;
      if (kind === 'room') rooms.add(o.id);
      else if (kind === 'light') lights.add(o);
      else if (kind === 'ac') acs.add(o);
      else if (kind === 'furniture') furniture.add(o);
      else if (kind === 'opening') openings.add(o);
      else if (kind === 'scene') scenes.add(o);
    }
    const n = rooms.size + lights.size + acs.size + furniture.size + openings.size + scenes.size;
    if (!n) { multi = []; return false; }
    snapshot();
    if (rooms.size) dropRooms(rooms);
    doc.lights = doc.lights.filter((l) => !lights.has(l) && !rooms.has(l.room));
    doc.acs = doc.acs.filter((a) => !acs.has(a) && !rooms.has(a.room));
    doc.furniture = doc.furniture.filter((f) => !furniture.has(f));
    doc.openings = doc.openings.filter((o) => !openings.has(o));
    doc.scenes = doc.scenes.filter((s) => !scenes.has(s));
    forgetDevices();
    multi = [];
    sel = { kind: 'home' };
    touch();
    toast(tf('Removed {n} items', { n }));
    return true;
  }

  // Devices cannot outlive their room.
  function dropRooms(ids) {
    doc.rooms = doc.rooms.filter((r) => !ids.has(r.id));
    doc.lights = doc.lights.filter((l) => !ids.has(l.room));
    doc.acs = doc.acs.filter((a) => !ids.has(a.room));
    forgetDevices();
  }

  // Scenes let go of devices that are gone.
  function forgetDevices() {
    const ids = new Set([...doc.lights, ...doc.acs].map((d) => d.id));
    for (const sc of doc.scenes) {
      for (const map of [sc.lights, sc.acs]) for (const id of Object.keys(map || {})) if (id !== '*' && !ids.has(id)) delete map[id];
    }
  }

  /* ---------- plan (SVG) ---------- */

  const isSel = (kind, index) => sel.kind === kind && sel.index === index;
  const svText = (attrs, value) => sv('text', attrs, document.createTextNode(value));

  // A flight of stairs on the plan: its treads, and an arrow up from where you step on.
  function stairsMarks(w, d, cls) {
    const steps = Math.max(3, Math.round(d / 0.28));
    const marks = [];
    for (let i = 1; i < steps; i++) {
      const y = -d / 2 + (d * i) / steps;
      marks.push(sv('line', { x1: -w / 2, x2: w / 2, y1: y, y2: y, class: `${cls}-step` }));
    }
    marks.push(sv('path', { d: `M0 ${d / 2 - 0.25}V${-d / 2 + 0.3}M-0.16 ${-d / 2 + 0.5}L0 ${-d / 2 + 0.3}L0.16 ${-d / 2 + 0.5}`, class: `${cls}-arrow` }));
    return marks;
  }

  function renderPlan() {
    applyView();
    renderLevels();
    // Fingers are bigger than a mouse pointer: on a phone small things get a wider target.
    const big = isPhone;
    const kids = [
      sv('defs', {}, sv('pattern', { id: 'grid', width: 1, height: 1, patternUnits: 'userSpaceOnUse' },
        sv('path', { d: 'M1 0H0V1', fill: 'none', stroke: 'rgba(255,255,255,0.07)', 'stroke-width': 0.015 }),
        sv('path', { d: 'M0.5 0V1M0 0.5H1', fill: 'none', stroke: 'rgba(255,255,255,0.03)', 'stroke-width': 0.01 }))),
      sv('rect', { x: -500, y: -500, width: 1000, height: 1000, fill: 'url(#grid)', 'data-kind': 'none' }),
    ];

    // house3d: the imported floor-plan image, under everything and never in the way (a click on it
    // reaches the plan, not the picture).
    const ul = planUnderlay();
    if (ul && !ul.hidden) {
      kids.push(sv('g', { class: 'p-underlay' },
        sv('image', { href: ul.src, x: ul.x, y: ul.z, width: ul.w, height: ul.h, opacity: ul.opacity, preserveAspectRatio: 'none' })));
    }

    // The floor below, faintly, to line the walls (and the stairs coming up) up with.
    const under = below();
    const ghostStairs = sv('g', { class: 'p-ghost' });
    if (under) {
      const ghost = sv('g', { class: 'p-ghost' });
      for (const r of levelRooms(under.id)) {
        const [x, z, w, d] = r.rect;
        ghost.append(sv('rect', { x, y: z, width: w, height: d }), svText({ x: x + w / 2, y: z + d / 2, class: 'p-ghost-label' }, r.name || r.id));
      }
      kids.push(ghost);
      // The stairs coming up from below show over this floor's rooms: that is where the landing goes.
      for (const f of doc.furniture) {
        if (f.type !== 'stairs' || (f.level ?? firstLevel()) !== under.id || !Array.isArray(f.pos)) continue;
        const [w, d] = footprint(f);
        ghostStairs.append(sv('g', { transform: `translate(${f.pos[0]} ${f.pos[1]}) rotate(${-(f.rot || 0)})` },
          sv('rect', { x: -w / 2, y: -d / 2, width: w, height: d, class: 'p-ghost-stairs' }), ...stairsMarks(w, d, 'p-ghost')));
      }
    }

    // house3d: a room and its parts ("partOf") are drawn as one shape: fills without their own
    // outlines, then the outline of the union, so the seams between parts don't look like walls.
    const groupOf = (r) => r.partOf || r.id;
    const grouped = new Set(doc.rooms.filter((r) => r.partOf).flatMap((r) => [r.partOf, r.id]));
    doc.rooms.forEach((r, i) => {
      if (!here('room', r)) return;
      const [x, z, w, d] = r.rect;
      const main = doc.rooms.find((m) => m.id === groupOf(r)) || r;
      const united = grouped.has(r.id);
      const raise = roomRaise(r);
      const inset = Math.min(0.12, Math.min(w, d) / 6);
      kids.push(sv('g', { class: `p-room${united ? ' united' : ''}${main.active === false ? ' inactive' : ''}${isSel('room', i) ? ' sel' : ''}${isMulti('room', i) ? ' multi' : ''}`, 'data-kind': 'room', 'data-index': i },
        // With a floor-plan image under them, rooms are drawn translucent: the image stays under
        // the rooms (z-order) but remains visible through their floors, which is the point of tracing.
        sv('rect', { x, y: z, width: w, height: d, fill: FLOOR_FILL[main.floor] || FLOOR_FILL.oak, 'fill-opacity': ul && !ul.hidden ? 0.5 : null }),
        // house3d: a raised floor shows as a dashed inset line and a note, so the step is visible
        // while editing; the inspector keeps the actual value.
        raise > 0.001 ? sv('g', { class: 'p-raise' },
          sv('rect', { x: x + inset, y: z + inset, width: Math.max(0.01, w - inset * 2), height: Math.max(0.01, d - inset * 2), class: 'p-raise-line' }),
          svText({ x: x + inset + 0.06, y: z + inset + 0.26, class: 'p-raise-label' }, tf('Raised {h} m', { h: fix(raise) }))) : null,
        r.partOf ? null : svText({ x: x + w / 2, y: z + d / 2 - 0.02, class: 'p-label' }, r.name || r.id),
        r.partOf ? null : svText({ x: x + w / 2, y: z + d / 2 + 0.3, class: 'p-dim' }, `${fix(w)} × ${fix(d)}`),
        isSel('room', i) ? svText({ x: x + w / 2, y: z + d / 2 + 0.66, class: 'p-area' }, tf('{area} m²', { area: m2(roomArea(r)) })) : null));
    });
    for (const id of grouped) {
      if (!doc.rooms.some((r) => r.id === id && !r.partOf)) continue;
      const rects = doc.rooms.filter((r) => groupOf(r) === id && here('room', r)).map((r) => r.rect);
      for (const [x1, z1, x2, z2] of unionOutline(rects)) kids.push(sv('line', { class: 'p-union', x1, y1: z1, x2, y2: z2 }));
    }

    kids.push(ghostStairs);

    // house3d: a compass at the top right of the floor, pointing to true north
    {
      const all = levelRooms();
      if (all.length) {
        const mx = Math.max(...all.map((r) => r.rect[0] + r.rect[2])) + 0.9;
        const mz = Math.min(...all.map((r) => r.rect[1])) + 0.2;
        kids.push(sv('g', { class: 'p-compass', transform: `translate(${mx} ${mz}) rotate(${doc.north || 0})` },
          sv('circle', { r: 0.42 }),
          sv('path', { d: 'M0 -0.36L0.13 0.05L0 -0.02L-0.13 0.05Z', class: 'needle' }),
          svText({ x: 0, y: -0.48, class: 'p-compass-n' }, 'N')));
      }
    }

    // house3d (B2): the selected item is drawn last within its own layer, above anything stacked on
    // it, so a lower device's selection ring stays visible. Doors/windows keep their place above
    // furniture (a selected piece does not steal their clicks); `selKind` says which layer to bump.
    let selNode = null;
    let selKind = null;
    doc.furniture.forEach((f, i) => {
      if (!Array.isArray(f.pos) || !here('furniture', f)) return;
      const [w, d] = footprint(f);
      const stairs = f.type === 'stairs';
      const bad = placementBad.has(`furniture:${i}`);
      const node = sv('g', {
        class: `p-furn${stairs ? ' stairs' : ''}${isSel('furniture', i) ? ' sel' : ''}${isMulti('furniture', i) ? ' multi' : ''}${bad ? ' bad' : ''}`, 'data-kind': 'furniture', 'data-index': i,
        transform: `translate(${f.pos[0]} ${f.pos[1]}) rotate(${-(f.rot || 0)})`,
      },
        bad ? sv('title', {}, placementMsg.get(`furniture:${i}`) || '') : null,
        sv('rect', { x: -w / 2, y: -d / 2, width: w, height: d, rx: stairs ? 0.02 : 0.06 }),
        ...(stairs ? stairsMarks(w, d, 'p-stairs')
          : f.type === 'cabinet' ? [...cabinetMarks(f),
            // the same front tick as the other furniture, drawn after the dividers
            sv('path', { d: `M${-w / 4} ${d / 2}H${w / 4}`, class: 'front' })]
            : f.type === 'showerHead' ? showerHeadMarks(w, d)
            : f.type === 'showerGlass' ? showerGlassMarks(w)
              // a tick marks the front of the piece
              : [sv('path', { d: `M${-w / 4} ${d / 2}H${w / 4}`, class: 'front' })]));
      if (isSel('furniture', i)) { selNode = node; selKind = 'furniture'; }
      kids.push(node);
    });
    if (selKind === 'furniture') {
      const at = kids.indexOf(selNode);
      if (at >= 0) kids.splice(at, 1);
      kids.push(selNode);
    }

    doc.openings.forEach((o, i) => {
      if (!here('opening', o)) return;
      if (big) kids.push(sv('line', { class: 'p-hit', 'data-kind': 'opening', 'data-index': i, x1: o.from[0], y1: o.from[1], x2: o.to[0], y2: o.to[1] }));
      kids.push(sv('line', {
        class: `p-open ${o.type || 'door'}${isSel('opening', i) ? ' sel' : ''}${isMulti('opening', i) ? ' multi' : ''}`, 'data-kind': 'opening', 'data-index': i,
        x1: o.from[0], y1: o.from[1], x2: o.to[0], y2: o.to[1],
      }));
    });

    doc.acs.forEach((a, i) => {
      if (!here('ac', a)) return;
      const rot = { north: 0, east: 90, south: 180, west: 270 }[a.wall] || 0;
      const bad = placementBad.has(`ac:${i}`);
      const node = sv('g', {
        class: `p-ac${isSel('ac', i) ? ' sel' : ''}${isMulti('ac', i) ? ' multi' : ''}${bad ? ' bad' : ''}`, 'data-kind': 'ac', 'data-index': i,
        transform: `translate(${a.pos[0]} ${a.pos[1]}) rotate(${rot})`,
      }, big ? sv('rect', { x: -0.62, y: -0.12, width: 1.24, height: 0.74, class: 'hit' }) : null,
        ...(a.type === 'thermostat'
          // a small wall screen with a thermometer on it
          ? [sv('rect', { x: -0.2, y: 0.06, width: 0.4, height: 0.3, rx: 0.06, class: 'thermostat' }), planGlyph('thermo', 0, 0.21, 0.26, -rot)]
          : [sv('rect', { x: -0.47, y: 0.08, width: 0.94, height: 0.24, rx: 0.07 }),
            sv('path', { d: 'M-0.3 0.42v0.22M0 0.42v0.3M0.3 0.42v0.22', class: 'flow' })]));
      if (isSel('ac', i)) { selNode = node; selKind = 'ac'; }
      kids.push(node);
    });
    if (selKind === 'ac') {
      const at = kids.indexOf(selNode);
      if (at >= 0) kids.splice(at, 1);
      kids.push(selNode);
    }

    doc.lights.forEach((l, i) => {
      if (!here('light', l)) return;
      const bad = placementBad.has(`light:${i}`);
      const g = sv('g', {
        class: `p-light ${l.type}${isSel('light', i) ? ' sel' : ''}${isMulti('light', i) ? ' multi' : ''}${isLinked(l) ? ' linked' : ''}${bad ? ' bad' : ''}`, 'data-kind': 'light', 'data-index': i,
        transform: `translate(${l.pos[0]} ${l.pos[1]}) rotate(${-(l.rot || 0)})`,
      });
      if (big) g.append(sv('circle', { r: 0.58, class: 'hit' }));
      if (l.type === 'strip') {
        const len = l.length || 1;
        g.append(sv('rect', { x: -len / 2, y: -0.07, width: len, height: 0.14, rx: 0.07 }));
      } else if (l.type === 'soundbar') {
        const len = l.length || 1.2;
        g.append(sv('rect', { x: -len / 2, y: -0.09, width: len, height: 0.18, rx: 0.05, class: 'device' }), planGlyph('soundbar', 0, 0, 0.22, l.rot || 0),
          sv('path', { d: 'M-0.1 0.13L0 0.27L0.1 0.13Z', class: 'front-arrow' }));
      } else if (BOX_TYPES[l.type]) {
        // house3d: boxy devices are drawn at their real size and turn, like furniture
        const [w, d] = BOX_TYPES[l.type](l);
        if (big) g.append(sv('rect', { x: -w / 2 - 0.2, y: -d / 2 - 0.2, width: w + 0.4, height: d + 0.4, class: 'hit' }));
        g.append(sv('rect', { x: -w / 2, y: -d / 2, width: w, height: d, rx: Math.min(0.05, d / 3), class: 'device' }),
          planGlyph(l.type, 0, 0, Math.max(0.16, Math.min(0.42, Math.min(w, d) * 0.62)), l.rot || 0));
        if (FACING_TYPES.includes(l.type)) g.append(sv('path', { d: `M-0.09 ${d / 2 + 0.03}L0 ${d / 2 + 0.16}L0.09 ${d / 2 + 0.03}Z`, class: 'front-arrow' }));
      } else if (GLYPH_TYPES.includes(l.type)) {
        g.append(sv('circle', { r: 0.34, class: 'halo' }), sv('circle', { r: 0.22, class: 'device' }), planGlyph(l.type, 0, 0, 0.3, l.rot || 0));
        if (FACING_TYPES.includes(l.type)) g.append(sv('path', { d: 'M-0.09 0.25L0 0.38L0.09 0.25Z', class: 'front-arrow' }));
      } else {
        g.append(sv('circle', { r: 0.34, class: 'halo' }), sv('circle', { r: l.type === 'table' ? 0.13 : 0.19 }));
      }
      if (isSel('light', i)) { selNode = g; selKind = 'light'; }
      kids.push(g);
    });
    if (selKind === 'light') {
      const at = kids.indexOf(selNode);
      if (at >= 0) kids.splice(at, 1);
      kids.push(selNode);
    }

    // Handles of what is selected, sized in screen pixels so they stay easy to grab at any zoom.
    const r = pixels(big ? 9 : 5.5);
    const reach = pixels(big ? 22 : 9);
    const room = sel.kind === 'room' && doc.rooms[sel.index];
    if (room && here('room', room)) {
      const [x, z, w, d] = room.rect;
      for (const [name, [fx, fz]] of Object.entries(HANDLES)) {
        const cx = x + w * fx;
        const cz = z + d * fz;
        const attrs = { 'data-kind': 'resize', 'data-index': sel.index, 'data-handle': name };
        kids.push(sv('circle', { cx, cy: cz, r: reach, class: `hit grab ${name}`, ...attrs }),
          sv('circle', { cx, cy: cz, r: name.length === 2 ? r : r * 0.8, class: `p-handle ${name}`, ...attrs }));
      }
    }
    const open = sel.kind === 'opening' && doc.openings[sel.index];
    if (open && here('opening', open)) {
      const alongX = open.from[1] === open.to[1];
      for (const end of ['from', 'to']) {
        const [cx, cz] = open[end];
        const attrs = { 'data-kind': 'oend', 'data-index': sel.index, 'data-handle': end };
        kids.push(sv('circle', { cx, cy: cz, r: reach, class: `hit grab ${alongX ? 'e' : 's'}`, ...attrs }),
          sv('circle', { cx, cy: cz, r: r * 0.85, class: `p-handle ${alongX ? 'e' : 's'}`, ...attrs }));
      }
    }

    // house3d: a rotate handle on a selected lamp or piece of furniture, in front of it along the way it
    // faces (+z turned by rot): drag it round with one finger or the mouse to turn the item. On a touch
    // screen this is the easy way to turn things (two fingers twisting also works).
    const rk = (sel.kind === 'furniture' || sel.kind === 'light') && doc[KEYS[sel.kind]][sel.index];
    if (rk && Array.isArray(rk.pos) && here(sel.kind, rk)) {
      const fp = sel.kind === 'furniture' ? footprint(rk) : [0.3, 0.3];
      const dist = Math.max(fp[0], fp[1]) / 2 + pixels(big ? 34 : 24);
      const t = ((rk.rot || 0) * Math.PI) / 180;
      const hx = rk.pos[0] + dist * Math.sin(t);
      const hz = rk.pos[1] + dist * Math.cos(t);
      const attrs = { 'data-kind': 'rothandle', 'data-target': sel.kind, 'data-index': sel.index };
      kids.push(sv('line', { x1: rk.pos[0], y1: rk.pos[1], x2: hx, y2: hz, class: 'p-rot-stem' }),
        sv('circle', { cx: hx, cy: hz, r: reach, class: 'hit grab rot', ...attrs }),
        sv('circle', { cx: hx, cy: hz, r: r * 1.15, class: 'p-handle rot', ...attrs }));
    }

    // Lines something being dragged has snapped to.
    for (const g of drag?.guides || []) {
      kids.push(g.axis === 'x'
        ? sv('line', { x1: g.c, x2: g.c, y1: -500, y2: 500, class: 'p-guide' })
        : sv('line', { x1: -500, x2: 500, y1: g.c, y2: g.c, class: 'p-guide' }));
    }

    // Two-point scale: the points picked so far, and the line between them.
    if (calibrating?.points.length) {
      const pts = calibrating.points;
      const ink = sv('g', { class: 'p-calibrate' });
      if (pts.length === 2) ink.append(sv('line', { x1: pts[0][0], y1: pts[0][1], x2: pts[1][0], y2: pts[1][1] }));
      for (const [x, z] of pts) {
        ink.append(sv('circle', { cx: x, cy: z, r: pixels(11), class: 'p-cal-hit' }),
          sv('circle', { cx: x, cy: z, r: pixels(5), class: 'p-cal-dot' }));
      }
      kids.push(ink);
    }
    plan.replaceChildren(...kids);
    renderPickHint();
  }

  function planPoint(ev) {
    const pt = plan.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    const p = pt.matrixTransform(plan.getScreenCTM().inverse());
    return [p.x, p.y];
  }

  /* ---------- stacked picks (B2) ---------- */

  // Two devices (or pieces of furniture) can sit exactly on top of each other. Draw order is not
  // enough to reach the lower one, so picking walks a stack of everything under the pointer, top
  // first: a repeat tap cycles down it and Alt/⌥-click advances one step. The stack is in plan
  // draw order (furniture, then ACs, then lights; the last drawn is on top), not in model order.
  const PICK_KINDS = ['furniture', 'light', 'ac'];
  const pickTol = () => pixels(isPhone ? 7 : 2);
  const pickKey = (s) => `${s.kind}:${s.index}`;
  const stackKey = (stack) => stack.map(pickKey).join(',');

  // Local coordinates of a plan point in an item's unrotated frame. The SVG group is turned by
  // `theta` (three.js rotation.y = rot, but the plan's y axis points down), so this undoes it.
  function localOf([px, pz], [ox, oz], theta) {
    const dx = px - ox;
    const dz = pz - oz;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return [dx * c + dz * s, -dx * s + dz * c];
  }

  // Does a plan point fall on the item's drawn shape? Mirrors the symbols in renderPlan(): a
  // rotated box for boxy devices and for furniture, a disc (the halo) for the small ones.
  function pickHit(kind, item, pt, tol) {
    if (!item || !Array.isArray(item.pos)) return false;
    if (kind === 'furniture') {
      const [w, d] = footprint(item);
      const [lx, lz] = localOf(pt, item.pos, -((item.rot || 0) * Math.PI) / 180);
      return Math.abs(lx) <= w / 2 + tol && Math.abs(lz) <= d / 2 + tol;
    }
    if (kind === 'ac') {
      const rot = { north: 0, east: 90, south: 180, west: 270 }[item.wall] || 0;
      const [lx, lz] = localOf(pt, item.pos, (rot * Math.PI) / 180);
      const thermostat = item.type === 'thermostat';
      return Math.abs(lx) <= (thermostat ? 0.22 : 0.5) + tol && lz >= (thermostat ? 0.02 : -0.14) - tol && lz <= (thermostat ? 0.4 : 0.62) + tol;
    }
    const [lx, lz] = localOf(pt, item.pos, -((item.rot || 0) * Math.PI) / 180);
    if (item.type === 'strip') return Math.abs(lx) <= (item.length || 1) / 2 + tol && Math.abs(lz) <= 0.09 + tol;
    if (item.type === 'soundbar') return Math.abs(lx) <= (item.length || 1.2) / 2 + tol && Math.abs(lz) <= 0.11 + tol;
    const box = BOX_TYPES[item.type];
    if (box) {
      const [w, d] = box(item);
      return Math.abs(lx) <= w / 2 + tol && Math.abs(lz) <= d / 2 + tol;
    }
    // Every other lamp / device is a disc (the inner halo circle is the clickable one).
    return Math.hypot(lx, lz) <= 0.34 + tol;
  }

  function pickStackAt(pt, tol = pickTol()) {
    const out = [];
    for (let i = doc.lights.length - 1; i >= 0; i--) {
      const l = doc.lights[i];
      if (here('light', l) && pickHit('light', l, pt, tol)) out.push({ kind: 'light', index: i });
    }
    for (let i = doc.acs.length - 1; i >= 0; i--) {
      const a = doc.acs[i];
      if (here('ac', a) && pickHit('ac', a, pt, tol)) out.push({ kind: 'ac', index: i });
    }
    for (let i = doc.furniture.length - 1; i >= 0; i--) {
      const f = doc.furniture[i];
      if (here('furniture', f) && pickHit('furniture', f, pt, tol)) out.push({ kind: 'furniture', index: i });
    }
    return out;
  }

  // The stack the last picking tap landed on; the hint and the repeat-tap cycle both use it.
  let cycleStack = [];
  function rememberStack(stack) {
    cycleStack = stack.length > 1 ? stack : [];
    renderPickHint();
  }
  // What tapping again would reach from the current selection, if it still overlaps the stack.
  function selectionCycle() {
    if (!cycleStack.length || sel.index == null || !PICK_KINDS.includes(sel.kind)) return [];
    const item = doc[KEYS[sel.kind]]?.[sel.index];
    if (!item || !Array.isArray(item.pos)) return [];
    const keys = new Set(cycleStack.map(pickKey));
    return pickStackAt(item.pos).filter((s) => keys.has(pickKey(s)));
  }
  function renderPickHint() {
    const stack = selectionCycle();
    const here_ = stack.some((s) => s.kind === sel.kind && s.index === sel.index);
    const show = here_ && stack.length > 1;
    pickHint.classList.toggle('show', show);
    if (!show) {
      if (pickHint.textContent) pickHint.textContent = '';
      return;
    }
    const devices = stack.every((s) => s.kind === 'light' || s.kind === 'ac');
    const text = devices
      ? tf('{n} devices overlap — tap again to select the next', { n: stack.length })
      : tf('{n} items overlap — tap again to select the next', { n: stack.length });
    if (pickHint.textContent !== text) pickHint.textContent = text;
    pickHint.title = isPhone ? '' : tf('Or hold {key} and click', { key: K.alt });
  }

  // Resolves what a press on `kind`/`index` should actually grab: the current selection when it is
  // in the stack (so dragging a lower item does not jump to the top one), else the topmost item.
  function resolvePick(kind, index, pt) {
    const stack = pickStackAt(pt);
    if (!PICK_KINDS.includes(kind) || stack.length < 2) { rememberStack(stack); return { kind, index, stack }; }
    rememberStack(stack);
    const at = stack.findIndex((s) => s.kind === sel.kind && s.index === sel.index);
    if (at >= 0 && stack.some((s) => s.kind === kind && s.index === index)) return { kind: sel.kind, index: sel.index, stack };
    return { kind: stack[0].kind, index: stack[0].index, stack };
  }

  // A repeat tap on the same overlapping stack advances one step down. Returns true when it did.
  let lastTap = null;
  let pickTap = null;
  function cycleFromTap(ev) {
    const tap = pickTap;
    pickTap = null;
    if (!tap || ev.type !== 'pointerup') return false;
    const now = Date.now();
    const stack = pickStackAt([tap.x, tap.z]);
    const key = stackKey(stack);
    const at = stack.findIndex((s) => s.kind === sel.kind && s.index === sel.index);
    const before = lastTap;
    lastTap = { key, x: tap.x, z: tap.z, at: now };
    if (stack.length < 2 || at < 0) return false;
    const repeat = before && before.key === key && now - before.at <= 2200
      && Math.hypot(before.x - tap.x, before.z - tap.z) <= pixels(isPhone ? 12 : 7);
    if (!repeat) return false;
    select(stack[(at + 1) % stack.length]);
    haptic('light');
    return true;
  }

  // Puts an AC on the nearest wall of the room under (or nearest to) the pointer.
  function snapAC(ac, [x, z]) {
    const room = roomAt([x, z]) || doc.rooms.find((r) => r.id === ac.room);
    if (!room) return;
    const [rx, rz, rw, rd] = room.rect;
    const options = [
      ['north', Math.abs(z - rz)], ['south', Math.abs(z - (rz + rd))],
      ['west', Math.abs(x - rx)], ['east', Math.abs(x - (rx + rw))],
    ].sort((p, q) => p[1] - q[1]);
    const wall = options[0][0];
    ac.room = room.id;
    ac.wall = wall;
    const cx = fix(clamp(round(x), rx + 0.6, rx + rw - 0.6));
    const cz = fix(clamp(round(z), rz + 0.6, rz + rd - 0.6));
    ac.pos = wall === 'north' ? [cx, rz] : wall === 'south' ? [cx, fix(rz + rd)] : wall === 'west' ? [rx, cz] : [fix(rx + rw), cz];
  }

  // Puts a curtain on the nearest wall of the room under (or nearest to) the pointer, facing into
  // the room, and slides it along that wall. The 3D model does the same in normalize().
  function snapCurtain(item, [x, z]) {
    const room = roomAt([x, z]) || doc.rooms.find((r) => r.id === item.room);
    if (!room) return;
    const [rx, rz, rw, rd] = room.rect;
    const wall = [
      ['north', Math.abs(z - rz)], ['south', Math.abs(z - (rz + rd))],
      ['west', Math.abs(x - rx)], ['east', Math.abs(x - (rx + rw))],
    ].sort((p, q) => p[1] - q[1])[0][0];
    item.room = room.id;
    item.rot = { north: 0, south: 180, west: 90, east: -90 }[wall];
    const along = wall === 'north' || wall === 'south'
      ? clamp(round(x), rx + 0.4, rx + rw - 0.4) : clamp(round(z), rz + 0.4, rz + rd - 0.4);
    item.pos = wall === 'north' ? [fix(along), fix(rz)]
      : wall === 'south' ? [fix(along), fix(rz + rd)]
        : wall === 'west' ? [fix(rx), fix(along)] : [fix(rx + rw), fix(along)];
  }

  // Every room edge on this floor: a wall running along `axis` at `c`, from `a` to `b`.
  function walls() {
    const out = [];
    for (const r of levelRooms()) {
      const [x, z, w, d] = r.rect;
      out.push({ axis: 'x', c: z, a: x, b: x + w }, { axis: 'x', c: z + d, a: x, b: x + w },
        { axis: 'z', c: x, a: z, b: z + d }, { axis: 'z', c: x + w, a: z, b: z + d });
    }
    return out;
  }

  // house3d: a wall-mounted piece (a shower head, a glass shower door) goes on the wall of its room
  // nearest the point and faces into the room. Its back sits on the wall's inner face: 0.10 m for an
  // outside wall, 0.05 m between two rooms (the wall thicknesses in three/house.js).
  function snapFurnitureToWall(item, [px, pz]) {
    const [w, d] = footprint(item);
    let best = null;
    for (const r of levelRooms()) {
      const [x, z, rw, rd] = r.rect;
      // [axis, fixed coordinate, start, end, facing rotation, inward normal]
      const edges = [
        ['x', z, x, x + rw, 0, 0, 1], ['x', z + rd, x, x + rw, 180, 0, -1],
        ['z', x, z, z + rd, 90, 1, 0], ['z', x + rw, z, z + rd, -90, -1, 0],
      ];
      for (const [axis, c, a, b, rot, nx, nz] of edges) {
        if (b - a < w - 1e-6) continue;
        const along = axis === 'x' ? px : pz;
        const across = axis === 'x' ? pz : px;
        const t = clamp(along, a + w / 2, b - w / 2);
        const dist = Math.hypot(along - t, across - c);
        if (!best || dist < best.dist) best = { dist, axis, c, t, rot, nx, nz };
      }
    }
    if (!best) return;
    const x = best.axis === 'x' ? best.t : best.c;
    const z = best.axis === 'x' ? best.c : best.t;
    const shared = levelRooms().some((r) => {
      const [rx, rz, rw, rd] = r.rect;
      const ox = x - best.nx * 0.04;
      const oz = z - best.nz * 0.04;
      return ox > rx && ox < rx + rw && oz > rz && oz < rz + rd;
    });
    const gap = d / 2 + (shared ? 0.05 : 0.1);
    item.pos = best.axis === 'x' ? [fix(best.t), fix(best.c + best.nz * gap)] : [fix(best.c + best.nx * gap), fix(best.t)];
    item.rot = best.rot;
  }

  // Lays a door or a window of length `len` on the wall nearest to the point, centred there.
  function placeOpening(o, [px, pz], len) {
    let best = null;
    for (const wall of walls()) {
      if (wall.b - wall.a < len - 1e-6) continue;
      const along = wall.axis === 'x' ? px : pz;
      const across = wall.axis === 'x' ? pz : px;
      const t = clamp(along, wall.a + len / 2, wall.b - len / 2);
      const dist = Math.hypot(along - t, across - wall.c);
      if (!best || dist < best.dist) best = { wall, t, dist };
    }
    if (!best) return;
    const { wall } = best;
    const t = clamp(round(best.t), wall.a + len / 2, wall.b - len / 2);
    const [a, b] = [fix(t - len / 2), fix(t + len / 2)];
    const c = fix(wall.c);
    if (wall.axis === 'x') { o.from = [a, c]; o.to = [b, c]; } else { o.from = [c, a]; o.to = [c, b]; }
  }

  // The room edges (on this floor, and the one under it) a moving edge can snap to.
  function edgeLines(skip) {
    const xs = [];
    const zs = [];
    const rooms = [...levelRooms(), ...(below() ? levelRooms(below().id) : [])];
    for (const r of rooms) {
      if (r === skip) continue;
      xs.push(r.rect[0], r.rect[0] + r.rect[2]);
      zs.push(r.rect[1], r.rect[1] + r.rect[3]);
    }
    return { xs, zs };
  }

  // The nearest line to any of `values` within reach: how far to move to sit on it, and where it is.
  function snapTo(values, lines) {
    let best = null;
    const reach = pixels(9);
    for (const v of values) for (const c of lines) {
      const d = c - v;
      if (Math.abs(d) <= reach && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, c };
    }
    return best;
  }

  let drag = null;
  let pan = null; // dragging the plan itself around (Mac)
  const wideFingers = new Map(); // house3d: touches on the plan in the wide layout (a tablet)
  plan.addEventListener('pointerdown', (ev) => {
    if (calibrating) { ev.preventDefault(); calibratePoint(ev); return; }
    if (isPhone) return;
    if (ev.pointerType === 'touch') {
      if (ev.isPrimary) wideFingers.clear(); // a gesture the system took over never ended here
      wideFingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (wideFingers.size > 1) {
        plan.setPointerCapture(ev.pointerId);
        // a second finger while the first holds a lamp / piece of furniture: twist it
        if (wideFingers.size === 2 && drag && TWISTS.includes(drag.kind)) {
          const [a, b] = [...wideFingers.values()];
          startTwist(a, b);
        }
        return;
      }
    }
    plan.focus({ preventScroll: true });
    const el = ev.target.closest('[data-kind]');
    let kind = el?.dataset.kind;
    let index = Number(el?.dataset.index);
    try { plan.setPointerCapture(ev.pointerId); } catch { /* a synthetic or already-lifted pointer */ }
    // house3d: Shift / ⌘-click adds or removes one item from the secondary selection.
    if ((ev.shiftKey || ev.metaKey) && kind && !['none', 'resize', 'oend', 'rothandle'].includes(kind)) {
      toggleMulti(kind, index);
      return;
    }
    // house3d: the rotate handle (one finger or the mouse): turns the item around its centre
    if (kind === 'rothandle') {
      const target = el.dataset.target;
      const index = Number(el.dataset.index);
      const item = doc[KEYS[target]][index];
      const [px, pz] = planPoint(ev);
      drag = { kind: 'rotate', target, index, moved: false, rot0: item.rot || 0, a0: Math.atan2(pz - item.pos[1], px - item.pos[0]) };
      return;
    }
    // house3d (B2): a press on stacked items keeps the lower one that is selected (so it can be
    // dragged without moving the top one); Alt/⌥ + click steps to the next one straight away.
    if (PICK_KINDS.includes(kind) && ev.button === 0) {
      const pt = planPoint(ev);
      const resolved = resolvePick(kind, index, pt);
      kind = resolved.kind;
      index = resolved.index;
      if (ev.altKey && resolved.stack.length > 1) {
        const at = resolved.stack.findIndex((s) => s.kind === sel.kind && s.index === sel.index);
        lastTap = { key: stackKey(resolved.stack), x: pt[0], z: pt[1], at: Date.now() };
        select(resolved.stack[(at >= 0 ? at + 1 : 0) % resolved.stack.length]);
        return;
      }
      if (resolved.stack.length > 1) pickTap = { x: pt[0], z: pt[1] };
    }
    // house3d: the right button turns furniture, lamps and devices around their centre.
    if (ev.button === 2 && (kind === 'furniture' || kind === 'light')) {
      if (!isSel(kind, index)) select({ kind, index });
      const item = doc[KEYS[kind]][index];
      const [px, pz] = planPoint(ev);
      // the starting angle is taken once the pointer is clear of the centre (it is ambiguous there)
      const far = Math.hypot(px - item.pos[0], pz - item.pos[1]) >= 0.15;
      drag = { kind: 'rotate', target: kind, index, moved: false, rot0: item.rot || 0,
        a0: far ? Math.atan2(pz - item.pos[1], px - item.pos[0]) : null };
      return;
    }
    // The empty plan, the middle button or the space bar held: the plan moves.
    if (!kind || kind === 'none' || ev.button === 1 || spaceHeld) {
      pan = { x: ev.clientX, y: ev.clientY, v0: box(), moved: false, empty: !kind || kind === 'none' };
      plan.classList.add('panning');
      return;
    }
    startDrag(kind, index, ev, el?.dataset.handle);
  });

  // Picks up an item (or a handle of one) under the pointer.
  function startDrag(kind, index, ev, handle) {
    const start = planPoint(ev);
    if (kind === 'resize') {
      drag = { kind, index, start, handle, rect: [...doc.rooms[index].rect] };
      return;
    }
    if (kind === 'oend') {
      const o = doc.openings[index];
      drag = { kind, index, start, handle, from: [...o.from], to: [...o.to] };
      return;
    }
    // Something in the selection is dragged: everything selected moves together.
    if (multi.length && (isMulti(kind, index) || (sel.kind === kind && sel.index === index))) {
      startMultiDrag(ev);
      return;
    }
    if (!isSel(kind, index)) select({ kind, index });
    const item = doc[KEYS[kind]][index];
    drag = { kind, index, start, moved: false };
    if (kind === 'room') {
      const [x, z, w, d] = item.rect;
      const inside = ([px, pz]) => px >= x - 1e-6 && px <= x + w + 1e-6 && pz >= z - 1e-6 && pz <= z + d + 1e-6;
      drag.rect = [...item.rect];
      // Everything standing in the room travels with it.
      drag.riders = [
        ...doc.lights.filter((l) => l.room === item.id).map((o) => ({ o, pos: [...o.pos] })),
        ...doc.acs.filter((a) => a.room === item.id).map((o) => ({ o, pos: [...o.pos] })),
        ...doc.furniture.filter((f) => Array.isArray(f.pos) && here('furniture', f) && inside(f.pos)).map((o) => ({ o, pos: [...o.pos] })),
      ];
      drag.openings = doc.openings.filter((o) => here('opening', o) && inside(o.from) && inside(o.to)).map((o) => ({ o, from: [...o.from], to: [...o.to] }));
      drag.lines = edgeLines(item);
    } else if (kind === 'opening') {
      drag.from = [...item.from];
      drag.to = [...item.to];
    } else {
      drag.pos = [...item.pos];
    }
  }

  plan.addEventListener('pointermove', (ev) => {
    if (isPhone) return;
    if (wideFingers.has(ev.pointerId)) wideFingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (drag?.kind === 'twist') {
      if (wideFingers.size === 2) { const [a, b] = [...wideFingers.values()]; moveTwist(a, b); }
      return;
    }
    if (wideFingers.size > 1) return; // other two-finger touches do nothing here
    if (pan) {
      const dx = ev.clientX - pan.x;
      const dy = ev.clientY - pan.y;
      if (!pan.moved && Math.hypot(dx, dy) < 4) return;
      pan.moved = true;
      const rect = plan.getBoundingClientRect();
      view = { ...pan.v0, x: pan.v0.x - dx * pan.v0.w / rect.width, y: pan.v0.y - dy * pan.v0.h / rect.height };
      applyView();
      return;
    }
    moveDrag(ev);
  });

  // house3d: two fingers twist an item (touch's right-drag): the first finger on it, the second
  // anywhere; the line between them turns it. Snaps to 15° when within 4° of a step, else 1°.
  const TWISTS = ['furniture', 'light'];
  function startTwist(a, b) {
    const { kind: target, index } = drag;
    const item = doc[KEYS[target]][index];
    if (drag.moved && drag.pos) { item.pos = [...drag.pos]; touch(); } // the first finger's nudge does not count
    drag = { kind: 'twist', target, index, moved: false, rot0: item.rot || 0, a0: Math.atan2(b.y - a.y, b.x - a.x) };
    haptic('light');
  }
  function moveTwist(a, b) {
    const item = doc[KEYS[drag.target]][drag.index];
    // screen y and plan z both grow downwards, so this turns the same way as a right-drag
    let rot = drag.rot0 - ((Math.atan2(b.y - a.y, b.x - a.x) - drag.a0) * 180) / Math.PI;
    const step = Math.round(rot / 15) * 15;
    if (Math.abs(rot - step) <= 4) rot = step;
    rot = ((Math.round(rot) % 360) + 540) % 360 - 180;
    if (rot === (item.rot || 0)) return;
    if (!drag.moved) { drag.moved = true; snapshot(); }
    item.rot = rot;
    if (rot % 15 === 0) haptic('tick');
    touch();
  }

  // Everything that moves with one drag: the picked items, plus a picked room's riders. An item
  // picked on its own is moved once, even if it also rides with a picked room.
  function startMultiDrag(ev) {
    const start = planPoint(ev);
    const parts = [];
    const seen = new Set();
    const add = (kind, o, rider = false) => {
      if (!o || seen.has(o)) return;
      seen.add(o);
      if (kind === 'room') parts.push({ kind, o, rect: [...o.rect] });
      else if (kind === 'opening') parts.push({ kind, o, from: [...o.from], to: [...o.to] });
      else if (Array.isArray(o.pos)) parts.push({ kind, o, pos: [...o.pos], rider });
    };
    for (const m of pickedList()) {
      const o = doc[KEYS[m.kind]]?.[m.index];
      if (!o) continue;
      add(m.kind, o);
      if (m.kind !== 'room') continue;
      const rids = new Set([o.id, ...doc.rooms.filter((r) => r.partOf === o.id).map((r) => r.id)]);
      const rects = doc.rooms.filter((r) => rids.has(r.id)).map((r) => r.rect);
      const inside = (p) => rects.some((rect) => insideRect(p, rect));
      for (const l of doc.lights) if (rids.has(l.room)) add('light', l, true);
      for (const a of doc.acs) if (rids.has(a.room)) add('ac', a, true);
      for (const f of doc.furniture) if (here('furniture', f) && Array.isArray(f.pos) && inside(f.pos)) add('furniture', f, true);
      for (const op of doc.openings) if (here('opening', op) && Array.isArray(op.to) && inside(op.from) && inside(op.to)) add('opening', op, true);
    }
    drag = { kind: 'multi', start, moved: false, parts };
  }

  function moveDrag(ev) {
    if (!drag || drag.kind === 'twist') return;
    const [px, pz] = planPoint(ev);
    if (drag.kind === 'rotate') {
      const item = doc[KEYS[drag.target]][drag.index];
      if (drag.a0 === null) {
        if (Math.hypot(px - item.pos[0], pz - item.pos[1]) < 0.15) return;
        drag.a0 = Math.atan2(pz - item.pos[1], px - item.pos[0]);
        return;
      }
      // On the plan z grows downwards, so turning the pointer clockwise lowers "rot".
      const delta = ((Math.atan2(pz - item.pos[1], px - item.pos[0]) - drag.a0) * 180) / Math.PI;
      let rot = drag.rot0 - delta;
      if (!ev.altKey) rot = Math.round(rot / 15) * 15; // 15° steps; ⌥ / Alt held: free
      rot = ((Math.round(rot) % 360) + 540) % 360 - 180;
      if (rot === (item.rot || 0)) return;
      if (!drag.moved) { drag.moved = true; snapshot(); }
      item.rot = rot;
      touch();
      return;
    }
    const dx = round(px - drag.start[0]);
    const dz = round(pz - drag.start[1]);
    if (!drag.moved && !dx && !dz) return;
    if (!drag.moved) { drag.moved = true; snapshot(); haptic('tick'); }
    const free = ev.altKey; // ⌥ held: no snapping to other rooms
    drag.guides = [];
    if (drag.kind === 'multi') {
      for (const p of drag.parts) {
        if (p.kind === 'room') p.o.rect = [fix(p.rect[0] + dx), fix(p.rect[1] + dz), p.rect[2], p.rect[3]];
        else if (p.kind === 'opening') {
          p.o.from = [fix(p.from[0] + dx), fix(p.from[1] + dz)];
          p.o.to = [fix(p.to[0] + dx), fix(p.to[1] + dz)];
        } else {
          p.o.pos = [fix(p.pos[0] + dx), fix(p.pos[1] + dz)];
          // a lamp moved on its own follows the room under it, like a single drag
          if (p.kind === 'light' && !p.rider) {
            const room = roomAt(p.o.pos);
            if (room) p.o.room = room.id;
          }
        }
      }
      touch();
      return;
    }

    if (drag.kind === 'resize') {
      const item = doc.rooms[drag.index];
      const [x, z, w, d] = drag.rect;
      const lines = edgeLines(item);
      let [x0, z0, x1, z1] = [x, z, x + w, z + d];
      const hd = drag.handle;
      const edge = (v, list, axis) => {
        const s = !free && snapTo([v], list);
        if (s) { drag.guides.push({ axis, c: s.c }); return s.c; }
        return round(v);
      };
      if (hd.includes('w')) x0 = Math.min(edge(x + px - drag.start[0], lines.xs, 'x'), x1 - MIN_ROOM);
      if (hd.includes('e')) x1 = Math.max(edge(x + w + px - drag.start[0], lines.xs, 'x'), x0 + MIN_ROOM);
      if (hd.includes('n')) z0 = Math.min(edge(z + pz - drag.start[1], lines.zs, 'z'), z1 - MIN_ROOM);
      if (hd.includes('s')) z1 = Math.max(edge(z + d + pz - drag.start[1], lines.zs, 'z'), z0 + MIN_ROOM);
      item.rect = [fix(x0), fix(z0), fix(x1 - x0), fix(z1 - z0)];
    } else if (drag.kind === 'oend') {
      const o = doc.openings[drag.index];
      const alongX = drag.from[1] === drag.to[1];
      const k = alongX ? 0 : 1;
      const other = drag.handle === 'from' ? drag.to : drag.from;
      const moved = round(drag[drag.handle][k] + (k ? pz - drag.start[1] : px - drag.start[0]));
      const sign = Math.sign(drag[drag.handle][k] - other[k]) || 1;
      const end = [...drag[drag.handle]];
      end[k] = fix(sign > 0 ? Math.max(moved, other[k] + 0.4) : Math.min(moved, other[k] - 0.4));
      o[drag.handle] = end;
    } else if (drag.kind === 'room') {
      const item = doc.rooms[drag.index];
      let mx = round(px - drag.start[0]);
      let mz = round(pz - drag.start[1]);
      const [x, z, w, d] = drag.rect;
      if (!free) {
        const sx = snapTo([x + mx, x + w + mx], drag.lines.xs);
        const sz = snapTo([z + mz, z + d + mz], drag.lines.zs);
        if (sx) { mx = fix(mx + sx.d); drag.guides.push({ axis: 'x', c: sx.c }); }
        if (sz) { mz = fix(mz + sz.d); drag.guides.push({ axis: 'z', c: sz.c }); }
      }
      item.rect[0] = fix(x + mx);
      item.rect[1] = fix(z + mz);
      for (const r of drag.riders) r.o.pos = [fix(r.pos[0] + mx), fix(r.pos[1] + mz)];
      for (const r of drag.openings) {
        r.o.from = [fix(r.from[0] + mx), fix(r.from[1] + mz)];
        r.o.to = [fix(r.to[0] + mx), fix(r.to[1] + mz)];
      }
    } else if (drag.kind === 'opening') {
      const item = doc.openings[drag.index];
      const len = Math.hypot(drag.to[0] - drag.from[0], drag.to[1] - drag.from[1]);
      const mid = [(drag.from[0] + drag.to[0]) / 2 + px - drag.start[0], (drag.from[1] + drag.to[1]) / 2 + pz - drag.start[1]];
      if (free) {
        item.from = [fix(drag.from[0] + dx), fix(drag.from[1] + dz)];
        item.to = [fix(drag.to[0] + dx), fix(drag.to[1] + dz)];
      } else placeOpening(item, mid, len); // doors and windows slide along the walls, and jump to the nearest one
    } else if (drag.kind === 'ac') {
      snapAC(doc.acs[drag.index], [px, pz]);
    } else {
      const item = doc[KEYS[drag.kind]][drag.index];
      if (drag.kind === 'furniture' && !free && (WALL_FURNITURE.includes(item.type) || item.type === 'cabinet')) {
        snapFurnitureToWall(item, [px, pz]); // it slides along the nearest wall and faces the room
        if (item.type === 'cabinet') joinCabinetRun(item); // and butts up against the run beside it
      } else if (drag.kind === 'light' && item.type === 'curtain') {
        snapCurtain(item, [fix(drag.pos[0] + dx), fix(drag.pos[1] + dz)]);
      } else {
        item.pos = [fix(drag.pos[0] + dx), fix(drag.pos[1] + dz)];
      }
      if (drag.kind === 'light') {
        const room = roomAt(item.pos);
        if (room) item.room = room.id;
      }
    }
    touch();
  }

  const endDrag = () => {
    const guides = drag?.guides?.length;
    drag = null;
    lastSnapshotKey = null;
    if (liveDirty) { liveDirty = false; touch(); } // everything else catches up with the drag now
    else if (guides) renderPlan();
  };
  const endPointer = (ev) => {
    if (isPhone) return;
    wideFingers.delete(ev.pointerId);
    const moved = pan ? pan.moved : drag?.moved;
    if (pan) {
      if (!pan.moved && pan.empty && ev.type === 'pointerup') select({ kind: 'home' });
      pan = null;
      plan.classList.remove('panning');
    }
    // house3d (B2): a repeat tap (no drag) on the same stack reaches the item below.
    if (moved) { pickTap = null; lastTap = null; }
    else cycleFromTap(ev);
    endDrag();
  };
  plan.addEventListener('pointerup', endPointer);
  plan.addEventListener('pointercancel', endPointer);
  plan.addEventListener('contextmenu', (ev) => ev.preventDefault()); // the right button turns things

  // Two fingers on a trackpad scroll the plan; a pinch (or ⌘ / Ctrl and the wheel) zooms.
  plan.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    if (ev.ctrlKey || ev.metaKey) {
      zoomAt(Math.exp(-ev.deltaY * (ev.deltaMode === 1 ? 0.05 : 0.0075)), ev.clientX, ev.clientY);
      return;
    }
    const rect = plan.getBoundingClientRect();
    const v = box();
    const k = ev.deltaMode === 1 ? 16 : 1;
    view = { ...v, x: v.x + ev.deltaX * k * v.w / rect.width, y: v.y + ev.deltaY * k * v.h / rect.height };
    applyView();
  }, { passive: false });
  let spaceHeld = false;
  onWindow('keyup', (ev) => { if (ev.code === 'Space') { spaceHeld = false; plan.classList.remove('can-pan'); } });

  /* ---------- inspector ---------- */

  // A labelled input bound to a getter/setter; edits redraw everything except the form itself.
  function bind(label, input, { get, set, parse = (v) => v, event = 'input' }) {
    const v = get();
    if (input.type === 'checkbox') input.checked = Boolean(v);
    else input.value = v ?? '';
    input.addEventListener(event, () => {
      const raw = input.type === 'checkbox' ? input.checked : input.value;
      const next = parse(raw);
      if (next === undefined) return;
      snapshot(label + sel.kind + sel.index);
      set(next);
      // Pickers and checkboxes can change which fields exist; typing must keep its focus.
      touch({ inspector: event === 'change' });
    });
    return h('label.field', h('span', label), input);
  }

  const number = (step = 0.05) => h('input', { type: 'number', step, inputmode: 'decimal' });
  const numberRange = (min, max, step = 0.01) => h('input', { type: 'number', min, max, step, inputmode: 'decimal' });
  const parseNum = (v) => (v === '' || Number.isNaN(Number(v)) ? undefined : Number(v));
  const text = () => h('input', { type: 'text', spellcheck: 'false' });
  const choice = (options) => h('select', options.map((o) => (Array.isArray(o) ? h('option', { value: o[0] }, o[1]) : h('option', { value: o }, o))));

  // house3d: a room's raised floor. It edits live while the value is valid, and clamps (with a
  // warning) only when the field is committed, so typing "1.25" does not fight the cap on "1".
  function raisedFloorField(item) {
    const H = levelWallHeight(item.level ?? firstLevel());
    const cap = Math.max(0, H - 0.05);
    const input = h('input', { type: 'number', min: 0, max: fix(cap), step: 0.05, inputmode: 'decimal' });
    input.value = item.floorRaise ?? '';
    const save = (value) => {
      snapshot(`floorRaise${sel.index}`);
      if (value > 0) item.floorRaise = fix(value);
      else delete item.floorRaise;
    };
    input.addEventListener('input', () => {
      if (input.validity?.badInput) return; // "-" or "e" on the way to a number: wait for commit
      const raw = input.value.trim();
      if (raw === '') {
        if (item.floorRaise != null) { save(0); touch({ inspector: false }); }
        return;
      }
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value >= H) return;
      save(value);
      touch({ inspector: false });
    });
    input.addEventListener('change', () => {
      if (input.validity?.badInput) {
        input.value = item.floorRaise ?? '';
        toast('Enter a number of metres', true);
        return;
      }
      const raw = input.value.trim();
      if (raw === '') return;
      const value = Number(raw);
      if (Number.isFinite(value) && value >= 0 && value < H) return;
      const used = clampFloorRaise(value, H);
      save(used);
      input.value = used > 0 ? fix(used) : '';
      toast(tf('Raised floor must be between 0 and {h} m; using {v} m', { h: fix(cap), v: fix(used) }), true);
      touch();
    });
    return h('label.field', h('span', 'Raised floor, m'), input);
  }

  const prop = (obj, key, fallback) => ({ get: () => obj[key] ?? fallback, set: (v) => { obj[key] = v; } });
  const at = (obj, key, i) => ({ get: () => obj[key][i], set: (v) => { obj[key][i] = v; } });
  const optional = (obj, key) => ({
    get: () => obj[key] ?? '',
    set: (v) => { if (v === '' || v == null) delete obj[key]; else obj[key] = v; },
  });
  const optNum = (v) => (v === '' ? '' : Number.isNaN(Number(v)) ? undefined : Number(v));

  const row = (...fields) => h('div.fields', fields);
  const section = (title, ...nodes) => h('section.block', h('h3', title), nodes);
  // A button that asks once more before it does something big.
  function confirmButton(label, run) {
    const b = h('button.btn.wide.danger', {
      onclick: () => {
        if (b.dataset.armed) { run(); return; }
        b.dataset.armed = '1';
        b.textContent = tr('Tap again to remove');
        haptic('medium');
        once(() => { delete b.dataset.armed; b.textContent = label; }, 3000);
      },
    }, label);
    return b;
  }

  // Linking to a real device: links.deviceSection / links.sensorSection (connections.js).
  const linkHooks = { snapshot: () => snapshot(), changed: (note) => { touch(); if (note) toast(note); } };

  // house3d: a washer / dryer can stand on the other one in the same room ("stackedOn"). Only its
  // height comes from the base unit; X/Z stay where the plan puts them, so moving the lower unit
  // does not move the upper one — line them up by moving both.
  function stackSection(item) {
    const others = doc.lights.filter((l) => l !== item && LAUNDRY_TYPES.includes(l.type) && l.room === item.room);
    const chain = (l) => {
      const out = new Set();
      let cur = l;
      while (cur?.stackedOn && !out.has(cur.id)) {
        out.add(cur.id);
        cur = doc.lights.find((x) => x.id === cur.stackedOn);
      }
      return out;
    };
    // A base must be free (one unit on top) and must not itself stand on this unit (a loop).
    const options = others
      .filter((l) => !doc.lights.some((u) => u !== item && u.stackedOn === l.id) && !chain(l).has(item.id))
      .map((l) => [l.id, tf('{name} · {type}', { name: l.name || l.id, type: typeLabel(l.type) })]);
    return section('Stacked laundry',
      bind('Put it on top of', choice([['', '— on the floor —'], ...options]), {
        get: () => item.stackedOn || '',
        set: (v) => {
          if (!v) { delete item.stackedOn; return; }
          item.stackedOn = v;
          delete item.y;
          // Line it up on the lower unit once; from here on X/Z are independent, as documented.
          const base = doc.lights.find((l) => l.id === v);
          if (base && Array.isArray(base.pos)) item.pos = [...base.pos];
        },
        event: 'change',
      }),
      h('p.note', tf('The upper unit stands on the lower one, {up} m up, with a 2 cm stacking kit in the gap. Choosing it lines the upper unit up on top; after that X and Z stay independent, so move both to keep them lined up.', {
        up: LAUNDRY_HEIGHT.toFixed(2),
      })));
  }

  // house3d: "ask before turning off" for any linked device; a TV / soundbar asks both ways by default.
  // house3d: a robot vacuum's optional dock: absolute plan coordinates. Empty means "under the
  // robot", which is what older plans get too.
  function vacuumSection(item) {
    const dockField = (i, label) => bind(label, number(0.1), {
      get: () => (Array.isArray(item.dock) ? item.dock[i] : ''),
      set: (v) => {
        const d = Array.isArray(item.dock) ? [...item.dock] : [item.pos[0], item.pos[1]];
        d[i] = v === '' || v == null ? item.pos[i] : v;
        if (Math.abs(d[0] - item.pos[0]) < 1e-6 && Math.abs(d[1] - item.pos[1]) < 1e-6) delete item.dock;
        else item.dock = d;
      },
      parse: optNum,
    });
    return section('Robot vacuum',
      h('p.note', 'The dock is optional: leave both fields empty and it sits under the robot. It is where the robot parks when docked, in plan metres.'),
      row(dockField(0, 'Dock X'), dockField(1, 'Dock Z')));
  }

  // house3d: motorised curtains. The mode decides how many panels there are and which way they
  // gather; the rod length and the drop below it are in metres.
  function curtainSection(item) {
    return section('Motorised curtain',
      bind('How it opens', choice([
        ['center', 'Two panels, opening from the middle'],
        ['left', 'One panel, opening from left to right'],
        ['right', 'One panel, opening from right to left'],
      ]), {
        get: () => item.mode || 'center',
        set: (v) => { item.mode = v; },
        event: 'change',
      }),
      row(
        bind('Rod length, m', number(0.1), { ...prop(item, 'length', 1.6), parse: parseNum }),
        bind('Fabric drop, m', number(0.1), { ...prop(item, 'height', 1.7), parse: parseNum })),
      h('p.note', 'It hangs on the nearest wall of its room and faces into it, like a wall plate. X/Z set where along the wall it sits; Height sets the rod, the drop hangs below it.'));
  }

  // house3d: a presence sensor's entities. Point it (Rotation / right-drag) the way it looks:
  // the figure stands at the measured distance in that direction.
  function presenceSection(item) {
    const hass = getHass();
    const ids = Object.keys(hass?.states || {}).sort();
    const list = (id, pred) => h('datalist', { id }, ids.filter(pred).map((e) => h('option', { value: e })));
    const field = (label, key, dl, placeholder) => bind(label, h('input', { type: 'text', spellcheck: 'false', list: dl, placeholder }), {
      get: () => item[key] || '', set: (v) => { if (v.trim()) item[key] = v.trim(); else delete item[key]; }, event: 'change',
    });
    return section('Presence sensor',
      list('dl-bin', (e) => e.startsWith('binary_sensor.')), list('dl-dist', (e) => e.startsWith('sensor.') && /distance/.test(e)),
      field('Someone there (occupancy)', 'presence', 'dl-bin', 'binary_sensor.…_presence'),
      field('Moving (optional)', 'moving', 'dl-bin', 'binary_sensor.…_moving_target'),
      field('Distance (optional)', 'distance', 'dl-dist', 'sensor.…_detection_distance'),
      field('In bed (optional)', 'inBed', 'dl-bin', 'binary_sensor.…_in_bed'),
      h('p.note', 'A glowing figure shows who the sensor sees: at the measured distance in the direction it faces (turn it with Rotation or a right-drag), swaying while moving, and lying on the nearest bed when "in bed" is on.'));
  }

  // house3d: a switch (input_boolean) that makes this lamp's colour follow something (e.g. the TV picture)
  function followSection(item) {
    if (!(item.capabilities || []).includes('color')) return null;
    const hass = getHass();
    return section('Colour follows',
      h('datalist', { id: 'dl-ib' }, Object.keys(hass?.states || {}).filter((e) => e.startsWith('input_boolean.')).sort().map((e) => h('option', { value: e }))),
      bind('Switch (input_boolean)', h('input', { type: 'text', spellcheck: 'false', list: 'dl-ib', placeholder: 'input_boolean.tv_backlight_follows_screen' }), {
        get: () => item.follow || '', set: (v) => { if (v.trim()) item.follow = v.trim(); else delete item.follow; }, event: 'change',
      }),
      h('p.note', 'Shows this switch in the lamp’s sheet. A Home Assistant automation does the following (e.g. the TV backlight taking the top colour of the TV picture).'));
  }

  // house3d: a TV's remote: the remote entity its keys go to, and a script for volume steps.
  function remoteSection(item) {
    if (!(['tv'].includes(item.type) || String(item.link?.id || '').startsWith('media_player.'))) return null;
    const hass = getHass();
    const list = (prefix) => h('datalist', { id: `dl-${prefix}` },
      Object.keys(hass?.states || {}).filter((e) => e.startsWith(`${prefix}.`)).sort().map((e) => h('option', { value: e })));
    const field = (label, key, prefix, placeholder) => {
      const input = h('input', { type: 'text', spellcheck: 'false', list: `dl-${prefix}`, placeholder });
      return bind(label, input, { get: () => item[key] || '', set: (v) => { if (v.trim()) item[key] = v.trim(); else delete item[key]; }, event: 'change' });
    };
    return section('TV remote',
      list('remote'), list('script'),
      field('Remote entity (keys: arrows, OK, Back, Home)', 'remote', 'remote', 'remote.living_room_tv'),
      field('Volume script (called with steps: ±1)', 'volumeScript', 'script', 'script.soundbar_volume_step'),
      h('p.note', 'Shows a remote in its sheet. Keys go through remote.send_command (Android TV Remote names: DPAD_UP, DPAD_CENTER, BACK, HOME…). Without a volume script, its own media-player volume is used.'));
  }

  function confirmSection(item) {
    if (!isLinked(item)) return null;
    const media = ['tv', 'soundbar'].includes(item.type) || String(item.link?.id || '').startsWith('media_player.');
    const checkbox = () => h('input', { type: 'checkbox' });
    return section('Safety',
      media ? bind('Ask before turning on or off', checkbox(), {
        get: () => item.confirm !== false, set: (on) => { if (on) delete item.confirm; else item.confirm = false; }, event: 'change',
      }) : bind('Ask before turning off', checkbox(), {
        get: () => item.confirmOff === true, set: (on) => { if (on) item.confirmOff = true; else delete item.confirmOff; }, event: 'change',
      }),
      bind('Critical: never switched by All on / All off, scenes or groups', checkbox(), {
        get: () => item.critical === true, set: (on) => { if (on) item.critical = true; else delete item.critical; }, event: 'change',
      }),
      h('p.note', 'Asking: tapping it (tile, 3D or its sheet) shows a confirmation first; bulk actions never ask. Critical (a fridge, a server): bulk actions leave it alone, so it only ever changes when you switch it on purpose.'));
  }

  /* ---------- house3d CABINET (docs/CABINET.zh-CN.md) ---------- */
  // One self-contained inspector block for the parametric cabinet: family, sizes, plinth, worktop,
  // door/carcass colours, handle and the front module strip. It edits only the documented plan item
  // and relies on the existing touch()/snapshot() path, so the live 3D preview and undo work with no
  // second renderer. The rest of the furniture inspector is untouched apart from the one call above.
  const CAB_PREF_KEY = 'house3d.cabinetFamily';
  const CAB_FAMILY_KEYS = Object.keys(CABINET_FAMILIES);
  const cabStrip = { display: 'flex', gap: '8px', overflowX: 'auto', padding: '2px 0 8px', scrollbarWidth: 'thin' };
  const cabCard = { flex: '0 0 auto', width: '140px', padding: '7px', border: '1px solid rgba(255, 255, 255, 0.12)', borderRadius: '12px', background: 'rgba(255, 255, 255, 0.045)' };
  const cabRow = { display: 'flex', alignItems: 'center', gap: '5px' };
  const cabSelect = { flex: '1', minWidth: '0', height: '32px', padding: '0 4px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.14)', fontSize: '12.5px' };
  const cabNum = { flex: '1', minWidth: '0', height: '32px', padding: '0 6px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.14)', fontSize: '12.5px' };
  const cabUnit = { flex: 'none', fontSize: '10.5px', color: 'var(--faint)' };
  const cabSwatch = { width: '100%', height: '32px', padding: '2px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.14)', background: 'transparent' };

  function cabinetPreferredFamily() {
    try {
      const saved = localStorage.getItem(CAB_PREF_KEY);
      return CABINET_FAMILIES[saved] ? saved : 'wardrobe';
    } catch { return 'wardrobe'; }
  }

  // "Add a cabinet" uses the last family the user worked with (a UI preference, never stored in the
  // plan); the item itself carries explicit defaults so the panel and the plan agree from frame one.
  function newCabinetItem() {
    return { type: 'cabinet', ...cabinetDefaultItem(cabinetPreferredFamily()) };
  }

  // The stored module strip as a plain, writable list (widths only where the plan has them).
  function cabinetRawModules(item) {
    return cabinetModules(item).map((m) => {
      const out = { kind: m.kind };
      if (m.w != null) out.w = Math.round(m.w * 1000) / 1000;
      if (m.kind === 'drawer') out.n = m.n;
      if (m.kind === 'open') out.shelves = m.shelves;
      return out;
    });
  }

  function setCabinetModules(item, list) {
    item.modules = list.length ? list.slice(0, 12) : [{ kind: 'door' }];
  }

  // Depth grows towards the room, not into the wall: keep the back where it was, so a fitted
  // cabinet does not float when its depth (or its family's default depth) changes.
  function cabinetKeepBack(item, beforeDepth) {
    if (!Array.isArray(item.pos)) return;
    const delta = cabinetLayout(item).depth - beforeDepth;
    if (Math.abs(delta) < 1e-9) return;
    const r = ((item.rot || 0) * Math.PI) / 180;
    item.pos[0] = fix(item.pos[0] + Math.sin(r) * delta / 2);
    item.pos[1] = fix(item.pos[1] + Math.cos(r) * delta / 2);
  }

  // Butts a dragged cabinet up against the run beside it on the same wall (the report's "整排对齐":
  // independent items, joined by snapping, not a group object). Only a side gap under 8 cm snaps.
  function joinCabinetRun(item) {
    if (!Array.isArray(item.pos)) return;
    const v = ((item.rot || 0) % 360 + 360) % 360;
    if (![0, 90, 180, 270].includes(v)) return;
    const along = v === 0 || v === 180 ? 0 : 1;
    const across = 1 - along;
    const [w, depth] = footprint(item);
    let best = Infinity;
    let shift = 0;
    for (const other of doc.furniture) {
      if (other === item || other.type !== 'cabinet' || !Array.isArray(other.pos)) continue;
      if ((other.level ?? level) !== (item.level ?? level)) continue;
      if ((((other.rot || 0) % 360 + 360) % 360) !== v) continue;
      const [ow, od] = footprint(other);
      if (Math.abs(od - depth) > 0.02) continue;         // a shallower / deeper piece is another run
      if (Math.abs(other.pos[across] - item.pos[across]) > 0.02) continue;
      // This item left of the other one, or right of it; -1e-6 tolerates touching cabinets.
      const after = other.pos[along] - ow / 2 - (item.pos[along] + w / 2);
      const before = item.pos[along] - w / 2 - (other.pos[along] + ow / 2);
      if (after >= -1e-6 && after < 0.08 && after < best) { best = after; shift = after; }
      if (before >= -1e-6 && before < 0.08 && before < best) { best = before; shift = -before; }
    }
    if (best < Infinity) item.pos[along] = fix(item.pos[along] + shift);
  }

  // The family chips, sizes, module strip, colours and handle. Returns the three sections so
  // renderInspector's nodes.flat(2) draws them in place.
  function cabinetSection(item) {
    const fam = cabinetFamily(item);
    const L = cabinetLayout(item);

    const chips = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', paddingBottom: '4px' } },
      CAB_FAMILY_KEYS.map((key) => {
        const active = key === fam;
        return h('button.btn', {
          type: 'button',
          'aria-pressed': String(active),
          style: {
            flex: '0 0 auto', height: '34px', padding: '0 12px',
            ...(active ? { background: 'rgba(70, 130, 255, 0.28)', borderColor: 'rgba(120, 175, 255, 0.55)', color: '#fff' } : {}),
          },
          onclick: () => {
            if (key === cabinetFamily(item)) return;
            snapshot(`cabinetFamily${sel.index}`);
            // The family switches the sizes, plinth, worktop and front to its defaults; colours and
            // the handle stay, so a finished look can be carried to another family.
            const beforeDepth = cabinetLayout(item).depth;
            if (key !== 'wall') delete item.y;
            Object.assign(item, cabinetDefaultItem(key));
            delete item.top;
            cabinetKeepBack(item, beforeDepth);
            try { localStorage.setItem(CAB_PREF_KEY, key); } catch { /* private mode */ }
            touch();
          },
        }, tr(CABINET_FAMILIES[key].label));
      }));

    const sizeField = (key, label) => {
      const spec = CABINET_LIMITS[key];
      const input = number(spec.step);
      input.min = spec.min;
      input.max = spec.max;
      input.placeholder = String(CABINET_FAMILIES[fam][key]);
      return bind(label, input, {
        get: () => item[key] ?? '',
        set: (v) => {
          const before = key === 'depth' ? cabinetLayout(item).depth : 0;
          if (v === '' || v == null) delete item[key];
          else item[key] = v;
          if (key === 'depth') cabinetKeepBack(item, before);
        },
        parse: optNum,
      });
    };

    const cardFor = (m, i) => {
      const kindSelect = h('select', { style: cabSelect, 'aria-label': tf('Module {n} kind', { n: i + 1 }) },
        [['door', 'Door'], ['drawer', 'Drawer'], ['open', 'Open niche']].map(([value, label]) => h('option', { value }, tr(label))));
      kindSelect.value = m.kind;
      kindSelect.addEventListener('change', () => {
        const list = cabinetRawModules(item);
        const target = list[i];
        if (!target) return;
        target.kind = CABINET_KINDS.includes(kindSelect.value) ? kindSelect.value : 'door';
        if (target.kind === 'drawer') target.n = target.n || 3;
        else delete target.n;
        if (target.kind === 'open') target.shelves = target.shelves ?? 2;
        else delete target.shelves;
        snapshot(`cabinetModuleKind${sel.index}`);
        setCabinetModules(item, list);
        touch();
      });

      const remove = h('button.btn', {
        type: 'button',
        title: 'Remove module',
        'aria-label': tf('Remove module {n}', { n: i + 1 }),
        disabled: L.modules.length <= 1,
        style: { height: '32px', width: '32px', flex: 'none', padding: '0', display: 'grid', placeItems: 'center' },
        onclick: () => {
          const list = cabinetRawModules(item);
          if (list.length <= 1) return;
          list.splice(i, 1);
          snapshot(`cabinetModuleRemove${sel.index}`);
          setCabinetModules(item, list);
          touch();
        },
      }, icon('close', 13, 2.4));

      const widthInput = h('input', {
        type: 'number', min: '0.05', step: '0.05', inputmode: 'decimal',
        title: tf('Module width'), style: cabNum,
      });
      widthInput.value = String(Math.round(m.w * 1000) / 1000);
      widthInput.addEventListener('input', () => {
        if (widthInput.validity?.badInput) return;
        const only = Number(widthInput.value);
        if (!Number.isFinite(only) || only <= 0) return;
        const list = cabinetRawModules(item);
        // Assigning one width must not silently keep the others implicit: materialise the current
        // layout's widths, then set this one, so the strip becomes weighted as documented.
        const now = cabinetLayout(item);
        now.modules.forEach((mm, k) => { if (list[k]) list[k].w = Math.round(mm.w * 1000) / 1000; });
        list[i].w = Math.min(10, only);
        snapshot(`cabinetModuleWidth${sel.index}`);
        setCabinetModules(item, list);
        touch({ inspector: false });
      });
      widthInput.addEventListener('change', () => touch());

      const countLabel = m.kind === 'drawer' ? 'Drawers' : 'Shelves';
      const countInput = m.kind === 'door' ? null : h('input', {
        type: 'number', min: m.kind === 'drawer' ? '1' : '0', max: '4', step: '1', inputmode: 'numeric',
        title: tr(countLabel), style: cabNum,
      });
      if (countInput) {
        countInput.value = String(m.kind === 'drawer' ? m.n : m.shelves);
        countInput.addEventListener('input', () => {
          const v = Number(countInput.value);
          const lo = m.kind === 'drawer' ? 1 : 0;
          if (!Number.isInteger(v) || v < lo || v > 4) return;
          const list = cabinetRawModules(item);
          if (!list[i]) return;
          if (m.kind === 'drawer') list[i].n = v;
          else list[i].shelves = v;
          snapshot(`cabinetModuleCount${sel.index}`);
          setCabinetModules(item, list);
          touch({ inspector: false });
        });
        countInput.addEventListener('change', () => touch());
      }

      return h('div', { style: cabCard },
        h('div', { style: cabRow }, kindSelect, remove),
        h('div', { style: { ...cabRow, marginTop: '6px' } }, widthInput, h('span', { style: cabUnit }, 'm')),
        countInput ? h('div', { style: { ...cabRow, marginTop: '5px' } },
          h('span', { style: cabUnit }, tr(countLabel)), countInput) : null);
    };

    const addModule = (kind, label) => h('button.btn', {
      type: 'button',
      disabled: L.modules.length >= 12,
      style: { flex: '0 0 auto', height: '34px', padding: '0 10px' },
      onclick: () => {
        const list = cabinetRawModules(item);
        if (list.length >= 12) return;
        const now = cabinetLayout(item);
        const extra = kind === 'drawer' ? { n: 3 } : kind === 'open' ? { shelves: 2 } : {};
        if (now.weighted && now.modules.length) {
          // A weighted strip needs a weight for the new slice too: the current average width.
          const avg = now.modules.reduce((sum, mm) => sum + mm.w, 0) / now.modules.length;
          list.push({ kind, w: Math.max(0.05, Math.round(avg * 1000) / 1000), ...extra });
        } else list.push({ kind, ...extra });
        snapshot(`cabinetModuleAdd${sel.index}`);
        setCabinetModules(item, list);
        touch();
      },
    }, `+ ${tr(label)}`);

    const equal = h('button.btn', {
      type: 'button',
      style: { flex: '0 0 auto', height: '34px', padding: '0 12px' },
      onclick: () => {
        const list = cabinetRawModules(item);
        for (const m of list) delete m.w;
        snapshot(`cabinetModuleEqual${sel.index}`);
        setCabinetModules(item, list);
        touch();
      },
    }, tr('Equal widths'));

    const colorField = (label, get, set) => {
      const input = h('input', { type: 'color', style: cabSwatch });
      input.value = get();
      input.addEventListener('input', () => {
        snapshot(`cabinetColour${sel.index}`);
        set(input.value);
        touch({ inspector: false });
      });
      input.addEventListener('change', () => touch());
      return h('label.field', h('span', label), input);
    };

    const hasTop = L.top > 0.005;
    const topBox = bind('Worktop', h('input', { type: 'checkbox' }), {
      get: () => hasTop,
      set: (on) => {
        if (!on) { item.top = false; return; }
        if (item.top === false) delete item.top;
        // A family without a default worktop needs an explicit colour to get one.
        if (cabinetLayout(item).top <= 0.005) item.top = '#3a3d42';
      },
      event: 'change',
    });

    return [
      section('Cabinet',
        chips,
        row(sizeField('width', 'Width, m'), sizeField('depth', 'Depth, m')),
        row(sizeField('height', 'Height, m'), sizeField('plinth', 'Plinth, m')),
        h('p.note', 'Height includes the plinth and the worktop. Values are clamped to the cabinet range (width 0.3–3.6 m, depth 0.2–0.9 m, height 0.3–2.6 m, plinth 0–0.3 m); the plan keeps what you type and the preview shows the clamped piece.')),
      section('Front modules',
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' } },
          h('span', { style: { fontSize: '11.5px', color: 'var(--faint)' } }, tr('Left to right')),
          h('span', { style: { fontSize: '11.5px', color: 'var(--faint)' } }, tf('{n} of {max}', { n: L.modules.length, max: 12 }))),
        h('div', { style: cabStrip }, L.modules.map(cardFor)),
        h('div', { style: { display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' } },
          addModule('door', 'Door'), addModule('drawer', 'Drawer'), addModule('open', 'Open niche'), equal),
        h('p.note', 'A door is one front; a drawer slice holds 1–4 drawers; an open slice is a niche with shelves. The slices split the width evenly until you type a width into one: then all slices carry a width and changing the cabinet width re-flows them in proportion. Equal widths clears them again.')),
      section('Colours and handles',
        row(colorField('Door colour', () => L.front, (v) => { item.color = v; }),
          colorField('Carcass colour', () => L.body, (v) => { item.body = v; })),
        row(topBox, hasTop ? colorField('Worktop colour', () => L.worktop, (v) => { item.top = v; }) : null),
        bind('Handle', choice([['bar', 'Bar'], ['knob', 'Knob'], ['none', 'None']]), {
          get: () => L.handle,
          set: (v) => { if (v === 'bar') delete item.handle; else item.handle = v; },
          event: 'change',
        })),
    ];
  }

  function renderInspector() {
    const kind = sel.kind;
    const item = sel.index != null ? doc[KEYS[kind]]?.[sel.index] : null;
    const nodes = [];
    const head = (title, sub, data = false) => nodes.push(isPhone
      ? h('div.insp-head', h('div.insp-titles', h('h2', { 'i18n': !data }, title), sub ? h('span', sub) : null), phone.headActions())
      : h('div.insp-head', h('h2', { 'i18n': !data }, title), sub ? h('span', sub) : null));

    if (kind === 'home') {
      head('Home', 'Global settings of this plan');
      doc.camera ||= { azimuth: 34, elevation: 47 };
      if (isPhone) nodes.push(section('Real devices', links.sidebarRow(false, () => select({ kind: 'connections' }))));
      // house3d: the phone/panel layout has no header buttons, so Import/Export live here, in the
      // Home settings the bottom "Home" tool opens. They call the same functions as the desktop
      // header: exportPlan()/download(), and importPlan() (validated, one undo step, dirty).
      if (isPhone) {
        nodes.push(section('Plan files',
          h('div.fields',
            h('button.btn', { onclick: importPlan }, icon('folder', 14, 2.2), 'Import…'),
            h('button.btn', { onclick: exportPlan }, icon('download', 14, 2.2), 'Export…')),
          h('p.note', 'Export downloads the plan you are editing. Import replaces it — one undo step, and it is only saved when you press Save.')));
      }
      nodes.push(underlaySection(),
        section('Building',
        row(bind('Wall height, m', number(0.1), { ...prop(doc, 'wallHeight', 2.6), parse: parseNum }),
          bind('Inner walls shown, m', number(0.05), { ...prop(doc, 'interiorWallHeight', 1.25), parse: parseNum })),
        bind('Outdoor temperature, °C', number(1), { ...prop(doc, 'outdoorTemp', 27), parse: parseNum })),
      section('Orientation',
        bind('True north, ° (clockwise from the plan’s up)', number(1), { ...prop(doc, 'north', 0), parse: parseNum }),
        h('p.note', 'Turns the sunlight: the 3D view follows Home Assistant’s sun (sun.sun) from this heading. The red N on the plan and on the 3D model’s base shows it.')),
      section('Graphics on this device',
        bind('Quality', choice([['auto', tf('Automatic (now {quality})', { quality: QUALITY.low ? tr('low power') : tr('Full') })], ['low', 'Low power (old tablets)'], ['high', 'Full (glow, lamp shadows)']]), {
          get: () => pinnedQuality() || 'auto', set: (v) => { pinQuality(v === 'auto' ? null : v); toast('Reload the dashboard on this device to apply'); }, event: 'change',
        }),
        h('p.note', tf("This device's graphics chip: {gpu}. Low power draws at normal resolution without the glow effect and lamp shadows (the sun still casts them). Stored on this device only.", { gpu: QUALITY.gpu || tr('unknown') }))),
      section('Version',
        h('button.btn', { onclick: restorePrevious }, icon('undo', 14, 2.1), 'Restore previous'),
        h('p.note', planMeta?.hasPrevious
          ? tf('Previous version saved {when}{by}. Restoring replaces the current plan (the current version becomes the new “previous”).', {
            when: planMeta.saved ? new Date(planMeta.saved).toLocaleString() : tr('unknown time'),
            by: planMeta.by ? tf(', by {name}', { name: planMeta.by }) : '',
          })
          : tr('No previous version yet: every “Save” keeps the version it replaces in Home Assistant.'))),
      section('Default camera',
        row(bind('Azimuth, °', number(1), { ...prop(doc.camera, 'azimuth', 34), parse: parseNum }),
          bind('Elevation, °', number(1), { ...prop(doc.camera, 'elevation', 47), parse: parseNum })),
        h('p.note', 'Walls facing the camera are cut away, so the azimuth decides which side of the home is open.')),
      isPhone ? null : section('Shortcuts',
        h('dl.keys',
          h('dt', MAC ? 'Scroll · ⌘ scroll or pinch' : 'Scroll · Ctrl+scroll'), h('dd', 'Move around · zoom'),
          h('dt', 'Drag the empty plan · middle-drag · Space+drag'), h('dd', 'Move around'),
          h('dt', `${K.cmd}Z · ${K.redo}`), h('dd', 'Undo · redo'),
          h('dt', `${K.cmd}D · R · ${K.shift}R`), h('dd', 'Duplicate · turn 90° · turn 15°'),
          h('dt', 'Shift-click / ⌘-click'), h('dd', 'Add to the selection'),
          h('dt', 'Right-drag'), h('dd', tf('Turn it (15° steps; hold {key}: free)', { key: K.alt })),
          h('dt', 'Touch: hold it + twist a second finger'), h('dd', 'Turn it (sticks at 15° steps)'),
          h('dt', tf('Arrows · {key}arrows', { key: K.shift })), h('dd', 'Nudge 5 cm · 50 cm'),
          h('dt', tf('{key} while dragging', { key: K.alt })), h('dd', 'No snapping'),
          h('dt', 'Page Up · Page Down'), h('dd', 'Floor above · below'),
          h('dt', `${K.cmd}0 · ${K.cmd}+ / ${K.cmd}−`), h('dd', 'Whole floor · zoom in / out'),
          h('dt', `Esc · ${K.del}`), h('dd', 'Deselect · remove'),
          h('dt', `${K.cmd}S`), h('dd', 'Save & apply'))),
      section('How it works',
        h('p.note', isPhone
          ? 'Tap anything on the plan, or find it under Items, to edit it. “Save” keeps the plan on this iPhone and sends it to your paired computer. Coordinates are metres: x grows to the right (east), z grows downwards (south).'
          : 'Pick anything on the plan or in the list to edit it. “Save & apply” writes the plan to disk and reloads the menu bar panel. Coordinates are metres: x grows to the right (east), z grows downwards (south).')));
    } else if (kind === 'level') {
      const l = levelList().find((x) => x.id === sel.id) || levelList().find((x) => x.id === level);
      const list = levelList();
      const i = list.indexOf(l);
      const rooms = levelRooms(l.id);
      const under = below(l.id);
      head(floorText(l.name), tf('{rooms} rooms · floor {i} of {total}', { rooms: rooms.length, i: i + 1, total: list.length }), true);
      const own = Array.isArray(doc.levels) ? doc.levels.find((x) => x.id === l.id) : null;
      // A home without "levels" gets them as soon as its one floor is named or given a height.
      const editable = () => {
        if (!Array.isArray(doc.levels) || !doc.levels.length) {
          doc.levels = [{ id: 'ground', name: l.name }];
          level = 'ground';
          sel = { kind: 'level', id: 'ground' };
        }
        return doc.levels.find((x) => x.id === sel.id);
      };
      nodes.push(section('Floor',
        bind('Name', text(), { get: () => l.name, set: (v) => { editable().name = v; } }),
        bind('Ceiling height, m', number(0.1), {
          get: () => own?.wallHeight ?? '',
          set: (v) => { const x = editable(); if (v === '') delete x.wallHeight; else x.wallHeight = v; },
          parse: optNum,
        }),
        h('p.note', tf('Empty: the home’s wall height ({h} m). Floors stack in this order; the 3D view shows one floor at a time, with the floors under it.', { h: doc.wallHeight ?? 2.6 }))),
      section('Arrange',
        h('div.fields',
          h('button.btn', { disabled: i === list.length - 1, onclick: () => moveLevel(l.id, 1) }, icon('stairs', 14, 2.2), 'Move up'),
          h('button.btn', { disabled: i === 0, onclick: () => moveLevel(l.id, -1) }, icon('down', 14, 2.2), 'Move down')),
        h('div.fields',
          h('button.btn', { onclick: () => addLevel('above') }, icon('plus', 14, 2.2), 'Floor above'),
          i === 0 ? h('button.btn', { onclick: () => addLevel('below') }, icon('plus', 14, 2.2), 'Basement') : null),
        under && !rooms.length ? h('button.btn.primary.wide', { onclick: () => copyRoomsFromBelow(l.id) }, icon('copy', 14, 2.2), tf('Copy the rooms of {name}', { name: under.name })) : null,
        under ? h('p.note', tf('{name} shows faintly under this floor, with its stairs, so walls and stairs line up.', { name: under.name })) : null),
      list.length > 1 ? section('Remove',
        confirmButton(tf('Remove {name}', { name: l.name }), () => removeLevel(l.id)),
        h('p.note', tf('Takes its {n} rooms with their lamps, ACs, furniture, doors and windows.', { n: rooms.length }))) : null);
    } else if (kind === 'connections') {
      head('Connections', 'Where your real lamps and air conditioners live');
      if (isPhone) nodes.push(h('button.back-link', { onclick: () => select({ kind: 'home' }) }, icon('back', 14, 2.2), 'Home'));
      nodes.push(...links.overview());
    } else if (kind === 'service') {
      nodes.push(h('button.back-link', { onclick: () => { links.stopPairing(); select({ kind: 'connections' }); } }, icon('back', 14, 2.2), 'Connections'));
      nodes.push(h('div.insp-head.svc-head', links.tile(sel.service, 40),
        h('div', h('h2', links.title(sel.service)), h('span', links.blurb(sel.service)))));
      nodes.push(...[links.detail(sel.service, tuyaPanel)].flat());
    } else if (kind === 'proposal' && proposal) {
      const p = proposal;
      head('Scan proposal', tf('{room} · {moves} moves · {adds} additions', { room: roomName(p.room), moves: p.moves.length, adds: p.adds.length }));
      const al = p.alignment || {};
      const check = (o, label, sub) => {
        const box = h('input', { type: 'checkbox' });
        box.checked = Boolean(o.take);
        box.addEventListener('change', () => { o.take = box.checked; });
        return h('label.prop-row', box, h('span', h('b', label), h('span.row-sub', ` ${sub}`)));
      };
      nodes.push(section('Moves',
        p.moves.length ? p.moves.map((m) => check(m, m.name || m.cat, tf('{m} m · seen in {n} photos', { m: m.moved, n: m.views })))
          : h('p.note', 'Everything already sits where the photos show it.')),
      section('Found, not on the plan',
        p.adds.length ? p.adds.map((a) => check(a, a.cat, tf('at {pos} · {n} photos', { pos: a.pos.map((v) => v.toFixed(1)).join(', '), n: a.views })))
          : h('p.note', 'Nothing new.')),
      section('Apply',
        h('button.btn.primary.wide', { onclick: applyProposal }, icon('check', 14, 2.4), 'Apply selected'),
        h('p.note', tf('Ticked by default: moves seen in 2+ photos. Applying only edits the plan here; check it, then “Save & apply”. Fit to the room: {walls}% of the walls matched, {cams}% of the camera spots inside.', { walls: Math.round((al.outline_covered ?? 0) * 100), cams: Math.round((al.cameras_inside ?? 0) * 100) }))));
    } else if (!item) {
      head('Nothing selected');
      if (isPhone) nodes.push(h('p.note', 'Tap a room, a lamp or anything else on the plan.'));
    } else if (kind === 'room') {
      head(item.name || item.id, `id: ${item.id}`, true);
      const list = levelList();
      nodes.push(section('Room',
        h('p.area-line', item.partOf
          ? tf('{area} m² in “{name}”', { area: m2(roomArea(item)), name: roomName(item.partOf) })
          : tf('{area} m² · {w} × {d} m', { area: m2(roomArea(item)), w: fix(item.rect[2]), d: fix(item.rect[3]) })),
        bind('Name', text(), prop(item, 'name', '')),
        // house3d: a rectangle can be part of another room (an L-shaped room): no wall between them
        bind('Part of room', choice([['', '— its own room —'],
          ...doc.rooms.filter((r) => r !== item && !r.partOf && r.id !== item.id
            && (r.level ?? firstLevel()) === (item.level ?? firstLevel())).map((r) => [r.id, r.name || r.id])]), {
          get: () => item.partOf || '',
          set: (v) => { if (v) item.partOf = v; else delete item.partOf; },
          event: 'change',
        }),
        item.partOf ? h('p.note', tf('Drawn as floor of “{name}”: no wall where they touch, and its lamps count as that room’s.', { name: roomName(item.partOf) })) : null,
        item.partOf ? null : bind('Active (part of the smart home)', h('input', { type: 'checkbox' }), {
          get: () => item.active !== false,
          set: (on) => { if (on) delete item.active; else item.active = false; },
          event: 'change',
        }),
        item.partOf || item.active !== false ? null : h('p.note', 'Not active: dimmed in 3D (its furniture still shows) and left out of the dashboard’s room filter.'),
        // house3d: whether presence sensors in this room draw a person in 3D
        item.partOf ? null : bind('Show human (presence sensors)', h('input', { type: 'checkbox' }), {
          get: () => item.showHuman !== false,
          set: (on) => { if (on) delete item.showHuman; else item.showHuman = false; },
          event: 'change',
        }),
        row(bind('Flooring', choice(FLOOR_KINDS.map((f) => [f, tr(FLOOR_LABEL[f])])), { ...prop(item, 'floor', 'oak'), event: 'change' }),
          list.length > 1 ? bind('On floor', choice(list.map((l) => [l.id, l.name])), {
            get: () => item.level ?? firstLevel(), set: (v) => moveRoomToLevel(sel.index, v), event: 'change',
          }) : null),
        raisedFloorField(item),
        h('p.note', 'Raised floor: this room’s floor, the furniture in it and the lamps and devices that stand on the floor move up by this much. Walls, wall plates, air conditioners and ceiling fittings stay where they are.'),
        h('div.fields',
          h('button.btn', { onclick: () => splitRoom(sel.index) }, icon('split', 14, 2.2), 'Split in two'),
          h('button.btn', { onclick: duplicate }, icon('duplicate', 14, 2.2), 'Duplicate'))),
      section('Position & size, m',
        row(bind('X', number(0.1), { ...at(item, 'rect', 0), parse: parseNum }), bind('Z', number(0.1), { ...at(item, 'rect', 1), parse: parseNum })),
        row(bind('Width', number(0.1), { ...at(item, 'rect', 2), parse: parseNum }), bind('Depth', number(0.1), { ...at(item, 'rect', 3), parse: parseNum })),
        h('p.note', isPhone ? tr('Drag the dots on its corners and sides to resize it. Rooms that share an edge get an interior wall there; add a door or an “open” gap to connect them.')
          : tf('Drag the dots on its corners and sides to resize it; edges snap to other rooms (hold {key} not to). Rooms that share an edge get an interior wall there; add a door or an “open” gap to connect them.', { key: K.alt }))),
      copySection('room', sel.index));
    } else if (kind === 'light') {
      head(item.name || item.id, `id: ${item.id}`, true);
      item.capabilities ||= [];
      const cap = (name) => ({
        get: () => item.capabilities.includes(name),
        set: (on) => { item.capabilities = item.capabilities.filter((c) => c !== name); if (on) item.capabilities.push(name); },
      });
      nodes.push(section('Light',
        bind('Name', text(), prop(item, 'name', '')),
        row(bind('Room', choice(doc.rooms.map((r) => [r.id, r.name || r.id])), { ...prop(item, 'room'), event: 'change' }),
          bind('Fixture', choice(LIGHT_KINDS.map((t) => [t, typeLabel(t)])), {
            get: () => item.type,
            set: (v) => { item.type = v; if (v === 'curtain') snapCurtain(item, item.pos); },
            event: 'change',
          }))),
      section('Position, m',
        row(bind('X', number(), { ...at(item, 'pos', 0), parse: parseNum }), bind('Z', number(), { ...at(item, 'pos', 1), parse: parseNum })),
        ...(() => {
          if (!RESTING[item.type]) return [];
          const s = surfaceUnder(item.pos, doc.furniture, item.level ?? level, furnitureRaise);
          return [
            bind('Sit on the furniture under it', h('input', { type: 'checkbox' }), {
              get: () => item.ySnap !== false, set: (on) => { if (on) delete item.ySnap; else item.ySnap = false; }, event: 'change',
            }),
            h('p.note', s && item.ySnap !== false ? tf('Stands on the {surface} (top at {top} m); its height follows it.', { surface: typeLabel(s.type), top: s.top })
              : s ? tf('Over a {surface}, but placed by its own height.', { surface: typeLabel(s.type) }) : 'Nothing under it: it stands at its own height.'),
          ];
        })(),
        row(LAUNDRY_TYPES.includes(item.type) && item.stackedOn ? null : bind('Height (auto if empty)', number(), { ...optional(item, 'y'), parse: optNum }),
          bind('Rotation, °', number(15), { ...prop(item, 'rot', 0), parse: parseNum })),
        item.type === 'strip' ? bind('Strip length, m', number(0.1), { ...prop(item, 'length', 1), parse: parseNum }) : null),
      LAUNDRY_TYPES.includes(item.type) ? stackSection(item) : null,
      item.type === 'vacuum' ? vacuumSection(item) : null,
      item.type === 'curtain' ? curtainSection(item) : null,
      item.type === 'presence' ? presenceSection(item) : null,
      item.type === 'ceilingFan' ? section('Ceiling fan',
        bind('Has a light', h('input', { type: 'checkbox' }), {
          get: () => item.hasLight !== false, set: (on) => { if (on) delete item.hasLight; else item.hasLight = false; }, event: 'change',
        }),
        item.hasLight === false ? null : bind('Light pull-string', choice([['on', 'On (light runs when powered)'], ['off', 'Off (light stays dark)']]), {
          get: () => item.lightString || 'on', set: (v) => { if (v === 'off') item.lightString = 'off'; else delete item.lightString; }, event: 'change',
        }),
        bind('Fan pull-string', choice([['on', 'On (blades turn when powered)'], ['off', 'Off (blades stay still)']]), {
          get: () => item.fanString || 'on', set: (v) => { if (v === 'off') item.fanString = 'off'; else delete item.fanString; }, event: 'change',
        }),
        h('p.note', 'The wall switch (or smart switch) powers the whole fixture; the pull-strings decide what runs. Light on and fan off = a ceiling light that happens to be a fan.')) : null,
      hasFixedColour(item) ? (() => {
        const kelvin = h('input', { type: 'range', min: 2200, max: 6500, step: 100 });
        const picker = h('input', { type: 'color' });
        const readout = h('span.led-readout');
        const show = () => {
          const led = ledState(item);
          readout.textContent = led.color ? led.color.toUpperCase() : `${led.temp} K`;
          readout.style.background = led.color || `hsl(${30 + (led.temp - 2200) / 4300 * 180} ${led.temp > 4500 ? 30 : 90}% 70%)`;
        };
        kelvin.value = typeof item.led === 'number' ? item.led : 3000;
        picker.value = typeof item.led === 'string' ? item.led : '#ffbd7a';
        kelvin.addEventListener('input', () => { snapshot(`led${sel.index}`); item.led = Number(kelvin.value); show(); touch({ inspector: false }); });
        picker.addEventListener('input', () => { snapshot(`led${sel.index}`); item.led = picker.value; show(); touch({ inspector: false }); });
        show();
        return section('LED colour',
          h('label.field', h('span', 'Warmth (K) — 2200 candle-warm · 6500 daylight'), kelvin),
          h('label.field', h('span', 'Or a colour (a tinted bulb or shade)'), picker),
          h('div.fields', readout, h('button.btn', { onclick: () => { snapshot(); delete item.led; kelvin.value = 3000; show(); touch({ inspector: false }); } }, 'Default 3000 K')),
          h('p.note', 'This lamp cannot change colour itself, so pick what its bulb looks like: the 3D view and its tile glow in this colour.'));
      })() : null,
      section('Powered by',
        bind('Switch or outlet', choice([['', '— none / its own —'],
          ...doc.lights.filter((l) => l.id !== item.id && l.poweredBy !== item.id)
            .sort((a, b) => (['switch', 'outlet'].includes(b.type) ? 1 : 0) - (['switch', 'outlet'].includes(a.type) ? 1 : 0))
            .map((l) => [l.id, tf('{name} · {type}', { name: l.name || l.id, type: typeLabel(l.type) })])]), {
          get: () => item.poweredBy || '',
          set: (v) => { if (v) item.poweredBy = v; else delete item.poweredBy; },
          event: 'change',
        }),
        h('p.note', ['switch', 'outlet'].includes(item.type)
          ? 'A wall plate. Link it to its Home Assistant switch below to switch it from the dashboard; unlinked, it is a plain switch that only shows which devices it powers. It snaps to the nearest wall of its room.'
          : 'Optional. A device with no smart chip of its own (a plain lamp, a fan, a washer, a fridge) can sit behind a smart plug or a switch either way: link it straight to the plug under “Real device” (its tile and a tap switch the plug), or add an Outlet / Switch item and pick it here (a tap then highlights it). With neither, it is only drawn.')),
      ['switch', 'outlet', 'ceilingFan', 'fan', 'tv', 'soundbar', 'speaker', 'appliance', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan', 'vacuum', 'curtain'].includes(item.type) ? null : section('What it can do',
        h('div.checks',
          bind('Dimming', h('input', { type: 'checkbox' }), { ...cap('brightness'), event: 'change' }),
          bind('White temperature', h('input', { type: 'checkbox' }), { ...cap('temp'), event: 'change' }),
          bind('Colour', h('input', { type: 'checkbox' }), { ...cap('color'), event: 'change' })),
        h('p.note', 'Leave all three off for a lamp on a plain smart plug: it is then a simple on/off switch.')),
      copySection('light', sel.index),
      links.deviceSection(item, item.type === 'vacuum' ? 'vacuum' : item.type === 'curtain' ? 'curtain' : 'light', linkHooks),
      remoteSection(item),
      followSection(item),
      confirmSection(item));
    } else if (kind === 'ac') {
      head(item.name || item.id, `id: ${item.id}`, true);
      nodes.push(section(item.type === 'thermostat' ? 'Thermostat' : 'Air conditioner',
        bind('Name', text(), prop(item, 'name', '')),
        bind('Type', choice([['ac', 'Wall air conditioner'], ['thermostat', 'Thermostat (wall screen)']]), {
          get: () => item.type || 'ac', set: (v) => { if (v === 'ac') delete item.type; else item.type = v; }, event: 'change',
        }),
        row(bind('Room', choice(doc.rooms.map((r) => [r.id, r.name || r.id])), { ...prop(item, 'room'), event: 'change' }),
          bind('Mounted on wall', choice(WALLS.map((w) => [w, wallLabel(w)])), { ...prop(item, 'wall', 'north'), event: 'change' }))),
      section('Position, m',
        row(bind('X', number(), { ...at(item, 'pos', 0), parse: parseNum }), bind('Z', number(), { ...at(item, 'pos', 1), parse: parseNum })),
        row(bind('Height', number(), { ...prop(item, 'y', 2.2), parse: parseNum }),
          bind('Min / max °C', text(), {
            get: () => `${item.min ?? 16}-${item.max ?? 30}`,
            set: ([a, b]) => { item.min = a; item.max = b; },
            parse: (v) => { const m = /^(\d+)\s*-\s*(\d+)$/.exec(v.trim()); return m && +m[1] < +m[2] ? [+m[1], +m[2]] : undefined; },
          })),
        h('p.note', 'Dragging the unit on the plan snaps it to the nearest wall of its room.')),
      copySection('ac', sel.index),
      links.deviceSection(item, 'ac', linkHooks),
      links.sensorSection(item, linkHooks),
      confirmSection(item));
    } else if (kind === 'furniture') {
      const stairs = item.type === 'stairs';
      const wall = WALL_FURNITURE.includes(item.type);
      // house3d (B6): the glass shower door is a freestanding screen, not a wall piece.
      const glass = item.type === 'showerGlass';
      const depthSpec = depthLimits(item.type);
      const depthInput = number(0.05);
      if (depthSpec) {
        depthInput.min = depthSpec.min;
        depthInput.max = depthSpec.max;
        depthInput.placeholder = String(depthSpec.value);
      }
      const kitchen = item.type === 'kitchen';
      const kitchenNumber = (key, label) => bind(label, numberRange(KITCHEN_SPEC[key].min, KITCHEN_SPEC[key].max), {
        ...optional(item, key), parse: optNum,
      });
      head(typeLabel(item.type), stairs ? 'Up to the floor above' : item.type === 'cabinet' ? 'Fitted storage'
        : wall ? 'Wall-mounted' : glass ? 'Freestanding screen' : 'Decoration only', true);
      nodes.push(section('Furniture',
        bind('Type', choice(FURNITURE_TYPES.map((t) => [t, typeLabel(t)])), {
          get: () => item.type,
          set: (v) => {
            item.type = v;
            // house3d: a wall-mounted piece goes straight onto the nearest wall of its room
            if (WALL_FURNITURE.includes(v)) snapFurnitureToWall(item, item.pos);
            // house3d B3: a depth kept from the previous type may be outside the new type's range.
            const next = depthLimits(v);
            if (next && item.depth != null && (item.depth < next.min || item.depth > next.max)) delete item.depth;
          },
          event: 'change',
        }),
        row(bind('X', number(), { ...at(item, 'pos', 0), parse: parseNum }), bind('Z', number(), { ...at(item, 'pos', 1), parse: parseNum })),
        row(
          // house3d CABINET: the cabinet section owns width, depth and height (family defaults).
          item.type === 'cabinet' ? null : bind('Width, m', number(0.1), { ...optional(item, 'width'), parse: optNum }),
          depthSpec ? bind(stairs ? 'Length, m' : 'Depth, m', depthInput, { ...optional(item, 'depth'), parse: optNum }) : null),
        row(
          bind('Rotation, °', number(15), { ...prop(item, 'rot', 0), parse: parseNum }),
          wall ? bind('Height, m', number(0.1), { ...optional(item, 'height'), parse: optNum })
            : item.type === 'cabinet' ? null
              : stairs ? null
                : glass ? row(bind('Height, m', number(0.1), { ...optional(item, 'height'), parse: optNum }),
                  bind('Colour (hex, optional)', text(), optional(item, 'color')))
                  : bind('Colour (hex, optional)', text(), optional(item, 'color'))),
        h('div.fields',
          h('button.btn', { onclick: () => rotate(90) }, icon('rotateCw', 14, 2.2), 'Turn 90°'),
          h('button.btn', { onclick: duplicate }, icon('duplicate', 14, 2.2), 'Duplicate')),
        h('p.note', wall
          ? tf('Wall-mounted: it snaps to the nearest wall of its room and faces into the room (hold {key} to place it freely). Width and height are its real size, in metres.', { key: K.alt })
          : glass ? tr('Freestanding: it stands anywhere on the floor and turns freely; it does not snap to a wall.')
            : stairs ? 'Stairs climb in the direction of the arrow and reach the floor above; the floor above shows them faintly, to line its landing up.'
              : 'The short line on the plan marks the front. Rotation 0° faces south (towards the bottom of the plan).')));
      if (kitchen) {
        nodes.push(section('Kitchen',
          bind('Wall cabinets', h('input', { type: 'checkbox' }), {
            get: () => item.uppers !== false && item.upper !== false,
            set: (v) => {
              if (v) { delete item.uppers; delete item.upper; } else item.uppers = false;
            },
            event: 'change',
          }),
          row(kitchenNumber('counterHeight', 'Counter height, m'), kitchenNumber('counterThickness', 'Counter thickness, m')),
          row(kitchenNumber('counterOverhang', 'Counter overhang, m')),
          row(
            bind('Cooktop', choice([['none', 'None'], ['gas', 'Gas'], ['induction', 'Induction']]), {
              get: () => (COOKTOPS.includes(item.cooktop) ? item.cooktop : 'induction'),
              set: (v) => { if (v === 'induction') delete item.cooktop; else item.cooktop = v; },
              event: 'change',
            }),
            bind('Sink', choice([['none', 'None'], ['single', 'Single basin'], ['double', 'Double basin']]), {
              get: () => (SINKS.includes(item.sink) ? item.sink : 'single'),
              set: (v) => { if (v === 'single') delete item.sink; else item.sink = v; },
              event: 'change',
            })),
          bind('Backsplash', h('input', { type: 'checkbox' }), {
            get: () => item.backsplash === true,
            set: (v) => { if (v) item.backsplash = true; else delete item.backsplash; },
            event: 'change',
          }),
          h('p.note', 'Defaults reproduce the fixed kitchen: a 0.90 m worktop, 4 cm thick with a 2 cm overhang, an induction hob and a single basin. Depth is the worktop depth; the base run is 2 cm shallower.')));
      }

      // house3d CABINET: one call site; the panel itself is the CABINET block further down.
      if (item.type === 'cabinet') nodes.push(cabinetSection(item));
      nodes.push(copySection('furniture', sel.index));
    } else if (kind === 'opening') {
      head(openingLabel(item.type || 'door'), 'A gap or a window in a wall', true);
      nodes.push(section('Opening',
        bind('Type', choice([['door', 'Door'], ['open', 'Open passage'], ['window', 'Window']]), { ...prop(item, 'type', 'door'), event: 'change' }),
        row(bind('From X', number(), { ...at(item, 'from', 0), parse: parseNum }), bind('From Z', number(), { ...at(item, 'from', 1), parse: parseNum })),
        row(bind('To X', number(), { ...at(item, 'to', 0), parse: parseNum }), bind('To Z', number(), { ...at(item, 'to', 1), parse: parseNum })),
        item.type === 'window' ? row(bind('Sill, m', number(), { ...prop(item, 'sill', 0.85), parse: parseNum }),
          bind('Head, m', number(), { ...prop(item, 'head', 2.1), parse: parseNum })) : null,
        h('p.note', (isPhone
          ? tr('Drag it along a wall. To turn it, drag it onto a wall that runs the other way: it snaps to that wall and turns with it. Drag the dots at its ends to make it wider.')
          : tf('Drag it along a wall. To turn it, drag it onto a wall that runs the other way: it snaps to that wall and turns with it (hold {key} not to snap). Drag the dots at its ends to make it wider.', { key: K.alt }))
          + tr(' Windows only show on the far walls; the walls facing the camera are cut away.'))));
      nodes.push(copySection('opening', sel.index));
    } else if (kind === 'scene') {
      head(item.name || item.id, `id: ${item.id}`, true);
      item.lights ||= {};
      const rule = (id) => ({
        get: () => (item.lights[id]?.on === true ? 'on' : item.lights[id]?.on === false ? 'off' : ''),
        set: (v) => {
          if (v === '') delete item.lights[id];
          else item.lights[id] = { ...(item.lights[id] || {}), on: v === 'on' };
        },
      });
      const tri = () => choice([['', 'Leave as is'], ['on', 'On'], ['off', 'Off']]);
      nodes.push(section('Scene',
        row(bind('Name', text(), prop(item, 'name', '')), bind('Icon', choice(SCENE_ICONS.map((n) => [n, tr(SCENE_LABEL[n] || n)])), { ...prop(item, 'icon', 'sun'), event: 'change' })),
        bind('On/off button', h('input', { type: 'checkbox' }), {
          get: () => item.toggle === true,
          set: (v) => { if (v) item.toggle = true; else delete item.toggle; },
          event: 'change',
        }),
        h('p.note', item.toggle
          ? 'A tap turns on the lights set to On; the next tap, while any of them is on, turns them off again.'
          : 'Tick it for a room button: one tap on, the next tap off.')),
      section('Lights',
        bind('All lights (default)', tri(), { ...rule('*'), event: 'change' }),
        doc.lights.map((l) => bind(`${l.name} · ${roomName(l.room)}`, tri(), { ...rule(l.id), event: 'change' })),
        h('p.note', 'Brightness, temperature and colour per light are kept from the plan file; edit them there for fine control.')),
      section('Air conditioners',
        bind('All ACs', choice([['', 'Leave as is'], ['off', 'Turn off'], ['on', 'Turn on']]), {
          get: () => (item.acs?.['*']?.on === true ? 'on' : item.acs?.['*']?.on === false ? 'off' : ''),
          set: (v) => { item.acs ||= {}; if (v === '') delete item.acs['*']; else item.acs['*'] = { on: v === 'on' }; },
          event: 'change',
        })));
    }
    // The secondary selection, listed above whatever the primary item's own screen shows.
    if (multi.length) {
      const rows = pickedList().map(({ kind, index }) => {
        const item = doc[KEYS[kind]]?.[index];
        if (!item) return null;
        const [name] = rowLabel(kind, item);
        return h('div.multi-row',
          h('span.multi-kind', { 'i18n': false }, tr(KIND_LABEL[kind])),
          h('span.multi-name', { 'i18n': false }, name));
      }).filter(Boolean);
      nodes.unshift(section(tf('{n} selected', { n: pickedCount() }), ...rows,
        h('p.note', 'Shift- or ⌘-click adds and removes items. Drag any selected item to move them all; Delete removes them all in one step.')));
    }

    const key = `${sel.kind}:${sel.index ?? sel.service ?? sel.id ?? ''}:${multi.map((m) => `${m.kind}${m.index}`).join(',')}`;
    const same = key === inspector.dataset.key;
    const top = same ? inspector.scrollTop : 0;
    // A refresh of the same screen (devices arriving) keeps the field being typed in.
    const fields = () => [...inspector.querySelectorAll('input, select, textarea')];
    const focused = same ? fields().indexOf(document.activeElement) : -1;
    const caret = focused >= 0 ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    inspector.dataset.key = key;
    inspector.replaceChildren(...nodes.flat(2).filter(Boolean));
    inspector.scrollTop = top;
    if (focused >= 0) {
      const el = fields()[focused];
      el?.focus();
      try { if (caret?.[0] != null) el.setSelectionRange(caret[0], caret[1]); } catch { /* not a text field */ }
    }
  }

  /* ---------- Smart Life ---------- */

  let loginTimer = 0;
  function stopLoginPolling() { clearInterval(loginTimer); loginTimer = 0; }

  async function fetchDevices() {
    tuya.busy = true; tuya.error = null;
    if (sel.kind === 'service') renderInspector();
    try {
      tuya.devices = (await call('tuya.devices')).devices;
    } catch (e) {
      tuya.error = e.message;
      tuya.devices = null;
    }
    tuya.busy = false;
    renderSidebar();
    if (sel.kind === 'service') renderInspector();
  }

  function deviceList() {
    if (tuya.busy) return h('p.note', 'Talking to Smart Life…');
    if (tuya.error) return h('p.note.bad', tuya.error);
    if (!tuya.devices) return null;
    if (!tuya.devices.length) return h('p.note.bad', 'Connected, but this account has no devices yet.');
    const used = new Map([...doc.lights, ...doc.acs].filter((d) => d.tuya?.deviceId).map((d) => [d.tuya.deviceId, d.name]));
    return h('div.devices-list', h('h3', tf('{n} devices in your account', { n: tuya.devices.length })), tuya.devices.map((d) => h('div.device',
      h(`span.dot${d.online ? '.on' : ''}`),
      h('div', h('b', d.name), h('span', tf('{kind} · {functions}', {
        kind: d.product || d.category || tr('device'),
        functions: d.codes.join(', ') || tr('no functions reported'),
      }))),
      used.has(d.id) ? h('span.pill.on', used.get(d.id)) : null)));
  }

  function tuyaPanel() {
    const nodes = [];
    if (!isNative) nodes.push(h('p.note.bad', 'Connecting works inside the House Control app (this is the browser preview).'));

    if (tuya.account.connected) {
      nodes.push(section('Smart Life account',
        h('div.device', h('span.dot.on'), h('div', h('b', tuya.account.account || tr('Signed in')), h('span', tf('User Code {code}', { code: tuya.account.userCode })))),
        h('div.fields',
          h('button.btn', { onclick: fetchDevices }, 'Refresh devices'),
          h('button.btn', { onclick: async () => {
            stopLoginPolling();
            tuya.account = await call('smartlife.signOut');
            tuya.devices = null; tuya.qr = null;
            renderSidebar(); renderInspector();
            smartLifeChanged();
          } }, 'Sign out')),
        h('p.note', 'Pick a lamp or an AC on the plan, choose its device under “Smart Life device”, then press “Save & apply”.')),
      deviceList());
      if (!tuya.devices && !tuya.busy && !tuya.error && isNative) once(fetchDevices, 0);
    } else {
      const codeInput = text();
      codeInput.value = tuya.account.userCode || '';
      codeInput.placeholder = 'e.g. aB12cD3';
      const message = h('p.note');
      const qrBox = h('div.qr');
      const start = async () => {
        stopLoginPolling();
        message.className = 'note';
        message.textContent = tr('Requesting a login code…');
        qrBox.replaceChildren();
        try {
          const userCode = codeInput.value.trim();
          const { token, qr } = await call('smartlife.begin', { userCode });
          qrBox.replaceChildren(h('img', { src: qr, alt: 'Smart Life login QR code', width: 220, height: 220 }));
          message.textContent = tr('Scan this code with the Smart Life app (the scan icon on the Home tab) and confirm the login. Waiting…');
          let tries = 0;
          loginTimer = setInterval(async () => {
            if (++tries > 90) { stopLoginPolling(); message.className = 'note bad'; message.textContent = tr('The code expired. Press “Show QR code” again.'); return; }
            const r = await call('smartlife.poll', { token, userCode }).catch(() => null);
            if (!r?.connected) return;
            stopLoginPolling();
            tuya.account = r.info;
            renderSidebar();
            renderInspector();
            smartLifeChanged();
          }, 2000);
        } catch (e) {
          message.className = 'note bad';
          message.textContent = e.message;
        }
      };
      nodes.push(section('Sign in with the Smart Life app',
        h('ol.steps',
          h('li', 'In the Smart Life app open Me → ⚙ Settings → Account and Security and copy the User Code at the bottom.'),
          h('li', 'Type it here and press “Show QR code”.'),
          h('li', 'Scan the code with the Smart Life app and confirm.')),
        h('label.field', h('span', 'User Code'), codeInput),
        h('button.btn.primary.wide', { onclick: start, disabled: !isNative }, 'Show QR code'),
        qrBox, message,
        h('p.note', 'Free and needs no Tuya developer account: this is the same sign-in the Home Assistant integration uses. The session is stored only on this Mac.')));
    }

    // The developer-project route stays available for those who already have one.
    const idInput = text();
    idInput.value = tuya.info.accessId || '';
    idInput.placeholder = 'Access ID / Client ID';
    const secretInput = h('input', { type: 'password', autocomplete: 'off' });
    secretInput.placeholder = tuya.info.hasSecret ? '•••••••• (saved — leave empty to keep)' : 'Access Secret / Client Secret';
    const region = choice(REGIONS.map(([id, label]) => [id, tf('{label} ({id})', { label: tr(label), id })]));
    region.value = tuya.info.region || 'eu';
    const saveCloud = async () => {
      try {
        tuya.info = await call('tuya.save', { accessId: idInput.value, accessSecret: secretInput.value, region: region.value });
        renderSidebar();
        smartLifeChanged();
        if (tuya.info.configured) await fetchDevices(); else renderInspector();
      } catch (e) { toast(e.message, true); }
    };
    nodes.push(h('details.advanced', h('summary', 'Advanced: Tuya Cloud project instead'),
      h('p.note', 'Only if you already have a project on platform.tuya.com with your app account linked. The QR sign-in above takes priority when both are set.'),
      h('label.field', h('span', 'Access ID'), idInput),
      h('label.field', h('span', 'Access Secret'), secretInput),
      h('label.field', h('span', 'Data center'), region),
      h('button.btn.wide', { onclick: saveCloud, disabled: !isNative }, 'Save & fetch devices'),
      tuya.account.connected ? null : deviceList()));
    return nodes;
  }

  /* ---------- file actions ---------- */

  // house3d: turns the ticked parts of a scan proposal into plan edits.
  function applyProposal() {
    if (!proposal) return;
    multi = [];
    snapshot();
    let n = 0;
    const r2 = (p) => p.map((v) => fix(round(v, 0.05)));
    for (const m of proposal.moves.filter((x) => x.take)) {
      const list = m.kind === 'furniture' ? doc.furniture : m.kind === 'ac' ? doc.acs : doc.lights;
      const it = m.kind === 'furniture' ? list[m.index] : list.find((x) => x.id === m.id);
      if (it) { it.pos = r2(m.to); n++; }
    }
    const LAMP = { floor: 'floor', pendant: 'pendant', table: 'table', spots: 'spots', ceilingFan: 'ceilingFan' };
    for (const a of proposal.adds.filter((x) => x.take)) {
      const pos = r2(a.pos);
      if (['switch', 'outlet', 'speaker'].includes(a.cat) || LAMP[a.cat]) {
        doc.lights.push({ id: uniqueId(`${proposal.room}.${a.cat}`), name: tf('New {type}', { type: typeLabel(a.cat) }), room: proposal.room, type: LAMP[a.cat] || a.cat, pos, capabilities: [] });
      } else if (a.cat === 'thermostat') {
        doc.acs.push({ id: uniqueId(`${proposal.room}.thermostat`), name: 'Thermostat', type: 'thermostat', room: proposal.room, wall: 'north', pos, y: 1.5 });
      } else if (FURNITURE_TYPES.includes(a.cat)) {
        doc.furniture.push(stamp({ type: a.cat, pos, rot: 0 }));
      } else continue;
      n++;
    }
    for (const x of [...proposal.moves, ...proposal.adds]) x.take = false;
    touch();
    toast(tf('Applied {n} changes — check the plan, then “Save & apply”', { n }));
  }

  async function save() {
    flushTyping();
    validate(); // validation waits for a pause in typing or the end of a drag: never save on a stale one
    if (!valid) return;
    if (!isNative && !canCommand()) {
      download();
      toast('Browser preview: the plan was downloaded instead of applied');
      return;
    }
    try {
      const result = await call('savePlan', { config: doc, base: baseCanon });
      lastSnapshotKey = null; // saving ends a coalesced undo step
      baseCanon = canon(doc);
      planMeta = { saved: result?.saved || new Date().toISOString(), by: result?.by || null, hasPrevious: true };
      clearDraft();
      dirty = false;
      validate();
      haptic('success');
      toast(canCommand() ? 'Saved to Home Assistant' : isPhone ? 'Saved' : 'Saved — the menu bar panel now shows this home');
    } catch (e) {
      if (e?.name === 'PlanConflictError') showConflict(e);
      else toast(e.message, true);
    }
  }

  // A save refused because the stored plan changed: offer reload (keeps HA's copy) or overwrite.
  let conflictBar = null;
  function showConflict() {
    if (conflictBar) return;
    const bar = h('div.draft-bar.conflict',
      h('span.draft-text', 'The plan changed elsewhere; these edits are not saved yet.'),
      h('button.btn', { onclick: () => location.reload() }, 'Reload'),
      h('button.btn.primary', { onclick: () => { bar.remove(); conflictBar = null; saveOverwrite(); } }, 'Overwrite anyway'));
    conflictBar = bar;
    root.appendChild(bar);
    haptic('error');
  }

  async function saveOverwrite() {
    flushTyping();
    validate();
    if (!valid) return;
    try {
      await call('savePlan', { config: doc, base: null });
      lastSnapshotKey = null;
      baseCanon = canon(doc);
      planMeta = { saved: new Date().toISOString(), by: null, hasPrevious: true };
      clearDraft();
      dirty = false;
      validate();
      toast(tr('Saved over the other version'));
    } catch (e) {
      if (e?.name === 'PlanConflictError') showConflict();
      else toast(e.message, true);
    }
  }

  function download() {
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' })), download: `${slug(doc.name)}.json` });
    a.click();
    once(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function exportPlan() {
    if (!isNative) { download(); return; }
    try {
      const r = await call('exportPlan', { config: doc });
      if (r.ok) toast('Plan exported');
    } catch (e) { toast(e.message, true); }
  }

  async function importPlan() {
    const load = (json) => {
      try {
        normalize(structuredClone(json));
      } catch (e) {
        toast(tf('Not a valid plan: {error}', { error: e.message }), true);
        return;
      }
      snapshot();
      multi = [];
      doc = json;
      for (const key of Object.values(KEYS)) doc[key] ||= [];
      nameInput.value = doc.name || 'Home';
      sel = { kind: 'home' };
      checkLevel();
      view = null;
      touch();
      toast('Plan imported — review it and press “Save & apply”');
    };
    if (isNative) {
      try {
        const r = await call('importPlan');
        if (r.config) load(r.config);
      } catch (e) { toast(e.message, true); }
      return;
    }
    const input = h('input', { type: 'file', accept: 'application/json,.json' });
    input.addEventListener('change', async () => {
      try { load(JSON.parse(await input.files[0].text())); } catch (e) { toast(tf('Could not read the file: {error}', { error: e.message }), true); }
    });
    input.click();
  }

  /* ---------- keyboard ---------- */

  onWindow('keydown', (ev) => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
    // While the two-point scale is picking, keys belong to its distance field; Escape leaves it.
    if (calibrating) {
      if (ev.key === 'Escape') { ev.preventDefault(); endCalibrate(); }
      return;
    }
    const cmd = ev.metaKey || ev.ctrlKey;
    const key = ev.key.toLowerCase();
    if (cmd && key === 'z' && !typing) {
      ev.preventDefault();
      if (ev.shiftKey) stepHistory(redo, undo); else stepHistory(undo, redo);
    } else if (cmd && key === 'y' && !typing) {
      ev.preventDefault();
      stepHistory(redo, undo);
    } else if (ev.key === 'Alt' && !typing) {
      ev.preventDefault(); // Windows: Alt (no snapping) must not open the browser's menu
    } else if (cmd && key === 's') {
      ev.preventDefault();
      save();
    } else if (typing) {
      // the field gets the key
    } else if (cmd && key === 'd') {
      ev.preventDefault();
      duplicate();
    } else if (cmd && (key === '0' || key === '=' || key === '+' || key === '-')) {
      ev.preventDefault();
      if (key === '0') reveal(); else zoomBy(key === '-' ? 1 / 1.35 : 1.35);
    } else if (ev.code === 'Space' && !isPhone) {
      ev.preventDefault();
      spaceHeld = true;
      plan.classList.add('can-pan');
    } else if (ev.key === 'Escape') {
      if (isPhone && phone?.escape?.()) return;
      if (multi.length) { multi = []; renderSidebar(); renderPlan(); renderInspector(); return; }
      if (sel.kind !== 'home') select({ kind: 'home' });
    } else if (key === 'r' && !cmd) {
      rotate(ev.shiftKey ? 15 : 90);
    } else if (ev.key === 'PageUp' || ev.key === 'PageDown') {
      ev.preventDefault();
      const list = levelList();
      const next = list[list.findIndex((l) => l.id === level) + (ev.key === 'PageUp' ? 1 : -1)];
      if (next) setLevel(next.id);
    } else if ((ev.key === 'Backspace' || ev.key === 'Delete') && (sel.index != null || multi.length)) {
      ev.preventDefault();
      if (!removePicked()) remove(sel.kind, sel.index);
    } else if (ev.key.startsWith('Arrow') && sel.index != null) {
      const item = doc[KEYS[sel.kind]][sel.index];
      const targets = item.from ? [item.from, item.to] : [item.pos || item.rect].filter(Boolean);
      if (!targets.length) return;
      ev.preventDefault();
      const stepSize = ev.shiftKey ? 0.5 : 0.05;
      const dx = ev.key === 'ArrowLeft' ? -stepSize : ev.key === 'ArrowRight' ? stepSize : 0;
      const dz = ev.key === 'ArrowUp' ? -stepSize : ev.key === 'ArrowDown' ? stepSize : 0;
      snapshot(`nudge${sel.kind}${sel.index}`);
      if (sel.kind === 'room' && item.rect) {
        // Same as dragging the room: everything standing inside (and its doors/windows) travels with it.
        const [x, z, w, d] = item.rect;
        const inside = ([px, pz]) => px >= x - 1e-6 && px <= x + w + 1e-6 && pz >= z - 1e-6 && pz <= z + d + 1e-6;
        item.rect[0] = fix(x + dx);
        item.rect[1] = fix(z + dz);
        for (const l of doc.lights) if (l.room === item.id) l.pos = [fix(l.pos[0] + dx), fix(l.pos[1] + dz)];
        for (const a of doc.acs) if (a.room === item.id) a.pos = [fix(a.pos[0] + dx), fix(a.pos[1] + dz)];
        for (const f of doc.furniture) if (Array.isArray(f.pos) && here('furniture', f) && inside(f.pos)) f.pos = [fix(f.pos[0] + dx), fix(f.pos[1] + dz)];
        for (const o of doc.openings) {
          if (!here('opening', o) || !inside(o.from) || !inside(o.to)) continue;
          o.from = [fix(o.from[0] + dx), fix(o.from[1] + dz)];
          o.to = [fix(o.to[0] + dx), fix(o.to[1] + dz)];
        }
      } else {
        for (const target of targets) {
          target[0] = fix(target[0] + dx);
          target[1] = fix(target[1] + dz);
        }
      }
      touch();
    }
  });

  /* ---------- iPhone ---------- */

  // The plan fills the screen; a bar on top (close, name, undo, save), tools at the bottom
  // (add, items, 3D, home) and the inspector as a sheet that rises when something is picked.
  function buildPhoneLayout() {
    const canvas = h('main.canvas');
    const sheet = h('section.p-sheet', { role: 'dialog', 'aria-modal': 'true', tabindex: -1, 'aria-label': 'Details' });
    const grip = h('div.p-grip', { role: 'button', 'aria-label': 'Resize details' }, h('span'));
    const scrim = h('div.p-scrim');
    const listSheet = h('section.p-modal', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Items' });
    const addSheet = h('section.p-modal.p-add', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Add' });
    const confirmSheet = h('section.p-modal.p-confirm', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Unsaved changes' });
    const undoBtn = h('button.p-icon', { 'aria-label': 'Undo', onclick: () => { stepHistory(undo, redo); haptic('light'); } }, icon('undo', 19, 2.1));
    const redoBtn = h('button.p-icon', { 'aria-label': 'Redo', onclick: () => { stepHistory(redo, undo); haptic('light'); } }, icon('redo', 19, 2.1));
    const doneBtn = h('button.p-save', { onclick: () => (dirty ? save() : close()) });
    const issue = h('div.p-issue', { role: 'status', 'aria-live': 'polite' });
    const fitBtn = h('button.p-float', { 'aria-label': 'Show the whole floor', onclick: () => { reveal(); haptic('light'); } }, icon('fit', 18, 2));
    const tool = (name, label, onclick) => h('button.p-tool', { onclick }, icon(name, 22, 1.9), h('span', label));
    const view3d = tool('box', '3D', () => setShow3D(!ui.show3D));
    const tools = h('nav.p-tools',
      tool('plus', 'Add', () => openModal(addSheet)),
      tool('list', 'Items', () => openModal(listSheet)),
      view3d,
      tool('home', 'Home', () => { select({ kind: 'home' }); setSheet('full'); }));

    nameInput.setAttribute('enterkeyhint', 'done');
    nameInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') nameInput.blur(); });
    sidebar.classList.add('p-list');
    listSheet.append(h('div.p-modal-head', h('b', 'Items'), h('button.p-text', { onclick: closeModals }, 'Done')), sidebar);
    const addables = [
      ...addable(),
      ['level', 'layers', 'Floor', () => addLevel()],
      ['scene', 'sparkles', 'Scene', () => add('scene')],
    ];
    addSheet.append(h('div.p-modal-head', h('b', 'Add to the plan'), h('button.p-text', { onclick: closeModals }, 'Cancel')),
      h('div.p-add-grid', addables.map(([, name, label, run]) => h('button.p-add-item', {
        onclick: () => { closeModals(); run(); haptic('light'); if (sel.kind !== 'level') setSheet('peek'); else setSheet('full'); },
      }, icon(name, 24, 1.8), h('span', label)))));
    confirmSheet.append(h('div.p-modal-head', h('b', 'Unsaved changes')),
      h('p.note', 'Save them before closing? Saved plans reach your paired computer too.'),
      h('div.p-confirm-actions',
        h('button.btn.primary.wide', { onclick: async () => { closeModals(); await save(); if (!dirty) close(); } }, 'Save and close'),
        h('button.btn.wide.danger', { onclick: () => { closeModals(); dirty = false; close(); } }, 'Discard changes'),
        h('button.btn.wide', { onclick: closeModals }, 'Keep editing')));

    sheet.append(grip, inspector);
    canvas.append(plan, levelBar, emptyCard, h('div.p-preview', previewHost, previewToggle), pickHint, issue, fitBtn, hint);
    const shell = h('div.editor.phone',
      h('header.p-bar', h('button.p-icon', { 'aria-label': 'Close', onclick: requestClose }, icon('close', 20, 2.2)),
        nameInput, undoBtn, redoBtn, doneBtn),
      canvas, tools, scrim, sheet, listSheet, addSheet, confirmSheet, toastEl);
    root.replaceChildren(shell);

    /* sheet: closed, peek (the bottom part of the screen) or full */
    let lastSheetFocus = null;
    function setSheet(next) {
      if (next !== 'closed' && ui.sheet === 'closed') lastSheetFocus = document.activeElement;
      ui.sheet = next;
      sheet.dataset.state = next;
      shell.dataset.sheet = next;
      sheet.style.height = '';
      if (next === 'closed') {
        lastSheetFocus?.focus?.();
        lastSheetFocus = null;
        document.activeElement?.blur?.();
      } else {
        setTimeout(() => sheet.focus?.({ preventScroll: true }), 0);
      }
    }
    let gripDrag = null;
    // Docked beside the plan on a wide screen (editor.css), the details have no height to drag.
    const docked = matchMedia('(min-width: 720px) and (min-aspect-ratio: 23/20)');
    const startGrip = (ev) => {
      if (docked.matches || ev.target.closest('button, input, select, textarea, a')) return;
      gripDrag = { y: ev.clientY, h: sheet.getBoundingClientRect().height, id: ev.pointerId, moved: false };
    };
    grip.addEventListener('pointerdown', startGrip);
    inspector.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.insp-head')) startGrip(ev); });
    onWindow('pointermove', (ev) => {
      if (!gripDrag || ev.pointerId !== gripDrag.id) return;
      const dy = ev.clientY - gripDrag.y;
      if (!gripDrag.moved && Math.abs(dy) < 6) return;
      gripDrag.moved = true;
      sheet.classList.add('dragging');
      sheet.style.height = `${Math.max(80, gripDrag.h - dy)}px`;
    });
    const endGrip = (ev) => {
      if (!gripDrag || ev.pointerId !== gripDrag.id) return;
      const { moved, h: from } = gripDrag;
      gripDrag = null;
      sheet.classList.remove('dragging');
      if (!moved) { if (ev.target.closest('.p-grip')) setSheet(ui.sheet === 'full' ? 'peek' : 'full'); return; }
      const now = sheet.getBoundingClientRect().height;
      const screen = window.innerHeight;
      if (now < Math.min(from, screen * 0.42) * 0.7) closeSheet();
      else setSheet(now > screen * 0.62 ? 'full' : 'peek');
    };
    onWindow('pointerup', endGrip);
    onWindow('pointercancel', endGrip);

    function closeSheet() {
      setSheet('closed');
      if (sel.kind !== 'home') { sel = { kind: 'home' }; renderSidebar(); renderPlan(); renderInspector(); }
    }

    function openModal(el) {
      closeModals();
      if (el === listSheet) renderSidebar();
      el.classList.add('open');
      scrim.classList.add('open');
      haptic('light');
    }
    function closeModals() {
      for (const el of [listSheet, addSheet, confirmSheet]) el.classList.remove('open');
      scrim.classList.remove('open');
    }
    scrim.addEventListener('click', closeModals);

    function requestClose() {
      if (dirty) openModal(confirmSheet); else close();
    }
    function close() { closeEditor(); }

    function setShow3D(on) {
      ui.show3D = on;
      canvas.classList.toggle('show-3d', on);
      view3d.replaceChildren(icon(on ? 'map' : 'box', 22, 1.9), h('span', on ? 'Plan' : '3D'));
      schedulePreview(0);
      haptic('light');
    }

    // One finger on what is selected drags it; anywhere else it pans, and a tap picks.
    // Two fingers pinch to zoom.
    const fingers = new Map();
    let gesture = null;
    const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    const middle = () => { const [a, b] = [...fingers.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

    plan.addEventListener('pointerdown', (ev) => {
      if (calibrating) return; // the desktop handler above already picked the point
      // A first finger starts afresh: a gesture the system took over (a back swipe) never ended here.
      if (ev.isPrimary && (fingers.size || gesture)) {
        fingers.clear();
        gesture = null;
        if (drag) endDrag();
      }
      try { plan.setPointerCapture(ev.pointerId); } catch { /* a synthetic or already-lifted pointer */ }
      fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (fingers.size === 2) {
        pickTap = null; // two fingers are a twist or a pinch, never a repeat tap
        // house3d: the first finger holds the selected lamp / piece of furniture: the second twists it
        if (gesture?.type === 'drag' && drag && TWISTS.includes(drag.kind)) {
          const [a, b] = [...fingers.values()];
          startTwist(a, b);
          gesture = { type: 'twist' };
          return;
        }
        if (drag) endDrag();
        const rect = plan.getBoundingClientRect();
        const v = box();
        const mid = middle();
        gesture = { type: 'pinch', d0: spread(), v0: v, at: { x: v.x + (mid.x - rect.left) * v.w / rect.width, y: v.y + (mid.y - rect.top) * v.h / rect.height } };
        return;
      }
      if (fingers.size > 2) return;
      const el = ev.target.closest('[data-kind]');
      let kind = el?.dataset.kind;
      let index = Number(el?.dataset.index);
      // A selected room is grabbed anywhere inside it, even over its furniture and lamps.
      const room = sel.kind === 'room' && doc.rooms[sel.index];
      const [px, pz] = planPoint(ev);
      const inRoom = room && px >= room.rect[0] && px <= room.rect[0] + room.rect[2] && pz >= room.rect[1] && pz <= room.rect[1] + room.rect[3];
      // house3d: the rotate handle (one finger or the mouse): turns the item around its centre
      if (kind === 'rothandle') {
        const target = el.dataset.target;
        const index = Number(el.dataset.index);
        const item = doc[KEYS[target]][index];
        const [px, pz] = planPoint(ev);
        drag = { kind: 'rotate', target, index, moved: false, rot0: item.rot || 0, a0: Math.atan2(pz - item.pos[1], px - item.pos[0]) };
        if (!view) view = fitBox();
        gesture = { type: 'drag' };
        return;
      }
      // house3d (B2): the same stacked-pick rule as the mouse. A press keeps the selected lower
      // device (so it can be dragged); a repeat tap on the same spot cycles to the next one.
      if (PICK_KINDS.includes(kind)) {
        const resolved = resolvePick(kind, index, [px, pz]);
        kind = resolved.kind;
        index = resolved.index;
        if (resolved.stack.length > 1) pickTap = { x: px, z: pz };
      }
      const handle = kind === 'resize' || kind === 'oend';
      if (handle || (kind && kind !== 'none' && isSel(kind, index)) || (inRoom && kind !== 'light' && kind !== 'ac')) {
        const what = handle || isSel(kind, index) ? [kind, index] : ['room', sel.index];
        // The view holds still while something is dragged past the plan's edge.
        if (!view) view = fitBox();
        startDrag(what[0], what[1], ev, el?.dataset.handle);
        gesture = { type: 'drag' };
        return;
      }
      gesture = { type: 'pan', x: ev.clientX, y: ev.clientY, v0: box(), moved: false, kind, index };
    });

    plan.addEventListener('pointermove', (ev) => {
      if (!fingers.has(ev.pointerId)) return;
      fingers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
      if (!gesture) return;
      if (gesture.type === 'drag') { moveDrag(ev); return; }
      if (gesture.type === 'twist') {
        if (fingers.size === 2 && drag?.kind === 'twist') { const [a, b] = [...fingers.values()]; moveTwist(a, b); }
        return;
      }
      const rect = plan.getBoundingClientRect();
      if (gesture.type === 'pinch' && fingers.size === 2) {
        const fit = fitBox();
        const w = clamp(gesture.v0.w * gesture.d0 / Math.max(1, spread()), 1.6, Math.max(fit.w * 2.5, 24));
        const hh = w * rect.height / rect.width;
        const mid = middle();
        view = { x: gesture.at.x - (mid.x - rect.left) * w / rect.width, y: gesture.at.y - (mid.y - rect.top) * hh / rect.height, w, h: hh };
        applyView();
      } else if (gesture.type === 'pan') {
        const dx = ev.clientX - gesture.x;
        const dy = ev.clientY - gesture.y;
        if (!gesture.moved && Math.hypot(dx, dy) < 8) return;
        gesture.moved = true;
        const v = gesture.v0;
        view = { ...v, x: v.x - dx * v.w / rect.width, y: v.y - dy * v.h / rect.height };
        applyView();
      }
    });

    const lift = (ev) => {
      if (!fingers.delete(ev.pointerId)) return;
      if (!gesture) return;
      if (gesture.type === 'drag') {
        // A tap on what is already selected (just added, say) brings up its details; on a stack
        // the second tap reaches the item below first (B2).
        const tapped = ev.type === 'pointerup' && drag && !drag.moved && drag.kind !== 'resize' && drag.kind !== 'oend';
        const moved = drag?.moved;
        endDrag();
        gesture = null;
        if (moved) { pickTap = null; lastTap = null; return; }
        if (tapped && !cycleFromTap(ev) && ui.sheet === 'closed') { haptic('light'); setSheet('peek'); }
        return;
      }
      if (gesture.type === 'twist') {
        // the twist ends with either finger; the one left down does nothing until it lifts
        if (drag) endDrag();
        gesture = fingers.size ? { type: 'done' } : null;
        return;
      }
      if (gesture.type === 'pinch') {
        // One finger stays down: it carries on panning from here.
        const [rest] = [...fingers.values()];
        gesture = rest ? { type: 'pan', x: rest.x, y: rest.y, v0: box(), moved: true } : null;
        return;
      }
      if (gesture.type === 'pan' && !gesture.moved && ev.type === 'pointerup') {
        const { kind, index } = gesture;
        if (cycleFromTap(ev)) { /* the repeat tap already picked the next item */ }
        else if (kind && kind !== 'none' && kind !== 'resize' && kind !== 'oend') { haptic('light'); select({ kind, index }); }
        else if (ui.sheet !== 'closed') closeSheet();
      }
      if (gesture.type !== 'pan' || gesture.moved) { pickTap = null; lastTap = null; }
      gesture = null;
    };
    plan.addEventListener('pointerup', lift);
    plan.addEventListener('pointercancel', lift);

    const ui = {
      sheet: 'closed',
      show3D: false,
      // Something was picked (on the plan, in the list, in 3D): its details come up.
      selected(next) {
        closeModals();
        if (next.kind === 'connections' || next.kind === 'service' || next.kind === 'level') setSheet('full');
        else if (next.kind !== 'home' && ui.sheet === 'closed') setSheet('peek');
      },
      headActions() {
        const nodes = [];
        if (sel.kind === 'furniture' || (sel.kind === 'light' && doc.lights[sel.index]?.type === 'strip')) {
          nodes.push(h('button.p-icon', { 'aria-label': 'Turn 90°', onclick: () => { haptic('light'); rotate(90); } }, icon('rotateCw', 18, 2)));
        }
        if (sel.index != null) {
          nodes.push(h('button.p-icon', { 'aria-label': 'Duplicate', onclick: () => { haptic('light'); duplicate(); } }, icon('duplicate', 18, 2)));
          nodes.push(h('button.p-icon.danger', {
            'aria-label': 'Remove', onclick: () => { haptic('medium'); remove(sel.kind, sel.index); setSheet('closed'); },
          }, icon('trash', 18, 2)));
        }
        nodes.push(h('button.p-icon', { 'aria-label': 'Close details', onclick: closeSheet }, icon('down', 20, 2.2)));
        return h('div.p-head-actions', nodes);
      },
      escape() {
        if ([listSheet, addSheet, confirmSheet].some((el) => el.classList.contains('open'))) { closeModals(); return true; }
        if (ui.sheet !== 'closed') { closeSheet(); return true; }
        return false;
      },
      refresh() {
        doneBtn.textContent = dirty ? tr('Save') : tr('Done');
        doneBtn.classList.toggle('primary', dirty);
        doneBtn.disabled = dirty && !valid;
        undoBtn.disabled = !undo.length;
        redoBtn.disabled = !redo.length;
        // The phone layout has no footer: validation, a newer plan's warnings and the placement
        // hint (B7) show here, above the plan.
        const warning = valid?.warnings?.length ? `⚠ ${warningText(valid.warnings[0])}`
          : placementList.length ? `⚠ ${placementList[0]}${placementList.length > 1 ? ` (+${placementList.length - 1})` : ''}` : '';
        issue.textContent = valid ? warning : status.textContent;
        issue.classList.toggle('show', !valid || Boolean(warning));
      },
    };
    setSheet(sel.kind === 'connections' || sel.kind === 'service' ? 'full' : 'closed');
    phone = ui;
  }

  renderSidebar();
  validate();
  renderPlan();
  renderInspector();
  dirty = false;
  validate();
  schedulePreview(0);
  const onSection = (at) => select(sectionSel(at));
  incoming.openSection = onSection;
  // A plan saved on the other device (the Mac, or the paired iPhone) while this editor is open.
  const onPlanArrived = (config, from) => {
    if (dirty) {
      toast(tf('{from} saved a newer plan. Saving here replaces it.', { from: from || tr('Your other device') }), true);
      return;
    }
    multi = [];
    doc = structuredClone(config);
    for (const key of Object.values(KEYS)) doc[key] ||= [];
    nameInput.value = doc.name || 'Home';
    checkLevel();
    if (sel.index != null && !doc[KEYS[sel.kind]]?.[sel.index]) sel = { kind: 'home' };
    if (sel.kind === 'level' && !levelList().some((l) => l.id === sel.id)) sel = { kind: 'home' };
    touch();
    dirty = false;
    validate();
    toast(tf('Updated from {from}', { from: from || tr('your other device') }));
  };

  flushDraft = () => { if (dirty) writeDraft(); };
  const draft = readDraft();
  if (draft?.doc) {
    if (canon(draft.doc) === baseCanon) clearDraft(); // identical to the stored plan: nothing to recover
    else showDraftBar(draft);
  }

  // house3d: one narrow hook for the headless tests, which cannot drive a file picker. It does
  // exactly what the import button does with the chosen file and nothing more.
  const api = {
    get doc() { return doc; }, get issues() { return placementList.slice(); }, select, validate, tuya, links, phone,
    underlayFile: (file) => loadUnderlayFile(file),
  };

  // house3d: closing the overlay must leave nothing behind. panel-entry calls this before it
  // removes the overlay, and from disconnectedCallback; closeEditor() reaches it through
  // onLeave -> #close. Timers, listeners, observers and the preview world are all released here,
  // so opening and closing the editor repeatedly cannot accumulate any of them.
  function dispose() {
    if (disposed) return;
    disposed = true;
    leaveEditor = null;
    disposePreview = null;
    if (dirty) { try { writeDraft(); } catch { /* private mode */ } }
    flushDraft = null;
    clearTimeout(draftTimer);
    draftTimer = 0;
    clearTimeout(typingTimer);
    typingTimer = 0;
    clearTimeout(previewNap);
    previewNap = 0;
    clearTimeout(previewTimer);
    previewTimer = 0;
    clearTimeout(toast.timer);
    toast.timer = 0;
    // A two-point scale left open owns a bar outside the editor's tree.
    calibrating = null;
    calBar?.remove();
    calBar = null;
    stopLoginPolling();
    try { links.stopPairing?.(); } catch { /* no pairing in progress */ }
    if (liveFrame) { cancelAnimationFrame(liveFrame); liveFrame = 0; }
    for (const id of onceTimers) clearTimeout(id);
    onceTimers.clear();
    for (const off of disposers.splice(0)) { try { off(); } catch { /* the page may be gone */ } }
    for (const observer of observers.splice(0)) { try { observer.disconnect(); } catch { /* already gone */ } }
    releasePreviewCanvas();
    try { world?.dispose(); } catch { /* nothing else to free */ }
    world = null;
    if (window.__editor === api) window.__editor = null;
    if (incoming.openSection === onSection) incoming.openSection = prevOpenSection;
    if (incoming.planArrived === onPlanArrived) incoming.planArrived = prevPlanArrived;
  }

  window.__editor = api;
  post('ready');
  return dispose;
}
