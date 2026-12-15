// house3d (B7), split out of editor.js: placement conflicts, as a pure function of the plan.
// The geometry mirrors tools/check_plan.py: walls are centred on the room lines (0.10 m outside, 0.05 m between rooms)
// and every piece is centred on `pos`, faces +z before `rot`. This is a non-blocking hint, run
// after add / drag / inspector changes; it never touches `valid`, so Save & apply always works.
// It is deliberately the high-value subset — overlap, outside the room, through / too close to a
// wall, door and window clearance, and invalid stacked laundry. Facing, reachability, wall plates
// and opening-on-a-wall checks stay in check_plan.py (they are whole-plan checks, not per-drag).

import { footprint } from '../three/furniture.js';
import { cabinetLayout } from '../three/cabinet.js';
import { LAUNDRY_TYPES } from '../config.js';
import { EXT_HALF, INT_HALF, CLEAR } from './snapping.js';

const fix = (v) => Math.round(v * 1000) / 1000;
const WALL_CLEAR = CLEAR;
const OVERLAP_EPS = 0.005;
const DOOR_CLEAR = 0.7;
const WINDOW_NEAR = 0.35;
// Pieces that belong against a wall in check_plan.py's rule 1 (broader than the editor's
// snapping set: a wardrobe or a TV stand is expected to touch its wall, it just is not snapped
// there by the mouse).
const PLAN_WALL_MOUNTED = new Set(['tv', 'tvStand', 'dresser', 'wardrobe', 'kitchen', 'bookshelf', 'sideboard',
  'vanity', 'toilet', 'showerHead', 'cabinet']);

const rectPoly = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];

function roomAtPoint([px, pz], rooms) {
  return rooms.find((r) => px >= r.rect[0] - 1e-6 && px <= r.rect[0] + r.rect[2] + 1e-6
    && pz >= r.rect[1] - 1e-6 && pz <= r.rect[1] + r.rect[3] + 1e-6) || null;
}
const sameRoomGroup = (a, b) => (a.partOf || a.id) === (b.partOf || b.id);

// The span of an opening / room edge on a wall running along `axis` at coordinate `c`.
function edgeSpan(x1, z1, x2, z2, axis, c) {
  if (axis === 'x' && Math.abs(z1 - c) < 1e-6 && Math.abs(z2 - c) < 1e-6) return [Math.min(x1, x2), Math.max(x1, x2)];
  if (axis === 'z' && Math.abs(x1 - c) < 1e-6 && Math.abs(x2 - c) < 1e-6) return [Math.min(z1, z2), Math.max(z1, z2)];
  return null;
}

// The wall segments around one room: split at openings and at neighbouring rooms, so each piece
// knows whether it is an outside wall (0.10 m half), an interior one (0.05), or an open edge.
function roomWalls(room, rooms, opens) {
  const [x, z, w, d] = room.rect;
  const out = [];
  const edges = [
    ['x', z, x, x + w, [0, 1]], ['x', z + d, x, x + w, [0, -1]],
    ['z', x, z, z + d, [1, 0]], ['z', x + w, z, z + d, [-1, 0]],
  ];
  for (const [axis, c, a, b, n] of edges) {
    const cuts = new Set([a, b]);
    for (const o of opens) {
      const span = edgeSpan(o.from[0], o.from[1], o.to[0], o.to[1], axis, c);
      if (span) for (const v of span) if (v > a + 1e-6 && v < b - 1e-6) cuts.add(v);
    }
    for (const q of rooms) {
      if (q === room) continue;
      const [qa, qb] = axis === 'x' ? [q.rect[0], q.rect[0] + q.rect[2]] : [q.rect[1], q.rect[1] + q.rect[3]];
      for (const v of [qa, qb]) if (v > a + 1e-6 && v < b - 1e-6) cuts.add(v);
    }
    const sorted = [...cuts].sort((p, q) => p - q);
    for (let i = 0; i < sorted.length - 1; i++) {
      const s = sorted[i];
      const e = sorted[i + 1];
      if (e - s < 1e-6) continue;
      const mid = (s + e) / 2;
      const pt = axis === 'x' ? [mid, c] : [c, mid];
      const other = roomAtPoint([pt[0] - n[0] * 0.03, pt[1] - n[1] * 0.03], rooms);
      const kind = !other ? 'exterior' : sameRoomGroup(other, room) ? 'same' : 'interior';
      let opening = null;
      for (const o of opens) {
        const span = edgeSpan(o.from[0], o.from[1], o.to[0], o.to[1], axis, c);
        if (span && span[0] - 1e-6 <= mid && mid <= span[1] + 1e-6) opening = o.type;
      }
      const half = kind === 'same' || opening === 'open' ? 0 : kind === 'exterior' ? EXT_HALF : INT_HALF;
      out.push({ axis, c, a: s, b: e, n, half, kind, opening });
    }
  }
  return out;
}

