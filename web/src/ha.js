// house3d: Home Assistant adapter. Replaces House Control's native (Swift) device layer.
//
// The page runs inside Home Assistant (a "Webpage" dashboard or an iframe card on the same
// origin), so it borrows the frontend's live `hass` object from the parent window: no token,
// and state updates arrive through the frontend's own websocket subscription.
// Ported from core/Sources/HouseCore/HomeAssistantService.swift (reading / calls).

const LINK = 'homeassistant';

/** The Home Assistant frontend's `hass`, when this page is framed by it (or handed one). */
export function getHass() {
  if (window.__HASS__) return window.__HASS__;
  try {
    const root = window.parent !== window && window.parent.document.querySelector('home-assistant');
    return root?.hass || null;
  } catch {
    return null; // cross-origin parent: not inside Home Assistant
  }
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const hex = (r, g, b) => '#' + [r, g, b].map((c) => Math.round(clamp(c, 0, 255)).toString(16).padStart(2, '0')).join('');
const rgbOf = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const offline = (s) => !s || s.state === 'unavailable' || s.state === 'unknown';

// The panel's AC modes -> the climate entity's names for them.
function modeTable(hvacModes = []) {
  const out = {};
  for (const [panel, names] of [['cool', ['cool']], ['heat', ['heat']], ['dry', ['dry']],
    ['fan', ['fan_only']], ['auto', ['auto', 'heat_cool']]]) {
    const name = names.find((n) => hvacModes.includes(n));
    if (name) out[panel] = name;
  }
  return out;
}

const FAN_ORDER = ['auto', 'low', 'medium', 'high', 'turbo'];
// Thermostats name their fan modes differently (Sensi: auto / on / Circulate).
const FAN_ALIASES = { auto: ['auto'], low: ['low', 'quiet', 'circulate'], medium: ['medium', 'mid', 'middle'],
  high: ['high', 'on'], turbo: ['turbo', 'top', 'highest', 'strong'] };
function fanTable(fanModes = []) {
  const out = {};
  for (const [panel, names] of Object.entries(FAN_ALIASES)) {
    const name = fanModes.find((m) => names.includes(String(m).toLowerCase()));
    if (name) out[panel] = name;
  }
  return out;
}

// house3d: the status light of a robot vacuum, per state (the store uses the same colours when it
// updates a tile or starts a simulated cleaning run).
export const VACUUM_COLOURS = {
  cleaning: '#6fe3c8', returning: '#ffb347', docked: '#5dff9a', paused: '#ffd166', error: '#ff5a4f', idle: '#8492a6',
};
const VACUUM_STATES = ['docked', 'cleaning', 'returning', 'paused', 'error', 'idle'];

/** HA vacuum state -> { on, mode, battery, color }. `mode` is the raw vacuum state (docked, cleaning…). */
export function vacuumReading(s) {
  if (offline(s)) return null;
  const a = s.attributes || {};
  const mode = VACUUM_STATES.includes(s.state) ? s.state : 'idle';
  const battery = Number.isFinite(a.battery_level) ? a.battery_level
    : Number.isFinite(a.battery) ? a.battery : null;
  return { on: mode === 'cleaning' || mode === 'returning', mode, battery, color: VACUUM_COLOURS[mode] };
}

/** HA cover state -> { on, position (0 closed … 100 open), moving, color }. */
export function coverReading(s) {
  if (offline(s)) return null;
  const a = s.attributes || {};
  const opening = s.state === 'opening';
  const closing = s.state === 'closing';
  const raw = Number.isFinite(a.current_position) ? a.current_position
    : Number.isFinite(a.position) ? a.position : null;
  const position = raw != null ? clamp(raw, 0, 100) : s.state === 'open' ? 100 : 0;
  return {
    on: position > 0 || opening,
    position: Math.round(position),
    moving: opening ? 1 : closing ? -1 : 0,
    color: '#f2d3a0',
  };
}

/** What a light entity can do now, from its `supported_color_modes`: ['brightness', 'temp', 'color']
 *  (that order), or null when the entity does not say (off-line, not a light, no attribute). */
export function lightCapabilities(s) {
  if (offline(s) || !Array.isArray(s.attributes?.supported_color_modes)) return null;
  const modes = s.attributes.supported_color_modes;
  const caps = [];
  if (modes.some((m) => m !== 'onoff')) caps.push('brightness');
  if (modes.includes('color_temp')) caps.push('temp');
  if (modes.some((m) => ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(m))) caps.push('color');
  return caps;
}

/** A climate entity's set-point range in whole °C, or null when it does not report a usable one. */
export function climateRange(s) {
  if (offline(s)) return null;
  const a = s.attributes || {};
  const unit = climateUnit(s.entity_id, s);
  const min = Math.ceil(climateValue(a.min_temp, unit));
  const max = Math.floor(climateValue(a.max_temp, unit));
  return Number.isFinite(min) && Number.isFinite(max) && min < max ? { min, max } : null;
}

/** HA state object -> House Control light patch ({ on, brightness, temp, color }). */
export function lightReading(s) {
  if (offline(s)) return null;
  const a = s.attributes || {};
  if (s.entity_id?.startsWith('media_player.')) return { on: !['off', 'standby'].includes(s.state) }; // on, idle, playing…
  const light = { on: s.state === 'on' };
  if (s.state === 'on' && Number.isFinite(a.brightness)) light.brightness = clamp(a.brightness / 255, 0.05, 1);
  if (a.color_mode === 'color_temp' && Number.isFinite(a.color_temp_kelvin)) {
    light.temp = clamp(a.color_temp_kelvin, 2200, 6500);
    light.color = null;
  } else if (['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(a.color_mode) && Array.isArray(a.rgb_color)) {
    light.color = hex(...a.rgb_color);
  }
  return light;
}

// house3d: the plan is always °C. Home Assistant reports and expects the unit of the install
// (a US one is °F), so every climate value crosses that boundary through these helpers.
const asF = (u) => /(?:°)?\s*F\b|fahrenheit/i.test(String(u || ''));
const asK = (u) => /(?:°)?\s*K\b|kelvin/i.test(String(u || ''));
const toCelsius = (v, unit) => (asF(unit) ? (v - 32) * 5 / 9 : asK(unit) ? v - 273.15 : v);
const fromCelsius = (v, unit) => (asF(unit) ? v * 9 / 5 + 32 : asK(unit) ? v + 273.15 : v);
const round1 = (v) => Math.round(v * 10) / 10;
/** The temperature unit of a climate entity: its own, else the install's, else °C. */
export function climateUnit(entity, stateObj = null) {
  const hass = getHass();
  const unit = stateObj?.attributes?.temperature_unit
    || stateObj?.attributes?.unit_of_measurement
    || hass?.config?.unit_system?.temperature
    || hass?.states?.[entity]?.attributes?.temperature_unit
    || '°C';
  return String(unit);
}
const climateValue = (v, unit) => (Number.isFinite(v) ? round1(toCelsius(v, unit)) : v);

/** HA climate state -> { ac patch, features }. */
export function acReading(s) {
  if (offline(s)) return null;
  const a = s.attributes || {};
  const unit = climateUnit(s.entity_id, s);
  const modes = modeTable(a.hvac_modes);
  const ac = { on: s.state !== 'off' };
  ac.idle = s.state !== 'off' && (a.hvac_action === 'idle' || a.hvac_action === 'off');
  const mode = Object.entries(modes).find(([, n]) => n === s.state)?.[0];
  if (mode) ac.mode = mode;
  if (Number.isFinite(a.temperature)) ac.target = climateValue(a.temperature, unit);
  else if (Number.isFinite(a.target_temp_low) && Number.isFinite(a.target_temp_high)) {
    ac.target = climateValue((a.target_temp_low + a.target_temp_high) / 2, unit);
  }
  if (Number.isFinite(a.current_temperature)) ac.roomTemp = climateValue(a.current_temperature, unit);
  const fans = fanTable(a.fan_modes);
  const fan = Object.entries(fans).find(([, n]) => n === a.fan_mode)?.[0];
  if (fan) ac.fan = fan;
  const swings = a.swing_modes || [];
  if (a.swing_mode && swings.length) ac.swing = a.swing_mode === 'off' ? 'off' : 'swing';
  const presets = a.preset_modes || [];
  if (presets.includes('sleep')) ac.sleep = a.preset_mode === 'sleep';
  if (presets.includes('eco')) ac.eco = a.preset_mode === 'eco';
  const features = {
    modes: ['cool', 'heat', 'dry', 'fan', 'auto'].filter((m) => modes[m]),
    fans: FAN_ORDER.filter((f) => fans[f]),
    swing: swings.includes('off') && swings.length > 1,
    sleep: presets.includes('sleep'),
    eco: presets.includes('eco'),
  };
  return { ac, features };
}

/** A temperature sensor's reading in °C, or null. */
function temperature(s) {
  if (offline(s)) return null;
  const t = Number(s.state);
  if (!Number.isFinite(t)) return null;
  return toCelsius(t, s.attributes?.unit_of_measurement);
}

/** House Control patch -> list of [domain, service, data] Home Assistant service calls. */
// house3d: colour, white and brightness changes fade through the user's own script.light_soft_fade
// (HA scripts.yaml + custom_templates/hall_animations.jinja). It expands groups, walks IKEA KAJPLATS
// bulbs around the band where they show colours as green (kaj_bri / kaj_tr), and steps Tapo L530s,
// which ignore native fades. A native `transition` is never sent from here: it flashes a KAJPLATS
// green and a Tapo ignores it. Without that script: instant, as before.
const FADE_SCRIPT = 'script.light_soft_fade';
const FADE_SECONDS = 0.6;
function hsOfRgb([r, g, b]) {
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, d = mx - mn;
  const [R, G, B] = [r / 255, g / 255, b / 255];
  let h = 0;
  if (d > 0) h = mx === R ? (60 * (G - B) / d + 360) % 360 : mx === G ? 60 * (B - R) / d + 120 : 60 * (R - G) / d + 240;
  return [Math.round(h * 10) / 10, Math.round((mx > 0 ? d / mx : 0) * 1000) / 10];
}
/** The light_soft_fade target for a patch: { hs | kelvin, brightness }, or null for a lamp without colour.
 *  brightness is always sent: the script reads `to.brightness` and stops with an error without it
 *  (a temperature or colour change alone then did nothing). Unchanged = the lamp's current level. */
function fadeTarget(patch, stateObj, rgb, current) {
  const a = stateObj?.attributes || {};
  const t = {};
  if (rgb) t.hs = hsOfRgb(rgb);
  else if (Number.isFinite(patch.temp)) t.kelvin = Math.round(patch.temp);
  else if (stateObj?.state === 'on' && a.color_mode === 'color_temp' && a.color_temp_kelvin) t.kelvin = a.color_temp_kelvin;
  else if (stateObj?.state === 'on' && Array.isArray(a.hs_color) && ['hs', 'xy', 'rgb', 'rgbw', 'rgbww'].includes(a.color_mode)) t.hs = a.hs_color;
  else return null;
  const level = Number.isFinite(patch.brightness) ? patch.brightness
    : Number.isFinite(current?.brightness) ? current.brightness
    : stateObj?.state === 'on' && Number.isFinite(a.brightness) ? a.brightness / 255 : 1;
  t.brightness = Math.max(1, Math.min(255, Math.round(level * 255)));
  return t;
}

export function callsFor(entity, patch, current, stateObj, states = null) {
  const domain = entity.split('.')[0];
  const target = { entity_id: entity };
  const call = (service, data = {}, d = domain) => [d, service, { ...target, ...data }];

  if (domain === 'switch' || domain === 'fan' || domain === 'input_boolean' || domain === 'media_player') {
    if (typeof patch.on !== 'boolean') return [];
    return [call(patch.on ? 'turn_on' : 'turn_off')];
  }
  // house3d: a robot vacuum's `mode` is the action asked for. Starting sets "cleaning"; pausing a
  // run is not "off", so the panel and a tap use these names rather than a plain boolean.
  if (domain === 'vacuum') {
    const byMode = { cleaning: 'start', paused: 'pause', docked: 'return_to_base', idle: 'stop' };
    const service = byMode[patch.mode];
    if (service) return [call(service)];
    if (patch.on === true) return [call('start')];
    if (patch.on === false) return [call('pause')];
    return [];
  }
  // house3d: a curtain's position is the real control; open/close are the two ends of it.
  if (domain === 'cover') {
    if (Number.isFinite(patch.position)) return [call('set_cover_position', { position: Math.round(clamp(patch.position, 0, 100)) })];
    if (patch.on === true) return [call('open_cover')];
    if (patch.on === false) return [call('close_cover')];
    return [];
  }
  if (domain === 'light') {
    if (patch.on === false) return [call('turn_off')];
    const data = {};
    if (Number.isFinite(patch.brightness)) data.brightness_pct = Math.round(patch.brightness * 100);
    if (Number.isFinite(patch.temp)) data.color_temp_kelvin = Math.round(patch.temp);
    const rgb = rgbOf(patch.color);
    if (rgb) data.rgb_color = rgb;
    if (!Object.keys(data).length && patch.on !== true) return [];
    // house3d: a colour / white / brightness change fades (see FADE_SCRIPT); a plain on stays instant
    const fade = Object.keys(data).length && states?.[FADE_SCRIPT] ? fadeTarget(patch, stateObj, rgb, current) : null;
    if (fade) return [['script', 'turn_on', { entity_id: FADE_SCRIPT, variables: { lights: entity, to: fade, seconds: FADE_SECONDS } }]];
    return [call('turn_on', data)];
  }
  if (domain !== 'climate') return [];

  const a = stateObj?.attributes || {};
  const modes = modeTable(a.hvac_modes);
  const fans = fanTable(a.fan_modes);
  const out = [];
  if (patch.on === false) return [call('set_hvac_mode', { hvac_mode: 'off' })];
  if (patch.on === true || patch.mode) {
    // Off, a climate entity forgets its mode: pick heat or cool from the room temperature.
    const wasOff = !stateObj || stateObj.state === 'off';
    const guess = Number.isFinite(current?.roomTemp) && Number.isFinite(current?.target) && current.roomTemp < current.target ? 'heat' : 'cool';
    const mode = patch.mode || (wasOff ? guess : current?.mode) || guess;
    const name = modes[mode] || Object.values(modes)[0];
    if (name) out.push(call('set_hvac_mode', { hvac_mode: name }));
  }
  if (Number.isFinite(patch.target)) {
    // The plan's °C target -> the unit Home Assistant expects for this entity.
    const unit = climateUnit(entity, stateObj);
    out.push(call('set_temperature', { temperature: round1(fromCelsius(patch.target, unit)) }));
  }
  if (patch.fan && fans[patch.fan]) out.push(call('set_fan_mode', { fan_mode: fans[patch.fan] }));
  if (patch.swing) out.push(call('set_swing_mode', { swing_mode: patch.swing === 'off' ? 'off' : 'on' }));
  for (const preset of ['sleep', 'eco']) {
    if (typeof patch[preset] === 'boolean') out.push(call('set_preset_mode', { preset_mode: patch[preset] ? preset : 'none' }));
  }
  return out;
}

/** Which state keys one service call is responsible for, so a failure only rolls those back. */
export function keysForCall(domain, service, data, patch) {
  const keys = [];
  const add = (...k) => { for (const x of k) if (x in patch && !keys.includes(x)) keys.push(x); };
  if (domain === 'script' && service === 'turn_on' && data?.variables) {
    add('on', 'brightness', 'temp', 'color'); // the fade script (FADE_SCRIPT)
  } else if (domain === 'light') {
    if (service === 'turn_off') add('on');
    else {
      if ('brightness_pct' in data) add('brightness');
      if ('color_temp_kelvin' in data) add('temp');
      if ('rgb_color' in data) { add('color'); add('temp'); }
      if (patch.on === true) add('on'); // turn_on without attributes still switches it on
    }
  } else if (domain === 'climate') {
    if (service === 'set_hvac_mode') add('on', 'mode');
    else if (service === 'set_temperature') add('target');
    else if (service === 'set_fan_mode') add('fan');
    else if (service === 'set_swing_mode') add('swing');
    else if (service === 'set_preset_mode') add('sleep', 'eco');
  } else if (['switch', 'fan', 'input_boolean', 'media_player'].includes(domain)) {
    add('on');
  } else if (domain === 'vacuum') {
    add('on', 'mode', 'color');
  } else if (domain === 'cover') {
    add('on', 'position', 'color');
    // open_cover / close_cover move the position too, even though the call carries no number
    if ('on' in patch && !keys.includes('position')) keys.push('position');
  }
  return keys;
}

// ---------- the live link between a plan and Home Assistant ----------

const devices = new Map(); // plan device id -> { kind, entity, sensor }

export function bindPlan(config) {
  devices.clear();
  const ha = (l) => (l?.service === LINK && l.id ? l.id : null);
  for (const l of config.lights) if (ha(l.link)) {
    const kind = l.type === 'vacuum' ? 'vacuum' : l.type === 'curtain' ? 'cover' : 'light';
    devices.set(l.id, { kind, entity: l.link.id });
  }
  for (const a of config.acs) {
    if (ha(a.link) || ha(a.sensor)) devices.set(a.id, { kind: 'ac', entity: ha(a.link), sensor: ha(a.sensor) });
  }
}

export const isLinkedHere = (id) => devices.has(id);

/** Tags a failed service call with the state keys it was responsible for (the store's rollback
 *  reads `detail.failed`) and returns the error. */
function annotate(error, domain, service, data, patch) {
  const failed = keysForCall(domain, service, data, patch);
  if (failed.length && error && typeof error === 'object') {
    const detail = error.detail || {};
    Object.defineProperty(error, 'detail', { value: { ...detail, failed }, configurable: true });
  }
  return error;
}

async function runCalls(hass, calls, patch) {
  for (const [domain, service, data] of calls) {
    const { entity_id, ...rest } = data;
    try {
      await hass.callService(domain, service, rest, { entity_id });
    } catch (error) {
      throw annotate(error, domain, service, data, patch);
    }
  }
}

// house3d (M1.11): "All off", a scene or a room switch fires one command per device in the same
// tick. Commands that become the very same service call (same domain, service and data, only the
// entity differs) are sent as ONE call with `entity_id: [...]`, instead of a request storm. Anything
// more involved (a climate unit's several calls, the fade script) goes the old way, one by one.
const BATCH_DELAY = 0;
const UNBATCHABLE = new Set(['script']);

/** Groups queued single-call commands that differ only in their entity.
 *  items: [{ entity, call: [domain, service, data], patch }] -> [{ domain, service, rest, items }] */
export function groupCalls(items) {
  const groups = new Map();
  for (const item of items) {
    const [domain, service, data] = item.call;
    const { entity_id, ...rest } = data;
    const key = UNBATCHABLE.has(domain) ? `${groups.size}|${item.entity}` : `${domain}.${service}|${JSON.stringify(rest)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, g = { domain, service, rest, items: [] });
    g.items.push(item);
  }
  return [...groups.values()];
}

/** Sends the queue: a group of several entities is one call; if that call fails, each entity is
 *  retried alone so only the devices that really refused are rolled back. */
export async function flushBatch(hass, items) {
  await Promise.all(groupCalls(items).map(async (g) => {
    const one = (item) => runCalls(hass, [item.call], item.patch).then(item.resolve, item.reject);
    if (g.items.length === 1) { await one(g.items[0]); return; }
    const ids = [...new Set(g.items.map((i) => i.entity))];
    try {
      await hass.callService(g.domain, g.service, g.rest, { entity_id: ids });
      for (const item of g.items) item.resolve();
    } catch {
      await Promise.all(g.items.map(one));
    }
  }));
}

let queue = [];
let queueTimer = 0;

/** Sends one store command to Home Assistant. Rejects when HA refuses, so the store rolls back. */
export async function command({ id, patch, state }) {
  const dev = devices.get(id);
  const hass = getHass();
  if (!dev?.entity || !hass) return; // simulated device
  const calls = callsFor(dev.entity, patch, state, hass.states[dev.entity], hass.states);
  if (calls.length !== 1 || UNBATCHABLE.has(calls[0][0])) return runCalls(hass, calls, patch);
  return new Promise((resolve, reject) => {
    queue.push({ entity: dev.entity, call: calls[0], patch, resolve, reject });
    if (queueTimer) return;
    queueTimer = setTimeout(() => {
      const items = queue;
      queue = [];
      queueTimer = 0;
      flushBatch(getHass() || hass, items);
    }, BATCH_DELAY);
  });
}

// house3d: devices to report again at the next poll although their state object is unchanged
// (the store asks once a command has settled, see store.onSettled).
const stale = new Set();
export const resync = (id) => { stale.add(id); };

/** Watches the linked entities and reports their changes as `applyRemote` updates.
 *  Pushes through the frontend's own `state_changed` subscription when the borrowed hass exposes
 *  one; falls back to the 250 ms poll (the demo, a mock) and pauses while the page is hidden. */
export function watch(apply, { interval = 250 } = {}) {
  // house3d: per plan item, not per entity: two items can share one entity (a bike and the plug
  // its charger is on); keyed by entity, only the first of them would hear of a change.
  const seen = new Map(); // item id -> { s, t }: last state objects (the frontend replaces them on change)
  let first = true;
  let stopped = false;
  let poll = 0;
  let unsub = null;
  let subscribing = false;
  let queued = 0;

  const tick = () => {
    if (stopped || document.hidden) return;
    const hass = getHass();
    if (!hass) return;
    const update = { lights: {}, acs: {}, features: {}, caps: {}, ranges: {} };
    let any = false;
    for (const [id, dev] of devices) {
      const s = dev.entity ? hass.states[dev.entity] : null;
      const t = dev.sensor ? hass.states[dev.sensor] : null;
      const last = seen.get(id);
      const forced = stale.delete(id);
      const changed = forced || first || !last || last.s !== s || last.t !== t;
      if (!changed) continue;
      seen.set(id, { s, t });
      if (dev.kind === 'light') {
        const r = lightReading(s);
        if (r) { update.lights[id] = r; any = true; }
        const caps = dev.entity.startsWith('light.') ? lightCapabilities(s) : null;
        if (caps) { update.caps[id] = caps; any = true; }
      } else if (dev.kind === 'vacuum') {
        const r = vacuumReading(s);
        if (r) { update.lights[id] = r; any = true; }
      } else if (dev.kind === 'cover') {
        const r = coverReading(s);
        if (r) { update.lights[id] = r; any = true; }
      } else {
        const r = s ? acReading(s) : null;
        const patch = r ? { ...r.ac } : {};
        const room = temperature(t);
        if (room != null) patch.roomTemp = room;
        if (Object.keys(patch).length) { update.acs[id] = patch; any = true; }
        if (r) update.features[id] = r.features;
        const range = climateRange(s);
        if (range) { update.ranges[id] = range; any = true; }
      }
    }
    first = false;
    if (any) apply(update);
  };

  // A burst of state_changed events becomes one scan.
  const schedule = () => {
    if (queued) return;
    queued = setTimeout(() => { queued = 0; tick(); }, 40);
  };

  const startPoll = () => { if (!poll && !stopped) poll = setInterval(tick, interval); };
  const stopPoll = () => { if (poll) { clearInterval(poll); poll = 0; } };

  const subscribe = () => {
    const conn = getHass()?.connection;
    if (!conn || typeof conn.subscribeEvents !== 'function') { startPoll(); return; }
    if (subscribing || unsub) return;
    subscribing = true;
    conn.subscribeEvents(() => schedule(), 'state_changed')
      .then((off) => {
        subscribing = false;
        if (stopped) { try { off(); } catch { /* gone */ } return; }
        unsub = off;
        stopPoll();
      })
      .catch(() => { subscribing = false; startPoll(); });
  };

  tick();
  subscribe();
  // The demo/mock has no connection object, and a reconnect replaces the subscription: keep an eye
  // on it cheaply instead of polling the whole device map four times a second.
  const health = setInterval(() => {
    const conn = getHass()?.connection;
    if (!conn) { startPoll(); return; }
    if (conn.connected === false && unsub) { try { unsub(); } catch { /* gone */ } unsub = null; }
    if (conn.connected !== false && !unsub) subscribe();
  }, 5000);
  const onVisible = () => { if (!document.hidden) tick(); };
  document.addEventListener('visibilitychange', onVisible);

  return () => {
    stopped = true;
    clearInterval(health);
    clearTimeout(queued);
    stopPoll();
    try { unsub?.(); } catch { /* gone */ }
    document.removeEventListener('visibilitychange', onVisible);
  };
}

// ---------- the editor: Home Assistant's entities, and where the plan is kept ----------

/** Every entity a plan item can link to, in the shape the editor's device pickers expect. */
export function listDevices() {
  const hass = getHass();
  if (!hass) return [];
  const areaOf = (eid) => {
    const e = hass.entities?.[eid];
    const area = e?.area_id || hass.devices?.[e?.device_id]?.area_id;
    return area ? hass.areas?.[area]?.name || area : null;
  };
  const out = [];
  for (const [eid, s] of Object.entries(hass.states)) {
    const reg = hass.entities?.[eid];
    if (reg?.hidden || reg?.entity_category) continue; // config/diagnostic switches etc.
    const domain = eid.split('.')[0];
    const a = s.attributes || {};
    const d = { service: LINK, id: eid, name: a.friendly_name || eid, room: areaOf(eid), online: !offline(s) };
    if (domain === 'light') {
      const modes = a.supported_color_modes || [];
      const caps = lightCapabilities({ ...s, state: 'on' }) || [];
      out.push({ ...d, kind: 'light', capabilities: caps, detail: `light · ${modes.join(', ') || 'on/off'}` });
    } else if (['switch', 'fan', 'input_boolean'].includes(domain)) {
      out.push({ ...d, kind: 'light', capabilities: [], detail: `${domain} · ${a.device_class || 'on/off'}` });
    } else if (domain === 'media_player') {
      out.push({ ...d, kind: 'light', capabilities: [], detail: `media player · ${a.device_class || 'on/off'}` });
    } else if (domain === 'climate') {
      const unit = climateUnit(eid, s);
      out.push({ ...d, kind: 'ac', min: Math.round(climateValue(a.min_temp, unit)), max: Math.round(climateValue(a.max_temp, unit)),
        detail: `climate · ${(a.hvac_modes || []).join(', ')}` });
    } else if (domain === 'vacuum') {
      out.push({ ...d, kind: 'vacuum', detail: `vacuum · ${s.state}` });
    } else if (domain === 'cover') {
      out.push({ ...d, kind: 'curtain', detail: `cover · ${a.device_class || s.state}` });
    } else if (domain === 'sensor' && (a.device_class === 'temperature' || ['°C', '°F'].includes(a.unit_of_measurement))) {
      out.push({ ...d, kind: 'sensor', detail: 'temperature sensor' });
    }
  }
  // alphabetical by name (the area still shows after it in the pickers)
  return out.sort((p, q) => p.name.localeCompare(q.name, undefined, { sensitivity: 'base', numeric: true })
    || p.id.localeCompare(q.id));
}

// The plan lives in Home Assistant itself, in the storage of a dashboard that is not in the
// sidebar ("house3d-data"): shared by every user and device, kept in HA's backups, and only
// an admin can change it. The previous version is kept beside it.
const STORE = 'house3d-data';

// house3d: the format of the stored plan document. It sits beside house3d_plan (never inside it),
// so an older build that only knows house3d_plan keeps reading the plan unchanged. A newer app
// bumps this and adds a case to config.js#migrate.
export const PLAN_FORMAT = 1;

/** Stable JSON (object keys sorted, array order kept) for comparing a plan with the stored one. */
export function canon(value) {
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v).sort()) out[k] = walk(v[k]);
      return out;
    }
    return v;
  };
  return JSON.stringify(walk(value ?? null));
}

/** A save was refused because someone else wrote the plan after this editor loaded it. */
export class PlanConflictError extends Error {
  constructor(message, current) {
    super(message);
    this.name = 'PlanConflictError';
    this.current = current;
  }
}

/** The hidden storage dashboards the app needs. `panel_custom`/HACS installs never run
 *  setup_dashboard.py, so the first save must create its own store instead of failing with
 *  Home Assistant's "Unknown config specified: house3d-data". */
const DASHBOARDS = {
  'house3d-data': { title: 'House 3D (plan storage)', icon: 'mdi:database', require_admin: false },
  'house3d-scans': { title: 'House 3D (scan jobs)', icon: 'mdi:camera', require_admin: true },
};

export async function ensureDashboard(urlPath) {
  const hass = getHass();
  if (!hass?.callWS) return false;
  try {
    const list = await hass.callWS({ type: 'lovelace/dashboards/list' });
    if (Array.isArray(list) && list.some((d) => d.url_path === urlPath)) return true;
    const meta = DASHBOARDS[urlPath] || { title: urlPath, icon: 'mdi:database', require_admin: false };
    await hass.callWS({
      type: 'lovelace/dashboards/create', url_path: urlPath, title: meta.title, icon: meta.icon,
      show_in_sidebar: false, require_admin: meta.require_admin, mode: 'storage',
    });
    return true;
  } catch (error) {
    // A non-admin cannot create it, and a read-only/YAML dashboard cannot be replaced. The caller
    // still tries the write and surfaces Home Assistant's own message.
    console.warn('[house3d] could not ensure dashboard', urlPath, error);
    return false;
  }
}

async function readPlanStore() {
  const hass = getHass();
  if (!hass?.callWS) return null;
  try { return await hass.callWS({ type: 'lovelace/config', url_path: STORE }); } catch { return null; }
}

/** The stored plan, distinguishing "nothing saved yet" from "could not read it". */
export async function loadPlanOutcome() {
  const hass = getHass();
  if (!hass?.callWS) return { plan: null, format: 0, error: null };
  let error = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const cfg = await hass.callWS({ type: 'lovelace/config', url_path: STORE });
      const plan = cfg?.house3d_plan || null;
      // Unversioned stores are the first format; the plan's own "version" is the fallback for a
      // file saved by a build that predates house3d_format.
      const format = Number.isFinite(cfg?.house3d_format) ? cfg.house3d_format
        : Number.isFinite(plan?.version) ? plan.version : 0;
      return { plan, format, error: null };
    } catch (e) {
      error = e;
      if (e?.code === 'config_not_found') return { plan: null, format: 0, error: null }; // first install
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
  return { plan: null, format: 0, error };
}

export async function loadStoredPlan() {
  return (await loadPlanOutcome()).plan;
}

/** When and by whom the stored plan was saved, and whether an older copy exists. */
export async function loadPlanMeta() {
  const cfg = await readPlanStore();
  if (!cfg) return null;
  return { saved: cfg.saved || null, by: cfg.by || null, hasPrevious: Boolean(cfg.house3d_plan_prev) };
}

export async function loadPreviousPlan() {
  return (await readPlanStore())?.house3d_plan_prev || null;
}

export async function saveStoredPlan(plan, { base = null } = {}) {
  const hass = getHass();
  if (!hass?.callWS) throw new Error('Open this page from Home Assistant to save');
  if (!hass.user?.is_admin) throw new Error('Only a Home Assistant admin can change the plan');
  // HACS/panel_custom installs have no setup script: create the hidden store on first save.
  await ensureDashboard(STORE);
  const cfg = await readPlanStore();
  const current = cfg?.house3d_plan || null;
  // Compare and swap: refuse to overwrite a plan that changed since this editor loaded it.
  // The editor passes the canonical string it started from (so a draft can compare it too);
  // a raw plan object is accepted as well. An empty store is not a conflict: the editor was
  // showing the bundled demo plan, which is exactly what stands behind `base`.
  if (base != null && current != null && canon(current) !== (typeof base === 'string' ? base : canon(base))) {
    throw new PlanConflictError('The plan changed elsewhere', current);
  }
  const payload = {
    views: [], house3d_format: PLAN_FORMAT, house3d_plan: plan, house3d_plan_prev: current,
    saved: new Date().toISOString(), by: hass.user?.name || null,
  };
  try {
    await hass.callWS({ type: 'lovelace/config/save', url_path: STORE, config: payload });
  } catch (error) {
    // A dashboard created a moment ago can still race the frontend's registry cache: create it
    // again (idempotent) and retry once, instead of leaving the user with "Unknown config".
    if (!/Unknown config/i.test(String(error?.message || error))) throw error;
    await ensureDashboard(STORE);
    await hass.callWS({ type: 'lovelace/config/save', url_path: STORE, config: payload });
  }
  return { saved: payload.saved, by: payload.by };
}

/** Puts the stored previous plan back, keeping the current one as the new "previous". */
export async function restorePreviousPlan() {
  const hass = getHass();
  if (!hass?.callWS) throw new Error('Open this page from Home Assistant to restore');
  if (!hass.user?.is_admin) throw new Error('Only a Home Assistant admin can change the plan');
  await ensureDashboard(STORE);
  const cfg = await readPlanStore();
  if (!cfg?.house3d_plan_prev) throw new Error('No previous plan is stored');
  const now = new Date().toISOString();
  await hass.callWS({ type: 'lovelace/config/save', url_path: STORE, config: {
    views: [], house3d_format: PLAN_FORMAT, house3d_plan: cfg.house3d_plan_prev, house3d_plan_prev: cfg.house3d_plan,
    saved: now, by: hass.user?.name || null, restored_at: now,
  } });
  return cfg.house3d_plan_prev;
}

/** Marks every linked device for a re-read (after a reconnect). */
export function resyncAll() {
  for (const id of devices.keys()) stale.add(id);
}

/** Reports Home Assistant's connection state; calls back when it flips. Polling is the fallback
 *  for a mock/embedded hass without a `connection` object. */
export function watchConnection(cb, { interval = 2000 } = {}) {
  let last = null;
  const read = () => {
    if (document.hidden) return;
    const hass = getHass();
    const online = Boolean(hass) && (hass.connection ? hass.connection.connected !== false : true);
    if (online !== last) { last = online; cb(online); }
  };
  const onVisible = () => { if (!document.hidden) read(); };
  read();
  const timer = setInterval(read, interval);
  document.addEventListener('visibilitychange', onVisible);
  return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
}

// ---------- groups: HA entities that list member entities (light groups, group.*) ----------

/** The plan's devices grouped the way Home Assistant groups them: [{ id, name, members }]. */
export function findGroups(config) {
  const hass = getHass();
  if (!hass) return [];
  const planOf = new Map(); // entity -> every plan item linked to it (a bike and its charger's plug share one)
  for (const l of config.lights) if (l.link?.service === LINK && l.link.id) planOf.set(l.link.id, [...(planOf.get(l.link.id) || []), l.id]);
  const expand = (eid, seen = new Set()) => {
    if (seen.has(eid)) return [];
    seen.add(eid);
    const m = hass.states[eid]?.attributes?.entity_id;
    return Array.isArray(m) ? m.flatMap((x) => expand(x, seen)) : [eid];
  };
  const out = [];
  for (const [eid, s] of Object.entries(hass.states)) {
    if (!Array.isArray(s.attributes?.entity_id)) continue;
    if (!['light', 'switch', 'group', 'fan', 'media_player'].includes(eid.split('.')[0])) continue;
    const members = [...new Set(expand(eid).flatMap((e) => planOf.get(e) || []))];
    if (members.length >= 2) out.push({ id: eid, name: s.attributes.friendly_name || eid, members });
  }
  // smaller groups first: they are the specific ones
  return out.sort((a, b) => a.members.length - b.members.length || a.name.localeCompare(b.name));
}

/** Switches a whole group in Home Assistant (members report back through watch()). */
export async function setGroup(entity, on) {
  const hass = getHass();
  if (!hass) return;
  const domain = entity.split('.')[0] === 'group' ? 'homeassistant' : entity.split('.')[0];
  await hass.callService(domain, on ? 'turn_on' : 'turn_off', {}, { entity_id: entity });
}

/** Calls back with Home Assistant's sun ({ azimuth, elevation, state }) whenever it moves. */
export function watchSun(cb, { interval = 5000 } = {}) {
  let last = null;
  const tick = () => {
    if (document.hidden) return;
    const s = getHass()?.states?.['sun.sun'];
    if (!s || s === last) return;
    last = s;
    cb({ azimuth: Number(s.attributes.azimuth), elevation: Number(s.attributes.elevation), state: s.state });
  };
  const onVisible = () => { if (!document.hidden) tick(); };
  tick();
  const t = setInterval(tick, interval);
  document.addEventListener('visibilitychange', onVisible);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
}

// ---------- media players (TV / soundbar sheets) ----------

/** The live Home Assistant state of an entity, or null. */
export const entityState = (entity) => getHass()?.states?.[entity] || null;

/** house3d: the HA device model behind an entity ('' if unknown), e.g. to spot IKEA KAJPLATS bulbs. */
export function deviceModel(entity) {
  const hass = getHass();
  return hass?.devices?.[hass?.entities?.[entity]?.device_id]?.model || '';
}

/** Calls a media_player service on an entity (volume, mute, source, sound mode, play/pause…). */
export async function mediaCall(entity, service, data = {}) {
  const hass = getHass();
  if (!hass) throw new Error('Not connected to Home Assistant');
  await hass.callService('media_player', service, data, { entity_id: entity });
}

/** Any Home Assistant service on an entity (remote.send_command, script.…). */
export async function serviceCall(domain, service, data = {}, entity = null) {
  const hass = getHass();
  if (!hass) throw new Error('Not connected to Home Assistant');
  await hass.callService(domain, service, data, entity ? { entity_id: entity } : undefined);
}

/** Live state of every presence sensor in the plan: cb(id, { present, moving, distance (m), inBed }). */
export function watchPresence(config, cb, { interval = 500 } = {}) {
  const items = config.lights.filter((l) => l.type === 'presence' && (l.presence || l.inBed));
  if (!items.length) return () => {};
  const last = new Map();
  const on = (s) => s?.state === 'on';
  const tick = () => {
    if (document.hidden) return;
    const st = getHass()?.states;
    if (!st) return;
    for (const l of items) {
      const dist = st[l.distance];
      let m = dist ? Number(dist.state) : NaN;
      const unit = dist?.attributes?.unit_of_measurement;
      if (unit === 'cm') m /= 100; else if (unit === 'mm') m /= 1000; else if (unit === 'ft') m *= 0.3048;
      const s = { present: on(st[l.presence]), moving: on(st[l.moving]), distance: Number.isFinite(m) ? Math.round(m * 20) / 20 : null,
        inBed: on(st[l.inBed]) };
      const key = JSON.stringify(s);
      if (last.get(l.id) !== key) { last.set(l.id, key); cb(l.id, s); }
    }
  };
  const onVisible = () => { if (!document.hidden) tick(); };
  tick();
  const t = setInterval(tick, interval);
  document.addEventListener('visibilitychange', onVisible);
  return () => { clearInterval(t); document.removeEventListener('visibilitychange', onVisible); };
}
