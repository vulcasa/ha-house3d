import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { placementIssues } from '../src/editor/placement.js';

const rooms = [{ id: 'living', name: 'Living', rect: [0, 0, 4, 3] }];
const tf = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]);
const run = (furniture, extra = {}) => placementIssues({
  doc: { rooms, openings: [], furniture, lights: [], ...extra },
  rooms,
  here: () => true,
  groupRects: (r) => [r],
  roomName: (id) => id,
  typeLabel: (t) => t,
  openingLabel: (t) => t,
  tf,
});

describe('editor/placement.js', () => {
  it('is quiet for a bed standing clear of the walls', () => {
    const { issues } = run([{ type: 'bed', pos: [2, 1.3], rot: 0 }]);
    assert.deepEqual(issues, []);
  });

  it('flags a piece outside every room and one through a wall', () => {
    assert.match(run([{ type: 'sofa', pos: [9, 9], rot: 0 }]).issues[0], /outside every room/);
    const thru = run([{ type: 'bed', pos: [2, 0.3], rot: 0 }]);
    assert.ok(thru.issues.some((m) => /wall/.test(m)), thru.issues.join('|'));
    assert.ok(thru.bad.has('furniture:0'));
  });

  it('flags overlapping pieces, but not a wall unit hanging above a base unit', () => {
    const overlap = run([
      { type: 'sofa', pos: [2, 1.5], rot: 0 },
      { type: 'armchair', pos: [2.2, 1.5], rot: 0 },
    ]);
    assert.ok(overlap.issues.some((m) => /overlap/.test(m)));
    const stacked = run([
      { type: 'cabinet', family: 'base', pos: [2, 0.4], rot: 0, width: 1.2 },
      { type: 'cabinet', family: 'wall', pos: [2, 0.4], rot: 0, width: 1.2, y: 1.45 },
    ]);
    assert.ok(!stacked.issues.some((m) => /overlap/.test(m)), stacked.issues.join('|'));
  });

  it('flags stacked laundry on a missing unit', () => {
    const { issues } = run([], { lights: [{ id: 'w', type: 'washer', room: 'living', stackedOn: 'nope' }] });
    assert.ok(issues.some((m) => /stacked/.test(m)));
  });
});
