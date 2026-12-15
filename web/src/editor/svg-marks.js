// The plan editor's SVG marks: the symbols drawn on the top-down plan for devices, wall-mounted
// bathroom pieces, cabinet modules and the outline of a room made of parts. Pure drawing helpers
// (they only build DOM nodes), split out of editor.js.
import { icon } from '../ui/icons.js';
import { cabinetLayout } from '../three/cabinet.js';

export const SVG = 'http://www.w3.org/2000/svg';
export const sv = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...kids.filter((k) => k != null));
  return el;
};


// house3d: plan symbols for wall plates and devices (lucide icons drawn into the SVG plan).
export const GLYPH_TYPES = ['switch', 'outlet', 'ceilingFan', 'fan', 'tv', 'speaker', 'appliance', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan', 'vacuum'];
export const FACING_TYPES = ['speaker', 'tv', 'fan', 'washer', 'dryer', 'fridge', 'presence', 'bike', 'floorFan', 'curtain'];
// footprint [width, depth] of devices drawn as boxes on the plan (matches three/lights.js)
export const BOX_TYPES = {
  fridge: () => [0.7, 0.68], washer: () => [0.6, 0.6], dryer: () => [0.6, 0.6], bike: () => [0.62, 1.86], floorFan: () => [0.38, 0.22],
  tv: (l) => [(l.length ?? 1.25) + 0.03, 0.1], appliance: (l) => [l.length ?? 0.4, l.length ?? 0.4], speaker: () => [0.22, 0.2],
  curtain: (l) => [l.length ?? 1.6, 0.16],
}; // drawn with an arrow on the side they face (the soundbar too)
export function planGlyph(name, x, y, size, counterRot = 0) {
  // The icon's shapes are copied into a plain <g> (scaled from lucide's 24-unit box, centred on
  // x, y). A nested <svg> is placed differently by Chrome/Edge and Firefox at this tiny scale.
  const src = icon(name, 24, 2.2);
  const g = document.createElementNS(SVG, 'g');
  const k = size / 24;
  g.setAttribute('transform', `rotate(${counterRot} ${x} ${y}) translate(${x - 12 * k} ${y - 12 * k}) scale(${k})`);
  g.setAttribute('class', 'p-glyph');
  for (const [a, v] of [['fill', 'none'], ['stroke', 'currentColor'], ['stroke-width', '2.2'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round']]) g.setAttribute(a, v);
  g.append(...[...src.childNodes]);
  return g;
}
// house3d: plan marks for the wall-mounted bathroom pieces, in the piece's own local metres.
const WALL_MARK = { stroke: 'rgba(255, 255, 255, 0.55)', 'stroke-width': 0.022, fill: 'none', 'pointer-events': 'none' };
export function showerHeadMarks(w, d) {
  const r = Math.min(w / 2, 0.16);
  const y = d / 2 - r - 0.02;
  return [
    sv('line', { ...WALL_MARK, x1: 0, y1: -d / 2 + 0.02, x2: 0, y2: y - r }),
    sv('circle', { ...WALL_MARK, cx: 0, cy: y, r }),
    sv('circle', { cx: 0, cy: -d / 2 + 0.07, r: 0.035, fill: 'rgba(255, 255, 255, 0.4)', stroke: 'none', 'pointer-events': 'none' }),
  ];
}
export function showerGlassMarks(w) {
  return [
    sv('line', { ...WALL_MARK, stroke: 'rgba(200, 232, 248, 0.85)', 'stroke-width': 0.035, x1: -w / 2, y1: 0, x2: w / 2, y2: 0 }),
    // the swing of the hinged leaf, into the room
    sv('path', { d: `M${w / 2} 0A${w} ${w} 0 0 1 ${-w / 2} ${w}`, fill: 'none', stroke: 'rgba(255, 255, 255, 0.2)', 'stroke-width': 0.018, 'stroke-dasharray': '0.08 0.06', 'pointer-events': 'none' }),
    sv('circle', { cx: w / 2 - 0.07, cy: 0, r: 0.03, fill: 'rgba(255, 255, 255, 0.55)', stroke: 'none', 'pointer-events': 'none' }),
    sv('circle', { cx: -w / 2 + 0.025, cy: 0, r: 0.022, fill: 'rgba(255, 255, 255, 0.45)', stroke: 'none', 'pointer-events': 'none' }),
  ];
}
// house3d CABINET: the module strip on the plan. Dividers between the front slices; an open niche
// gets a lighter band (drawers are not drawn at plan scale). Local metres, like the rect above.
export function cabinetMarks(item) {
  const L = cabinetLayout(item);
  const out = [];
  for (const m of L.modules) {
    if (m.kind !== 'open') continue;
    out.push(sv('rect', {
      x: m.x0 - L.width / 2 + 0.012, y: -L.depth / 2 + 0.012,
      width: Math.max(0.01, m.w - 0.024), height: Math.max(0.01, L.depth - 0.024),
      fill: 'rgba(255, 255, 255, 0.11)', stroke: 'none', 'pointer-events': 'none',
    }));
  }
  for (const m of L.modules.slice(1)) {
    out.push(sv('line', {
      x1: m.x0 - L.width / 2, y1: -L.depth / 2, x2: m.x0 - L.width / 2, y2: L.depth / 2,
      stroke: 'rgba(255, 255, 255, 0.28)', 'stroke-width': 0.018, 'pointer-events': 'none',
    }));
  }
  return out;
}

// The outline of a union of rectangles [x, z, w, d]: every edge piece not shared with another
// rectangle of the same union, as [x1, z1, x2, z2] lines.
export function unionOutline(rects) {
  const out = [];
  const E = 1e-6;
  for (const [x, z, w, d] of rects) {
    const edges = [[x, z, x + w, z, 'h', -1], [x, z + d, x + w, z + d, 'h', 1], [x, z, x, z + d, 'v', -1], [x + w, z, x + w, z + d, 'v', 1]];
    for (const [ax, az, bx, bz, o, side] of edges) {
      const c = o === 'h' ? az : ax;
      let pieces = [[o === 'h' ? ax : az, o === 'h' ? bx : bz]];
      for (const [qx, qz, qw, qd] of rects) {
        // a neighbour on the other side of this edge covers part of it
        const touches = o === 'h' ? (side < 0 ? Math.abs(qz + qd - c) < E : Math.abs(qz - c) < E)
          : (side < 0 ? Math.abs(qx + qw - c) < E : Math.abs(qx - c) < E);
        if (!touches) continue;
        const [lo, hi] = o === 'h' ? [qx, qx + qw] : [qz, qz + qd];
        pieces = pieces.flatMap(([p0, p1]) => [[p0, Math.min(p1, lo)], [Math.max(p0, hi), p1]].filter(([u, v]) => v - u > E));
      }
      for (const [p0, p1] of pieces) out.push(o === 'h' ? [p0, c, p1, c] : [c, p0, c, p1]);
    }
  }
  return out;
}
