// house3d CABINET (docs/CABINET.zh-CN.md): parametric cabinet helpers and inspector block,
// split out of editor.js. Pure helpers are exported so Node unit tests can cover them directly.
import { CABINET_FAMILIES, CABINET_KINDS, CABINET_LIMITS, cabinetFamily, cabinetLayout, cabinetModules, cabinetDefaultItem } from '../three/cabinet.js';
import { footprint } from '../three/furniture.js';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { tr, t as tf } from '../i18n.js';

const fix = (v) => Math.round(v * 1000) / 1000;
const CAB_PREF_KEY = 'house3d.cabinetFamily';
const CAB_FAMILY_KEYS = Object.keys(CABINET_FAMILIES);
const cabStrip = { display: 'flex', gap: '8px', overflowX: 'auto', padding: '2px 0 8px', scrollbarWidth: 'thin' };
const cabCard = { flex: '0 0 auto', width: '140px', padding: '7px', border: '1px solid rgba(255, 255, 255, 0.12)', borderRadius: '12px', background: 'rgba(255, 255, 255, 0.045)' };
const cabRow = { display: 'flex', alignItems: 'center', gap: '5px' };
const cabSelect = { flex: '1', minWidth: '0', height: '32px', padding: '0 4px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.14)', fontSize: '12.5px' };
const cabNum = { flex: '1', minWidth: '0', height: '32px', padding: '0 6px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.14)', fontSize: '12.5px' };
const cabUnit = { flex: 'none', fontSize: '10.5px', color: 'var(--faint)' };
const cabSwatch = { width: '100%', height: '32px', padding: '2px', borderRadius: '8px', border: '1px solid rgba(255, 255, 255, 0.14)', background: 'transparent' };

export function cabinetPreferredFamily() {
  try {
    const saved = localStorage.getItem(CAB_PREF_KEY);
    return CABINET_FAMILIES[saved] ? saved : 'wardrobe';
  } catch { return 'wardrobe'; }
}

// "Add a cabinet" uses the last family the user worked with (a UI preference, never stored in the
// plan); the item itself carries explicit defaults so the panel and the plan agree from frame one.
export function newCabinetItem() {
  return { type: 'cabinet', ...cabinetDefaultItem(cabinetPreferredFamily()) };
}

// The stored module strip as a plain, writable list (widths only where the plan has them).
export function cabinetRawModules(item) {
  return cabinetModules(item).map((m) => {
    const out = { kind: m.kind };
    if (m.w != null) out.w = Math.round(m.w * 1000) / 1000;
    if (m.kind === 'drawer') out.n = m.n;
    if (m.kind === 'open') out.shelves = m.shelves;
    return out;
  });
}

export function setCabinetModules(item, list) {
  item.modules = list.length ? list.slice(0, 12) : [{ kind: 'door' }];
}

// Depth grows towards the room, not into the wall: keep the back where it was, so a fitted
// cabinet does not float when its depth (or its family's default depth) changes.
export function cabinetKeepBack(item, beforeDepth) {
  if (!Array.isArray(item.pos)) return;
  const delta = cabinetLayout(item).depth - beforeDepth;
  if (Math.abs(delta) < 1e-9) return;
  const r = ((item.rot || 0) * Math.PI) / 180;
  item.pos[0] = fix(item.pos[0] + Math.sin(r) * delta / 2);
  item.pos[1] = fix(item.pos[1] + Math.cos(r) * delta / 2);
}

// Butts a dragged cabinet up against the run beside it on the same wall ("整排对齐":
// independent items, joined by snapping, not a group object). Only a side gap under 8 cm snaps.
export function joinCabinetRun(item, furniture, level) {
  if (!Array.isArray(item.pos)) return;
  const v = ((item.rot || 0) % 360 + 360) % 360;
  if (![0, 90, 180, 270].includes(v)) return;
  const along = v === 0 || v === 180 ? 0 : 1;
  const across = 1 - along;
  const [w, depth] = footprint(item);
  let best = Infinity;
  let shift = 0;
  for (const other of furniture || []) {
    if (other === item || other.type !== 'cabinet' || !Array.isArray(other.pos)) continue;
    if ((other.level ?? level) !== (item.level ?? level)) continue;
    if ((((other.rot || 0) % 360 + 360) % 360) !== v) continue;
    const [ow, od] = footprint(other);
    if (Math.abs(od - depth) > 0.02) continue;         // a shallower / deeper piece is another run
    if (Math.abs(other.pos[across] - item.pos[across]) > 0.02) continue;
    // This item left of the other one, or right of it; -1e-6 tolerates touching cabinets.
    const after = other.pos[along] - ow / 2 - (item.pos[along] + w / 2);
    const before = item.pos[along] - w / 2 - (other.pos[along] + ow / 2);
    if (after >= -1e-6 && after < 0.08 && after < best) { best = after; shift = after; }
    if (before >= -1e-6 && before < 0.08 && before < best) { best = before; shift = -before; }
  }
  if (best < Infinity) item.pos[along] = fix(item.pos[along] + shift);
}

