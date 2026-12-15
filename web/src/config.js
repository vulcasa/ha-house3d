import { loadPlanOutcome, getHass, PLAN_FORMAT } from './ha.js';
import { tr, t } from './i18n.js';
// house3d B3/B9: the furniture depth catalogue and the kitchen parameters live with the 3D builders,
// so normalize(), the plan surfaces and the inspector all use the same defaults and ranges.
import { FURNITURE_DEPTH, KITCHEN_SPEC, COOKTOPS, SINKS, kitchenOf, depthOf } from './three/furniture.js';
// house3d CABINET (docs/CABINET.zh-CN.md): the same pure layout the 3D builder draws, for the
// countertop surfaces small devices stand on and for the warnings normalize() reports.
import { cabinetLayout, cabinetSurfaceTop, cabinetIssues } from './three/cabinet.js';
// house3d (HACS): the demo plan travels inside the JavaScript bundle. A HACS frontend install
// downloads only house3d.js, so there is no plans/demo.json next to it; the first launch must
// not depend on a fetch that would 404. The normal build imports the same file, so all builds
// show the same demo and the public copy stays the source of truth.
import demoPlan from '../public/plans/demo.json' with { type: 'json' };

// Loads and normalises a floor plan ("home.json"). Everything the 3D scene and the UI
// know about the apartment comes from this one document, so swapping the file swaps the home.

const LIGHT_TYPES = ['ceiling', 'pendant', 'spots', 'floor', 'table', 'strip',
  'switch', 'outlet', 'ceilingFan', 'fan', 'tv', 'soundbar', 'speaker', 'appliance', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan',
  'vacuum', 'curtain'];
// house3d: wall plates (a smart or plain wall switch, a smart plug / outlet) and "dumb" devices
// (no smart chip of their own: a ceiling fan, a TV, a plain lamp...). A dumb device names the
// plate (or smart plug) that powers it in "poweredBy"; it shows that plate's on/off state, and
// tapping it in 3D highlights that plate.
export const PLATE_TYPES = ['switch', 'outlet'];
// house3d: lamps whose colour Home Assistant cannot change show a fixed "led" colour in 3D:
// a number = white of that warmth (Kelvin), a "#rrggbb" string = that colour. Default 3000 K.
export const LED_TYPES = ['ceiling', 'pendant', 'spots', 'floor', 'table', 'strip', 'ceilingFan'];
export const hasFixedColour = (l) => LED_TYPES.includes(l.type) && !(l.type === 'ceilingFan' && l.hasLight === false)
  && !(l.capabilities || []).some((c) => c === 'color' || c === 'temp');
export const ledState = (l) => (typeof l.led === 'string' && /^#[0-9a-f]{6}$/i.test(l.led)
  ? { color: l.led } : { temp: Number.isFinite(l.led) ? Math.min(6500, Math.max(2200, l.led)) : 3000, color: null });
export const DEVICE_TYPES = ['ceilingFan', 'fan', 'tv', 'soundbar', 'speaker', 'appliance', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan',
  'vacuum', 'curtain'];
// house3d: smart devices that are simulated (and controllable) even before they are linked, unlike
// a dumb fan or TV that only follows a plate. They are still not lamps: All on/off and scenes leave
// them alone, and they stay out of the "lights on" count.
const SMART_DEVICE_TYPES = ['vacuum', 'curtain'];
export const VACUUM_MODES = ['docked', 'cleaning', 'returning', 'paused', 'error', 'idle'];
export const CURTAIN_MODES = ['center', 'left', 'right'];
// house3d: fixtures that stand on the floor, so a room's raised floor lifts the whole model.
const FLOOR_FIXTURES = new Set(['floor', 'floorFan', 'fan', 'appliance', 'washer', 'dryer', 'fridge', 'bike', 'vacuum']);
// house3d: stacked laundry. A washer or dryer may stand on the other one: its "stackedOn" names the
// unit below it, and only its height comes from the stack (X/Z stay independent). Its y is the lower
// unit's height; three/lights.js draws the unit 2 cm higher, on the stacking kit in the gap.
export const LAUNDRY_TYPES = ['washer', 'dryer'];
export const LAUNDRY_HEIGHT = 0.85;
const PLATE_Y = { switch: 1.2, outlet: 0.3 };

// house3d: furniture tops (metres, matching three/furniture.js) that small devices stand on.
const SURFACE_TOP = {
  coffeeTable: 0.4, tv: 0.46, tvStand: 0.46, nightstand: 0.5, sideboard: 0.76, desk: 0.76, diningSet: 0.76,
  dresser: 0.84, vanity: 0.86, kitchen: (f) => kitchenOf(f).counterHeight, island: 0.93, fridge: 1.92,
  bookshelf: (f) => f.height ?? 1.8, wardrobe: (f) => f.height ?? 2.1,
  // house3d CABINET: only a base / sideboard / vanity is a worktop; a wardrobe or wall unit is not.
  cabinet: (f) => cabinetSurfaceTop(f),
};
// B3/B9: the default top sizes; a piece with a `depth` uses that instead (the builder draws to it).
const SURFACE_SIZE = { coffeeTable: 0.58, tv: 0.4, tvStand: 0.4, nightstand: 0.4, sideboard: 0.42, desk: 0.65, diningSet: 0.95,
  dresser: 0.45, vanity: 0.5, kitchen: 0.62, island: 0.86, fridge: 0.68, bookshelf: 0.32, wardrobe: 0.6 };
