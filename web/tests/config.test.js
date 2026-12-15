import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalize, migrate, underlayOf, surfaceUnder, ConfigError, warningText,
} from '../src/config.js';
import { setLang } from '../src/i18n.js';

const basePlan = () => ({
  version: 1,
  name: 'Unit Home',
  wallHeight: 2.6,
  rooms: [
    { id: 'living', name: 'Living', rect: [0, 0, 5, 4], floor: 'oak' },
  ],
  openings: [
    { type: 'door', from: [2, 4], to: [2.9, 4] },
  ],
  furniture: [],
  lights: [],
  acs: [],
  scenes: [],
});

describe('config.js normalize & migrate', () => {
  it('migrates format 0, 1, and unknown newer format without throwing', () => {
    const raw = basePlan();
    assert.equal(migrate(raw, 0), raw);
    assert.equal(migrate(raw, 1), raw);
    assert.equal(migrate(raw, 99), raw);
  });

  it('throws ConfigError on structural plan errors', () => {
    assert.throws(() => normalize(null), ConfigError);
    assert.throws(() => normalize({ rooms: [] }), ConfigError);
    assert.throws(() => normalize({
      rooms: [{ id: 'a', rect: [0, 0, 0, 3] }],
    }), ConfigError);
    assert.throws(() => normalize({
      rooms: [{ id: 'a', rect: [0, 0, 3, 3] }, { id: 'a', rect: [3, 0, 3, 3] }],
    }), ConfigError);
    assert.throws(() => normalize({
      levels: [{ id: 'g', name: 'Ground' }, { id: 'u', name: 'Up' }],
      rooms: [
        { id: 'a', level: 'g', rect: [0, 0, 3, 3] },
        { id: 'b', partOf: 'a', level: 'u', rect: [3, 0, 2, 2] },
      ],
    }), ConfigError);
  });

  it('warns and falls back on unknown enums instead of failing', () => {
    const raw = basePlan();
    raw.rooms[0].floor = 'marble';
    raw.openings.push({ type: 'arch', from: [0, 0], to: [1, 0] });
    raw.lights.push({ id: 'l1', name: 'UFO', room: 'living', type: 'laser', pos: [1, 1] });
    raw.acs.push({ id: 'ac1', name: 'HeatPump', room: 'living', type: 'radiator', wall: 'up', pos: [2, 0] });

    const cfg = normalize(raw);
    const codes = cfg.warnings.map((w) => w.code);
    assert.ok(codes.includes('unknownFloorKind'));
    assert.ok(codes.includes('unknownOpeningType'));
    assert.ok(codes.includes('unknownLightType'));
    assert.ok(codes.includes('unknownAcType'));
    assert.ok(codes.includes('unknownAcWall'));
    assert.equal(cfg.rooms[0].floor, 'oak');
    assert.equal(cfg.lights[0].type, 'ceiling');
    assert.equal(cfg.acs[0].type, 'ac');
    assert.equal(cfg.acs[0].wall, 'north');

    setLang('zh');
    for (const w of cfg.warnings) {
      assert.ok(warningText(w).length > 0, `empty warningText for ${w.code}`);
    }
    setLang('en');
  });

  it('lifts furniture and floor fixtures including robot vacuum on raised floors', () => {
    const raw = basePlan();
    raw.rooms.push({ id: 'bay', name: 'Bay', partOf: 'living', rect: [0, 4, 2, 1.2], floor: 'stone', floorRaise: 0.4 });
    raw.furniture.push({ type: 'sideboard', pos: [1.0, 4.5], width: 1.4 });
    raw.lights.push(
      { id: 'vac', name: 'Vacuum', room: 'living', type: 'vacuum', pos: [0.5, 4.5] },
      { id: 'lamp', name: 'Table lamp', room: 'living', type: 'table', pos: [1.0, 4.5] },
      { id: 'ceil', name: 'Ceiling', room: 'living', type: 'ceiling', pos: [1.0, 4.5] },
    );

    const cfg = normalize(raw);
    const bayPart = cfg.roomParts.find((p) => p.part === 'bay');
    assert.equal(bayPart.floor, 'stone');
    assert.equal(bayPart.raise, 0.4);
    assert.equal(cfg.furniture[0].y, 0.4);

    const vac = cfg.lights.find((l) => l.id === 'vac');
    assert.equal(vac.floorY, 0.4);

    // Table lamp sits on the sideboard (0.76 + 0.4 = 1.16) and is NOT double-lifted by floorY
    const lamp = cfg.lights.find((l) => l.id === 'lamp');
    assert.equal(lamp.y, 1.16);
    assert.equal(lamp.floorY, undefined);

    const ceil = cfg.lights.find((l) => l.id === 'ceil');
    assert.equal(ceil.floorY, undefined);
  });

  it('handles stacked laundry (valid stack, missing base, loop)', () => {
    const raw = basePlan();
    raw.lights.push(
      { id: 'w1', name: 'Washer', room: 'living', type: 'washer', pos: [1, 1] },
      { id: 'd1', name: 'Dryer', room: 'living', type: 'dryer', pos: [1, 1], stackedOn: 'w1' },
      { id: 'd2', name: 'BadDryer', room: 'living', type: 'dryer', pos: [2, 1], stackedOn: 'missing' },
      { id: 'a', name: 'LoopA', room: 'living', type: 'washer', pos: [3, 1], stackedOn: 'b' },
      { id: 'b', name: 'LoopB', room: 'living', type: 'dryer', pos: [3, 1], stackedOn: 'a' },
    );

    const cfg = normalize(raw);
    const d1 = cfg.lights.find((l) => l.id === 'd1');
    assert.equal(d1.stacked, true);
    assert.equal(d1.y, 0.85);
    const codes = cfg.warnings.map((w) => w.code);
    assert.ok(codes.includes('stackMissing'));
    assert.ok(codes.includes('stackCycle'));
  });

  it('clamps furniture depth & parametric kitchen fields with warnings, and computes cabinet surfaceUnder', () => {
    const raw = basePlan();
    raw.furniture.push(
      {
        type: 'kitchen', pos: [2.5, 0.4], width: 2.4, depth: 9.9,
        uppers: false, counterHeight: 1.5, cooktop: 'wood', sink: 'triple', backsplash: 'yes',
      },
      { type: 'cabinet', family: 'base', pos: [1, 2], width: 1.5, depth: 0.6, height: 0.88 },
      { type: 'cabinet', family: 'wardrobe', pos: [3.5, 2], width: 1.5, depth: 0.6, height: 2.2 },
    );
    const cfg = normalize(raw);
    assert.equal(cfg.furniture[0].depth, 1.0);
    assert.equal(cfg.furniture[0].counterHeight, 1.0);
    assert.equal(cfg.furniture[0].cooktop, 'induction');
    assert.equal(cfg.furniture[0].sink, 'single');
    assert.equal(cfg.furniture[0].uppers, false);

    const codes = cfg.warnings.map((w) => w.code);
    assert.ok(codes.includes('furnitureDepthInvalid'));
    assert.ok(codes.includes('kitchenFieldInvalid'));
    assert.ok(codes.includes('kitchenCooktopInvalid'));
    assert.ok(codes.includes('kitchenSinkInvalid'));
    assert.ok(codes.includes('kitchenBacksplashInvalid'));

    // Base cabinet is a countertop surface; wardrobe is not
    assert.deepEqual(surfaceUnder([1, 2], cfg.furniture), { type: 'cabinet', top: 0.88 });
    assert.equal(surfaceUnder([3.5, 2], cfg.furniture), null);
  });

  it('validates underlay data URLs and ignores invalid ones', () => {
    assert.equal(underlayOf({ src: 'https://evil.example/a.png', x: 0, z: 0, w: 5, h: 4 }), null);
    assert.equal(underlayOf({ src: 'data:image/png;base64,AA==', x: 0, z: 0, w: -1, h: 4 }), null);
    const ok = underlayOf({ src: 'data:image/png;base64,iVBORw0KGgo=', x: 1, z: 2, w: 5, h: 4, opacity: 2 });
    assert.equal(ok.opacity, 1);
    assert.equal(ok.w, 5);
  });
});
