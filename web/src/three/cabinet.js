// house3d CABINET (docs/CABINET.zh-CN.md): one parametric furniture type instead of seven fixed
// catalogue pieces. One plan item describes the whole piece:
//
//   { type: "cabinet",
//     family: "wardrobe" | "base" | "wall" | "tall" | "sideboard" | "vanity",
//     width, depth, height (metres; height includes the plinth and the worktop),
//     plinth (0 = no toe kick), top (a "#rrggbb" worktop colour, or false for none),
//     color (the door fronts), body (the carcass), handle: "bar" | "knob" | "none",
//     modules: [{ kind: "door" | "drawer" | "open", w?, n?, shelves? }] }
//
// `modules` are the slices of the front, left to right. Without `w` they split the width evenly;
// when every slice carries `w` the widths are relative weights, so changing `width` re-flows the
// front instead of rewriting every slice. A double door is two `door` slices.
//
// Everything here is pure and shared by the 3D builder, the 2D plan, the editor's module strip,
// normalize()/check_plan.py and the countertop surface devices stand on — so a width shown in the
// inspector is always the width that is drawn. This file must stay free of editor/UI imports.
import * as THREE from 'three';
import { box, mat, at } from './kit.js';

const FRONT = '#e9e6df';
const WORKTOP = '#3a3d42';
const BAR = '#2a2c31';
const KNOB = '#9aa0aa';

const GAP = 0.003;      // the reveal between two fronts (half of it at the outer edge)
const PANEL = 0.018;    // door / carcass panel thickness
const BACK = 0.008;     // back panel
const COUNTER = 0.03;   // worktop thickness; `top` is a colour, the slab is always 3 cm
const SETBACK = 0.06;   // the plinth sits 60 mm behind the fronts
const OVERHANG = 0.02;  // the worktop stands 20 mm proud of the carcass front
const MAX_MODULES = 12;

/** Per-family defaults: what "add a cabinet" means before the user touches a slider. */
export const CABINET_FAMILIES = {
  wardrobe: { label: 'Wardrobe', width: 1.8, depth: 0.6, height: 2.2, plinth: 0.08, counter: 0,
    modules: [{ kind: 'door' }, { kind: 'door' }] },
  base: { label: 'Kitchen base', width: 1.8, depth: 0.6, height: 0.88, plinth: 0.1, counter: COUNTER,
    modules: [{ kind: 'door' }, { kind: 'door' }, { kind: 'drawer', n: 3 }] },
  wall: { label: 'Wall unit', width: 1.8, depth: 0.35, height: 0.72, plinth: 0, counter: 0, y: 1.45,
    modules: [{ kind: 'door' }, { kind: 'door' }] },
  tall: { label: 'Tall unit', width: 0.9, depth: 0.6, height: 2.1, plinth: 0.1, counter: COUNTER,
    modules: [{ kind: 'door' }] },
  sideboard: { label: 'Sideboard', width: 1.6, depth: 0.45, height: 0.55, plinth: 0.06, counter: 0,
    modules: [{ kind: 'door' }, { kind: 'open', shelves: 2 }, { kind: 'door' }] },
  vanity: { label: 'Bathroom vanity', width: 0.9, depth: 0.48, height: 0.82, plinth: 0.1, counter: COUNTER,
    modules: [{ kind: 'door' }, { kind: 'drawer', n: 3 }] },
};

/** The range the editor and the builder clamp a value to (metres). */
export const CABINET_LIMITS = {
  width: { min: 0.3, max: 3.6, step: 0.05 },
  depth: { min: 0.2, max: 0.9, step: 0.05 },
  height: { min: 0.3, max: 2.6, step: 0.05 },
  plinth: { min: 0, max: 0.3, step: 0.01 },
};

export const CABINET_HANDLES = ['bar', 'knob', 'none'];
export const CABINET_KINDS = ['door', 'drawer', 'open'];

const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const numberOr = (v, fallback) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : fallback);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const intOr = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? clamp(Math.round(n), lo, hi) : fallback;
};
const roundMm = (v) => Math.round(v * 1000) / 1000;

function shade(hexColor, k) {
  return `#${new THREE.Color(hexColor).multiplyScalar(k).getHexString()}`;
}