export function createCabinetUI(ctx) {
  const { getSel, snapshot, touch, section, row, bind, number, choice, optNum } = ctx;

  // The family chips, sizes, module strip, colours and handle. Returns the three sections so
  // renderInspector's nodes.flat(2) draws them in place.
  function cabinetSection(item) {
    const fam = cabinetFamily(item);
    const L = cabinetLayout(item);

    const chips = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', paddingBottom: '4px' } },
      CAB_FAMILY_KEYS.map((key) => {
        const active = key === fam;
        return h('button.btn', {
          type: 'button',
          'aria-pressed': String(active),
          style: {
            flex: '0 0 auto', height: '34px', padding: '0 12px',
            ...(active ? { background: 'rgba(70, 130, 255, 0.28)', borderColor: 'rgba(120, 175, 255, 0.55)', color: '#fff' } : {}),
          },
          onclick: () => {
            if (key === cabinetFamily(item)) return;
            snapshot(`cabinetFamily${getSel().index}`);
            // The family switches the sizes, plinth, worktop and front to its defaults; colours and
            // the handle stay, so a finished look can be carried to another family.
            const beforeDepth = cabinetLayout(item).depth;
            if (key !== 'wall') delete item.y;
            Object.assign(item, cabinetDefaultItem(key));
            delete item.top;
            cabinetKeepBack(item, beforeDepth);
            try { localStorage.setItem(CAB_PREF_KEY, key); } catch { /* private mode */ }
            touch();
          },
        }, tr(CABINET_FAMILIES[key].label));
      }));

    const sizeField = (key, label) => {
      const spec = CABINET_LIMITS[key];
      const input = number(spec.step);
      input.min = spec.min;
      input.max = spec.max;
      input.placeholder = String(CABINET_FAMILIES[fam][key]);
      return bind(label, input, {
        get: () => item[key] ?? '',
        set: (v) => {
          const before = key === 'depth' ? cabinetLayout(item).depth : 0;
          if (v === '' || v == null) delete item[key];
          else item[key] = v;
          if (key === 'depth') cabinetKeepBack(item, before);
        },
        parse: optNum,
      });
    };

    const cardFor = (m, i) => {
      const kindSelect = h('select', { style: cabSelect, 'aria-label': tf('Module {n} kind', { n: i + 1 }) },
        [['door', 'Door'], ['drawer', 'Drawer'], ['open', 'Open niche']].map(([value, label]) => h('option', { value }, tr(label))));
      kindSelect.value = m.kind;
      kindSelect.addEventListener('change', () => {
        const list = cabinetRawModules(item);
        const target = list[i];
        if (!target) return;
        target.kind = CABINET_KINDS.includes(kindSelect.value) ? kindSelect.value : 'door';
        if (target.kind === 'drawer') target.n = target.n || 3;
        else delete target.n;
        if (target.kind === 'open') target.shelves = target.shelves ?? 2;
        else delete target.shelves;
        snapshot(`cabinetModuleKind${getSel().index}`);
        setCabinetModules(item, list);
        touch();
      });

      const remove = h('button.btn', {
        type: 'button',
        title: 'Remove module',
        'aria-label': tf('Remove module {n}', { n: i + 1 }),
        disabled: L.modules.length <= 1,
        style: { height: '32px', width: '32px', flex: 'none', padding: '0', display: 'grid', placeItems: 'center' },
        onclick: () => {
          const list = cabinetRawModules(item);
          if (list.length <= 1) return;
          list.splice(i, 1);
          snapshot(`cabinetModuleRemove${getSel().index}`);
          setCabinetModules(item, list);
          touch();
        },
      }, icon('close', 13, 2.4));

      const widthInput = h('input', {
        type: 'number', min: '0.05', step: '0.05', inputmode: 'decimal',
        title: tf('Module width'), style: cabNum,
      });
      widthInput.value = String(Math.round(m.w * 1000) / 1000);
      widthInput.addEventListener('input', () => {
        if (widthInput.validity?.badInput) return;
        const only = Number(widthInput.value);
        if (!Number.isFinite(only) || only <= 0) return;
        const list = cabinetRawModules(item);
        // Assigning one width must not silently keep the others implicit: materialise the current
        // layout's widths, then set this one, so the strip becomes weighted as documented.
        const now = cabinetLayout(item);
        now.modules.forEach((mm, k) => { if (list[k]) list[k].w = Math.round(mm.w * 1000) / 1000; });
        list[i].w = Math.min(10, only);
        snapshot(`cabinetModuleWidth${getSel().index}`);
        setCabinetModules(item, list);
        touch({ inspector: false });
      });
      widthInput.addEventListener('change', () => touch());

      const countLabel = m.kind === 'drawer' ? 'Drawers' : 'Shelves';
      const countInput = m.kind === 'door' ? null : h('input', {
        type: 'number', min: m.kind === 'drawer' ? '1' : '0', max: '4', step: '1', inputmode: 'numeric',
        title: tr(countLabel), style: cabNum,
      });
      if (countInput) {
        countInput.value = String(m.kind === 'drawer' ? m.n : m.shelves);
        countInput.addEventListener('input', () => {
          const v = Number(countInput.value);
          const lo = m.kind === 'drawer' ? 1 : 0;
          if (!Number.isInteger(v) || v < lo || v > 4) return;
          const list = cabinetRawModules(item);
          if (!list[i]) return;
          if (m.kind === 'drawer') list[i].n = v;
          else list[i].shelves = v;
          snapshot(`cabinetModuleCount${getSel().index}`);
          setCabinetModules(item, list);
          touch({ inspector: false });
        });
        countInput.addEventListener('change', () => touch());
      }

      return h('div', { style: cabCard },
        h('div', { style: cabRow }, kindSelect, remove),
        h('div', { style: { ...cabRow, marginTop: '6px' } }, widthInput, h('span', { style: cabUnit }, 'm')),
        countInput ? h('div', { style: { ...cabRow, marginTop: '5px' } },
          h('span', { style: cabUnit }, tr(countLabel)), countInput) : null);
    };

    const addModule = (kind, label) => h('button.btn', {
      type: 'button',
      disabled: L.modules.length >= 12,
      style: { flex: '0 0 auto', height: '34px', padding: '0 10px' },
      onclick: () => {
        const list = cabinetRawModules(item);
        if (list.length >= 12) return;
        const now = cabinetLayout(item);
        const extra = kind === 'drawer' ? { n: 3 } : kind === 'open' ? { shelves: 2 } : {};
        if (now.weighted && now.modules.length) {
          // A weighted strip needs a weight for the new slice too: the current average width.
          const avg = now.modules.reduce((sum, mm) => sum + mm.w, 0) / now.modules.length;
          list.push({ kind, w: Math.max(0.05, Math.round(avg * 1000) / 1000), ...extra });
        } else list.push({ kind, ...extra });
        snapshot(`cabinetModuleAdd${getSel().index}`);
        setCabinetModules(item, list);
        touch();
      },
    }, `+ ${tr(label)}`);

    const equal = h('button.btn', {
      type: 'button',
      style: { flex: '0 0 auto', height: '34px', padding: '0 12px' },
      onclick: () => {
        const list = cabinetRawModules(item);
        for (const m of list) delete m.w;
        snapshot(`cabinetModuleEqual${getSel().index}`);
        setCabinetModules(item, list);
        touch();
      },
    }, tr('Equal widths'));

    const colorField = (label, get, set) => {
      const input = h('input', { type: 'color', style: cabSwatch });
      input.value = get();
      input.addEventListener('input', () => {
        snapshot(`cabinetColour${getSel().index}`);
        set(input.value);
        touch({ inspector: false });
      });
      input.addEventListener('change', () => touch());
      return h('label.field', h('span', label), input);
    };

    const hasTop = L.top > 0.005;
    const topBox = bind('Worktop', h('input', { type: 'checkbox' }), {
      get: () => hasTop,
      set: (on) => {
        if (!on) { item.top = false; return; }
        if (item.top === false) delete item.top;
        // A family without a default worktop needs an explicit colour to get one.
        if (cabinetLayout(item).top <= 0.005) item.top = '#3a3d42';
      },
      event: 'change',
    });

    return [
      section('Cabinet',
        chips,
        row(sizeField('width', 'Width, m'), sizeField('depth', 'Depth, m')),
        row(sizeField('height', 'Height, m'), sizeField('plinth', 'Plinth, m')),
        h('p.note', 'Height includes the plinth and the worktop. Values are clamped to the cabinet range (width 0.3–3.6 m, depth 0.2–0.9 m, height 0.3–2.6 m, plinth 0–0.3 m); the plan keeps what you type and the preview shows the clamped piece.')),
      section('Front modules',
        h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' } },
          h('span', { style: { fontSize: '11.5px', color: 'var(--faint)' } }, tr('Left to right')),
          h('span', { style: { fontSize: '11.5px', color: 'var(--faint)' } }, tf('{n} of {max}', { n: L.modules.length, max: 12 }))),
        h('div', { style: cabStrip }, L.modules.map(cardFor)),
        h('div', { style: { display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '2px' } },
          addModule('door', 'Door'), addModule('drawer', 'Drawer'), addModule('open', 'Open niche'), equal),
        h('p.note', 'A door is one front; a drawer slice holds 1–4 drawers; an open slice is a niche with shelves. The slices split the width evenly until you type a width into one: then all slices carry a width and changing the cabinet width re-flows them in proportion. Equal widths clears them again.')),
      section('Colours and handles',
        row(colorField('Door colour', () => L.front, (v) => { item.color = v; }),
          colorField('Carcass colour', () => L.body, (v) => { item.body = v; })),
        row(topBox, hasTop ? colorField('Worktop colour', () => L.worktop, (v) => { item.top = v; }) : null),
        bind('Handle', choice([['bar', 'Bar'], ['knob', 'Knob'], ['none', 'None']]), {
          get: () => L.handle,
          set: (v) => { if (v === 'bar') delete item.handle; else item.handle = v; },
          event: 'change',
        })),
    ];
  }

  return { cabinetSection };
}
