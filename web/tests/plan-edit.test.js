import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  replacePlan, applyOperations, redactPlan, restoreLinks, PlanEditError,
} from '../src/agent/plan-edit.js';

const samplePlan = () => ({
  version: 1,
  name: 'B10 Test Home',
  rooms: [
    { id: 'living', name: 'Living', rect: [0, 0, 5, 4], floor: 'oak' },
    { id: 'bay', name: 'Bay', partOf: 'living', rect: [0, 4, 2, 1.2], floor: 'stone', floorRaise: 0.4 },
  ],
  openings: [{ type: 'door', from: [2, 0], to: [2.9, 0] }],
  furniture: [
    {
      type: 'kitchen', pos: [2.5, 3.6], rot: 180, width: 2.8, depth: 0.65,
      uppers: false, counterHeight: 0.92, counterThickness: 0.05, counterOverhang: 0.04,
      cooktop: 'gas', sink: 'double', backsplash: true,
    },
    {
      type: 'cabinet', family: 'wall', pos: [2.5, 3.75], y: 1.45, rot: 180,
      width: 1.8, depth: 0.35, height: 0.72, color: '#dcd7cd', body: '#c8c3b8', handle: 'knob',
      modules: [{ kind: 'door' }, { kind: 'open', shelves: 2 }],
    },
    { type: 'showerHead', pos: [0.3, 2.0], width: 0.35, height: 2.1, rot: 90 },
    { type: 'showerGlass', pos: [1.0, 2.0], width: 0.9, depth: 0.14, height: 2.0, rot: 0 },
  ],
  lights: [
    {
      id: 'living.main', name: 'Main', room: 'living', type: 'ceiling', pos: [2.5, 2],
      capabilities: ['brightness'], link: { service: 'homeassistant', id: 'light.living_main' },
    },
    { id: 'living.vac', name: 'Vac', room: 'living', type: 'vacuum', pos: [0.8, 4.5], dock: [0.5, 4.5] },
    { id: 'living.curt', name: 'Curtain', room: 'living', type: 'curtain', pos: [2.5, 0], mode: 'center', length: 1.8, height: 1.6 },
    { id: 'living.w', name: 'Washer', room: 'living', type: 'washer', pos: [4.2, 3.2] },
    { id: 'living.d', name: 'Dryer', room: 'living', type: 'dryer', pos: [4.2, 3.2], stackedOn: 'living.w' },
  ],
  acs: [{ id: 'living.t', name: 'Thermo', room: 'living', type: 'thermostat', wall: 'north', pos: [1, 0] }],
  scenes: [],
});

describe('agent/plan-edit.js (B10 round-trip & safety)', () => {
  it('preserves parametric kitchen, wall cabinet y, shower pieces, and links on replacePlan', () => {
    const raw = samplePlan();
    const redacted = redactPlan(raw);
    assert.equal(redacted.lights[0].link, undefined);
    assert.equal(redacted.lights[0].linked, true);

    const { plan } = replacePlan(raw, redacted);
    const k = plan.furniture[0];
    assert.equal(k.uppers, false);
    assert.equal(k.counterHeight, 0.92);
    assert.equal(k.counterThickness, 0.05);
    assert.equal(k.counterOverhang, 0.04);
    assert.equal(k.cooktop, 'gas');
    assert.equal(k.sink, 'double');
    assert.equal(k.backsplash, true);
    assert.equal(k.depth, 0.65);

    const wc = plan.furniture[1];
    assert.equal(wc.y, 1.45);
    assert.equal(wc.family, 'wall');
    assert.equal(wc.handle, 'knob');
    assert.deepEqual(wc.modules, [{ kind: 'door' }, { kind: 'open', shelves: 2 }]);

    // Hardware link is restored from old plan
    assert.deepEqual(plan.lights[0].link, { service: 'homeassistant', id: 'light.living_main' });
    assert.equal(plan.lights[0].linked, undefined);
  });

  it('refuses to drop linked hardware devices on replacePlan or remove_light', () => {
    const raw = samplePlan();
    const dropped = structuredClone(raw);
    dropped.lights = dropped.lights.filter((l) => l.id !== 'living.main');
    assert.throws(() => replacePlan(raw, dropped), PlanEditError);
    assert.throws(() => applyOperations(raw, [{ op: 'remove_light', id: 'living.main' }]), PlanEditError);
  });

  it('supports floorRaise, partOf, device fields, and validates bad kitchen/cabinet values', () => {
    const raw = samplePlan();
    const { plan } = applyOperations(raw, [
      { op: 'add_room', id: 'alcove', name: 'Alcove', partOf: 'living', rect: [5, 0, 1.2, 2], floor: 'tile', floorRaise: 0.2 },
      { op: 'update_room', id: 'bay', floorRaise: 0.45 },
      { op: 'update_light', id: 'living.vac', set: { dock: [0.6, 4.6] } },
      { op: 'update_furniture', index: 0, set: { cooktop: 'none', sink: 'none', uppers: true } },
    ]);
    assert.equal(plan.rooms.find((r) => r.id === 'alcove').floorRaise, 0.2);
    assert.equal(plan.rooms.find((r) => r.id === 'bay').floorRaise, 0.45);
    assert.deepEqual(plan.lights.find((l) => l.id === 'living.vac').dock, [0.6, 4.6]);
    assert.equal(plan.furniture[0].cooktop, 'none');
    assert.equal(plan.furniture[0].uppers, true);

    assert.throws(() => applyOperations(raw, [
      { op: 'update_furniture', index: 0, set: { cooktop: 'coal' } },
    ]), PlanEditError);
    assert.throws(() => applyOperations(raw, [
      { op: 'update_furniture', index: 1, set: { y: -1 } },
    ]), PlanEditError);

    // restoreLinks strips any fabricated link an AI tried to inject
    const forged = structuredClone(raw);
    forged.lights[1].link = { service: 'homeassistant', id: 'vacuum.forged' };
    restoreLinks(forged, raw);
    assert.equal(forged.lights[1].link, undefined);
  });
});
