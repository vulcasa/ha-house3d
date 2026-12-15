import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
globalThis.location = { search: '' };
globalThis.document = {
  hidden: false,
  documentElement: { dataset: {}, classList: { contains: () => false } },
  addEventListener() {},
  removeEventListener() {},
};

const { groupCalls, flushBatch, lightCapabilities, climateRange } = await import('../src/ha.js');
const { createStore } = await import('../src/store.js');
const { normalize } = await import('../src/config.js');

const item = (entity, call, patch = { on: false }) => {
  const o = { entity, call, patch };
  o.promise = new Promise((resolve, reject) => { o.resolve = resolve; o.reject = reject; });
  return o;
};
const off = (e) => item(e, ['light', 'turn_off', { entity_id: e }]);

describe('M1.11 batched service calls', () => {
  it('groups calls that differ only in their entity', () => {
    const groups = groupCalls([
      off('light.a'), off('light.b'),
      item('light.c', ['light', 'turn_on', { entity_id: 'light.c', brightness_pct: 50 }]),
      item('light.d', ['light', 'turn_on', { entity_id: 'light.d', brightness_pct: 50 }]),
      item('light.e', ['light', 'turn_on', { entity_id: 'light.e', brightness_pct: 80 }]),
      item('light.f', ['script', 'turn_on', { entity_id: 'script.x', variables: { lights: 'light.f' } }]),
      item('light.g', ['script', 'turn_on', { entity_id: 'script.x', variables: { lights: 'light.f' } }]),
    ]);
    assert.deepEqual(groups.map((g) => g.items.length), [2, 2, 1, 1, 1]);
  });

  it('sends one call with an entity list per group', async () => {
    const sent = [];
    const hass = { callService: async (d, s, data, target) => { sent.push([d, s, data, target]); } };
    const items = ['light.a', 'light.b', 'light.c'].map(off);
    await flushBatch(hass, items);
    await Promise.all(items.map((i) => i.promise));
    assert.deepEqual(sent, [['light', 'turn_off', {}, { entity_id: ['light.a', 'light.b', 'light.c'] }]]);
  });

  it('retries one by one when the batch fails, so only the refusing device rolls back', async () => {
    const sent = [];
    const hass = {
      callService: async (d, s, data, target) => {
        sent.push(target.entity_id);
        if (Array.isArray(target.entity_id) || target.entity_id === 'light.bad') throw new Error('refused');
      },
    };
    const items = ['light.a', 'light.bad', 'light.c'].map(off);
    await flushBatch(hass, items);
    const out = await Promise.allSettled(items.map((i) => i.promise));
    assert.deepEqual(out.map((o) => o.status), ['fulfilled', 'rejected', 'fulfilled']);
    assert.deepEqual(out[1].reason.detail.failed, ['on']);
    assert.equal(sent.length, 4);
  });
});

describe('M1.7 live capabilities and ranges', () => {
  it('reads capabilities from supported_color_modes', () => {
    assert.equal(lightCapabilities({ state: 'unavailable', attributes: {} }), null);
    assert.equal(lightCapabilities({ state: 'on', attributes: {} }), null);
    assert.deepEqual(lightCapabilities({ state: 'on', attributes: { supported_color_modes: ['onoff'] } }), []);
    assert.deepEqual(lightCapabilities({ state: 'off', attributes: { supported_color_modes: ['color_temp', 'xy'] } }), ['brightness', 'temp', 'color']);
  });

  it('reads the set-point range in whole degrees C', () => {
    window.__HASS__ = { config: { unit_system: { temperature: '°C' } }, states: {} };
    assert.deepEqual(climateRange({ entity_id: 'climate.a', state: 'cool', attributes: { min_temp: 16, max_temp: 30 } }), { min: 16, max: 30 });
    assert.deepEqual(climateRange({ entity_id: 'climate.a', state: 'cool', attributes: { min_temp: 61, max_temp: 86, temperature_unit: '°F' } }), { min: 17, max: 30 });
    assert.equal(climateRange({ entity_id: 'climate.a', state: 'cool', attributes: {} }), null);
  });

  it('applyRemote refreshes plan capabilities and ranges, but leaves plain switches alone', () => {
    const config = normalize({
      version: 1, name: 'Live', wallHeight: 2.6,
      rooms: [{ id: 'r', name: 'R', rect: [0, 0, 4, 4], floor: 'oak' }],
      lights: [
        { id: 'r.lamp', name: 'Lamp', room: 'r', type: 'table', pos: [1, 1], capabilities: ['brightness', 'temp', 'color'] },
        { id: 'r.plug', name: 'Plug', room: 'r', type: 'table', pos: [2, 2], capabilities: [] },
      ],
      acs: [{ id: 'r.ac', name: 'AC', room: 'r', pos: [3, 0], min: 16, max: 30 }],
      furniture: [],
    });
    const store = createStore(config);
    try {
      let events = 0;
      store.on(() => { events++; });
      store.applyRemote({
        caps: { 'r.lamp': ['brightness', 'temp'], 'r.plug': ['brightness'] },
        ranges: { 'r.ac': { min: 18, max: 28 } },
      });
      assert.deepEqual(store.lightCfg.get('r.lamp').capabilities, ['brightness', 'temp']);
      assert.deepEqual(store.lightCfg.get('r.plug').capabilities, []);
      assert.equal(store.acCfg.get('r.ac').min, 18);
      assert.equal(store.acCfg.get('r.ac').max, 28);
      assert.ok(events > 0);
      events = 0;
      store.applyRemote({ caps: { 'r.lamp': ['brightness', 'temp'] }, ranges: { 'r.ac': { min: 18, max: 28 } } });
      assert.equal(events, 0, 'unchanged values must not re-render');
    } finally {
      store.dispose();
    }
  });
});
