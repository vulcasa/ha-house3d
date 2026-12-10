// Procedural furniture library. Every builder returns a Group standing on y = 0,
// centred on its footprint and facing +z; the plan's "rot" turns it from there.
import * as THREE from 'three';
import { box, cyl, mat, at, rng } from './kit.js';
// house3d CABINET (docs/CABINET.zh-CN.md): the parametric cabinet is its own module; it is a
// first-class catalogue type now, so it lives in `builders` below like every fixed piece.
import { buildCabinet, cabinetFootprint, cabinetLayout } from './cabinet.js';

const WOOD = '#a98459';
const DARK_WOOD = '#5a4334';
const WHITE = '#eceae5';
const BLACK = '#1b1c21';
const METAL = '#9a9fa8';

// house3d: the catalogue depth of every piece whose body is a rectangle, plus the range the editor
// and normalize() accept. `depth` in the plan overrides it; the 3D builder, footprint() and
// check_plan.py all read the same numbers. A rug uses `size`, a plant is organic (leaves spread)
// and a shower head derives its depth from the head's width, so none of those takes `depth`.
export const FURNITURE_DEPTH = {
  sofa: { value: 0.95, min: 0.55, max: 1.8 },
  armchair: { value: 0.88, min: 0.55, max: 1.4 },
  coffeeTable: { value: 0.58, min: 0.25, max: 1.2 },
  tv: { value: 0.4, min: 0.15, max: 0.9 },
  tvStand: { value: 0.4, min: 0.15, max: 0.9 },
  sideboard: { value: 0.42, min: 0.2, max: 1.0 },
  diningSet: { value: 0.95, min: 0.6, max: 1.6 }, // the table top; its chairs reach further
  island: { value: 0.86, min: 0.5, max: 1.4 }, // the worktop; the base run is 0.24 m shallower
  kitchen: { value: 0.62, min: 0.4, max: 1.0 }, // the worktop / overall run depth
  fridge: { value: 0.68, min: 0.5, max: 0.9 },
  bed: { value: 2.1, min: 1.6, max: 2.6 },
  nightstand: { value: 0.4, min: 0.25, max: 0.7 },
  dresser: { value: 0.45, min: 0.3, max: 0.8 },
  vanity: { value: 0.5, min: 0.3, max: 0.8 },
  bathtub: { value: 0.78, min: 0.6, max: 1.2 },
  toilet: { value: 0.66, min: 0.45, max: 0.9 },
  showerGlass: { value: 0.14, min: 0.08, max: 0.4 },
  desk: { value: 0.65, min: 0.4, max: 1.2 },
  wardrobe: { value: 0.6, min: 0.35, max: 1.0 },
  bookshelf: { value: 0.32, min: 0.15, max: 0.6 },
  stairs: { value: 2.8, min: 1.2, max: 5.0 },
};

export const depthLimits = (type) => FURNITURE_DEPTH[type] || null;

const clampValue = (value, min, max, fallback) => {
  const v = Number(value);
  if (!Number.isFinite(v)) return fallback;
  return Math.min(max, Math.max(min, v));
};
const roundMm = (v) => Math.round(v * 1000) / 1000;

/** The depth a piece is built with: the plan's value clamped to its catalogue range, else the
 *  catalogue default. Returns undefined for pieces that do not take a depth. */
export function depthOf(item = {}) {
  // house3d CABINET: the family decides the depth (a wall unit is 0.35 m, a wardrobe 0.6 m), so it
  // is not in the fixed FURNITURE_DEPTH table; the layout clamps it to the cabinet range.
  if (item.type === 'cabinet') return cabinetLayout(item).depth;
  const spec = FURNITURE_DEPTH[item.type];
  if (!spec) return undefined;
  const v = Number(item.depth);
  if (!Number.isFinite(v) || v <= 0) return spec.value;
  return roundMm(Math.min(spec.max, Math.max(spec.min, v)));
}

// house3d B9: parametric kitchen. The defaults reproduce the previous fixed kitchen exactly
// (0.90 m counter top, 4 cm worktop, 2 cm overhang, an induction hob, a single basin, no splash).
export const KITCHEN_SPEC = {
  counterHeight: { value: 0.9, min: 0.85, max: 1.0 },
  counterThickness: { value: 0.04, min: 0.02, max: 0.08 },
  counterOverhang: { value: 0.02, min: 0, max: 0.1 },
};
export const COOKTOPS = ['none', 'gas', 'induction'];
export const SINKS = ['none', 'single', 'double'];

/** The kitchen's parameters with the plan's values clamped and missing ones defaulted. `uppers`
 *  is canonical; `upper` is the field the first kitchen release wrote, still honoured. */
