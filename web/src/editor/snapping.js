// house3d: wall snapping for the plan editor, as pure functions on plain data (rooms, an item, a
// point), so they run - and are tested - under Node.
//
// Two behaviours:
//   snapToWallFace  a wall-mounted piece (shower head...) jumps to the nearest wall and faces the room;
//   snapBackToWall  an ordinary piece with a back (bed, sofa, desk, wardrobe...) keeps its position and
//                   rotation, but its back settles against the wall behind it when it is already close.

// Half thickness of a wall (three/house.js): outside walls 0.2 m, walls between two rooms 0.1 m.
export const EXT_HALF = 0.1;
export const INT_HALF = 0.05;
// The clearance tools/check_plan.py asks of a freestanding piece in front of a wall face.
export const CLEAR = 0.01;

/** Furniture whose back belongs against a wall: dragging one near a wall pulls it flush. */
export const BACKED_TYPES = [
  'bed', 'sofa', 'desk', 'tvStand', 'tv', 'sideboard', 'dresser', 'wardrobe', 'bookshelf',
  'kitchen', 'vanity', 'toilet', 'nightstand',
];

const fix = (v) => Math.round(v * 1000) / 1000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// the way a piece faces for rot 0 / 90 / 180 / 270 (three.js: rot 0 faces +z)
const FRONT = [[0, 1], [1, 0], [0, -1], [-1, 0]];

/** Every room edge: { axis: 'x' | 'z', c, a, b, rot, nx, nz, room }. A wall running along `axis`
 *  sits at c (z for 'x', x for 'z') from a to b; (nx, nz) points into the room, and `rot` is the
 *  rotation of a piece with its back to that wall. */
export function roomEdges(rooms) {
  const out = [];
  for (const room of rooms) {
    const [x, z, w, d] = room.rect;
    out.push(
      { axis: 'x', c: z, a: x, b: x + w, rot: 0, nx: 0, nz: 1, room },
      { axis: 'x', c: z + d, a: x, b: x + w, rot: 180, nx: 0, nz: -1, room },
      { axis: 'z', c: x, a: z, b: z + d, rot: 90, nx: 1, nz: 0, room },
      { axis: 'z', c: x + w, a: z, b: z + d, rot: -90, nx: -1, nz: 0, room },
    );
  }
  return out;
}

const inside = (room, [x, z]) => {
  const [rx, rz, rw, rd] = room.rect;
  return x > rx && x < rx + rw && z > rz && z < rz + rd;
};

/** Whether another room lies behind this wall point (a wall between rooms is the thinner one). */
function sharedWall(rooms, edge, along) {
  const x = edge.axis === 'x' ? along : edge.c;
  const z = edge.axis === 'x' ? edge.c : along;
  const probe = [x - edge.nx * 0.04, z - edge.nz * 0.04];
  return rooms.some((r) => r !== edge.room && inside(r, probe));
}

/** A wall-mounted piece (a shower head): goes to the wall nearest `point`, slides along it and faces
 *  into the room. Returns { pos, rot } or null when there is no wall long enough. */
export function snapToWallFace(size, rooms, [px, pz]) {
  const [w, d] = size;
  let best = null;
  for (const e of roomEdges(rooms)) {
    if (e.b - e.a < w - 1e-6) continue;
    const along = e.axis === 'x' ? px : pz;
    const across = e.axis === 'x' ? pz : px;
    const t = clamp(along, e.a + w / 2, e.b - w / 2);
    const dist = Math.hypot(along - t, across - e.c);
    if (!best || dist < best.dist) best = { dist, t, e };
  }
  if (!best) return null;
  const { e, t } = best;
  const gap = d / 2 + (sharedWall(rooms, e, t) ? INT_HALF : EXT_HALF);
  const pos = e.axis === 'x' ? [fix(t), fix(e.c + e.nz * gap)] : [fix(e.c + e.nx * gap), fix(t)];
  return { pos, rot: e.rot };
}

/** An ordinary piece: when it is square to the walls (rot a multiple of 90°) and its back is within
 *  `reach` metres of the wall behind it, returns the position that puts the back flush (1 cm off
 *  the wall face). Sliding along the wall is untouched. Returns null when nothing should move. */
export function snapBackToWall(item, size, rooms, [px, pz], { reach = 0.25 } = {}) {
  const [w, d] = size;
  const turns = (item.rot || 0) / 90;
  if (Math.abs(turns - Math.round(turns)) > 0.5 / 90) return null; // not square to the walls
  const front = FRONT[((Math.round(turns) % 4) + 4) % 4];
  let best = null;
  for (const e of roomEdges(rooms)) {
    if (e.nx !== front[0] || e.nz !== front[1]) continue;      // the wall must be behind the piece
    if (!inside(e.room, [px, pz])) continue;
    const along = e.axis === 'x' ? px : pz;
    if (along < e.a || along > e.b || w > e.b - e.a + 1e-6) continue;
    const across = e.axis === 'x' ? pz : px;
    const s = e.axis === 'x' ? e.nz : e.nx;
    const half = sharedWall(rooms, e, along) ? INT_HALF : EXT_HALF;
    const target = half + CLEAR;
    const gap = (across - e.c) * s - d / 2;                    // back face to wall line
    const off = gap - target;
    if (Math.abs(off) > reach) continue;
    if (!best || Math.abs(off) < Math.abs(best.off)) best = { off, e, s, target };
  }
  if (!best || Math.abs(best.off) < 5e-4) return null;
  const c = fix(best.e.c + best.s * (best.target + d / 2));
  return best.e.axis === 'x' ? [fix(px), c] : [c, fix(pz)];
}