const SURFACE_W = { nightstand: 0.46, fridge: 0.7, coffeeTable: 1.1, tv: 1.7, tvStand: 1.5, sideboard: 1.6, desk: 1.4,
  diningSet: 1.8, dresser: 1.3, vanity: 1, kitchen: 3, island: 2, bookshelf: 1, wardrobe: 1.6 };
// Devices that rest on a surface, and how high their own "y" sits above it.
export const RESTING = { presence: () => 0.025, soundbar: () => 0.035, tv: (l) => 0.03 + (l.length ?? 1.25) * 0.29, table: () => 0, appliance: () => 0, speaker: () => 0.1, floorFan: () => 0 };

/** The highest furniture top under a point: { type, top } or null. Rotated footprints count.
 *  house3d: `raiseOf(f)` gives a piece's raised floor (normalize passes it while the plan is still
 *  raw; a normalized config already carries it as `f.y`), so a table on a raised platform is
 *  reported at the height a lamp on it really stands. */
export function surfaceUnder([px, pz], furniture = [], level = null, raiseOf = null) {
  let best = null;
  for (const f of furniture) {
    if (!(f.type in SURFACE_TOP) || !Array.isArray(f.pos) || (level && f.level && f.level !== level)) continue;
    // house3d CABINET: a family default may be the only width/depth on the item.
    const w = (f.width ?? (f.type === 'cabinet' ? cabinetLayout(f).width : SURFACE_W[f.type])) + 0.04;
    const d = (depthOf(f) ?? SURFACE_SIZE[f.type]) + 0.04;
    const t = ((f.rot || 0) * Math.PI) / 180;
    const dx = px - f.pos[0];
    const dz = pz - f.pos[1];
    const lx = dx * Math.cos(t) - dz * Math.sin(t);
    const lz = dx * Math.sin(t) + dz * Math.cos(t);
    if (Math.abs(lx) > w / 2 || Math.abs(lz) > d / 2) continue;
    const base = typeof SURFACE_TOP[f.type] === 'function' ? SURFACE_TOP[f.type](f) : SURFACE_TOP[f.type];
    if (base == null) continue; // house3d CABINET: a wardrobe / wall unit is not a surface
    const top = base + (raiseOf ? raiseOf(f) : (Number.isFinite(f.y) ? f.y : 0));
    if (!best || top > best.top) best = { type: f.type, top };
  }
  return best;
}

// The wall of a room nearest to a point: where a plate goes, and which way it faces. Only the
// room's real walls count: its outline as one shape (edges between its own parts are not walls)
// minus "open" edges and doors.
function snapToWall([px, pz], parts, openings = []) {
  const inside = (x, z) => parts.some((r) => x > r.x && x < r.x + r.w && z > r.z && z < r.z + r.d);
  const gap = (x, z) => openings.some((o) => (o.type === 'open' || o.type === 'door')
    && x >= Math.min(o.from[0], o.to[0]) - 0.01 && x <= Math.max(o.from[0], o.to[0]) + 0.01
    && z >= Math.min(o.from[1], o.to[1]) - 0.01 && z <= Math.max(o.from[1], o.to[1]) + 0.01);
  let best = null;
  const STEP = 0.05;
  for (const r of parts) {
    // [start, end, fixed coordinate, axis, outward normal, rot facing into the room]
    const edges = [
      [r.x, r.x + r.w, r.z, 'x', [0, -1], 0], [r.x, r.x + r.w, r.z + r.d, 'x', [0, 1], 180],
      [r.z, r.z + r.d, r.x, 'z', [-1, 0], 90], [r.z, r.z + r.d, r.x + r.w, 'z', [1, 0], -90],
    ];
    for (const [a0, a1, c, axis, [nx, nz], rot] of edges) {
      for (let t = a0 + 0.1; t <= a1 - 0.1 + 1e-6; t += STEP) {
        const [x, z] = axis === 'x' ? [t, c] : [c, t];
        if (inside(x + nx * 0.06, z + nz * 0.06) || gap(x, z)) continue; // not a wall here
        const d = Math.hypot(px - x, pz - z);
        if (!best || d < best.d) best = { d, pos: [Math.round(x * 1000) / 1000, Math.round(z * 1000) / 1000], rot };
      }
    }
  }
  return best;
}
const WALLS = ['north', 'south', 'east', 'west'];