export function kitchenOf(item = {}) {
  return {
    uppers: typeof item.uppers === 'boolean' ? item.uppers
      : item.uppers == null && typeof item.upper === 'boolean' ? item.upper : true,
    counterHeight: roundMm(clampValue(item.counterHeight, KITCHEN_SPEC.counterHeight.min, KITCHEN_SPEC.counterHeight.max, KITCHEN_SPEC.counterHeight.value)),
    counterThickness: roundMm(clampValue(item.counterThickness, KITCHEN_SPEC.counterThickness.min, KITCHEN_SPEC.counterThickness.max, KITCHEN_SPEC.counterThickness.value)),
    counterOverhang: roundMm(clampValue(item.counterOverhang, KITCHEN_SPEC.counterOverhang.min, KITCHEN_SPEC.counterOverhang.max, KITCHEN_SPEC.counterOverhang.value)),
    cooktop: COOKTOPS.includes(item.cooktop) ? item.cooktop : 'induction',
    sink: SINKS.includes(item.sink) ? item.sink : 'single',
    backsplash: typeof item.backsplash === 'boolean' ? item.backsplash : false,
  };
}

const group = (...children) => {
  const g = new THREE.Group();
  g.add(...children.flat().filter(Boolean));
  return g;
};

function darker(hex, k = 0.75) {
  return `#${new THREE.Color(hex).multiplyScalar(k).getHexString()}`;
}

function legs(w, d, h, material, inset = 0.06, r = 0.022) {
  const out = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    out.push(at(cyl(r, r * 0.8, h, material, 10), sx * (w / 2 - inset), 0, sz * (d / 2 - inset)));
  }
  return out;
}

function seating(width, depth, color, cushions) {
  const fabric = mat(color, { rough: 1 });
  const dark = mat(darker(color, 0.82), { rough: 1 });
  const arm = 0.2;
  const inner = width - arm * 2;
  const parts = [
    ...legs(width, depth, 0.1, mat(BLACK, { rough: 0.5 }), 0.08),
    at(box(width, 0.2, depth, dark, { r: 0.05 }), 0, 0.1, 0),
    at(box(inner, 0.52, 0.24, dark, { r: 0.09 }), 0, 0.3, -depth / 2 + 0.12),
  ];
  for (const sx of [-1, 1]) parts.push(at(box(arm, 0.36, depth, dark, { r: 0.08 }), sx * (width / 2 - arm / 2), 0.3, 0));
  const cw = inner / cushions;
  for (let i = 0; i < cushions; i++) {
    const x = -inner / 2 + cw * (i + 0.5);
    parts.push(at(box(cw - 0.02, 0.17, depth - 0.3, fabric, { r: 0.06 }), x, 0.3, 0.1));
    const back = at(box(cw - 0.04, 0.36, 0.16, fabric, { r: 0.07 }), x, 0.46, -depth / 2 + 0.3);
    back.rotation.x = -0.14;
    parts.push(back);
  }
  return group(parts);
}

function chair(color = BLACK) {
  const m = mat(color, { rough: 0.7 });
  const back = at(box(0.42, 0.4, 0.04, m, { r: 0.02 }), 0, 0.47, -0.2);
  back.rotation.x = -0.1;
  return group(...legs(0.42, 0.42, 0.44, m, 0.04, 0.015), at(box(0.44, 0.05, 0.44, m, { r: 0.02 }), 0, 0.42, 0), back);
}

// house3d: wall-mounted pieces (a shower head) snap to a wall and face the room in the editor. They
// stand in front of the wall with their back at the piece's local -z, so `pos` sits half its depth
// into the room from the wall's inner face. A glass shower door is deliberately freestanding: it
// is placed and turned like a floor piece (a screen between the shower and the room), so it is not
// in this list.
export const WALL_FURNITURE = ['showerHead'];

// The head's diameter and the depth the arm and head need, so footprint() and the builder agree.
function showerHeadWidth(width) {
  const w = Number(width);
  return Math.min(0.6, Math.max(0.12, Number.isFinite(w) && w > 0 ? w : 0.3));
}
function showerHeadDepth(width) {
  return Math.max(0.55, showerHeadWidth(width) + 0.25);
}
function showerGlassWidth(width) {
  const w = Number(width);
  return Math.max(0.3, Number.isFinite(w) && w > 0 ? w : 0.9);
}
function showerGlassHeight(height) {
  const h = Number(height);
  return Math.min(3, Math.max(1, Number.isFinite(h) && h > 0 ? h : 2));
}

function doorLines(width, height, y, z, count, material) {
  const out = [];
  for (let i = 1; i < count; i++) out.push(at(box(0.008, height, 0.006, material, { r: 0 }), -width / 2 + (width / count) * i, y, z));
  return out;
}

