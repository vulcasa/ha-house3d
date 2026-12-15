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

const {
  underlayBytes, underlaySizeText, placeUnderlayRect, fitUnderlayRect, scaleUnderlayAround,
} = await import('../src/editor/underlay.js');
const {
  newCabinetItem, cabinetRawModules, setCabinetModules, cabinetKeepBack, joinCabinetRun,
} = await import('../src/editor/cabinet-ui.js');

describe('editor/underlay.js pure helpers', () => {
  it('measures data-URL byte size and formats human-readable sizes', () => {
    const src = `data:image/jpeg;base64,${'A'.repeat(4000)}`;
    assert.equal(underlayBytes(src), 3000);
    assert.equal(underlaySizeText(3000), '3 KB');
    assert.equal(underlaySizeText(1572864), '1.5 MB');
  });

  it('places, fits, and two-point-scales around the first clicked point', () => {
    const placed = placeUnderlayRect(2, { minX: 0, minZ: 0, maxX: 6, maxZ: 4 });
    assert.deepEqual(placed, { x: 0, z: 0.5, w: 6, h: 3 });

    const fitted = fitUnderlayRect({ x: 1, z: 1, w: 4, h: 2 }, { minX: 0, minZ: 0, maxX: 8, maxZ: 10 });
    assert.deepEqual(fitted, { x: 0, z: 3, w: 8, h: 4 });

    const scaled = scaleUnderlayAround({ x: 1, z: 1, w: 4, h: 2 }, [2, 2], [4, 2], 4);
    assert.deepEqual(scaled, { x: 0, z: 0, w: 8, h: 4 });
    assert.equal(scaleUnderlayAround({ x: 0, z: 0, w: 4, h: 2 }, [1, 1], [1, 1], 2), null);
  });
});

describe('editor/cabinet-ui.js pure helpers', () => {
  it('keeps the cabinet back flush when depth changes and joins an adjacent run', () => {
    const cab = { ...newCabinetItem(), pos: [2, 0.4], rot: 0, width: 1.2, depth: 0.6 };
    cab.depth = 0.8;
    cabinetKeepBack(cab, 0.6);
    assert.deepEqual(cab.pos, [2, 0.5]);

    const neighbour = { type: 'cabinet', family: 'wardrobe', pos: [0.75, 0.5], rot: 0, width: 1.2, depth: 0.8 };
    joinCabinetRun(cab, [neighbour, cab], 'g');
    assert.equal(cab.pos[0], 1.95);
  });

  it('clamps module strip count to 1..12 and preserves plain module fields', () => {
    const item = newCabinetItem();
    setCabinetModules(item, []);
    assert.deepEqual(item.modules, [{ kind: 'door' }]);
    const many = Array.from({ length: 15 }, () => ({ kind: 'drawer', n: 3 }));
    setCabinetModules(item, many);
    assert.equal(item.modules.length, 12);
    assert.equal(cabinetRawModules(item).length, 12);
  });
});