// house3d: a photo or scan of the real floor plan, drawn under the rooms to trace over. Metres for
// its place and size (x/z = its top-left corner, w/h = how big it is), and the picture itself is a
// data URL so it travels inside the plan (and through Home Assistant's config store) with no
// second file to lose. Optional and additive: a plan written before this has no underlay and draws
// exactly as before, and any reader that does not know the field ignores it.
export const UNDERLAY_MAX_BYTES = 1.5 * 1024 * 1024;
const UNDERLAY_SRC = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;
// A data URL is 4/3 of the decoded file plus a short header: bound the string, not the file.
const UNDERLAY_MAX_CHARS = Math.ceil((UNDERLAY_MAX_BYTES * 4) / 3) + 256;

/** The underlay a plan carries, validated; null when there is none or it cannot be drawn. */
export function underlayOf(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.src !== 'string') return null;
  const src = raw.src.trim();
  if (src.length > UNDERLAY_MAX_CHARS || !UNDERLAY_SRC.test(src)) return null;
  const x = Number(raw.x);
  const z = Number(raw.z);
  const w = Number(raw.w);
  const h = Number(raw.h);
  if (![x, z, w, h].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  const opacity = Number(raw.opacity);
  return {
    src, x, z, w, h,
    opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.05, opacity)) : 0.55,
    hidden: raw.hidden === true,
    locked: raw.locked === true,
  };
}

export class ConfigError extends Error {}

export const LIGHT_KINDS = LIGHT_TYPES;

// A lamp or an AC is real when it is linked to a device of a connected platform:
// `link: { service, id }` (Home Assistant, Philips Hue, Apple Home) or, for Smart Life,
// `tuya: { deviceId }`. An AC's `sensor: { service, id }` is a thermometer for its room.
export const LINK_FIELDS = ['tuya', 'link', 'sensor'];

export function linkOf(d) {
  if (d?.link?.service && d.link.id) return { service: d.link.service, id: d.link.id };
  if (d?.tuya?.deviceId) return { service: 'smartlife', id: d.tuya.deviceId };
  return null;
}

export const isLinked = (d) => Boolean(linkOf(d));

/** The platforms House Control can link to, in the order the editor lists them. */
export const SERVICES = {
  smartlife: { name: 'Smart Life', short: 'Smart Life' },
  homeassistant: { name: 'Home Assistant', short: 'Home Assistant' },
  hue: { name: 'Philips Hue', short: 'Hue' },
  homekit: { name: 'Apple Home', short: 'Apple Home' },
};
export const FLOOR_KINDS = ['oak', 'walnut', 'tile', 'stone'];

// A home on several floors lists them in "levels", lowest first: [{ id, name, wallHeight? }].
// Rooms, furniture and openings say which one they are on with "level"; lamps and ACs are on
// their room's. Without "levels" (or without "level" on an item) everything is on the first.
export const SLAB = 0.3; // thickness of the floor between two levels, metres

// house3d: a room's floor can be raised (a bay window, a step-up platform). "floorRaise" is in
// metres, default 0, and must stay below the level's wall height: the walls start at the level
// floor and keep their full height, so a floor level with the ceiling would leave no room.
export const RAISE_GAP = 0.05; // metres a raised floor must stay under the wall height

/** A raise clamped to what a room whose walls are `wallHeight` tall can hold (0 when unknown). */
export function clampFloorRaise(value, wallHeight = 2.6) {
  const v = Number(value);
  if (!Number.isFinite(v) || v <= 0) return 0;
  return Math.min(v, Math.max(0, (Number.isFinite(wallHeight) ? wallHeight : 2.6) - RAISE_GAP));
}

export function levelsOf(raw) {
  const list = Array.isArray(raw?.levels) ? raw.levels.filter((l) => l && typeof l.id === 'string' && l.id) : [];
  return list.length ? list : [{ id: 'main', name: 'Ground floor' }];
}

// house3d: bring a stored plan from an older (or newer) format up to the shape this build reads.
// The switch is deliberately a pass-through today: format 1 is the first versioned format, and an
// unversioned plan already has its shape. A future format adds a case here instead of changing
// every reader; an unknown newer format is passed through so normalize() can warn about what it
// cannot draw instead of refusing to open the plan.
export function migrate(plan, format) {
  if (!plan || typeof plan !== 'object') return plan;
  switch (Number(format) || 0) {
    case 0: // before house3d_format existed: same shape as 1
    case PLAN_FORMAT:
      return plan;
    default:
      return plan;
  }
}

