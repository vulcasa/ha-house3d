import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Minimal DOM globals so browser-oriented modules can be imported cleanly in Node.
globalThis.window = globalThis;
globalThis.location = { search: '' };
globalThis.document = {
  hidden: false,
  documentElement: { dataset: {}, classList: { contains: () => false } },
  addEventListener() {},
  removeEventListener() {},
};

const {
  lightReading, acReading, vacuumReading, coverReading, callsFor, keysForCall,
} = await import('../src/ha.js');
const { timerNow, shortLeft, longLeft, spoken } = await import('../src/timers.js');
const { createStore } = await import('../src/store.js');
const { normalize } = await import('../src/config.js');
const { setLang } = await import('../src/i18n.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('ha.js readings, unit conversion, and rollback keys', () => {
  beforeEach(() => {
    window.__HASS__ = {
      config: { unit_system: { temperature: '°C' } },
      states: {},
    };
  });

  it('parses light, vacuum, and cover states', () => {
    assert.equal(lightReading({ state: 'unavailable' }), null);
    const l = lightReading({
      entity_id: 'light.lamp', state: 'on',
      attributes: { brightness: 128, color_mode: 'color_temp', color_temp_kelvin: 3200 },
    });
    assert.equal(l.on, true);
    assert.ok(Math.abs(l.brightness - 128 / 255) < 1e-6);
    assert.equal(l.temp, 3200);
    assert.equal(l.color, null);

    const v = vacuumReading({ state: 'cleaning', attributes: { battery_level: 78 } });
    assert.equal(v.on, true);
    assert.equal(v.mode, 'cleaning');
    assert.equal(v.battery, 78);

    const c = coverReading({ state: 'open', attributes: { current_position: 45 } });
    assert.equal(c.on, true);
    assert.equal(c.position, 45);
    assert.equal(c.moving, 0);
  });

  it('converts climate readings and set_temperature across °F and °C boundaries', () => {
    const fState = {
      entity_id: 'climate.living',
      state: 'cool',
      attributes: {
        temperature_unit: '°F',
        hvac_modes: ['off', 'cool', 'heat'],
        temperature: 77,
        current_temperature: 80.6,
        fan_modes: ['auto', 'high'],
        fan_mode: 'high',
      },
    };
    const { ac } = acReading(fState);
    assert.equal(ac.on, true);
    assert.equal(ac.mode, 'cool');
    assert.equal(ac.target, 25);
    assert.equal(ac.roomTemp, 27);
    assert.equal(ac.fan, 'high');

    const calls = callsFor('climate.living', { target: 25 }, ac, fState);
    assert.deepEqual(calls, [['climate', 'set_temperature', { entity_id: 'climate.living', temperature: 77 }]]);
  });

  it('routes FADE_SCRIPT calls and returns accurate keysForCall rollback keys', () => {
    const patch = { on: true, brightness: 0.6, temp: 3000 };
    const states = { 'script.light_soft_fade': { state: 'off' } };
    const calls = callsFor('light.desk', patch, { brightness: 0.8 }, { state: 'on', attributes: { brightness: 200 } }, states);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], 'script');
    assert.deepEqual(keysForCall(calls[0][0], calls[0][1], calls[0][2], patch).sort(), ['brightness', 'on', 'temp']);

    const vacCalls = callsFor('vacuum.bot', { mode: 'docked' }, {}, null);
    assert.deepEqual(vacCalls, [['vacuum', 'return_to_base', { entity_id: 'vacuum.bot' }]]);
    assert.deepEqual(keysForCall('vacuum', 'return_to_base', {}, { mode: 'docked' }), ['mode']);

    const covCalls = callsFor('cover.curtain', { position: 60 }, {}, null);
    assert.deepEqual(covCalls, [['cover', 'set_cover_position', { entity_id: 'cover.curtain', position: 60 }]]);
    assert.deepEqual(keysForCall('cover', 'open_cover', {}, { on: true }).sort(), ['on', 'position']);
  });
});

describe('timers.js formatting and countdown detection', () => {
  it('formats durations cleanly in EN and ZH', () => {
    assert.equal(shortLeft(45), '45s');
    assert.equal(shortLeft(125), '3m');
    assert.equal(shortLeft(3720), '1h02');
    assert.equal(longLeft(3725), '1:02:05');

    setLang('en');
    assert.equal(spoken(3900), '1 h 5 min');
    setLang('zh');
    assert.equal(spoken(3900), '1 小时 5 分');
    setLang('en');
  });

  it('picks the soonest active countdown across tplink, countdown, and automation', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    const st = {
      'switch.plug': { state: 'on', last_changed: '2026-12-15T11:50:00Z' },
      'switch.plug_auto_off_enabled': { state: 'on' },
      'sensor.plug_auto_off_at': { state: '2026-12-15T12:10:00Z' },
      'number.plug_turn_off_in': { state: '20' },
      'number.plug_timer': { state: '180', last_updated: '2026-12-15T11:59:00Z', attributes: { unit_of_measurement: 's' } },
    };
    const src = {
      entity: 'switch.plug',
      tplink: { at: 'sensor.plug_auto_off_at', enabled: 'switch.plug_auto_off_enabled', minutes: 'number.plug_turn_off_in' },
      countdown: 'number.plug_timer',
      autos: [],
    };
    const active = timerNow(src, st, now);
    assert.ok(active);
    assert.equal(active.how, 'Timer');
    assert.equal(active.left, 120);
  });
});

describe('store.js lifecycle & i18n dictionary coverage', () => {
  it('createStore() exposes dispose() and clears intervals cleanly', () => {
    const cfg = normalize({
      name: 'Store Home',
      rooms: [{ id: 'r1', name: 'Room', rect: [0, 0, 4, 4] }],
      lights: [{ id: 'l1', name: 'Lamp', room: 'r1', type: 'ceiling', pos: [2, 2], capabilities: ['brightness'] }],
      acs: [{ id: 'ac1', name: 'AC', room: 'r1', wall: 'north', pos: [2, 0] }],
    });
    const store = createStore(cfg);
    let events = 0;
    store.on(() => { events++; });
    store.setLight('l1', { on: true, brightness: 0.5 });
    assert.equal(store.state.lights.l1.on, true);
    assert.equal(events, 1);
    store.dispose();
    // Listeners cleared after dispose
    store.setLight('l1', { on: false });
    assert.equal(events, 1);
  });

  it('has zero missing ZH translations for WARNING_TEXT, TYPE_LABEL, and tr/t/tf calls', () => {
    const i18n = fs.readFileSync(path.join(ROOT, 'src/i18n.js'), 'utf8');
    const zhStart = i18n.indexOf('const ZH = {');
    const zhEnd = i18n.indexOf('\n};', zhStart);
    const zhBlock = i18n.slice(zhStart, zhEnd);
    const keys = new Set();
    for (const m of zhBlock.matchAll(/^\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s*:/gm)) {
      keys.add(m[1] || m[2] || m[3]);
    }

    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      return e.isDirectory() ? walk(full) : full.endsWith('.js') ? [full] : [];
    });

    const missing = [];
    for (const file of walk(path.join(ROOT, 'src'))) {
      if (file.endsWith('i18n.js')) continue;
      const txt = fs.readFileSync(file, 'utf8');
      for (const m of txt.matchAll(/\b(?:tf|t|tr)\(\s*'([^']+)'/g)) {
        if (!keys.has(m[1]) && !m[1].startsWith('⚠ ')) missing.push(`${path.relative(ROOT, file)}: ${m[1]}`);
      }
    }
    assert.deepEqual(missing, []);
  });
});