// Local [half width, z min, z max] of a piece before `rot` (check_plan.py body()).
function bodyOf(f) {
  const [w, d] = footprint(f);
  const hw = w / 2;
  let z0 = -d / 2;
  let z1 = d / 2;
  if (f.type === 'desk') z1 = 0.72;      // its chair
  if (f.type === 'island') z1 = 0.79;    // its stools
  return [hw, z0, z1];
}
function polyOf(f) {
  const [hw, z0, z1] = bodyOf(f);
  const a = ((f.rot || 0) * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [[-hw, z0], [hw, z0], [hw, z1], [-hw, z1]]
    .map(([lx, lz]) => [f.pos[0] + lx * c + lz * s, f.pos[1] - lx * s + lz * c]);
}
function polyInside(poly, [x, z, w, d], eps = 1e-6) {
  return poly.every(([px, pz]) => px >= x - eps && px <= x + w + eps && pz >= z - eps && pz <= z + d + eps);
}
// A room made of merged rectangles is one room: a piece may span the seam. Checking each
// rectangle separately would reject a bed that crosses from one part into the other.
function polyInRects(poly, rects, eps = 1e-6) {
  if (rects.some((rect) => polyInside(poly, rect, eps))) return true;
  const insideAny = ([x, z]) => rects.some(([rx, rz, rw, rd]) => x >= rx - eps && x <= rx + rw + eps
    && z >= rz - eps && z <= rz + rd + eps);
  // Sample the boundary densely; for a convex footprint in a union of rooms this is enough, and
  // the centroid catches a polygon bridging an L-shaped notch.
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    const [x2, z2] = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, z2 - z1) / 0.05));
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      if (!insideAny([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t])) return false;
    }
  }
  return insideAny([poly.reduce((a, [x]) => a + x, 0) / poly.length, poly.reduce((a, [, z]) => a + z, 0) / poly.length]);
}
// Smallest overlap depth of two convex polygons along their edge normals (<= 0: apart).
function penetration(p, q) {
  let best = Infinity;
  for (const poly of [p, q]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, z1] = poly[i];
      const [x2, z2] = poly[(i + 1) % poly.length];
      let nx = z2 - z1;
      let nz = x1 - x2;
      const n = Math.hypot(nx, nz) || 1;
      nx /= n;
      nz /= n;
      const pa = p.map(([x, z]) => x * nx + z * nz);
      const qa = q.map(([x, z]) => x * nx + z * nz);
      best = Math.min(best, Math.min(Math.max(...pa), Math.max(...qa)) - Math.max(Math.min(...pa), Math.min(...qa)));
    }
  }
  return best;
}
function alongOf(poly, w) {
  const vals = poly.map((p) => (w.axis === 'x' ? p[0] : p[1]));
  return [Math.min(...vals), Math.max(...vals)];
}
function gapTo(poly, w) {
  return Math.min(...poly.map((p) => (w.axis === 'x' ? (p[1] - w.c) * w.n[1] : (p[0] - w.c) * w.n[0])));
}
function overlapsAlong(poly, w) {
  const [lo, hi] = alongOf(poly, w);
  return hi > w.a + 1e-4 && lo < w.b - 1e-4;
}
function tallHeight(f) {
  const own = Number(f.height);
  switch (f.type) {
    case 'wardrobe': return Number.isFinite(own) ? own : 2.1;
    case 'bookshelf': return Number.isFinite(own) ? own : 1.8;
    case 'kitchen': return f.upper === false ? 0.9 : 1.84;
    case 'fridge': return 1.92;
    case 'vanity': return 1.88;
    case 'dresser': return 1.02;
    case 'stairs': return 3;
    case 'bed': return 1.02;
    case 'plant': return Number.isFinite(own) ? own : 1.2;
    default: return 0;
  }
}

/** The placement conflicts of the floor being edited: { issues: [text], bad: Set('kind:index'),
 *  msgs: Map('kind:index' -> text) }. `ctx` carries what lives in the editor's closure:
 *  doc, the floor's rooms, here(kind, item), groupRects(room) and the label helpers. */
