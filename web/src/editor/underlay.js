// house3d: floor-plan image underlay (import, JPEG downscale, fit to floor, two-point calibration
// and inspector card), split out of editor.js. Pure geometry/size helpers are exported so Node unit
// tests can cover them directly.
import { underlayOf, UNDERLAY_MAX_BYTES } from '../config.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { tr, t as tf } from '../i18n.js';

export const UNDERLAY_PX = 1600;
const fix = (v) => Math.round(v * 1000) / 1000;

export function underlayBytes(src) {
  return Math.max(0, Math.round(((src.length - src.indexOf(',') - 1) * 3) / 4));
}

export function underlaySizeText(bytes) {
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Places a new underlay over the given bounding box (preserving aspect ratio). */
export function placeUnderlayRect(aspect, bounds) {
  const b = bounds || { minX: 0, minZ: 0, maxX: 6, maxZ: 4 };
  const bw = Math.max(0.5, b.maxX - b.minX);
  const bd = Math.max(0.5, b.maxZ - b.minZ);
  const hh = Math.min(bd, bw / aspect);
  const w = hh * aspect;
  return { x: fix(b.minX + (bw - w) / 2), z: fix(b.minZ + (bd - hh) / 2), w: fix(w), h: fix(hh) };
}

/** Fits an existing underlay inside `bounds` (contains, never stretches). */
export function fitUnderlayRect(u, bounds) {
  const bw = bounds.maxX - bounds.minX;
  const bd = bounds.maxZ - bounds.minZ;
  const k = Math.min(bw / u.w, bd / u.h);
  const w = fix(u.w * k);
  const hh = fix(u.h * k);
  return { x: fix(bounds.minX + (bw - w) / 2), z: fix(bounds.minZ + (bd - hh) / 2), w, h: hh };
}

/** Scales an underlay around `p0` so the distance between `p0` and `p1` equals `metres`. */
export function scaleUnderlayAround(u, p0, p1, metres) {
  const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (!(metres > 0) || d < 1e-3) return null;
  const k = metres / d;
  const w = fix(u.w * k);
  const hh = fix(u.h * k);
  return {
    x: fix(p0[0] - (p0[0] - u.x) * k),
    z: fix(p0[1] - (p0[1] - u.z) * k),
    w,
    h: hh,
  };
}

export function createUnderlay(ctx) {
  const {
    getDoc, getLevel, levelRooms, levelName, outline, plan, root, planPoint,
    snapshot, touch, renderPlan, toast, resetView, section, bind, confirmButton,
  } = ctx;

  const planUnderlay = () => underlayOf(getDoc().underlay);

  function encodeUnderlay(img) {
    const k = Math.min(1, UNDERLAY_PX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const hh = Math.max(1, Math.round(img.naturalHeight * k));
    // Progressively smaller and softer, so an unusual (very detailed) photo still fits the plan.
    for (const [scale, quality] of [[1, 0.85], [0.85, 0.8], [0.7, 0.75], [0.55, 0.7]]) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(hh * scale));
      const c2d = canvas.getContext('2d');
      if (!c2d) return null;
      c2d.fillStyle = '#fff'; // a transparent PNG flattens onto white, not black
      c2d.fillRect(0, 0, canvas.width, canvas.height);
      c2d.drawImage(img, 0, 0, canvas.width, canvas.height);
      const src = canvas.toDataURL('image/jpeg', quality);
      if (underlayBytes(src) <= UNDERLAY_MAX_BYTES) return { src, aspect: img.naturalWidth / img.naturalHeight };
    }
    return null;
  }

  async function loadUnderlayFile(file) {
    if (!file || !/^image\//.test(file.type || '')) {
      toast('Choose an image file', true);
      return false;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('not an image'));
        el.src = url;
      });
      const enc = encodeUnderlay(img);
      if (!enc) {
        toast(tf('The image is too large to store (over {size}); try a smaller one', { size: underlaySizeText(UNDERLAY_MAX_BYTES) }), true);
        return false;
      }
      const doc = getDoc();
      snapshot();
      const b = outline(levelRooms()) || outline(doc.rooms);
      doc.underlay = { ...placeUnderlayRect(enc.aspect, b), src: enc.src, opacity: 0.55 };
      resetView();
      touch();
      toast(tf('Image added ({size}) — set its scale with two points', { size: underlaySizeText(underlayBytes(enc.src)) }));
      return true;
    } catch {
      toast('That file is not an image', true);
      return false;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function importUnderlay() {
    const u = planUnderlay();
    if (u?.locked) { toast('Unlock the image first', true); return; }
    const input = h('input', { type: 'file', accept: 'image/*' });
    input.addEventListener('change', () => { if (input.files?.[0]) loadUnderlayFile(input.files[0]); });
    input.click();
  }

  function removeUnderlay() {
    snapshot();
    delete getDoc().underlay;
    endCalibrate();
    touch();
    toast('Floor-plan image removed');
  }

  function fitUnderlayToFloor() {
    const u = planUnderlay();
    if (!u) return;
    if (u.locked) { toast('Unlock the image first', true); return; }
    const doc = getDoc();
    const b = outline(levelRooms()) || outline(doc.rooms);
    if (!b) { toast('Draw a room (or copy one) first', true); return; }
    snapshot();
    doc.underlay = { ...doc.underlay, ...fitUnderlayRect(u, b) };
    touch();
    toast(tf('Image fitted to {name}', { name: levelName(getLevel()) }));
  }

  /* Two-point scale: click two points on the image (a wall's two ends), type its real length, and
     the image is scaled around the first point. Rooms already drawn keep their place; the second
     point lands where it belongs. */
  let calibrating = null; // { points: [[x, z], ...] }
  let calBar = null;

  function startCalibrate() {
    const u = planUnderlay();
    if (!u) return;
    if (u.locked) { toast('Unlock the image first', true); return; }
    if (u.hidden) { toast('Show the image first', true); return; }
    calibrating = { points: [] };
    if (!calBar) {
      calBar = h('div.draft-bar.underlay-bar');
      root.appendChild(calBar);
    }
    plan.classList.add('calibrating');
    paintCalBar();
    renderPlan();
    toast('Click two points on the image (both ends of a wall)');
  }

  function endCalibrate() {
    calibrating = null;
    calBar?.remove();
    calBar = null;
    plan.classList.remove('calibrating');
    renderPlan();
  }

  function calibratePoint(ev) {
    const p = planPoint(ev);
    if (calibrating.points.length >= 2) calibrating.points = [];
    calibrating.points.push([p[0], p[1]]);
    paintCalBar();
    renderPlan();
  }

  function paintCalBar() {
    if (!calBar || !calibrating) return;
    const n = calibrating.points.length;
    const nodes = [h('span.draft-text', n < 2
      ? tf('Click two points on the image ({n}/2)', { n })
      : tr('How far apart are those two points in real life?'))];
    if (n >= 2) {
      const input = h('input.dist-input', { type: 'number', min: 0.1, step: 0.05, placeholder: '3.60', 'aria-label': 'Real distance, m' });
      const apply = () => applyCalibration(Number(input.value));
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); apply(); } });
      nodes.push(input,
        h('button.btn.primary', { onclick: apply }, 'Apply'),
        h('button.btn', { onclick: () => { calibrating.points = []; paintCalBar(); renderPlan(); } }, 'Redo'));
    }
    nodes.push(h('button.btn', { onclick: endCalibrate }, 'Cancel'));
    calBar.replaceChildren(...nodes);
    if (n >= 2) calBar.querySelector('input')?.focus();
  }

  function applyCalibration(metres) {
    const u = planUnderlay();
    if (!u || !calibrating || calibrating.points.length < 2) return;
    const [p0, p1] = calibrating.points;
    const scaled = scaleUnderlayAround(u, p0, p1, metres);
    if (!scaled) { toast('Enter the real distance, in metres', true); return; }
    const doc = getDoc();
    snapshot();
    doc.underlay = { ...doc.underlay, ...scaled };
    endCalibrate();
    touch();
    toast(tf('Image scaled to {w} × {h} m', { w: scaled.w, h: scaled.h }));
  }

  function underlaySection() {
    const u = planUnderlay();
    const doc = getDoc();
    if (!u) {
      return section('Floor-plan image',
        h('p.note', 'Import a photo or scan of your floor plan: it is drawn under the rooms so you can trace over it. It is stored inside the plan (JPEG, up to 1.5 MB).'),
        h('button.btn.wide', { onclick: importUnderlay }, icon('image', 14, 2.2), 'Import image'));
    }
    const opacity = h('input', { type: 'range', min: 10, max: 100, step: 5, value: String(Math.round(u.opacity * 100)) });
    opacity.addEventListener('input', () => {
      snapshot('underlayOpacity');
      doc.underlay.opacity = Number(opacity.value) / 100;
      touch({ inspector: false });
    });
    return section('Floor-plan image',
      h('div.underlay-head',
        h('img.underlay-thumb', { src: u.src, alt: 'Floor-plan image' }),
        h('div', h('b', tf('{w} × {h} m', { w: fix(u.w), h: fix(u.h) })),
          h('span', tf('{size} stored in the plan', { size: underlaySizeText(underlayBytes(u.src)) })))),
      h('label.field', h('span', 'Opacity, %'), opacity),
      bind('Show the image', h('input', { type: 'checkbox' }), {
        get: () => !u.hidden,
        set: (on) => { if (on) delete doc.underlay.hidden; else doc.underlay.hidden = true; },
        event: 'change',
      }),
      bind('Lock the image (no importing, fitting or calibrating)', h('input', { type: 'checkbox' }), {
        get: () => u.locked,
        set: (on) => { if (on) doc.underlay.locked = true; else delete doc.underlay.locked; },
        event: 'change',
      }),
      h('div.fields',
        h('button.btn', { disabled: u.locked, onclick: fitUnderlayToFloor }, icon('fit', 14, 2.2), 'Fit to floor'),
        h('button.btn', { disabled: u.locked, onclick: startCalibrate }, icon('ruler', 14, 2.2), 'Two-point scale')),
      h('div.fields',
        h('button.btn', { disabled: u.locked, onclick: importUnderlay }, icon('image', 14, 2.2), 'Replace image'),
        confirmButton(tf('Remove the image'), removeUnderlay)),
      h('p.note', 'Two-point scale: click both ends of a wall you know, then type its real length. The image is scaled around the first point, so rooms you already drew stay put.'));
  }

  function dispose() {
    calibrating = null;
    calBar?.remove();
    calBar = null;
  }

  return {
    planUnderlay,
    loadUnderlayFile,
    importUnderlay,
    removeUnderlay,
    fitUnderlayToFloor,
    startCalibrate,
    endCalibrate,
    calibratePoint,
    isCalibrating: () => Boolean(calibrating),
    calibrationPoints: () => calibrating?.points || [],
    underlaySection,
    dispose,
  };
}
