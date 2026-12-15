import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CABINET_FAMILIES, cabinetLayout, cabinetFootprint, cabinetSurfaceTop,
  cabinetIssues, cabinetDefaultItem, buildCabinet,
} from '../src/three/cabinet.js';

describe('three/cabinet.js', () => {
  it('computes defaults for every family and clamps extreme dimensions', () => {
    for (const family of Object.keys(CABINET_FAMILIES)) {
      const def = cabinetDefaultItem(family);
      const L = cabinetLayout(def);
      assert.equal(L.family, family);
      assert.deepEqual(cabinetFootprint(def), [L.width, L.depth]);
      const sumW = L.modules.reduce((s, m) => s + m.w, 0);
      assert.ok(Math.abs(sumW - L.width) < 1e-6, `${family} module widths sum to width`);
    }

    const clamped = cabinetLayout({ family: 'wardrobe', width: 99, depth: 0.01, height: 0.1, plinth: 0.9 });
    assert.equal(clamped.width, 3.6);
    assert.equal(clamped.depth, 0.2);
    assert.equal(clamped.height, 0.3);
    assert.ok(clamped.plinth <= clamped.height - 0.2 + 1e-6);
  });

  it('splits modules evenly unless every slice carries a positive weight', () => {
    const even = cabinetLayout({
      family: 'wardrobe', width: 1.8,
      modules: [{ kind: 'door', w: 0.6 }, { kind: 'drawer', n: 3 }],
    });
    assert.equal(even.weighted, false);
    assert.ok(Math.abs(even.modules[0].w - 0.9) < 1e-6);
    assert.ok(Math.abs(even.modules[1].w - 0.9) < 1e-6);

    const weighted = cabinetLayout({
      family: 'wardrobe', width: 2.0,
      modules: [{ kind: 'door', w: 1 }, { kind: 'drawer', w: 2, n: 2 }, { kind: 'open', w: 1, shelves: 3 }],
    });
    assert.equal(weighted.weighted, true);
    assert.ok(Math.abs(weighted.modules[0].w - 0.5) < 1e-6);
    assert.ok(Math.abs(weighted.modules[1].w - 1.0) < 1e-6);
    assert.ok(Math.abs(weighted.modules[2].w - 0.5) < 1e-6);
  });

  it('exposes countertop surface only for base, sideboard, and vanity', () => {
    assert.equal(cabinetSurfaceTop({ family: 'base', height: 0.9 }), 0.9);
    assert.equal(cabinetSurfaceTop({ family: 'sideboard', height: 0.6 }), 0.6);
    assert.equal(cabinetSurfaceTop({ family: 'vanity', height: 0.85 }), 0.85);
    assert.equal(cabinetSurfaceTop({ family: 'wardrobe' }), null);
    assert.equal(cabinetSurfaceTop({ family: 'wall' }), null);
    assert.equal(cabinetSurfaceTop({ family: 'tall' }), null);
  });

  it('reports validation warnings without mutating input', () => {
    const bad = {
      family: 'unknown',
      width: 10,
      top: 'not-a-color',
      handle: 'rope',
      modules: [{ kind: 'glass', w: -1, n: 9, shelves: 7 }],
    };
    const snapshot = JSON.stringify(bad);
    const issues = cabinetIssues(bad);
    assert.equal(JSON.stringify(bad), snapshot);
    const codes = issues.map((x) => x.code);
    assert.ok(codes.includes('unknownCabinetFamily'));
    assert.ok(codes.includes('cabinetFieldInvalid'));
    assert.ok(codes.includes('cabinetTopInvalid'));
    assert.ok(codes.includes('cabinetHandleInvalid'));
    assert.ok(codes.includes('cabinetModuleInvalid'));
    assert.ok(codes.includes('cabinetModuleWidthInvalid'));
    assert.ok(codes.includes('cabinetModuleCountInvalid'));
  });

  it('builds a 3D THREE.Group with carcass, fronts, worktop, and handles', () => {
    const g = buildCabinet({
      type: 'cabinet', family: 'base', width: 1.8, depth: 0.6, height: 0.88, plinth: 0.1,
      top: '#2f3338', color: '#93a48f', handle: 'bar',
      modules: [{ kind: 'door' }, { kind: 'drawer', n: 3 }, { kind: 'open', shelves: 2 }],
    });
    assert.ok(g.isGroup);
    assert.ok(g.children.length >= 12);
  });
});