// house3d B9: a simple hob on the worktop. A gas one gets four cast-iron grates with burner caps
// on an enamel plate; an induction one a dark glass plate with four glowing rings.
function cooktopParts(kind, x, y, depth, width) {
  if (kind === 'none') return [];
  const plateW = Math.min(0.58, Math.max(0.3, width * 0.32));
  const plateD = Math.min(0.5, Math.max(0.26, depth * 0.68));
  const out = [at(box(plateW, 0.012, plateD, mat('#0c0d10', { rough: 0.15 }), { r: 0.004 }), x, y, 0)];
  if (kind === 'gas') {
    const grate = mat('#4a4d55', { rough: 0.45, metal: 0.65 });
    const ring = mat('#7d828c', { rough: 0.3, metal: 0.8 });
    const cap = mat('#26282e', { rough: 0.35, metal: 0.4 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const bx = x + sx * plateW * 0.24;
      const bz = sz * plateD * 0.24;
      out.push(at(cyl(0.058, 0.058, 0.014, ring, 20), bx, y + 0.006, bz));
      out.push(at(cyl(0.034, 0.034, 0.018, cap, 16), bx, y + 0.012, bz));
      out.push(at(box(plateW * 0.2, 0.01, 0.014, grate, { r: 0.002 }), bx, y + 0.02, bz));
      out.push(at(box(0.014, 0.01, plateD * 0.2, grate, { r: 0.002 }), bx, y + 0.02, bz));
    }
  } else {
    const glow = mat('#8a6cff', { rough: 0.25, emissive: '#5a3aff', emissiveIntensity: 0.4 });
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.042, 0.05, 24), glow);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(x + sx * plateW * 0.23, y + 0.014, sz * plateD * 0.23);
      out.push(ring);
    }
  }
  return out;
}

// house3d B9: a single or double basin with a rim, a dark recess and a mixer tap at the back.
function sinkParts(kind, x, y, depth, width) {
  if (kind === 'none') return [];
  const metal = mat(METAL, { rough: 0.3, metal: 0.9 });
  const dark = mat('#14161a', { rough: 0.3, metal: 0.6 });
  const double = kind === 'double';
  const basinW = double ? Math.min(0.24, Math.max(0.14, width * 0.14)) : Math.min(0.5, Math.max(0.24, width * 0.28));
  const basinD = Math.min(0.38, Math.max(0.2, depth * 0.55));
  const gap = 0.05;
  const out = [];
  const centres = double ? [-1, 1] : [0];
  for (const s of centres) {
    const cx = x + (double ? s * (basinW + gap) / 2 : 0);
    out.push(at(box(basinW, 0.012, basinD, metal, { r: 0.006 }), cx, y, 0));
    out.push(at(box(Math.max(0.08, basinW - 0.05), 0.006, Math.max(0.1, basinD - 0.05), dark, { r: 0.004 }), cx, y + 0.007, 0));
  }
  const fz = -depth / 2 + Math.max(0.06, depth * 0.12);
  out.push(at(cyl(0.015, 0.015, 0.24, metal, 12), x, y, fz));
  const spout = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.18, 10), metal);
  spout.rotation.x = Math.PI / 2;
  spout.position.set(x, y + 0.22, fz + 0.09);
  out.push(spout, at(box(0.06, 0.012, 0.012, metal, { r: 0 }), x, y + 0.18, fz + 0.02));
  return out;
}