/** The human text of one warning collected by normalize() (in the current language). */
const WARNING_TEXT = {
  unknownLightType: 'Light "{name}" has an unknown type "{type}"; drawing it as a ceiling light.',
  unknownAcType: 'Air conditioner "{name}" has an unknown type "{type}"; drawing it as a wall unit.',
  unknownFloorKind: 'Room "{name}" has an unknown floor "{floor}"; using oak.',
  unknownOpeningType: 'Opening {n} has an unknown type "{type}"; drawing it as a door.',
  unknownAcWall: 'Air conditioner "{name}" has an unknown wall "{wall}"; putting it on the north wall.',
  floorRaiseInvalid: 'Room "{name}" has an invalid raised floor ({value} m); using {used} m.',
  underlayIgnored: 'The floor-plan image could not be used (not an image data URL, over 1.5 MB, or missing its size), so it is left out.',
  stackMissing: '"{name}" is stacked on "{on}", which is not a washer or dryer in its room; standing it on the floor.',
  stackCycle: '"{name}" is stacked in a loop; standing it on the floor.',
  furnitureDepthInvalid: 'Furniture "{name}" has an invalid depth ({value} m); using {used} m.',
  kitchenFieldInvalid: 'Kitchen "{name}": {field} ({value}) is out of range; using {used}.',
  kitchenUppersInvalid: 'Kitchen "{name}": "uppers" must be true or false; showing the wall cabinets.',
  kitchenCooktopInvalid: 'Kitchen "{name}" has an unknown cooktop "{value}"; using an induction hob.',
  kitchenSinkInvalid: 'Kitchen "{name}" has an unknown sink "{value}"; using a single basin.',
  kitchenBacksplashInvalid: 'Kitchen "{name}": "backsplash" must be true or false; leaving it off.',
  // house3d CABINET (docs/CABINET.zh-CN.md): reading is lenient, saving keeps every value as typed.
  unknownCabinetFamily: 'Cabinet "{name}" has an unknown family "{family}"; drawing it as a wardrobe.',
  cabinetFieldInvalid: 'Cabinet "{name}": {field} ({value} m) is out of range; using {used} m.',
  cabinetTopInvalid: 'Cabinet "{name}": "top" must be a colour like "#3a3d42" or false; using the family default.',
  cabinetHandleInvalid: 'Cabinet "{name}": "handle" must be bar, knob or none; using a bar handle.',
  cabinetModulesInvalid: 'Cabinet "{name}": "modules" must be a list of door, drawer and open slices; using the family default front.',
  cabinetModuleLimit: 'Cabinet "{name}" has more than {max} modules; showing the first {max}.',
  cabinetModuleInvalid: 'Cabinet "{name}": module {n} has an unknown kind "{kind}"; drawing it as a door.',
  cabinetModuleWidthInvalid: 'Cabinet "{name}": module {n} has an invalid width; the front splits evenly.',
  cabinetModuleCountInvalid: 'Cabinet "{name}": module {n} has an invalid {field} value ({value}); using {used}.',
};
export function warningText(warning) {
  const key = WARNING_TEXT[warning?.code];
  return key ? t(key, warning) : '';
}

// The inspector's labels for the numeric kitchen fields, so a warning names the field like the form.
const KITCHEN_FIELD_LABEL = {
  counterHeight: 'Counter height', counterThickness: 'Counter thickness', counterOverhang: 'Counter overhang',
};

/** A copy of the demo plan that came with the bundle. The editor edits the plan it loads, so
 *  never hand out the imported module object itself. */
function bundledDemoPlan() {
  return typeof structuredClone === 'function' ? structuredClone(demoPlan) : JSON.parse(JSON.stringify(demoPlan));
}

// The plan exactly as written on disk (the editor works on this form).
export async function loadRawConfig() {
  const boot = window.__HOUSE_BOOT__;
  if (boot?.config) return boot.config;
  // house3d: the plan saved in Home Assistant wins over the bundled one (unless ?plan= asks).
  if (!new URLSearchParams(location.search).get('plan')) {
    // Only an empty store falls back to the demo plan. A store we could not read (HA restarting,
    // a rejected request) must not silently show a house the user does not live in.
    const { plan: stored, format, error } = await loadPlanOutcome();
    if (stored) return migrate(stored, format);
    if (error && getHass()) {
      throw new ConfigError(t('Could not read the plan from Home Assistant: {error}', { error: error.message || error.code || error }));
    }
  }
  const plan = (boot?.plan !== 'custom' && boot?.plan) || new URLSearchParams(location.search).get('plan') || 'demo';
  // house3d (HACS): the first launch (nothing stored yet) and ?plan=demo use the demo plan that
  // was compiled into this module. HACS installs only house3d.js, so fetching plans/demo.json
  // there would be a 404 and the demo would never appear.
  if (plan === 'demo') return migrate(bundledDemoPlan(), demoPlan.version ?? 0);
  // panel-entry publishes the panel.js directory (e.g. /local/house3d/): a URL relative to the
  // current page would resolve against the dashboard route (/house-3d/plans/...) instead.
  const base = window.__HOUSE3D_BASE__ || './';
  const res = await fetch(`${base}plans/${plan}.json`, { cache: 'no-cache' }); // HA serves /local with a 31-day cache
  if (!res.ok) throw new ConfigError(t('Plan "{plan}" not found (HTTP {status})', { plan, status: res.status }));
  try {
    const raw = await res.json();
    return migrate(raw, raw.version ?? 0);
  } catch (e) {
    throw new ConfigError(t('Plan "{plan}" is not valid JSON: {error}', { plan, error: e.message }));
  }
}

export async function loadConfig() {
  return normalize(await loadRawConfig());
}

function need(cond, msg) {
  if (!cond) throw new ConfigError(msg);
}