export function cabinetFamily(item = {}) {
  return CABINET_FAMILIES[item.family] ? item.family : 'wardrobe';
}

/** The family defaults as a plain item, for "add a cabinet" and the family chips. */
export function cabinetDefaultItem(family = 'wardrobe') {
  const key = cabinetFamily({ family });
  const def = CABINET_FAMILIES[key];
  const item = {
    family: key,
    width: def.width,
    depth: def.depth,
    height: def.height,
    plinth: def.plinth,
    modules: def.modules.map((m) => ({ ...m })),
  };
  // A wall unit hangs above the worktop; its own y is part of "the wall unit default".
  if (def.y != null) item.y = def.y;
  return item;
}

/** The module strip as stored: kind, an optional width weight, and the drawer/shelf count.
 *  A missing/empty list means "the family's default front", as documented. */
export function cabinetModules(item = {}) {
  const raw = Array.isArray(item.modules) && item.modules.length
    ? item.modules.slice(0, MAX_MODULES)
    : CABINET_FAMILIES[cabinetFamily(item)].modules;
  return raw.map((m) => {
    const o = typeof m === 'string' ? { kind: m } : (m && typeof m === 'object' ? m : {});
    const kind = CABINET_KINDS.includes(o.kind) ? o.kind : 'door';
    const w = Number(o.w);
    return {
      kind,
      w: Number.isFinite(w) && w > 0 ? w : null,
      n: intOr(o.n, 1, 4, 3),
      shelves: intOr(o.shelves, 0, 4, 2),
    };
  });
}

/**
 * The item as a face layout, pure (no three.js objects): the 3D builder, the 2D plan, the editor's
 * module strip and config.js all read this one so they can never disagree. Widths are metres and
 * x0/x1 run from the piece's left edge; `top` is the worktop's thickness (0 when there is none).
 */
export function cabinetLayout(item = {}) {
  const family = cabinetFamily(item);
  const def = CABINET_FAMILIES[family];
  const cl = (key) => clamp(numberOr(item[key], def[key]), CABINET_LIMITS[key].min, CABINET_LIMITS[key].max);
  const width = roundMm(cl('width'));
  const depth = roundMm(cl('depth'));
  const height = roundMm(cl('height'));
  // A plinth or worktop taller than the piece would push the fronts below zero: keep a door's worth.
  const plinth = roundMm(Math.min(cl('plinth'), Math.max(0, height - 0.2)));
  const counter = item.top === false ? 0 : (def.counter || (isHex(item.top) ? COUNTER : 0));
  const top = roundMm(Math.max(0, Math.min(counter, height - plinth - 0.12)));

  const front = isHex(item.color) ? item.color : isHex(item.front) ? item.front : FRONT;
  const body = isHex(item.body) ? item.body : shade(front, 0.94);
  const interior = isHex(item.interior) ? item.interior : shade(front, 0.62);
  const worktop = isHex(item.top) ? item.top : WORKTOP;
  const handle = CABINET_HANDLES.includes(item.handle) ? item.handle : 'bar';

  const spec = cabinetModules(item);
  // Widths become relative weights only when every slice has one; otherwise the front splits evenly.
  const weighted = spec.length > 0 && spec.every((m) => m.w != null);
  const total = spec.reduce((sum, m) => sum + (weighted ? m.w : 1), 0) || 1;
  const modules = [];
  let edge = 0;
  spec.forEach((m, i) => {
    const w = width * ((weighted ? m.w : 1) / total);
    const next = i === spec.length - 1 ? width : edge + w; // the last slice absorbs rounding
    modules.push({ kind: m.kind, w: next - edge, x0: edge, x1: next, n: m.n, shelves: m.shelves, weighted: m.w != null });
    edge = next;
  });

  return {
    family, width, depth, height, plinth, top, front, body, interior, worktop, handle, modules,
    weighted,
    // Where the fronts start and end, in height above the floor.
    faceBottom: plinth + GAP / 2,
    faceTop: height - top - GAP / 2,
  };
}