const builders = {
  rug({ size = [2, 1.4], color = '#3b4a66' }) {
    const g = group(
      at(box(size[0], 0.016, size[1], mat(color, { rough: 1 }), { r: 0.006 }), 0, 0, 0),
      at(box(size[0] - 0.24, 0.018, size[1] - 0.24, mat(darker(color, 1.18), { rough: 1 }), { r: 0.006 }), 0, 0, 0),
    );
    g.userData.flat = true;
    return g;
  },

  sofa(item) {
    const { width = 2.2, color = '#8b93a7' } = item;
    const depth = depthOf(item);
    const g = seating(width, depth, color, width > 2 ? 3 : 2);
    // throw pillow
    const pillow = at(box(0.36, 0.36, 0.12, mat('#d9b98a', { rough: 1 }), { r: 0.05 }), -width / 2 + 0.42, 0.46, -depth / 2 + 0.375);
    pillow.rotation.set(-0.25, 0.3, 0.1);
    g.add(pillow);
    return g;
  },

  armchair(item) {
    const { color = '#c28a5a' } = item;
    return seating(0.92, depthOf(item), color, 1);
  },

  coffeeTable(item) {
    const { width = 1.1 } = item;
    const depth = depthOf(item);
    const wood = mat(WOOD, { rough: 0.6 });
    return group(
      at(box(width, 0.04, depth, wood, { r: 0.015 }), 0, 0.36, 0),
      at(box(width - 0.16, 0.02, Math.max(0.18, depth - 0.14), mat(BLACK, { rough: 0.5 }), { r: 0.008 }), 0, 0.14, 0),
      ...legs(width, depth, 0.36, mat(BLACK, { rough: 0.5 }), 0.07, 0.015),
      at(box(0.24, 0.035, 0.17, mat('#c9553f', { rough: 0.9 }), { r: 0.006 }), 0.22, 0.4, depth * 0.09),
      at(cyl(0.05, 0.04, 0.09, mat(WHITE, { rough: 0.4 })), -0.3, 0.4, -depth * 0.14),
    );
  },

  tv(item) {
    const { width = 1.7 } = item;
    const depth = depthOf(item);
    const sw = width * 0.84;
    const sh = sw * 0.5625;
    const screen = new THREE.MeshStandardMaterial({
      color: '#05070c', roughness: 0.25, emissive: '#27407a', emissiveIntensity: 0.35,
    });
    const screenZ = -depth / 2 + 0.05;
    return group(
      at(box(width, 0.36, depth, mat(DARK_WOOD, { rough: 0.6 }), { r: 0.015 }), 0, 0.1, 0),
      ...legs(width, depth, 0.1, mat(BLACK), 0.08, 0.015),
      ...doorLines(width, 0.3, 0.13, depth / 2, 3, mat(BLACK)),
      at(box(sw + 0.03, sh + 0.03, 0.035, mat(BLACK, { rough: 0.4 }), { r: 0.008 }), 0, 0.72, screenZ),
      at(box(sw - 0.02, sh - 0.02, 0.01, screen, { r: 0 }), 0, 0.745, screenZ + 0.021),
      at(box(0.5, 0.07, 0.09, mat('#2a2c33', { rough: 0.7 }), { r: 0.02 }), 0, 0.46, depth / 2 - 0.15),
    );
  },

  // house3d: a low TV stand without a TV (the TV is a linked device that stands on it)
  tvStand(item) {
    const { width = 1.5 } = item;
    const depth = depthOf(item);
    return group(
      at(box(width, 0.36, depth, mat(DARK_WOOD, { rough: 0.6 }), { r: 0.015 }), 0, 0.1, 0),
      ...legs(width, depth, 0.1, mat(BLACK), 0.08, 0.015),
      ...doorLines(width, 0.3, 0.13, depth / 2, 3, mat(BLACK)),
    );
  },

  sideboard(item) {
    const { width = 1.6 } = item;
    const depth = depthOf(item);
    return group(
      ...legs(width, depth, 0.16, mat(BLACK), 0.07, 0.015),
      at(box(width, 0.6, depth, mat(WOOD, { rough: 0.6 }), { r: 0.015 }), 0, 0.16, 0),
      ...doorLines(width, 0.54, 0.19, depth / 2, 4, mat(DARK_WOOD)),
      at(cyl(0.07, 0.05, 0.26, mat('#3d6b8c', { rough: 0.35 })), -width / 2 + 0.3, 0.76, 0),
      at(box(0.3, 0.05, 0.2, mat('#d8c9a8', { rough: 0.9 }), { r: 0.006 }), width / 2 - 0.35, 0.76, 0),
    );
  },

  diningSet(item) {
    const { width = 1.8, chairs = 6 } = item;
    const depth = depthOf(item);
    const wood = mat('#b48d63', { rough: 0.55 });
    const g = group(
      at(box(width, 0.05, depth, wood, { r: 0.02 }), 0, 0.71, 0),
      ...legs(width, depth, 0.71, mat(BLACK, { rough: 0.5 }), 0.1, 0.028),
      at(cyl(0.16, 0.1, 0.07, mat(WHITE, { rough: 0.4 })), 0, 0.76, 0),
    );
    const perSide = Math.ceil(chairs / 2);
    for (let i = 0; i < chairs; i++) {
      const side = i < perSide ? 1 : -1;
      const k = i < perSide ? i : i - perSide;
      const n = i < perSide ? perSide : chairs - perSide;
      const c = chair('#2b2e37');
      c.position.set(-width / 2 + (width / n) * (k + 0.5), 0, side * (depth / 2 + 0.12));
      c.rotation.y = side > 0 ? Math.PI : 0;
      g.add(c);
    }
    return g;
  },

  island(item) {
    const { width = 2.0, stools = 3 } = item;
    const depth = depthOf(item);
    const bodyDepth = Math.max(0.3, depth - 0.24);
    const g = group(
      at(box(width - 0.12, 0.88, bodyDepth, mat('#39424f', { rough: 0.7 }), { r: 0.015 }), 0, 0, -(depth - bodyDepth) / 6),
      at(box(width, 0.05, depth, mat('#e9e7e2', { rough: 0.3 }), { r: 0.015 }), 0, 0.88, 0),
    );
    for (let i = 0; i < stools; i++) {
      const x = -width / 2 + (width / stools) * (i + 0.5);
      const z = depth / 2 + 0.19;
      g.add(group(
        at(cyl(0.16, 0.16, 0.012, mat(BLACK, { rough: 0.4 })), x, 0, z),
        at(cyl(0.015, 0.015, 0.64, mat(METAL, { rough: 0.3, metal: 0.8 }), 10), x, 0, z),
        at(cyl(0.17, 0.15, 0.05, mat('#c28a5a', { rough: 0.9 })), x, 0.64, z),
      ));
    }
    return g;
  },

  kitchen(item) {
    const { width = 3 } = item;
    const { uppers, counterHeight, counterThickness, counterOverhang, cooktop, sink, backsplash } = kitchenOf(item);
    const depth = depthOf(item);
    const bodyDepth = Math.max(0.3, depth - counterOverhang);
    const bodyHeight = Math.max(0.4, counterHeight - counterThickness);
    const bodyZ = -counterOverhang / 2; // the base run sits back, so the top overhangs only at the front
    const front = mat('#e4e1da', { rough: 0.6 });
    const seam = mat('#b9b6ae');
    const n = Math.max(2, Math.round(width / 0.6));
    const g = group(
      at(box(width, bodyHeight, bodyDepth, front, { r: 0.008 }), 0, 0, bodyZ),
      ...doorLines(width, Math.max(0.1, bodyHeight - 0.08), 0.04, bodyZ + bodyDepth / 2, n, seam),
      at(box(width + counterOverhang * 2, counterThickness, depth, mat('#33363d', { rough: 0.35 }), { r: 0.008 }), 0, counterHeight - counterThickness, 0),
      ...cooktopParts(cooktop, -width / 4, counterHeight, depth, width),
      ...sinkParts(sink, width / 4, counterHeight, depth, width),
    );
    if (backsplash) {
      g.add(at(box(width, 0.45, 0.02, front, { r: 0.004 }), 0, counterHeight, -depth / 2 + 0.01));
    }
    if (uppers) {
      const upperDepth = Math.max(0.2, Math.min(0.35, depth - 0.05));
      const upperZ = -depth / 2 + upperDepth / 2;
      const hood = Math.min(0.7, Math.max(0.3, width * 0.35));
      g.add(
        at(box(width, 0.72, upperDepth, front, { r: 0.008 }), 0, 1.48, upperZ),
        ...doorLines(width, 0.66, 1.51, upperZ + upperDepth / 2, n, seam),
        at(box(hood, 0.1, upperDepth + 0.07, mat('#2f3239', { rough: 0.4, metal: 0.4 }), { r: 0.008 }), -width / 4, 1.42, upperZ + 0.035),
      );
    }
    return g;
  },

  fridge(item) {
    const { width = 0.7 } = item;
    const depth = depthOf(item);
    const body = mat('#c5c9d0', { rough: 0.35, metal: 0.5 });
    return group(
      at(box(width, 1.92, depth, body, { r: 0.025 }), 0, 0, 0),
      at(box(width - 0.04, 0.008, 0.005, mat('#7c8088'), { r: 0 }), 0, 1.25, depth / 2),
      at(box(0.02, 0.5, 0.03, mat('#70747c', { metal: 0.7, rough: 0.3 }), { r: 0.008 }), -0.26, 1.34, depth / 2 + 0.01),
      at(box(0.02, 0.4, 0.03, mat('#70747c', { metal: 0.7, rough: 0.3 }), { r: 0.008 }), -0.26, 0.76, depth / 2 + 0.01),
    );
  },

  bed(item) {
    const { width = 1.6, color = '#7f8fb5' } = item;
    const depth = depthOf(item);
    const linen = mat('#f1efea', { rough: 1 });
    const g = group(
      at(box(width + 0.1, 0.26, depth + 0.04, mat(DARK_WOOD, { rough: 0.7 }), { r: 0.03 }), 0, 0.04, 0),
      at(box(width + 0.16, 1.02, 0.1, mat(darker(color, 0.6), { rough: 1 }), { r: 0.04 }), 0, 0, -depth / 2),
      at(box(width, 0.2, depth - 0.06, linen, { r: 0.07 }), 0, 0.28, 0.02),
      at(box(width + 0.05, 0.13, depth * 0.63, mat(color, { rough: 1 }), { r: 0.06 }), 0, 0.4, depth * 0.17),
      at(box(width + 0.06, 0.05, 0.3, mat(darker(color, 0.8), { rough: 1 }), { r: 0.02 }), 0, 0.5, depth * 0.36),
    );
    for (const sx of [-1, 1]) {
      const pillow = at(box(width / 2 - 0.14, 0.13, 0.42, linen, { r: 0.06 }), sx * width / 4, 0.46, -depth / 2 + 0.36);
      pillow.rotation.x = -0.18;
      g.add(pillow);
    }
    return g;
  },

  nightstand(item) {
    const depth = depthOf(item);
    return group(
      at(box(0.46, 0.44, depth, mat(WOOD, { rough: 0.6 }), { r: 0.015 }), 0, 0.06, 0),
      ...legs(0.46, depth, 0.06, mat(BLACK), 0.06, 0.014),
      at(box(0.4, 0.006, 0.005, mat(DARK_WOOD), { r: 0 }), 0, 0.28, depth / 2),
    );
  },

  dresser(item) {
    const { width = 1.3 } = item;
    const depth = depthOf(item);
    const g = group(
      ...legs(width, depth, 0.1, mat(BLACK), 0.06, 0.015),
      at(box(width, 0.74, depth, mat(WHITE, { rough: 0.6 }), { r: 0.015 }), 0, 0.1, 0),
      at(cyl(0.09, 0.07, 0.18, mat('#c9a15e', { rough: 0.4 })), width / 2 - 0.3, 0.84, 0),
    );
    for (let i = 1; i < 3; i++) g.add(at(box(width - 0.06, 0.006, 0.005, mat('#b9b6ae'), { r: 0 }), 0, 0.1 + 0.247 * i, depth / 2));
    return g;
  },

  plant({ height = 1.2 }) {
    const rand = rng(Math.round(height * 1000));
    const leaves = [mat('#3f7d52', { rough: 0.9 }), mat('#4f9462', { rough: 0.9 }), mat('#35694a', { rough: 0.9 })];
    const g = group(
      at(cyl(0.17, 0.12, 0.3, mat('#d7d0c4', { rough: 0.8 })), 0, 0, 0),
      at(cyl(0.15, 0.15, 0.02, mat('#3a2c22', { rough: 1 })), 0, 0.285, 0),
      at(cyl(0.015, 0.02, height * 0.55, mat('#6b4a33', { rough: 1 }), 8), 0, 0.3, 0),
    );
    const count = Math.round(6 + height * 5);
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1);
      const y = 0.5 + t * (height - 0.62);
      const spread = 0.28 * Math.sin(Math.PI * (0.25 + t * 0.7));
      const a = rand() * Math.PI * 2;
      const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.13 + rand() * 0.1, 1), leaves[i % 3]);
      blob.position.set(Math.cos(a) * spread * rand(), y, Math.sin(a) * spread * rand());
      blob.scale.y = 0.75 + rand() * 0.3;
      g.add(blob);
    }
    return g;
  },

  vanity(item) {
    const { width = 1.0 } = item;
    const depth = depthOf(item);
    const bodyDepth = Math.max(0.25, depth - 0.02);
    const mirror = new THREE.MeshStandardMaterial({ color: '#b9c7dc', roughness: 0.12, metalness: 0.9 });
    return group(
      at(box(width, 0.62, bodyDepth, mat(WOOD, { rough: 0.6 }), { r: 0.012 }), 0, 0.2, 0),
      ...doorLines(width, 0.56, 0.23, bodyDepth / 2, 2, mat(DARK_WOOD)),
      at(box(width + 0.03, 0.04, depth, mat(WHITE, { rough: 0.25 }), { r: 0.012 }), 0, 0.82, 0),
      at(cyl(0.19, 0.15, 0.1, mat(WHITE, { rough: 0.2 })), 0, 0.86, 0.02),
      at(cyl(0.012, 0.012, 0.2, mat(METAL, { rough: 0.2, metal: 0.9 }), 10), 0, 0.86, -depth / 2 + 0.07),
      at(box(width * 0.82, 0.8, 0.025, mirror, { r: 0.01 }), 0, 1.08, -depth / 2 + 0.025),
    );
  },

  bathtub(item) {
    const depth = depthOf(item);
    return group(
      at(box(1.7, 0.56, depth, mat(WHITE, { rough: 0.25 }), { r: 0.1 }), 0, 0, 0),
      at(box(1.5, 0.02, Math.max(0.2, depth - 0.2), mat('#9fd3ec', { rough: 0.1, emissive: '#1d4f6b', emissiveIntensity: 0.25 }), { r: 0.009 }), 0, 0.545, 0),
      at(cyl(0.014, 0.014, 0.2, mat(METAL, { rough: 0.2, metal: 0.9 }), 10), -0.74, 0.56, 0),
    );
  },

  toilet(item) {
    const depth = depthOf(item);
    const c = mat(WHITE, { rough: 0.25 });
    const bowl = at(cyl(0.19, 0.13, 0.4, c), 0, 0, depth / 2 - 0.23);
    bowl.scale.z = 1.25;
    const lid = at(cyl(0.2, 0.2, 0.03, c), 0, 0.4, depth / 2 - 0.23);
    lid.scale.z = 1.25;
    return group(at(box(0.38, 0.78, 0.17, c, { r: 0.03 }), 0, 0, -depth / 2 + 0.085), bowl, lid);
  },

  // house3d: a wall-mounted shower head: a riser on the wall, a mixer at hand height, an arm and a
  // round head above it. The back (local -z) is the wall and it faces +z into the room; `height` is
  // how high the head sits, `width` its diameter. Position it against a wall (WALL_FURNITURE).
  showerHead({ width = 0.3, height = 2.0 }) {
    const r = showerHeadWidth(width) / 2;
    const D = showerHeadDepth(width);
    const wall = -D / 2 + 0.03;          // the riser stands just off the back face
    const top = Math.min(2.6, Math.max(1.4, Number(height) || 2)); // the head's underside
    const armZ = D / 2 - r - 0.02;       // the head's centre, clear of the front face
    const chrome = mat('#d2d6dc', { rough: 0.3, metal: 0.5 });
    const dark = mat('#3a3e46', { rough: 0.45, metal: 0.3 });
    // A disc facing the room (its axis along z), or hanging under the arm (axis along y).
    const face = (rad, thick, material, seg = 24) => new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, thick, seg), material);
    const onWall = (rad, thick, material, y, z = wall + 0.006) => {
      const m = face(rad, thick, material);
      m.rotation.x = Math.PI / 2;
      m.position.set(0, y, z);
      return m;
    };
    const armLength = Math.max(0.1, armZ - wall);
    const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, armLength, 10), chrome);
    arm.rotation.x = Math.PI / 2;
    arm.position.set(0, top + 0.055, (wall + armZ) / 2);
    const head = face(r, 0.028, chrome, 32);
    head.position.set(0, top + 0.012, armZ);
    const facePlate = face(r * 0.86, 0.006, dark, 32);
    facePlate.position.set(0, top - 0.003, armZ);
    const lever = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.013, 0.15, 10), chrome);
    lever.rotation.x = Math.PI / 2;
    lever.position.set(0, 1.02, wall + 0.13);
    return group(
      at(cyl(0.013, 0.013, top - 0.78, chrome, 12), 0, 0.78, wall),   // riser
      at(cyl(0.02, 0.02, 0.06, chrome, 12), 0, 0.72, wall),           // its foot
      onWall(0.075, 0.024, chrome, 1.02),                             // mixer escutcheon
      onWall(0.05, 0.07, dark, 1.02, wall + 0.05),                    // mixer body
      lever,                                                          // the handle
      onWall(0.032, 0.02, chrome, top - 0.22, wall - 0.002),          // wall bracket
      arm, head, facePlate,
      at(new THREE.Mesh(new THREE.SphereGeometry(0.018, 12, 8), chrome), 0, top + 0.055, armZ),
    );
  },

  // house3d: a glass shower door: a framed transparent leaf, hinged on one side, with a handle.
  // `width` is the leaf's width, `height` its height; the back (local -z) is the wall.
  showerGlass(item) {
    const { width = 0.9, height = 2.0 } = item;
    const w = showerGlassWidth(width);
    const h = showerGlassHeight(height);
    const metal = mat('#c4c9d1', { rough: 0.32, metal: 0.45 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: '#bfe0ee', roughness: 0.03, metalness: 0, transparent: true, opacity: 0.13,
      side: THREE.DoubleSide, depthWrite: false, clearcoat: 0.25, clearcoatRoughness: 0.02,
    });
    const D = depthOf(item);
    // The leaf's frame fills the depth a little: the piece stays thin, but a deeper plan footprint
    // really stands further off the wall instead of only moving its centre. At the 0.14 m default
    // the frame is the original 4 cm, so an old plan looks the same.
    const frame = Math.max(0.04, Math.min(0.16, D * 0.3));
    const plane = -D / 2 + frame / 2 + 0.015; // a small gap between the wall and the back of the frame
    const panel = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.05, w - 0.07), Math.max(0.1, h - 0.09), Math.max(0.008, frame * 0.25)), glass);
    panel.position.set(0, h / 2, plane);
    // The hinge barrels sit on the wall side of the left stile, the handle stands off the right one.
    const hinge = (y) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.12, 14), metal);
      m.position.set(-w / 2 + 0.012, y, plane + 0.024);
      return m;
    };
    const handleBar = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.4, 12), metal);
    handleBar.position.set(w / 2 - 0.1, 1.06, plane + 0.06);
    const standoff = (y) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.05, 10), metal);
      m.rotation.x = Math.PI / 2;
      m.position.set(w / 2 - 0.1, y, plane + 0.032);
      return m;
    };
    return group(
      panel,
      at(box(0.05, h, frame, metal, { r: 0.008 }), -w / 2 + 0.025, 0, plane),   // hinge stile
      at(box(0.05, h, frame, metal, { r: 0.008 }), w / 2 - 0.025, 0, plane),    // handle stile
      at(box(w, 0.055, frame, metal, { r: 0.008 }), 0, h - 0.055, plane),       // top rail
      at(box(w, 0.06, frame, metal, { r: 0.008 }), 0, 0, plane),                // bottom rail
      hinge(0.55), hinge(h - 0.45),
      handleBar, standoff(0.9), standoff(1.22),
    );
  },

  desk(item) {
    const { width = 1.4 } = item;
    const depth = depthOf(item);
    const c = chair('#2b2e37');
    c.position.z = depth / 2 + 0.175;
    c.rotation.y = Math.PI;
    return group(
      at(box(width, 0.04, depth, mat(WOOD, { rough: 0.55 }), { r: 0.012 }), 0, 0.72, 0),
      ...legs(width, depth, 0.72, mat(BLACK), 0.06, 0.02),
      at(box(0.56, 0.34, 0.025, mat(BLACK, { rough: 0.3 }), { r: 0.008 }), 0, 0.86, -depth * 0.277),
      at(box(0.2, 0.1, 0.12, mat(BLACK), { r: 0.008 }), 0, 0.76, -depth * 0.277),
      c,
    );
  },

  wardrobe(item) {
    const { width = 1.6, height = 2.1 } = item;
    const depth = depthOf(item);
    return group(
      at(box(width, height, depth, mat(WHITE, { rough: 0.6 }), { r: 0.015 }), 0, 0, 0),
      ...doorLines(width, height - 0.08, 0.04, depth / 2, Math.max(2, Math.round(width / 0.55)), mat('#b9b6ae')),
    );
  },

  bookshelf(item) {
    const { width = 1.0, height = 1.8 } = item;
    const depth = depthOf(item);
    const rand = rng(Math.round(width * 100 + height * 7));
    const wood = mat(WOOD, { rough: 0.6 });
    const g = group(at(box(width, height, 0.04, wood, { r: 0 }), 0, 0, -depth / 2 + 0.02));
    for (const sx of [-1, 1]) g.add(at(box(0.03, height, depth, wood, { r: 0 }), sx * (width / 2 - 0.015), 0, 0));
    const shelves = Math.round(height / 0.38);
    const colors = ['#c9553f', '#3d6b8c', '#d8c9a8', '#4f9462', '#8b93a7', '#d9b98a'];
    const bookDepth = Math.max(0.08, Math.min(0.2, depth - 0.04));
    for (let i = 0; i <= shelves; i++) {
      const y = (height - 0.03) * (i / shelves);
      g.add(at(box(width, 0.03, depth, wood, { r: 0 }), 0, y, 0));
      if (i === shelves) break;
      let x = -width / 2 + 0.06;
      while (x < width / 2 - 0.12) {
        const bw = 0.03 + rand() * 0.04;
        const bh = 0.2 + rand() * 0.1;
        g.add(at(box(bw, bh, bookDepth, mat(colors[Math.floor(rand() * colors.length)], { rough: 0.9 }), { r: 0 }), x + bw / 2, y + 0.03, 0));
        x += bw + 0.004;
        if (rand() < 0.12) x += 0.12;
      }
    }
    return g;
  },

  // A straight flight up to the floor above: you step on at the front (+z) and climb towards the back.
  stairs(item) {
    const { width = 1, height = 2.9 } = item;
    const depth = depthOf(item);
    const steps = Math.max(3, Math.round(height / 0.18));
    const rise = height / steps;
    const run = depth / steps;
    const body = mat('#d9d4cb', { rough: 0.9 });
    const tread = mat(WOOD, { rough: 0.6 });
    const g = new THREE.Group();
    for (let i = 0; i < steps; i++) {
      const z = depth / 2 - run * (i + 0.5);
      g.add(at(box(width, rise * i + rise - 0.03, run, body, { r: 0 }), 0, 0, z));
      g.add(at(box(width + 0.02, 0.03, run + 0.02, tread, { r: 0.008 }), 0, rise * (i + 1) - 0.03, z));
    }
    // A handrail along the open side.
    const rail = mat(BLACK, { rough: 0.5 });
    const slope = Math.atan2(height, depth);
    const length = Math.hypot(height, depth);
    const bar = at(box(0.04, 0.04, length, rail, { r: 0.015 }), width / 2 - 0.03, height / 2 + 0.9, 0);
    bar.rotation.x = slope;
    g.add(bar);
    for (const t of [0.1, 0.5, 0.9]) {
      g.add(at(box(0.025, 0.9, 0.025, rail, { r: 0 }), width / 2 - 0.03, height * t, depth / 2 - depth * t));
    }
    return g;
  },

  // house3d CABINET: a parametric cabinet (docs/CABINET.zh-CN.md). Its family, size and front
  // modules come from one item; see three/cabinet.js for the layout and the build.
  cabinet: buildCabinet,
};

