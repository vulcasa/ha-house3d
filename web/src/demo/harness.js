// house3d (M0.5): local dev/test harness for the embedded build (<house3d-card> / <house3d-panel>).
// Mounts the custom element inside a shadow root on a light host body (matching HA's shadow tree
// and catching any leaked text-colour inheritance) and injects a fake `hass`, optionally delayed:
//   /harness.html?delay=150&lang=zh&admin=1&tag=card
import '../panel-entry.js';

const params = new URLSearchParams(location.search);
const delayMs = Math.max(0, Number(params.get('delay')) || 0);
const lang = params.get('lang') || 'zh-Hans';
const isAdmin = params.get('admin') !== '0';
const tag = params.get('tag') === 'panel' ? 'house3d-panel' : 'house3d-card';

const shell = document.getElementById('ha-shell');
const shadow = shell.attachShadow({ mode: 'open' });
const hostStyle = document.createElement('style');
hostStyle.textContent = ':host { display: block; width: 100%; height: 100%; } house3d-card, house3d-panel { display: block; width: 100%; height: 100%; }';
shadow.appendChild(hostStyle);

const card = document.createElement(tag);
if (typeof card.setConfig === 'function') card.setConfig({ type: `custom:${tag}` });
shadow.appendChild(card);

async function makeFakeHass() {
  const demoPlan = await (await fetch(new URL('plans/demo.json', location.href), { cache: 'no-cache' })).json();
  const states = {
    'sun.sun': {
      entity_id: 'sun.sun',
      state: 'below_horizon',
      attributes: { elevation: -12, azimuth: 215 },
    },
  };
  for (const l of demoPlan.lights || []) {
    const id = l.link?.id;
    if (!id || states[id]) continue;
    const domain = id.split('.')[0];
    if (domain === 'light') {
      const caps = l.capabilities || [];
      const modes = caps.includes('color') ? ['color_temp', 'hs'] : caps.includes('temp') ? ['color_temp'] : caps.includes('brightness') ? ['brightness'] : ['onoff'];
      states[id] = {
        entity_id: id,
        state: 'on',
        attributes: {
          friendly_name: l.name,
          supported_color_modes: modes,
          brightness: 180,
          color_mode: modes[0],
          color_temp_kelvin: 3200,
          min_color_temp_kelvin: 2200,
          max_color_temp_kelvin: 6500,
        },
      };
    } else if (domain === 'switch') {
      states[id] = { entity_id: id, state: 'on', attributes: { friendly_name: l.name } };
    } else if (domain === 'vacuum') {
      states[id] = { entity_id: id, state: 'docked', attributes: { friendly_name: l.name, battery_level: 95 } };
    } else if (domain === 'cover') {
      states[id] = { entity_id: id, state: 'open', attributes: { friendly_name: l.name, current_position: 75 } };
    } else if (domain === 'media_player') {
      states[id] = { entity_id: id, state: 'off', attributes: { friendly_name: l.name } };
    }
  }
  for (const a of demoPlan.acs || []) {
    const id = a.link?.id;
    if (!id) continue;
    states[id] = {
      entity_id: id,
      state: 'cool',
      attributes: {
        friendly_name: a.name,
        temperature: 24,
        current_temperature: 26,
        min_temp: 16,
        max_temp: 30,
        hvac_modes: ['off', 'cool', 'heat', 'dry', 'fan_only', 'auto'],
        fan_modes: ['auto', 'low', 'medium', 'high'],
        fan_mode: 'auto',
      },
    };
  }

  const dashboards = {
    'house3d-data': { views: [], house3d_format: 1, house3d_plan: structuredClone(demoPlan) },
    'house3d-scans': { views: [], rev: 1, worker: { id: 'harness-gpu', at: new Date().toISOString().slice(0, 19) }, jobs: [] },
  };
  const listeners = new Set();
  const emitState = () => { for (const fn of listeners) fn({ data: {} }); };
  const calls = [];

  const hass = {
    language: lang,
    locale: { language: lang },
    user: { id: isAdmin ? 'admin' : 'family', name: isAdmin ? 'Admin' : 'Family', is_admin: isAdmin },
    config: { unit_system: { temperature: '°C' } },
    states,
    entities: {},
    devices: {},
    areas: Object.fromEntries((demoPlan.rooms || []).map((r) => [r.id, { area_id: r.id, name: r.name }])),
    connection: {
      connected: true,
      async subscribeEvents(cb) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
    async callService(domain, service, data = {}, target = {}) {
      calls.push({ domain, service, data, target });
      const raw = data.entity_id ?? target.entity_id;
      const ids = Array.isArray(raw) ? raw : raw ? [raw] : [];
      for (const id of ids) {
        if (!states[id]) continue;
        if (service === 'turn_on') states[id] = { ...states[id], state: 'on' };
        else if (service === 'turn_off') states[id] = { ...states[id], state: 'off' };
      }
      emitState();
    },
    async callWS(msg) {
      if (msg.type === 'lovelace/dashboards/list') {
        return Object.keys(dashboards).map((url_path) => ({ id: url_path, url_path, title: url_path }));
      }
      if (msg.type === 'lovelace/dashboards/create') {
        if (!isAdmin) throw { code: 'unauthorized', message: 'Admin only' };
        dashboards[msg.url_path] = dashboards[msg.url_path] || { views: [] };
        return { id: msg.url_path, url_path: msg.url_path };
      }
      if (msg.type === 'lovelace/config') {
        if (!dashboards[msg.url_path]) throw { code: 'config_not_found', message: 'Not found' };
        return structuredClone(dashboards[msg.url_path]);
      }
      if (msg.type === 'lovelace/config/save') {
        if (!isAdmin) throw { code: 'unauthorized', message: 'Admin only' };
        dashboards[msg.url_path] = structuredClone(msg.config);
        return null;
      }
      if (msg.type === 'config/entity_registry/list_for_display') return { entities: [] };
      if (msg.type === 'config/device_registry/list') return [];
      return null;
    },
    async fetchWithAuth() {
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    },
    __calls: calls,
    __dashboards: dashboards,
  };
  return hass;
}

const hass = await makeFakeHass();
window.__HARNESS__ = {
  shell,
  shadow,
  card,
  hass,
  setLanguage(next) {
    hass.language = next;
    hass.locale = { language: next };
    card.hass = { ...hass };
  },
  openEditor: () => window.__HOUSE_ROUTER__?.openEditor?.(),
  openScan: () => window.__HOUSE_ROUTER__?.openScan?.(),
};

if (delayMs > 0) {
  setTimeout(() => { card.hass = hass; }, delayMs);
} else {
  card.hass = hass;
}