const isPoint = (p) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);

export function normalize(raw) {
  need(raw && typeof raw === 'object', t('Plan must be a JSON object'));
  need(Array.isArray(raw.rooms) && raw.rooms.length > 0, t('Plan needs at least one room in "rooms"'));

  // house3d: a plan written by a newer version may name an enum this build does not know. That is
  // not a reason to refuse it: fall back to the closest safe value and collect a warning, so the
  // editor can open, show what it cannot draw exactly, and save a repair. Structural problems
  // (a missing rect, an unknown room) still throw: those cannot be drawn at all.
  const warnings = [];
  const warn = (code, vars) => warnings.push({ code, ...vars });

  const ids = new Set();
  const unique = (id, what) => {
    need(typeof id === 'string' && id, t('{what} is missing an "id"', { what: tr(what) }));
    need(!ids.has(id), t('Duplicate id "{id}"', { id }));
    ids.add(id);
  };

  const wallHeight = raw.wallHeight ?? 2.6;
  const levelIds = new Set();
  let elevation = 0;
  const levels = levelsOf(raw).map((l) => {
    need(!levelIds.has(l.id), t('Duplicate floor id "{id}"', { id: l.id }));
    levelIds.add(l.id);
    const H = Number.isFinite(l.wallHeight) && l.wallHeight > 0 ? l.wallHeight : wallHeight;
    const level = { id: l.id, name: l.name || l.id, wallHeight: H, elevation };
    elevation += H + SLAB;
    return level;
  });
  const ground = levels[0].id;
  const levelOf = (item, what) => {
    if (item.level == null) return ground;
    need(levelIds.has(item.level), t('{what} is on unknown floor "{level}"', { what, level: item.level }));
    return item.level;
  };

  // house3d: an L-shaped (or any non-rectangular) room is its main rectangle plus "parts":
  // rooms with "partOf": "<main room id>". A part is drawn as floor of the main room, no wall
  // is drawn between the two, and lights use the main room's id. `rooms` has one entry per
  // main room (its bounding box); `roomParts` has every rectangle with its main room's id.
  // A part keeps its own `raise`, which is how a bay window is one room with a step-up alcove.
  // house3d: a room's floor can be raised (a bay window, a step-up platform). Normalize clamps it
  // below its level's wall height so the 3D model always has walls and a ceiling, and warns when a
  // plan asked for something it cannot draw exactly.
  const roomWallHeight = (levelId) => levels.find((l) => l.id === levelId)?.wallHeight ?? wallHeight;
  const roomParts = [];
  const rawRooms = raw.rooms.map((r) => {
    unique(r.id, 'A room');
    need(Array.isArray(r.rect) && r.rect.length === 4 && r.rect.every(Number.isFinite),
      t('Room "{id}" needs "rect": [x, z, width, depth]', { id: r.id }));
    const [x, z, w, d] = r.rect;
    need(w > 0 && d > 0, t('Room "{id}" has an empty rect', { id: r.id }));
    const floor = FLOOR_KINDS.includes(r.floor) ? r.floor : 'oak';
    if (r.floor != null && !FLOOR_KINDS.includes(r.floor)) {
      warn('unknownFloorKind', { name: r.name || r.id, floor: String(r.floor) });
    }
    const level = levelOf(r, t('Room "{id}"', { id: r.id }));
    const H = roomWallHeight(level);
    let raise = 0;
    if (r.floorRaise != null && r.floorRaise !== '') {
      const value = Number(r.floorRaise);
      const cap = Math.max(0, H - RAISE_GAP);
      if (Number.isFinite(value) && value >= 0 && value < H) raise = value;
      else {
        raise = Number.isFinite(value) ? Math.min(Math.max(value, 0), cap) : 0;
        warn('floorRaiseInvalid', { name: r.name || r.id, value: Number.isFinite(value) ? value : String(r.floorRaise),
          used: Math.round(raise * 100) / 100 });
      }
    }
    raise = Math.round(raise * 1000) / 1000;
    return { id: r.id, partOf: r.partOf || null, name: r.name || r.id, x, z, w, d,
      floor, level, raise, hidden: r.hidden === true, active: r.active !== false,
      showHuman: r.showHuman !== false };
  });
  const mains = new Map(rawRooms.filter((r) => !r.partOf).map((r) => [r.id, r]));
  for (const r of rawRooms) {
    const main = r.partOf ? mains.get(r.partOf) : r;
    need(main, t('Room "{id}" is part of unknown room "{room}"', { id: r.id, room: r.partOf }));
    // A part is another rectangle of the same floor; adopting the main room's floor silently would
    // delete the part from its own floor without a word.
    need(!r.partOf || main.level === r.level, t('Room "{id}" is part of "{main}", which is on another floor', { id: r.id, main: r.partOf }));
    roomParts.push({ id: main.id, part: r.id, name: main.name, x: r.x, z: r.z, w: r.w, d: r.d,
      // house3d B1: a part keeps its own flooring; a raised stone bay must not render the main room's oak.
      floor: r.floor, level: main.level, active: main.active, raise: r.raise });
  }
  const rooms = [...mains.values()].map((m) => {
    const ps = roomParts.filter((p) => p.id === m.id);
    const minX = Math.min(...ps.map((p) => p.x));
    const minZ = Math.min(...ps.map((p) => p.z));
    const maxX = Math.max(...ps.map((p) => p.x + p.w));
    const maxZ = Math.max(...ps.map((p) => p.z + p.d));
    return { id: m.id, name: m.name, x: minX, z: minZ, w: maxX - minX, d: maxZ - minZ, floor: m.floor, level: m.level, hidden: m.hidden,
      active: m.active, showHuman: m.showHuman, raise: m.raise };
  });
  // The raise in force at a point: the highest of the room rectangles under it (a piece that
  // straddles the step stands on the higher side, which is the predictable choice on a plan).
  const raiseAt = ([px, pz], levelId = null) => {
    let best = 0;
    for (const p of roomParts) {
      if (levelId && p.level !== levelId) continue;
      if (px >= p.x - 1e-6 && px <= p.x + p.w + 1e-6 && pz >= p.z - 1e-6 && pz <= p.z + p.d + 1e-6) {
        best = Math.max(best, p.raise || 0);
      }
    }
    return best;
  };
  const roomIds = new Set(rooms.map((r) => r.id));
  const mainOf = new Map(rawRooms.map((r) => [r.id, r.partOf || r.id])); // a part's lamps belong to its main room
  const roomLevel = new Map(rooms.map((r) => [r.id, r.level]));

  const openings = (raw.openings || []).map((o, i) => {
    need(isPoint(o.from) && isPoint(o.to), t('Opening #{n} needs "from" and "to" points', { n: i + 1 }));
    need(o.from[0] === o.to[0] || o.from[1] === o.to[1], t('Opening #{n} must be axis-aligned', { n: i + 1 }));
    const known = ['door', 'open', 'window'];
    const type = known.includes(o.type) ? o.type : 'door';
    if (o.type != null && !known.includes(o.type)) warn('unknownOpeningType', { n: i + 1, type: String(o.type) });
    return { type, from: o.from, to: o.to, sill: o.sill ?? 0.85, head: o.head ?? 2.1, level: levelOf(o, t('Opening #{n}', { n: i + 1 })) };
  });

  const lights = (raw.lights || []).map((l0) => {
    const l = { ...l0, room: mainOf.get(l0.room) ?? l0.room };
    unique(l.id, 'A light');
    need(roomIds.has(l.room), t('Light "{id}" refers to unknown room "{room}"', { id: l.id, room: l.room }));
    need(isPoint(l.pos), t('Light "{id}" needs "pos": [x, z]', { id: l.id }));
    // house3d: an unknown fixture type (a plan from a newer version) is drawn as a plain ceiling
    // light; the editor keeps the original value in the plan, so saving it does not lose the type.
    const type = LIGHT_TYPES.includes(l.type) ? l.type : 'ceiling';
    if (!LIGHT_TYPES.includes(l.type)) {
      warn('unknownLightType', { name: l.name || l.id, type: l.type == null ? '—' : String(l.type) });
    }
    const item = { ...l, type };
    return {
      ...item,
      name: item.name || item.id,
      rot: item.rot || 0,
      capabilities: item.capabilities || [], // plain smart plugs: on/off only
      level: roomLevel.get(item.room),
      ...house3dKind(item, roomLevel.get(item.room)),
    };
  });
  // Dumb devices must name a real plate or lamp as their power source.
  const lightIds = new Set(lights.map((l) => l.id));
  for (const l of lights) {
    need(!l.poweredBy || lightIds.has(l.poweredBy), t('"{id}" is powered by unknown "{by}"', { id: l.id, by: l.poweredBy }));
    need(l.poweredBy !== l.id, t('"{id}" cannot power itself', { id: l.id }));
  }

  // house3d: stacked laundry. `stackedOn` names the washer / dryer under this one; its height is the
  // lower unit's height plus the stacking kit, and nothing else moves (X/Z stay independent). A
  // target that is missing, in another room or not a washer / dryer, and a loop of stacks, are
  // left out with a warning: the plan still opens and the unit stands on the floor.
  const laundry = lights.filter((l) => LAUNDRY_TYPES.includes(l.type));
  if (laundry.some((l) => l.stackedOn != null)) {
    const byId = new Map(laundry.map((l) => [l.id, l]));
    const below = new Map(); // upper id -> lower id, only the stacks that can be drawn
    for (const l of laundry) {
      if (l.stackedOn == null) continue;
      const base = byId.get(l.stackedOn);
      if (!base || base.room !== l.room) {
        warn('stackMissing', { name: l.name, on: String(l.stackedOn) });
        continue;
      }
      below.set(l.id, base.id);
    }
    // A loop (A on B, B on A) cannot give either unit a height: leave all of it on the floor.
    const loop = new Set();
    for (const l of laundry) {
      if (!below.has(l.id) || loop.has(l.id)) continue;
      const path = [];
      const seen = new Map();
      let cur = l.id;
      while (below.has(cur) && !seen.has(cur)) { seen.set(cur, path.length); path.push(cur); cur = below.get(cur); }
      if (seen.has(cur)) for (const id of path.slice(seen.get(cur))) loop.add(id);
    }
    for (const id of loop) {
      warn('stackCycle', { name: byId.get(id).name });
      below.delete(id);
    }
    const heights = new Map();
    const heightOf = (l) => {
      if (heights.has(l.id)) return heights.get(l.id);
      const own = Number.isFinite(l.y) ? l.y : 0;
      const base = below.has(l.id) ? byId.get(below.get(l.id)) : null;
      const y = base ? heightOf(base) + LAUNDRY_HEIGHT : own;
      heights.set(l.id, y);
      return y;
    };
    for (const l of laundry) {
      if (!below.has(l.id)) continue;
      l.y = heightOf(l);
      l.stacked = true;
    }
  }

  // house3d: what a light entry really is (lamp, wall plate or dumb device), and where a plate sits.
  // Fixtures that stand on the floor get `floorY` (the room's raised floor); the model is lifted as
  // a whole, so its own y stays "above the floor". Wall plates, ACs and ceiling fittings get none.
  function house3dKind(l, level) {
    const plate = PLATE_TYPES.includes(l.type);
    const linked = Boolean(l.link?.id || l.tuya?.deviceId);
    const out = { plate, dumb: !plate && !linked && !SMART_DEVICE_TYPES.includes(l.type)
        && (Boolean(l.poweredBy) || DEVICE_TYPES.includes(l.type)),
      device: DEVICE_TYPES.includes(l.type), poweredBy: l.poweredBy || null };
    const raise = raiseAt(l.pos, level);
    if (plate) {
      out.capabilities = [];
      const at = snapToWall(l.pos, roomParts.filter((r) => r.id === l.room), openings);
      if (at && at.d < 0.6) { out.pos = at.pos; out.rot = at.rot; }
      out.y = l.y ?? PLATE_Y[l.type];
    }
    if (out.dumb || out.device) out.capabilities = [];
    if (l.type === 'tv') out.color = l.color || '#7fb0ff';
    if (l.type === 'washer') out.color = l.color || '#9cc8ff';   // running: a cool-lit drum
    if (l.type === 'dryer') out.color = l.color || '#ffb27a';    // running: a warm one
    if (l.type === 'bike') out.color = l.color || '#5dff9a';     // charging: the battery's LEDs
    // Standing on furniture: sit on its top (unless the plan says "ySnap": false). The top already
    // includes the furniture's own raised floor, so these devices are not lifted a second time.
    if (RESTING[l.type] && l.ySnap !== false) {
      const s = surfaceUnder(l.pos, raw.furniture || [], level, (f) => raiseAt(f.pos, level));
      if (s) { out.surface = s; out.y = Math.round((s.top + RESTING[l.type](l)) * 1000) / 1000; }
    }
    // Floor-standing fixtures, and a table lamp / speaker without furniture to stand on. A piece
    // already resting on furniture keeps the furniture's top (which includes its raised floor);
    // lifting it again would double the raise.
    const feet = FLOOR_FIXTURES.has(l.type) || (l.type === 'table' || l.type === 'speaker');
    if (feet && !out.surface && raise > 0) out.floorY = raise;
    return out;
  }

  const acs = (raw.acs || []).map((a0) => {
    const a = { ...a0, room: mainOf.get(a0.room) ?? a0.room };
    unique(a.id, 'An AC');
    need(roomIds.has(a.room), t('AC "{id}" refers to unknown room "{room}"', { id: a.id, room: a.room }));
    need(isPoint(a.pos), t('AC "{id}" needs "pos": [x, z]', { id: a.id }));
    // house3d: unknown type / wall from a newer plan fall back instead of blocking the save.
    const type = a.type === 'thermostat' ? 'thermostat' : 'ac';
    if (a.type != null && !['ac', 'thermostat'].includes(a.type)) {
      warn('unknownAcType', { name: a.name || a.id, type: String(a.type) });
    }
    const wall = WALLS.includes(a.wall) ? a.wall : 'north';
    if (!WALLS.includes(a.wall)) warn('unknownAcWall', { name: a.name || a.id, wall: a.wall == null ? '—' : String(a.wall) });
    return { ...a, name: a.name || a.id, type, wall, y: a.y ?? (type === 'thermostat' ? 1.5 : 2.2),
      min: a.min ?? 16, max: a.max ?? 30, level: roomLevel.get(a.room) };
  });

  const scenes = (raw.scenes || []).map((s) => {
    unique(s.id, 'A scene');
    return { id: s.id, name: s.name || s.id, icon: s.icon || 'sun', lights: s.lights || {}, acs: s.acs || {}, toggle: s.toggle === true };
  });

  const furniture = (raw.furniture || []).map((f, i) => {
    const level = levelOf(f, t('Furniture #{n}', { n: i + 1 }));
    // Stairs climb to the floor above unless told otherwise.
    const H = levels.find((l) => l.id === level).wallHeight;
    const item = f.type === 'stairs' && f.height == null ? { ...f, level, height: H + SLAB } : { ...f, level };
    // house3d: furniture stands on its room's raised floor (stairs stay anchored to the level floor,
    // so a landing keeps lining up with the floor above). An explicit "y" is already a height above
    // that floor and is left alone.
    const raise = Array.isArray(f.pos) ? raiseAt(f.pos, level) : 0;
    if (raise > 0 && f.type !== 'stairs' && f.y == null) item.y = raise;
    // house3d B3: a depth-aware piece gets its depth materialised, clamped to the catalogue range.
    // An absent value is the catalogue depth, so an old plan keeps exactly the look it had.
    const depthSpec = FURNITURE_DEPTH[f.type];
    if (depthSpec) {
      if (f.depth == null || f.depth === '') {
        item.depth = depthSpec.value;
      } else {
        const value = Number(f.depth);
        const usable = Number.isFinite(value) && value > 0;
        item.depth = usable
          ? Math.round(Math.min(depthSpec.max, Math.max(depthSpec.min, value)) * 1000) / 1000
          : depthSpec.value;
        if (!usable || value < depthSpec.min || value > depthSpec.max) {
          warn('furnitureDepthInvalid', {
            name: f.name || f.id || f.type,
            value: usable ? value : String(f.depth),
            used: item.depth,
          });
        }
      }
    }
    // house3d B9: the kitchen's parametric worktop, hob and sink. Missing fields become today's
    // values; invalid ones are clamped (or fall back to the closest known enum) with a warning.
    if (f.type === 'kitchen') {
      const name = f.name || f.id || f.type;
      for (const [key, spec] of Object.entries(KITCHEN_SPEC)) {
        if (f[key] == null || f[key] === '') continue;
        const value = Number(f[key]);
        if (!Number.isFinite(value) || value < spec.min || value > spec.max) {
          warn('kitchenFieldInvalid', {
            name,
            field: tr(KITCHEN_FIELD_LABEL[key]),
            value: Number.isFinite(value) ? value : String(f[key]),
            used: kitchenOf(f)[key],
          });
        }
      }
      if (f.uppers != null && typeof f.uppers !== 'boolean') {
        warn('kitchenUppersInvalid', { name });
      } else if (f.uppers == null && f.upper != null && typeof f.upper !== 'boolean') {
        warn('kitchenUppersInvalid', { name });
      }
      if (f.cooktop != null && !COOKTOPS.includes(f.cooktop)) {
        warn('kitchenCooktopInvalid', { name, value: String(f.cooktop) });
      }
      if (f.sink != null && !SINKS.includes(f.sink)) {
        warn('kitchenSinkInvalid', { name, value: String(f.sink) });
      }
      if (f.backsplash != null && typeof f.backsplash !== 'boolean') {
        warn('kitchenBacksplashInvalid', { name });
      }
      Object.assign(item, kitchenOf(f));
    }
    // house3d CABINET: validate and warn, never rewrite the plan's own values. The builder clamps
    // every number and falls back per family, so a hand-written or AI-written cabinet still draws.
    if (f.type === 'cabinet') {
      const name = f.name || f.id || f.type;
      for (const issue of cabinetIssues(f)) {
        const vars = { ...issue.vars };
        if (vars.field) vars.field = tr(vars.field);
        warn(issue.code, { name, ...vars });
      }
    }
    return item;
  });

  const box = (rs) => ({
    minX: Math.min(...rs.map((r) => r.x)),
    minZ: Math.min(...rs.map((r) => r.z)),
    maxX: Math.max(...rs.map((r) => r.x + r.w)),
    maxZ: Math.max(...rs.map((r) => r.z + r.d)),
  });
  // A floor with no rooms yet borrows the outline of the whole home.
  const all = box(rooms);
  for (const l of levels) {
    const own = rooms.filter((r) => r.level === l.id);
    l.bounds = own.length ? box(own) : all;
  }

  // house3d: the floor-plan image is optional; a broken or oversized one is left out with a warning
  // so the rest of the plan still opens and stays saveable.
  let underlay = null;
  if (raw.underlay != null) {
    underlay = underlayOf(raw.underlay);
    if (!underlay) warn('underlayIgnored', {});
  }

  return {
    name: raw.name || 'Home',
    wallHeight,
    interiorWallHeight: raw.interiorWallHeight ?? 1.25,
    camera: { azimuth: raw.camera?.azimuth ?? 34, elevation: raw.camera?.elevation ?? 47 },
    outdoorTemp: raw.outdoorTemp ?? 27,
    north: Number.isFinite(raw.north) ? raw.north : 0, // house3d: true north, ° clockwise from the plan's up
    underlay,
    levels,
    rooms,
    roomParts,
    openings,
    furniture,
    lights,
    acs,
    scenes,
    bounds: all,
    warnings,
  };
}
