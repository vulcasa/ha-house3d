# Plan format

A plan is one JSON document: levels, rooms, openings (doors, windows, open passages), furniture,
lights/devices, ACs/thermostats and scenes. The base format is house-control's; see its
[floor-plan.md](https://github.com/0xProbabillity/house-control/blob/main/docs/floor-plan.md).
[`web/public/plans/demo.json`](../web/public/plans/demo.json) is a complete example. You rarely
write it by hand: the editor (sliders button in the dashboard) edits every field below, and
"Save & apply" stores the plan in Home Assistant (a hidden `house3d-data` dashboard). The stored
plan wins over the bundled one.

Every item is centred on `pos` (`[x, z]` metres, x east, z south) and faces +z before `rot`
(degrees). `link: { "service": "homeassistant", "id": "<entity_id>" }` ties an item to Home Assistant.

## House 3D additions

| Field | On | Meaning |
|---|---|---|
| `partOf: "<room id>"` | room | Another rectangle of that room (L-shapes); no wall between them. |
| `floorRaise: 0.45` | room | Raises this rectangle's floor by that many metres (default 0, below the room's wall height); see [Raised floors](#raised-floors). |
| `active: false` | room | Not part of the smart home: dimmed in 3D (furniture still shows), left out of the room filter. |
| `hidden: true` | room | Kept out of the room filter (closets…). |
| `showHuman: false` | room | Presence sensors in this room draw no figure. |
| `north` | plan | True north, degrees clockwise from the plan's up. Sunlight follows HA's `sun.sun` (`?sun=az,el` to try a position). |
| `type` | light | Besides lamps (`ceiling`, `pendant`, `spots`, `floor`, `table`, `strip`): wall plates `switch`, `outlet`; devices `ceilingFan`, `fan`, `floorFan`, `tv`, `soundbar`, `speaker`, `appliance`, `washer`, `dryer`, `fridge`, `bike`, `presence`, `vacuum`, `curtain`. |
| `dock: [x, z]` | vacuum | Where the charging dock stands, in plan metres. Optional: without it the dock sits under the robot. The robot parks here when its Home Assistant `vacuum.*` entity reports `docked`. |
| `mode` | curtain | How the panels open: `center` (default; two panels part from the middle), `left` (one panel gathers to the right, opening from left to right) or `right` (one panel gathers to the left, opening from right to left). |
| `length`, `height` | curtain | The rod's width and the fabric drop below it, in metres (default 1.6 and 1.7). The curtain snaps to its room's nearest wall and faces into the room. |

A `vacuum` links to a Home Assistant `vacuum.*` entity (its state drives the mode and battery; start,
pause, dock and stop call `vacuum.start`, `vacuum.pause`, `vacuum.return_to_base` and `vacuum.stop`).
A `curtain` links to a `cover.*` entity: its position (0 closed … 100 open) drives the panels, and
open/close and the position slider call `cover.open_cover`, `cover.close_cover` and
`cover.set_cover_position`.
| `poweredBy: "<item id>"` | device | A dumb device follows that plate's (or smart plug's) on/off; tapping it highlights the plate. |
| `led` | lamp | What a lamp that can't change colour looks like in 3D: Kelvin (default 3000) or `"#rrggbb"`. |
| `hasLight`, `lightString`, `fanString` | ceilingFan | Light kit or not; pull-string states (`"off"`): only what is pulled on runs. |
| `confirm`, `confirmOff`, `critical` | any | Ask before switching (media players ask both ways unless `confirm: false`); `critical` keeps All on/off, scenes and groups away from it (a fridge's plug). |
| `remote`, `volumeScript` | tv | `remote.*` entity for the D-pad (remote.send_command); a script called with `steps: ±1` for volume. |
| `tvColour: {interval, band, light, target, fade}` | tv | The TV sheet's "Backlight from the picture": its `input_number` helpers (sample interval, band), the plan id of the lamp behind it, whose `follow` is the switch, the `input_select` of the light that follows now (the sheet's "Light that follows" swaps it; the follow switch shows on that lamp's sheet), and an `input_number` fade in ms for lamps without a step script that are not KAJPLATS. Without it the sheet uses `input_number.tv_colour_interval` / `tv_colour_band`, `input_select.tv_backlight_target`, `input_select.tv_colour_fade` and the first lamp with `follow`. `tools/tv_setup.py` writes it. |
| `follow` | lamp | An `input_boolean` shown as "follows the picture" in the lamp's sheet (see examples/tv-backlight). |
| `presence`, `moving`, `distance`, `inBed` | presence | Entities of a presence sensor (e.g. an LD2410 radar). A figure stands at the measured distance in the direction the sensor faces, sways while moving, lies on the nearest bed when in bed. |
| `ySnap: false` | small devices | Don't sit on the furniture underneath (soundbars, table lamps, speakers do by default). |
| `type: "thermostat"` | ac | A wall screen instead of a split AC. |
| `type: "showerHead"` | furniture | A wall-mounted shower: riser, mixer and a round head on an arm. `width` is the head's diameter (0.12–0.6 m, default 0.3), `height` the height of the head above the floor (default 2.0). It snaps to a wall and faces into the room. |
| `type: "showerGlass"` | furniture | A glass shower door: a framed, transparent leaf with a hinge and a handle. `width` × `height` are the leaf's real size (default 0.9 × 2.0 m). It is **freestanding**: place it anywhere on the floor (e.g. as a screen between the shower and the room) and turn it freely — it does not snap to a wall. Only the shower head is wall-mounted. The glass never hides the room behind it. |
| `depth` | furniture | Depth in metres of every piece with a rectangular body (`sofa`, `armchair`, `coffeeTable`, `tv`, `tvStand`, `sideboard`, `diningSet`, `island`, `kitchen`, `fridge`, `bed`, `nightstand`, `dresser`, `vanity`, `bathtub`, `toilet`, `showerGlass`, `desk`, `wardrobe`, `bookshelf`, `stairs`). Missing = the catalogue depth, so old plans look unchanged. `normalize()` clamps it to the type's range with a warning; the editor shows the same range next to Width. A rug uses `size`, a plant's leaves are organic, and a shower head's reach comes from its head width. |
| `uppers: false` | kitchen | Leave out the wall/upper cabinets: only the base run and worktop. `upper` (the first kitchen release's name) is still read when `uppers` is absent. Default `true`. |
| `counterHeight` | kitchen | Worktop top height in metres, 0.85–1.0 (default 0.9). |
| `counterThickness` | kitchen | Worktop thickness in metres, 0.02–0.08 (default 0.04). |
| `counterOverhang` | kitchen | How far the worktop overhangs the base run, 0–0.1 m (default 0.02); the base cabinets are that much shallower than `depth`. |
| `cooktop` | kitchen | `none`, `gas` (four grates and burner caps) or `induction` (dark glass with rings). Default `induction`, matching the original fixed kitchen. |
| `sink` | kitchen | `none`, `single` or `double`, with a rim, recess and mixer tap. Default `single`. |
| `backsplash` | kitchen | A splashback panel on the wall above the worktop. Default `false`. |
| `type: "cabinet"` | furniture | A parametric cabinet (wardrobe, kitchen base/wall unit, tall unit, sideboard or vanity) with a left-to-right front module strip; see [Cabinets](#cabinets). |
| `stackedOn: "<id>"` | washer, dryer | Stands this unit on the washer or dryer with that id, in the same room: its height becomes that unit's height + 0.85 m (a 2 cm stacking-kit plate fills the gap above the lower unit). Only the height comes from the stack — choosing the base in the editor copies its X/Z once so the upper starts exactly on top, after which X and Z stay independent, so moving the lower one does not move the upper one. A missing, other-room or non-laundry target and a loop of stacks are ignored with a warning and the unit is drawn on the floor. |
| `underlay: { src, x, z, w, h, opacity, hidden, locked }` | plan | A photo or scan of the real floor plan, drawn under the rooms to trace over. `x`/`z` is its top-left corner and `w`/`h` its size in metres; `src` is an image data URL (JPEG/PNG/WebP/GIF, at most 1.5 MB decoded), so the picture travels inside the plan and through Home Assistant's config store. `opacity` is 0.05–1 (default 0.55), `hidden` hides it, `locked` protects it from replace/fit/calibrate. Optional and additive: older plans have none, readers that don't know the field ignore it, and a broken one is dropped with a warning. |

## Cabinets

`type: "cabinet"` is one parametric furniture type, not seven fixed catalogue pieces. The whole
piece is a single furniture item: a family, four sizes, colours and a strip of front modules from
left to right. Missing fields fall back to the family defaults, so a hand-written cabinet is just
`{"type": "cabinet", "family": "base", "pos": [4.8, 2.35], "rot": -90}`.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `family` | `wardrobe`, `base`, `wall`, `tall`, `sideboard`, `vanity` | `wardrobe` | Defaults only: sizes, plinth, worktop and the front. A wall unit also defaults to `y: 1.45`. |
| `width` | m | family | 0.3–3.6, the piece's real width (the front module widths always add up to it). |
| `depth` | m | family | 0.2–0.9. The 3D builder, `footprint()`, the plan, `check_plan.py` and `surfaceUnder()` all read it. |
| `height` | m | family | 0.3–2.6, **including** the plinth and the worktop. |
| `plinth` | m | family | 0–0.3; the toe kick is recessed 60 mm behind the fronts. `0` for a wall unit. |
| `top` | hex colour or `false` | base/tall/vanity: a 3 cm dark worktop; others none | The worktop colour; `false` removes it. The slab is always 3 cm with a 20 mm front overhang. |
| `color` | hex | `#e9e6df` | The door / drawer fronts. |
| `body` | hex | front × 0.94 | The carcass and shelves. |
| `handle` | `bar`, `knob`, `none` | `bar` | Handles are placed from the module layout (a pair of doors meets at the middle). |
| `modules` | list (≤ 12) | family | The front slices, left to right (see below). |

Family defaults:

| family | W × D × H (m) | plinth | worktop | default front |
|---|---|---|---|---|
| `wardrobe` | 1.8 × 0.60 × 2.20 | 0.08 | no | door, door |
| `base` | 1.8 × 0.60 × 0.88 | 0.10 | 3 cm | door, door, drawer ×3 |
| `wall` | 1.8 × 0.35 × 0.72 | 0 | no | door, door (`y` 1.45) |
| `tall` | 0.90 × 0.60 × 2.10 | 0.10 | 3 cm | door |
| `sideboard` | 1.60 × 0.45 × 0.55 | 0.06 | no | door, open (2 shelves), door |
| `vanity` | 0.90 × 0.48 × 0.82 | 0.10 | 3 cm | door, drawer ×3 |

**Front modules.** Each slice is `{"kind": "door" | "drawer" | "open"}`. A `door` is one door
front (a double door is two slices). A `drawer` slice holds `n` equal drawers (1–4). An `open`
slice is a niche with `shelves` shelves (0–4). `open` and `drawer` share the 3 mm reveal with the
doors.

**Widths.** Without `w` every slice splits the width evenly. As soon as **every** slice carries
`w`, the values are relative weights rescaled to `width`, so changing the cabinet width re-flows
the front instead of rewriting each slice:

```json
{"type": "cabinet", "family": "wardrobe", "width": 1.8,
 "modules": [{"kind": "door", "w": 0.6}, {"kind": "drawer", "w": 0.9, "n": 2}, {"kind": "open", "w": 0.3, "shelves": 2}]}
```

A single `w` (with the others missing) is not enough: the front falls back to an even split.

**Normalisation.** Reading is lenient, saving is exact: `normalize()` clamps every number to the
range above for drawing, falls back to the family default module list, treats an unknown `kind` as
a door, truncates the strip to 12 and caps a `plinth`/worktop so a door still fits — each with
a warning (`unknownCabinetFamily`, `cabinetFieldInvalid`, `cabinetModulesInvalid`,
`cabinetModuleLimit`, `cabinetModuleInvalid`, `cabinetModuleWidthInvalid`,
`cabinetModuleCountInvalid`, `cabinetTopInvalid`, `cabinetHandleInvalid`). The plan's own values are never rewritten, so a half-typed `0.55` stays
`0.55` and the editor keeps its input. Extra fields are preserved on save.

**2D plan.** `footprint()` is `width × depth`; the plan draws the module dividers and shades an
open niche, plus the usual front tick. Cabinets are treated as fitted, wall-backed furniture by
`check_plan.py` (they must touch a wall and face into the room). Two cabinets may share a footprint
when their vertical ranges do not intersect (a wall unit above a base unit); anything else is an
overlap. A device standing on a base / sideboard / vanity top (`surfaceUnder`) may sit under a wall
unit that hangs above it.

**3D.** Procedural boxes only: recessed plinth, carcass (18 mm side/bottom/top panels and an 8 mm
back), the worktop with its overhang, one box per door/drawer front with 3 mm reveals, handles and
open shelves. A wardrobe or wall unit is not a surface small devices can stand on.

**Not in this version:** opening doors, saved presets, corner/angled units, drag-to-resize module
dividers, worktop cut-outs (sink/hob), inset appliances, glass doors and interior structure.

## Raised floors

`floorRaise` (metres, default 0) turns one room rectangle into a platform: a bay window, a
step-up alcove, a raised floor in front of a window. A room made of `partOf` rectangles keeps one
value per rectangle, so the bay can be part of the living room and still be raised on its own.

- **Validation:** finite and `0 <= floorRaise <` the level's wall height. `normalize()` clamps
  anything else to `wallHeight - 0.05` (or 0 for a negative / non-numeric value) and reports a
  warning, so a broken plan still opens and stays saveable.
- **What is raised:** the floor surface, everything that stands on it — furniture (stairs stay
  anchored to the level floor so a landing keeps lining up), floor lamps, floor/pedestal fans,
  table lamps and speakers without furniture, and the floor-standing devices (washer, dryer,
  fridge, e-bike, appliance).
- **What is not:** walls (they start at the level floor and keep their full height), the ceiling,
  wall plates (`switch` / `outlet`), ACs and thermostats, and ceiling fittings (`ceiling`,
  `pendant`, `spots`, `strip`, `ceilingFan`). Doors and windows live in the walls and do not move.
- **3D:** the platform's side is the visible step; its top is the room's normal floor texture.
- **Editor:** the inspector's "Raised floor, m" field is the source of truth; the plan shows a
  dashed inset and a "Raised … m" note on every raised rectangle.
- **Other tools:** `tools/check_plan.py` adds the raise where height matters (tall furniture in
  front of a window, a plate hidden behind furniture). It still reports plan-view overlaps: a
  raised floor does not free the same footprint at another height for another piece.

## Kitchen

A `kitchen` is a parametric builder: the base run and worktop always, wall cabinets unless
`uppers: false`, and a worktop with an optional hob, sink and splashback. `width` is the run's
length and `depth` the worktop depth; the base cabinets are `depth - counterOverhang` deep. The
worktop top is `counterHeight`, its slab `counterThickness`. Missing fields fall back to the
original fixed kitchen (0.90 m counter, 4 cm top, 2 cm overhang, induction hob, single basin, no
splashback), so a plan written before these fields renders exactly as before. `normalize()` clamps
each number to its range and turns an unknown `cooktop` / `sink` into the default, with a warning;
the editor's **Kitchen** section edits them. The plan footprint stays the base run (`width` ×
`depth`), which is what `check_plan.py` tests; with `uppers: false` its height rule uses
`counterHeight` instead of the wall-cabinet height.

## Found automatically (nothing to configure)

- **HA groups** (any entity with an `entity_id` member list, nested ones expanded) become group chips and rounded floor zones.
- **Auto-off timers** on a linked device: a plug's own auto-off (TP-Link/Tapo "Auto-off enabled" / "Turn off in" / "Auto-off at"), a countdown number on the same device (Tuya "Timer"), or an automation "turns on → delay → turn off". A draining badge shows in 3D and a countdown in the device's sheet.

`tools/check_plan.py <plan.json>` checks a plan for furniture through walls, overlaps, blocked doors,
seating that doesn't face the room, wall plates hidden behind furniture and more.

The editor runs a cheap subset of the same geometry on the floor being edited, after adding,
dragging or changing an item: furniture overlapping furniture (rugs are ignored), a piece outside
its room or through / too close to a wall, a piece in a door's clearance (or in front of a window)
and invalid `stackedOn` laundry. Offending pieces are highlighted and the status line names the
reason; the hint never blocks “Save & apply”. Whole-plan rules (facing, reachability, wall plates,
openings on a wall) stay in `check_plan.py`.
