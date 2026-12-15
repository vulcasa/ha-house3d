import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BACKED_TYPES, roomEdges, snapBackToWall, snapToWallFace } from '../src/editor/snapping.js';
import { footprint } from '../src/three/furniture.js';

const living = { id: 'living', rect: [0, 0, 4, 3] };
const hall = { id: 'hall', rect: [4, 0, 2, 3] }; // shares the wall at x = 4 with the living room

describe('editor/snapping.js', () => {
  it('lists four edges per room with inward normals and facing rotations', () => {
    const edges = roomEdges([living]);
    assert.equal(edges.length, 4);
    assert.deepEqual(edges.map((e) => [e.rot, e.nx, e.nz]), [[0, 0, 1], [180, 0, -1], [90, 1, 0], [-90, -1, 0]]);
  });

  it('settles the back of a bed against the exterior wall (rot 0: back to the north wall)', () => {
    const bed = { type: 'bed', rot: 0 };
    const size = footprint(bed);
    // back edge 12 cm off the wall face: 0.1 half wall + 0.01 clearance = back at z 0.11
    const pos = snapBackToWall(bed, size, [living], [2, size[1] / 2 + 0.23]);
    assert.deepEqual(pos, [2, Math.round((0.11 + size[1] / 2) * 1000) / 1000]);
  });

  it('uses the thinner wall between two rooms, and the right wall for each rotation', () => {
    const sofa = { type: 'sofa', rot: -90 }; // faces -x: its back is to the east wall at x = 4
    const size = footprint(sofa);
    const pos = snapBackToWall(sofa, size, [living, hall], [4 - size[1] / 2 - 0.2, 1.5]);
    assert.ok(Math.abs(pos[0] - (4 - 0.06 - size[1] / 2)) < 1e-3, `x ${pos[0]}`);
    assert.equal(pos[1], 1.5, 'sliding along the wall is untouched');

    const south = { type: 'desk', rot: 180 }; // back to the south wall at z = 3
    const dsize = footprint(south);
    const p2 = snapBackToWall(south, dsize, [living], [1.5, 3 - dsize[1] / 2 - 0.15]);
    assert.ok(Math.abs(p2[1] - (3 - 0.11 - dsize[1] / 2)) < 1e-3);
  });

  it('leaves pieces alone that are far from a wall, crooked, or already flush', () => {
    const bed = { type: 'bed', rot: 0 };
    const size = footprint(bed);
    assert.equal(snapBackToWall(bed, size, [living], [2, 1.6]), null, 'mid-room');
    assert.equal(snapBackToWall({ ...bed, rot: 17 }, size, [living], [2, size[1] / 2 + 0.2]), null, 'not square');
    const flush = [2, 0.11 + size[1] / 2];
    assert.equal(snapBackToWall(bed, size, [living], flush), null, 'already flush');
    // facing the wall (rot 180 at the north wall): the wall is not behind it
    assert.equal(snapBackToWall({ ...bed, rot: 180 }, size, [living], [2, size[1] / 2 + 0.2]), null);
  });

  it('does not reach through the wall into the neighbouring room', () => {
    const bed = { type: 'bed', rot: 0 };
    const size = footprint(bed);
    // centre in the hall: only the hall's own north wall can catch it, not the living room's
    const pos = snapBackToWall(bed, size, [living, hall], [5, size[1] / 2 + 0.2]);
    assert.ok(pos && pos[0] === 5);
  });

  it('snapToWallFace puts a shower head on the nearest wall, facing in', () => {
    const size = [0.3, 0.55];
    const s = snapToWallFace(size, [living], [2, 0.4]);
    assert.equal(s.rot, 0);
    assert.deepEqual(s.pos, [2, 0.375]);
    assert.equal(snapToWallFace(size, [{ id: 'tiny', rect: [0, 0, 0.1, 0.1] }], [0, 0]), null);
  });

  it('covers only furniture types the editor knows', () => {
    for (const t of BACKED_TYPES) assert.ok(footprint({ type: t })[0] > 0, t);
  });
});