export const FURNITURE_TYPES = Object.keys(builders);

// Approximate [width, depth] of each piece, for the 2D plan editor.
export function footprint(item) {
  const w = item.width;
  const d = depthOf(item); // undefined for rug / plant / showerHead
  switch (item.type) {
    case 'rug': return item.size || [2, 1.4];
    case 'sofa': return [w || 2.2, d];
    case 'armchair': return [0.92, d];
    case 'coffeeTable': return [w || 1.1, d];
    case 'tv': return [w || 1.7, d];
    case 'tvStand': return [w || 1.5, d];
    case 'sideboard': return [w || 1.6, d];
    case 'diningSet': return [w || 1.8, d + 0.95]; // table + a chair on each side
    case 'island': return [w || 2, d + 0.24];      // worktop + the stools in front
    case 'kitchen': return [w || 3, d];
    case 'fridge': return [0.7, d];
    case 'bed': return [(w || 1.6) + 0.1, d + 0.04];
    case 'nightstand': return [0.46, d];
    case 'dresser': return [w || 1.3, d];
    case 'plant': return [0.45, 0.45];
    case 'vanity': return [w || 1, d];
    case 'bathtub': return [1.7, d];
    case 'toilet': return [0.4, d];
    case 'showerHead': return [showerHeadWidth(w), showerHeadDepth(w)];
    case 'showerGlass': return [showerGlassWidth(w), d];
    case 'desk': return [w || 1.4, d];
    case 'wardrobe': return [w || 1.6, d];
    case 'bookshelf': return [w || 1, d];
    case 'stairs': return [w || 1, d];
    // house3d CABINET: the family defaults and the module strip decide both numbers.
    case 'cabinet': return cabinetFootprint(item);
    default: return [0.6, 0.6];
  }
}

export function buildFurniture(items) {
  const root = new THREE.Group();
  for (const item of items) {
    const make = builders[item.type];
    if (!make || !Array.isArray(item.pos)) {
      console.warn(`[plan] skipping furniture of unknown type "${item.type}"`);
      continue;
    }
    const g = make(item);
    g.position.set(item.pos[0], item.y || 0, item.pos[1]);
    g.rotation.y = THREE.MathUtils.degToRad(item.rot || 0);
    const flat = g.userData.flat;
    g.traverse((o) => {
      // house3d: a transparent pane (the shower glass) must not cast a solid shadow.
      if (o.isMesh) { o.castShadow = !flat && !o.material?.transparent; o.receiveShadow = true; }
    });
    root.add(g);
  }
  return root;
}
