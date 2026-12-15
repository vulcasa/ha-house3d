// house3d: specialised room & device inspector sections (raised floor, stacked laundry, vacuum,
// curtain, presence sensor, colour-follow, TV remote, safety confirmation), split out of editor.js.
import { isLinked, clampFloorRaise, LAUNDRY_TYPES, LAUNDRY_HEIGHT } from '../config.js';
import { getHass } from '../ha.js';
import { h } from '../ui/dom.js';
import { t as tf } from '../i18n.js';

const fix = (v) => Math.round(v * 1000) / 1000;

export function createInspectorSections(ctx) {
  const {
    getDoc, getSel, firstLevel, levelWallHeight, typeLabel,
    snapshot, touch, toast, section, row, bind, number, choice, prop, optNum, parseNum,
  } = ctx;

  // house3d: a room's raised floor. It edits live while the value is valid, and clamps (with a
  // warning) only when the field is committed, so typing "1.25" does not fight the cap on "1".
  function raisedFloorField(item) {
    const H = levelWallHeight(item.level ?? firstLevel());
    const cap = Math.max(0, H - 0.05);
    const input = h('input', { type: 'number', min: 0, max: fix(cap), step: 0.05, inputmode: 'decimal' });
    input.value = item.floorRaise ?? '';
    const save = (value) => {
      snapshot(`floorRaise${getSel().index}`);
      if (value > 0) item.floorRaise = fix(value);
      else delete item.floorRaise;
    };
    input.addEventListener('input', () => {
      if (input.validity?.badInput) return; // "-" or "e" on the way to a number: wait for commit
      const raw = input.value.trim();
      if (raw === '') {
        if (item.floorRaise != null) { save(0); touch({ inspector: false }); }
        return;
      }
      const value = Number(raw);
      if (!Number.isFinite(value) || value < 0 || value >= H) return;
      save(value);
      touch({ inspector: false });
    });
    input.addEventListener('change', () => {
      if (input.validity?.badInput) {
        input.value = item.floorRaise ?? '';
        toast('Enter a number of metres', true);
        return;
      }
      const raw = input.value.trim();
      if (raw === '') return;
      const value = Number(raw);
      if (Number.isFinite(value) && value >= 0 && value < H) return;
      const used = clampFloorRaise(value, H);
      save(used);
      input.value = used > 0 ? fix(used) : '';
      toast(tf('Raised floor must be between 0 and {h} m; using {v} m', { h: fix(cap), v: fix(used) }), true);
      touch();
    });
    return h('label.field', h('span', 'Raised floor, m'), input);
  }

  // house3d: a washer / dryer can stand on the other one in the same room ("stackedOn"). Only its
  // height comes from the base unit; X/Z stay where the plan puts them, so moving the lower unit
  // does not move the upper one — line them up by moving both.
  function stackSection(item) {
    const doc = getDoc();
    const others = doc.lights.filter((l) => l !== item && LAUNDRY_TYPES.includes(l.type) && l.room === item.room);
    const chain = (l) => {
      const out = new Set();
      let cur = l;
      while (cur?.stackedOn && !out.has(cur.id)) {
        out.add(cur.id);
        cur = doc.lights.find((x) => x.id === cur.stackedOn);
      }
      return out;
    };
    // A base must be free (one unit on top) and must not itself stand on this unit (a loop).
    const options = others
      .filter((l) => !doc.lights.some((u) => u !== item && u.stackedOn === l.id) && !chain(l).has(item.id))
      .map((l) => [l.id, tf('{name} · {type}', { name: l.name || l.id, type: typeLabel(l.type) })]);
    return section('Stacked laundry',
      bind('Put it on top of', choice([['', '— on the floor —'], ...options]), {
        get: () => item.stackedOn || '',
        set: (v) => {
          if (!v) { delete item.stackedOn; return; }
          item.stackedOn = v;
          delete item.y;
          // Line it up on the lower unit once; from here on X/Z are independent, as documented.
          const base = doc.lights.find((l) => l.id === v);
          if (base && Array.isArray(base.pos)) item.pos = [...base.pos];
        },
        event: 'change',
      }),
      h('p.note', tf('The upper unit stands on the lower one, {up} m up, with a 2 cm stacking kit in the gap. Choosing it lines the upper unit up on top; after that X and Z stay independent, so move both to keep them lined up.', {
        up: LAUNDRY_HEIGHT.toFixed(2),
      })));
  }

  // house3d: a robot vacuum's optional dock: absolute plan coordinates. Empty means "under the
  // robot", which is what older plans get too.
  function vacuumSection(item) {
    const dockField = (i, label) => bind(label, number(0.1), {
      get: () => (Array.isArray(item.dock) ? item.dock[i] : ''),
      set: (v) => {
        const d = Array.isArray(item.dock) ? [...item.dock] : [item.pos[0], item.pos[1]];
        d[i] = v === '' || v == null ? item.pos[i] : v;
        if (Math.abs(d[0] - item.pos[0]) < 1e-6 && Math.abs(d[1] - item.pos[1]) < 1e-6) delete item.dock;
        else item.dock = d;
      },
      parse: optNum,
    });
    return section('Robot vacuum',
      h('p.note', 'The dock is optional: leave both fields empty and it sits under the robot. It is where the robot parks when docked, in plan metres.'),
      row(dockField(0, 'Dock X'), dockField(1, 'Dock Z')));
  }

  // house3d: motorised curtains. The mode decides how many panels there are and which way they
  // gather; the rod length and the drop below it are in metres.
  function curtainSection(item) {
    return section('Motorised curtain',
      bind('How it opens', choice([
        ['center', 'Two panels, opening from the middle'],
        ['left', 'One panel, opening from left to right'],
        ['right', 'One panel, opening from right to left'],
      ]), {
        get: () => item.mode || 'center',
        set: (v) => { item.mode = v; },
        event: 'change',
      }),
      row(
        bind('Rod length, m', number(0.1), { ...prop(item, 'length', 1.6), parse: parseNum }),
        bind('Fabric drop, m', number(0.1), { ...prop(item, 'height', 1.7), parse: parseNum })),
      h('p.note', 'It hangs on the nearest wall of its room and faces into it, like a wall plate. X/Z set where along the wall it sits; Height sets the rod, the drop hangs below it.'));
  }

  // house3d: a presence sensor's entities. Point it (Rotation / right-drag) the way it looks:
  // the figure stands at the measured distance in that direction.
  function presenceSection(item) {
    const hass = getHass();
    const ids = Object.keys(hass?.states || {}).sort();
    const list = (id, pred) => h('datalist', { id }, ids.filter(pred).map((e) => h('option', { value: e })));
    const field = (label, key, dl, placeholder) => bind(label, h('input', { type: 'text', spellcheck: 'false', list: dl, placeholder }), {
      get: () => item[key] || '', set: (v) => { if (v.trim()) item[key] = v.trim(); else delete item[key]; }, event: 'change',
    });
    return section('Presence sensor',
      list('dl-bin', (e) => e.startsWith('binary_sensor.')), list('dl-dist', (e) => e.startsWith('sensor.') && /distance/.test(e)),
      field('Someone there (occupancy)', 'presence', 'dl-bin', 'binary_sensor.…_presence'),
      field('Moving (optional)', 'moving', 'dl-bin', 'binary_sensor.…_moving_target'),
      field('Distance (optional)', 'distance', 'dl-dist', 'sensor.…_detection_distance'),
      field('In bed (optional)', 'inBed', 'dl-bin', 'binary_sensor.…_in_bed'),
      h('p.note', 'A glowing figure shows who the sensor sees: at the measured distance in the direction it faces (turn it with Rotation or a right-drag), swaying while moving, and lying on the nearest bed when "in bed" is on.'));
  }

  // house3d: a switch (input_boolean) that makes this lamp's colour follow something (e.g. the TV picture)
  function followSection(item) {
    if (!(item.capabilities || []).includes('color')) return null;
    const hass = getHass();
    return section('Colour follows',
      h('datalist', { id: 'dl-ib' }, Object.keys(hass?.states || {}).filter((e) => e.startsWith('input_boolean.')).sort().map((e) => h('option', { value: e }))),
      bind('Switch (input_boolean)', h('input', { type: 'text', spellcheck: 'false', list: 'dl-ib', placeholder: 'input_boolean.tv_backlight_follows_screen' }), {
        get: () => item.follow || '', set: (v) => { if (v.trim()) item.follow = v.trim(); else delete item.follow; }, event: 'change',
      }),
      h('p.note', 'Shows this switch in the lamp’s sheet. A Home Assistant automation does the following (e.g. the TV backlight taking the top colour of the TV picture).'));
  }

  // house3d: a TV's remote: the remote entity its keys go to, and a script for volume steps.
  function remoteSection(item) {
    if (!(['tv'].includes(item.type) || String(item.link?.id || '').startsWith('media_player.'))) return null;
    const hass = getHass();
    const list = (prefix) => h('datalist', { id: `dl-${prefix}` },
      Object.keys(hass?.states || {}).filter((e) => e.startsWith(`${prefix}.`)).sort().map((e) => h('option', { value: e })));
    const field = (label, key, prefix, placeholder) => {
      const input = h('input', { type: 'text', spellcheck: 'false', list: `dl-${prefix}`, placeholder });
      return bind(label, input, { get: () => item[key] || '', set: (v) => { if (v.trim()) item[key] = v.trim(); else delete item[key]; }, event: 'change' });
    };
    return section('TV remote',
      list('remote'), list('script'),
      field('Remote entity (keys: arrows, OK, Back, Home)', 'remote', 'remote', 'remote.living_room_tv'),
      field('Volume script (called with steps: ±1)', 'volumeScript', 'script', 'script.soundbar_volume_step'),
      h('p.note', 'Shows a remote in its sheet. Keys go through remote.send_command (Android TV Remote names: DPAD_UP, DPAD_CENTER, BACK, HOME…). Without a volume script, its own media-player volume is used.'));
  }

  function confirmSection(item) {
    if (!isLinked(item)) return null;
    const media = ['tv', 'soundbar'].includes(item.type) || String(item.link?.id || '').startsWith('media_player.');
    const checkbox = () => h('input', { type: 'checkbox' });
    return section('Safety',
      media ? bind('Ask before turning on or off', checkbox(), {
        get: () => item.confirm !== false, set: (on) => { if (on) delete item.confirm; else item.confirm = false; }, event: 'change',
      }) : bind('Ask before turning off', checkbox(), {
        get: () => item.confirmOff === true, set: (on) => { if (on) item.confirmOff = true; else delete item.confirmOff; }, event: 'change',
      }),
      bind('Critical: never switched by All on / All off, scenes or groups', checkbox(), {
        get: () => item.critical === true, set: (on) => { if (on) item.critical = true; else delete item.critical; }, event: 'change',
      }),
      h('p.note', 'Asking: tapping it (tile, 3D or its sheet) shows a confirmation first; bulk actions never ask. Critical (a fridge, a server): bulk actions leave it alone, so it only ever changes when you switch it on purpose.'));
  }

  return {
    raisedFloorField,
    stackSection,
    vacuumSection,
    curtainSection,
    presenceSection,
    followSection,
    remoteSection,
    confirmSection,
  };
}