/** The piece's footprint for the 2D plan and the checkers: [width, depth] in metres. */
export function cabinetFootprint(item = {}) {
  const L = cabinetLayout(item);
  return [L.width, L.depth];
}

/** The height of the surface small devices stand on, or null for families that are not a worktop
 *  (a wardrobe, a wall unit and a tall unit are not counters). */
export function cabinetSurfaceTop(item = {}) {
  const L = cabinetLayout(item);
  return ['base', 'sideboard', 'vanity'].includes(L.family) ? L.height : null;
}

/** Everything normalize() wants to warn about, with the codes declared in config.js. */
export function cabinetIssues(item = {}) {
  const out = [];
  if (item.family != null && !CABINET_FAMILIES[item.family]) {
    out.push({ code: 'unknownCabinetFamily', vars: { family: String(item.family) } });
  }
  const labels = { width: 'Width', depth: 'Depth', height: 'Height', plinth: 'Plinth' };
  const L = cabinetLayout(item);
  for (const key of Object.keys(labels)) {
    if (item[key] == null || item[key] === '') continue;
    const value = Number(item[key]);
    const spec = CABINET_LIMITS[key];
    if (!Number.isFinite(value) || value < spec.min || value > spec.max) {
      out.push({ code: 'cabinetFieldInvalid', vars: {
        field: labels[key], value: Number.isFinite(value) ? value : String(item[key]), used: L[key],
      } });
    }
  }
  if (item.top != null && item.top !== false && !isHex(item.top)) {
    out.push({ code: 'cabinetTopInvalid', vars: {} });
  }
  if (item.handle != null && !CABINET_HANDLES.includes(item.handle)) {
    out.push({ code: 'cabinetHandleInvalid', vars: {} });
  }
  if (item.modules != null) {
    if (!Array.isArray(item.modules) || !item.modules.length) {
      out.push({ code: 'cabinetModulesInvalid', vars: {} });
    } else {
      if (item.modules.length > MAX_MODULES) out.push({ code: 'cabinetModuleLimit', vars: { max: MAX_MODULES } });
      item.modules.slice(0, MAX_MODULES).forEach((m, i) => {
        const o = typeof m === 'string' ? { kind: m } : (m && typeof m === 'object' ? m : {});
        if (o.kind != null && !CABINET_KINDS.includes(o.kind)) {
          out.push({ code: 'cabinetModuleInvalid', vars: { n: i + 1, kind: String(o.kind) } });
        }
        if (o.w != null && !(Number.isFinite(Number(o.w)) && Number(o.w) > 0)) {
          out.push({ code: 'cabinetModuleWidthInvalid', vars: { n: i + 1 } });
        }
        if (o.n != null) {
          const n = Number(o.n);
          if (!Number.isInteger(n) || n < 1 || n > 4) {
            out.push({ code: 'cabinetModuleCountInvalid', vars: {
              n: i + 1, field: 'Drawers', value: String(o.n), used: L.modules[i]?.n ?? 3,
            } });
          }
        }
        if (o.shelves != null) {
          const n = Number(o.shelves);
          if (!Number.isInteger(n) || n < 0 || n > 4) {
            out.push({ code: 'cabinetModuleCountInvalid', vars: {
              n: i + 1, field: 'Shelves', value: String(o.shelves), used: L.modules[i]?.shelves ?? 2,
            } });
          }
        }
      });
    }
  }
  return out;
}

/**
 * The 3D piece: a Group standing on y = 0, centred on its footprint, facing +z, like every other
 * catalogue builder. It is only boxes (the batching in three/batch.js merges them by material),
 * there are no textures, and the fronts stay separate meshes so a later phase can hinge them.
 */