export function placementIssues(ctx) {
  const { doc, rooms, here, groupRects, roomName, typeLabel, openingLabel, tf } = ctx;
  const issues = [];
  const bad = new Set();
  const msgs = new Map();
  const seen = new Set();
  const add = (key, msg) => {
    if (key) {
      bad.add(key);
      msgs.set(key, msgs.has(key) ? `${msgs.get(key)}\n${msg}` : msg);
    }
    if (seen.has(msg)) return;
    seen.add(msg);
    issues.push(msg);
  };
  if (!rooms.length) return { issues, bad, msgs };
  const opens = doc.openings.filter((o) => here('opening', o) && Array.isArray(o.from) && Array.isArray(o.to));
  const items = [];
  doc.furniture.forEach((f, i) => {
    if (!here('furniture', f) || !Array.isArray(f.pos)) return;
    items.push({ f, i, poly: polyOf(f), name: typeLabel(f.type) });
  });

  // Rule 1: inside a room rectangle, and clear of its walls (wall-mounted pieces touch their wall).
  for (const { f, i, poly, name } of items) {
    const key = `furniture:${i}`;
    const room = roomAtPoint(f.pos, rooms);
    if (!room) { add(key, tf('{name} is outside every room on this floor', { name })); continue; }
    const rects = groupRects(room).map((r) => r.rect);
    if (!polyInRects(poly, rects)) {
      add(key, tf('{name} sticks out of {room}', { name, room: roomName(room.id) }));
    }
    const front = [Math.sin(((f.rot || 0) * Math.PI) / 180), Math.cos(((f.rot || 0) * Math.PI) / 180)];
    const wallMounted = PLAN_WALL_MOUNTED.has(f.type);
    for (const w of roomWalls(room, rooms, opens)) {
      if (w.kind === 'same' || !overlapsAlong(poly, w)) continue;
      const gap = gapTo(poly, w);
      const behind = front[0] * w.n[0] + front[1] * w.n[1] > Math.cos((1 * Math.PI) / 180);
      if (wallMounted && behind) {
        if (gap < w.half - 1e-3) add(key, tf('{name} goes through a wall', { name }));
        continue;
      }
      const need = w.half + WALL_CLEAR;
      if (gap >= need - 1e-6) continue;
      if (gap < w.half - 1e-3) add(key, tf('{name} goes through a wall', { name }));
      else add(key, tf('{name} is too close to a wall ({gap} m; keep {clear} m)', { name, gap: fix(gap), clear: WALL_CLEAR }));
    }
  }

  // Rule 2: no two footprints overlap (a rug under things is fine, as in check_plan.py RUG_OK).
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a.f.type === 'rug' || b.f.type === 'rug') continue;
      // A wall unit above a base run shares the footprint but not the space: only flag pieces
      // whose vertical spans actually meet (same idea as check_plan.py's cabinet exception).
      const span = (f) => {
        const y = Number(f.y) || 0;
        const h = f.type === 'cabinet' ? cabinetLayout(f).height : (Number(f.height) || 1.0);
        return [y, y + h];
      };
      const [a0, a1] = span(a.f);
      const [b0, b1] = span(b.f);
      if (a1 <= b0 + 1e-3 || b1 <= a0 + 1e-3) continue;
      const depth = penetration(a.poly, b.poly);
      if (depth <= OVERLAP_EPS) continue;
      const msg = tf('{name} and {other} overlap by {depth} m', { name: a.name, other: b.name, depth: fix(depth) });
      add(`furniture:${a.i}`, msg);
      add(`furniture:${b.i}`, msg);
    }
  }

  // Rule 3: nothing but a rug inside a door's / open passage's clearance on either side.
  for (const o of opens) {
    if (o.type !== 'door' && o.type !== 'open') continue;
    const horizontal = Math.abs(o.from[1] - o.to[1]) < 1e-6;
    const [a, b] = horizontal
      ? [Math.min(o.from[0], o.to[0]), Math.max(o.from[0], o.to[0])]
      : [Math.min(o.from[1], o.to[1]), Math.max(o.from[1], o.to[1])];
    const c = horizontal ? o.from[1] : o.from[0];
    for (const sgn of [-1, 1]) {
      const probe = horizontal ? [(a + b) / 2, c + sgn * 0.03] : [c + sgn * 0.03, (a + b) / 2];
      if (!roomAtPoint(probe, rooms)) continue;
      const other = roomAtPoint(horizontal ? [(a + b) / 2, c - sgn * 0.03] : [c - sgn * 0.03, (a + b) / 2], rooms);
      const half = o.type === 'open' ? 0 : other ? INT_HALF : EXT_HALF;
      // A door (or a narrow passage) keeps the whole width clear; a wide open passage only has to
      // leave a 0.9 m lane through it, like check_plan.py.
      const zones = [];
      if (o.type === 'door' || b - a <= 1.2) {
        zones.push([a, b]);
      } else {
        for (let s = a; s + 0.9 <= b + 1e-6; s += 0.05) zones.push([s, s + 0.9]);
      }
      const blockers = items.filter(({ f }) => f.type !== 'rug');
      if (o.type === 'door' || b - a <= 1.2) {
        const d0 = c + sgn * half;
        const d1 = c + sgn * (half + DOOR_CLEAR);
        const lo = Math.min(d0, d1);
        const hi = Math.max(d0, d1);
        const zone = horizontal ? rectPoly(a, lo, b, hi) : rectPoly(lo, a, hi, b);
        for (const { i, poly, name } of blockers) {
          if (penetration(zone, poly) > OVERLAP_EPS) add(`furniture:${i}`, tf('{name} blocks a {what}', { name, what: openingLabel(o.type) }));
        }
      } else {
        // No lane: name the first piece that leaves none. Cheap because this only runs on a change.
        const d0 = c + sgn * half;
        const d1 = c + sgn * (half + DOOR_CLEAR);
        const lo = Math.min(d0, d1);
        const hi = Math.max(d0, d1);
        const free = zones.some(([s, e]) => {
          const zone = horizontal ? rectPoly(s, lo, e, hi) : rectPoly(lo, s, hi, e);
          return !blockers.some(({ poly }) => penetration(zone, poly) > OVERLAP_EPS);
        });
        if (!free) {
          const full = horizontal ? rectPoly(a, lo, b, hi) : rectPoly(lo, a, hi, b);
          for (const { i, poly, name } of blockers) {
            if (penetration(full, poly) > OVERLAP_EPS) {
              add(`furniture:${i}`, tf('{name} blocks a {what}', { name, what: openingLabel(o.type) }));
              break; // one named reason is enough
            }
          }
        }
      }
    }
  }

  // Rule 4 (the cheap part): a tall piece in front of a window.
  for (const o of opens) {
    if (o.type !== 'window') continue;
    const horizontal = Math.abs(o.from[1] - o.to[1]) < 1e-6;
    const [a, b] = horizontal
      ? [Math.min(o.from[0], o.to[0]), Math.max(o.from[0], o.to[0])]
      : [Math.min(o.from[1], o.to[1]), Math.max(o.from[1], o.to[1])];
    const c = horizontal ? o.from[1] : o.from[0];
    const sill = Number(o.sill) || 0.85;
    for (const { f, i, poly, name } of items) {
      // check_plan.py leaves plants out of the window rule (their leaves are handled separately).
      if (f.type === 'plant') continue;
      const h = tallHeight(f);
      if (!h || h <= sill + 0.1) continue;
      const [lo, hi] = alongOf(poly, { axis: horizontal ? 'x' : 'z' });
      if (hi <= a + 0.02 || lo >= b - 0.02) continue;
      const dist = Math.min(...poly.map((p) => Math.abs((horizontal ? p[1] : p[0]) - c)));
      if (dist < EXT_HALF + WINDOW_NEAR) add(`furniture:${i}`, tf('{name} stands in front of a window', { name }));
    }
  }

  // Rule 5: stacked laundry — the target must be a washer / dryer in the same room, no loops.
  const laundry = doc.lights.map((l, i) => ({ l, i })).filter(({ l }) => LAUNDRY_TYPES.includes(l.type));
  const byId = new Map(laundry.map(({ l, i }) => [l.id, { l, i }]));
  const below = new Map();
  for (const { l, i } of laundry) {
    if (l.stackedOn == null) continue;
    const base = byId.get(l.stackedOn);
    if (!base || base.l.room !== l.room) {
      if (here('light', l)) add(`light:${i}`, tf('{name} is stacked on a missing or other-room unit', { name: l.name || typeLabel(l.type) }));
      continue;
    }
    below.set(l.id, base.l.id);
  }
  const loop = new Set();
  for (const { l } of laundry) {
    if (!below.has(l.id) || loop.has(l.id)) continue;
    const path = [];
    const seenIds = new Map();
    let cur = l.id;
    while (below.has(cur) && !seenIds.has(cur)) { seenIds.set(cur, path.length); path.push(cur); cur = below.get(cur); }
    if (seenIds.has(cur)) for (const id of path.slice(seenIds.get(cur))) loop.add(id);
  }
  for (const id of loop) {
    const entry = byId.get(id);
    if (entry && here('light', entry.l)) add(`light:${entry.i}`, tf('{name} is in a stacking loop', { name: entry.l.name || typeLabel(entry.l.type) }));
  }
  return { issues, bad, msgs };
}