export function buildCabinet(item = {}) {
  const L = cabinetLayout(item);
  const g = new THREE.Group();
  const frontM = mat(L.front, { rough: 0.55 });
  const bodyM = mat(L.body, { rough: 0.7 });
  const insideM = mat(L.interior, { rough: 0.8 });
  const workM = mat(L.worktop, { rough: 0.35, metal: 0.1 });
  const handleM = mat(L.handle === 'knob' ? KNOB : BAR, { rough: 0.35, metal: 0.6 });

  const { width: W, depth: D, height: H, plinth: P, top: T } = L;
  const inner = Math.max(0.02, W - PANEL * 2);
  const carcassH = Math.max(0.05, H - P - T);

  // Plinth: recessed behind the fronts, which is what makes a cabinet read as fitted.
  if (P > 0.005) {
    g.add(at(box(Math.max(0.04, W - 0.02), P, Math.max(0.05, D - SETBACK), bodyM, { r: 0 }), 0, 0, -SETBACK / 2));
  }

  // Carcass: two sides, a bottom and a top rail, and a back (darker, so an open niche reads as inside).
  for (const sx of [-1, 1]) {
    g.add(at(box(PANEL, carcassH, D, bodyM, { r: 0 }), sx * (W / 2 - PANEL / 2), P, 0));
  }
  g.add(at(box(inner, PANEL, D, bodyM, { r: 0 }), 0, P, 0));
  g.add(at(box(inner, PANEL, D, bodyM, { r: 0 }), 0, H - T - PANEL, 0));
  g.add(at(box(inner, carcassH, BACK, insideM, { r: 0 }), 0, P, -D / 2 + BACK / 2));

  // Worktop: flush at the sides, 20 mm proud at the front (a real worktop overhangs).
  if (T > 0.005) {
    g.add(at(box(W, T, D + OVERHANG, workM, { r: 0.004 }), 0, H - T, OVERHANG / 2));
  }

  const faceH = Math.max(0.1, L.faceTop - L.faceBottom);
  const doorZ = D / 2 + PANEL / 2;
  const handleZ = D / 2 + PANEL + 0.012;

  for (const m of L.modules) {
    const cx = -W / 2 + (m.x0 + m.x1) / 2;
    const mw = Math.max(0.03, m.w);
    if (m.kind === 'door') {
      // One slice = one door; the handle sits on the edge nearest the middle of the piece, so a
      // pair of doors reads as a pair without storing a hinge side.
      const w = Math.max(0.02, mw - GAP);
      const h = Math.max(0.02, faceH - GAP);
      g.add(at(box(w, h, PANEL, frontM, { r: 0.003 }), cx, L.faceBottom + GAP / 2, doorZ));
      if (L.handle !== 'none' && h > 0.18) {
        const inset = clamp(w / 2 - 0.055, 0.01, 0.055);
        const hx = cx + (cx <= 0 ? 1 : -1) * inset;
        const hy = L.faceBottom + h - 0.065;
        if (L.handle === 'knob') g.add(at(box(0.026, 0.026, 0.018, handleM, { r: 0.004 }), hx, hy - 0.013, handleZ));
        else g.add(at(box(Math.min(0.12, Math.max(0.04, w - 0.03)), 0.012, 0.02, handleM, { r: 0.005 }), hx, hy, handleZ));
      }
    } else if (m.kind === 'drawer') {
      // A stack of equal fronts with 3 mm reveals, each with one handle near its top.
      const n = m.n;
      const h = Math.max(0.02, (faceH - GAP * (n + 1)) / n);
      for (let i = 0; i < n; i++) {
        const y = L.faceBottom + GAP + i * (h + GAP);
        g.add(at(box(Math.max(0.02, mw - GAP), h, PANEL, frontM, { r: 0.003 }), cx, y, doorZ));
        if (L.handle !== 'none' && h > 0.12) {
          const hy = y + h - Math.min(0.05, h * 0.4);
          if (L.handle === 'knob') g.add(at(box(0.026, 0.026, 0.018, handleM, { r: 0.004 }), cx, hy - 0.013, handleZ));
          else g.add(at(box(Math.min(0.16, Math.max(0.04, mw - 0.04)), 0.012, 0.02, handleM, { r: 0.005 }), cx, hy, handleZ));
        }
      }
    } else {
      // Open: a niche with shelves. The carcass is already there, so only the shelves are added.
      for (let i = 1; i <= m.shelves; i++) {
        const y = P + (carcassH * i) / (m.shelves + 1);
        g.add(at(box(Math.max(0.02, mw - 0.012), 0.016, Math.max(0.03, D - 0.04), bodyM, { r: 0 }), cx, y, -0.005));
      }
    }
  }
  return g;
}
