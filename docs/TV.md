# TV, soundbar and ambient backlight

`tools/tv_setup.py` configures one or more Android TV / Google TV boxes for House 3D. For each TV it
teaches House 3D which entities are the TV, the remote and (optionally) the soundbar; creates the
Home Assistant helpers, webhook, automations and volume script the TV sheet uses; and can install the
**TV colour watcher** — a small shell script that runs on the TV box, averages the top band of the
picture there, and posts only `{r, g, b, dark, k}` to a Home Assistant webhook. A colour lamp behind
the TV follows that colour. No pixels and no screenshots leave the TV.

The tool is one Python 3.8+ file, standard library only. It talks to Home Assistant over its REST and
WebSocket APIs with a long-lived access token. It never needs a custom integration and never touches
the production instance by itself: **the default is a dry run**, and `--apply` is explicit.

- [Prerequisites](#prerequisites)
- [The workflow](#the-workflow)
- [Config file](#config-file)
- [Reading the screen: raw frames vs screencap](#reading-the-screen-raw-frames-vs-screencap)
- [Volume routes](#volume-routes)
- [What gets created](#what-gets-created)
- [Transitions, per lamp](#transitions-per-lamp)
- [Security](#security)
- [Troubleshooting](#troubleshooting)

## Prerequisites

| Need | Why |
|---|---|
| Android TV / Google TV box with **network ADB** (Developer options → Network debugging) | the watcher is pushed and restarted over ADB; tested on an onn 4K Plus, Android 14 |
| `adb` on the computer running the tool (Android platform-tools) | or pass `--adb <path>`; `--skip-adb` skips the TV side |
| Home Assistant's [Android TV integration](https://www.home-assistant.io/integrations/androidtv/) for the box | its `media_player` runs `androidtv.adb_command`, which the keeper automation uses |
| Optional: [Android TV Remote](https://www.home-assistant.io/integrations/androidtv_remote/) | the D-pad and the `remote` volume route |
| Optional: a **colour lamp** behind the TV | the backlight; without one only the remote and volume are set up |
| Optional: a soundbar / AVR `media_player` | the `soundbar` volume route |
| A Home Assistant **long-lived access token** (profile → Security) | REST and WebSocket access; the token is read from the environment, never written to disk |

The TV must be able to reach Home Assistant at the webhook URL (normally the HA host on the LAN), and
the computer running the tool must be able to reach the TV on port 5555. Inside a Home Assistant
add-on (Terminal & SSH, Studio Code Server) use the Supervisor proxy instead:

```sh
export HASS_URL=http://supervisor/core HASS_TOKEN=<the add-on's supervisor token>
```

The watcher's `probe` needs the TV screen **awake**; if it is asleep the tool keeps the safe
`screencap` mode and prints how to verify later.

## The workflow

```sh
export HASS_URL=http://homeassistant.local:8123 HASS_TOKEN=<long-lived token>

python3 tools/tv_setup.py add                          # asks about each TV; prints the plan (dry run)
python3 tools/tv_setup.py add --config tvs.yaml        # or .json, or flags (see add --help)
python3 tools/tv_setup.py add ... --apply              # makes the changes (asks on a terminal)
python3 tools/tv_setup.py list                         # TVs set up by this tool
python3 tools/tv_setup.py remove <slug> --apply        # undoes it, stops the script on the TV
```

**`add`** builds an ordered plan and prints it first: ADB check, push and test the script, helpers,
webhook, automations, volume script, dashboard plan, and finally a keeper trigger. Nothing changes
until `--apply`. With `--apply` on a terminal it asks once before writing (`--yes` for unattended
runs). It is safe to run again: existing helpers and the webhook id are kept, and the automations and
script are updated in place.

**`list`** finds setups from the `[house3d-tv:<slug>]` marker in the automations' descriptions plus a
local `tv_setup.<slug>.json`. It prints the TV, remote, lamp, soundbar, volume route, the state of
both automations, whether the volume script and follow switch exist, and which dashboard items are
linked. A TV set up from another machine shows `(no tv_setup.<slug>.json here)` but is still listed.

**`remove <slug>`** is the inverse, also dry-run by default. It deletes the keeper first (so it cannot
restart the watcher), stops and deletes the script on the TV (over ADB, or through
`androidtv.adb_command` when ADB from this machine is not available), deletes the follow automation,
the volume script and the helpers, unlinks the dashboard fields, and deletes the settings file. Only
fields that still hold exactly what `add` wrote are touched; earlier plan values come back.

Useful flags on `add` and `remove`:

| Flag | Effect |
|---|---|
| `--apply` / `--dry-run` | write / only print (dry run is the default; they are mutually exclusive) |
| `--yes` | with `--apply`, no confirmation prompt (needed when stdin is not a terminal) |
| `--show-config` | print the full automation and script configs, not just the diff summary |
| `--config <file>` | `add` only: YAML or JSON instead of interactive answers |
| `--adb <path>`, `--skip-adb` | where `adb` is, or do not touch the TV at all |
| `--state-dir <dir>` | where `tv_setup.<slug>.json` lives (default: next to the tool) |
| `--mode auto\|rec\|cap`, `--flip 0\|1` | v2 capture mode override, see below |
| `--tv-item`, `--light-item` | plan item ids when the tool cannot tell which item is the TV / lamp |
| `--volume-step` | the `volume_set` step for the soundbar route (default `0.02`) |
| `--min-brightness` | lamp brightness floor in 0–255 (default 13 with v2, 64 with v1) |

## Config file

`--config` accepts a single mapping, a list of mappings, or a mapping with `tvs:` plus shared keys.
YAML needs PyYAML; without it the tool falls back to a small built-in YAML reader (nested mappings,
lists, quoted/plain scalars, `#` comments). JSON always works. Keys are the flag names in snake_case:

```yaml
tvs:
  - slug: living                       # entity ids: input_boolean.living_backlight_follows, ...
    name: Living room TV
    address: 192.168.1.50:5555         # network ADB
    media_player: media_player.living_room_tv
    remote: remote.living_room_tv      # optional
    light: light.tv_backlight          # optional: the lamp that follows the picture
    soundbar: media_player.living_room_soundbar   # optional
    volume: soundbar                   # tv | soundbar | adb-cec | remote
```

Defaults are filled in when possible: the volume route is guessed from what is configured (soundbar
if HA knows its level, else `adb-cec` for a soundbar, else `remote`, else `tv`), and the plan items are
found from their entity links.

The dashboard side expects the TV and the lamp to be **linked to real devices in the editor first**.
If the tool cannot identify the items, link them or pass `--tv-item` / `--light-item`. It writes
`remote`, `volumeScript` and `tvColour: {interval, band, target, fade, light}` on the TV item and
`follow` on the lamp. It re-reads the stored plan immediately before writing and aborts if the plan
changed meanwhile (someone saved in the editor); the previous plan is kept as
`house3d_plan_prev`.

## Reading the screen: raw frames vs screencap

The watcher script (`tools/onn/topcolor_v2.sh`, pushed to `/data/local/tmp/`) has two ways to read a
frame, selected with `MODE=`:

| Mode | How | Rate | Notes |
|---|---|---|---|
| `rec` (raw frames) | `screenrecord --output-format=raw` piped through `od` | about 5 samples/s | format and orientation differ per device; only usable once `probe` verifies it |
| `cap` (screencap) | `screencap` to a PNG, then read the top band | about 1 sample/s | works everywhere, ~330 ms per 1080p capture on the onn |
| `auto` | raw frames when they verify, otherwise `screencap` | 5/s or 1/s | what the tool selects after a successful probe |

**`probe`** is run by `add` while the screen is awake, right after pushing the script:

```sh
adb -s <tv-ip>:5555 shell sh /data/local/tmp/topcolor_v2.sh probe
```

It checks that raw frames are 64×36 RGB and keep arriving, then compares the raw frame's row profile
with a `screencap` of the same moment. A raw frame whose rows match the screencap → `FLIP=0`; rows
matching in reverse → `FLIP=1`. The picture must have dark rows at one end (a letterboxed film or a
menu bar) for the orientation check to be meaningful. If the frames do not verify, `add` selects
`screencap` (`MODE=cap`) and prints the exact command to switch later:

```sh
python3 tools/tv_setup.py add --slug living ... --mode auto --flip <0|1> --apply
```

`--mode rec` forces raw frames only, `--mode cap` forces screencap. The mode and flip are stored in
`tv_setup.<slug>.json` and passed to the keeper automation, which starts the script with them.

The v1 script (`--script tools/onn/topcolor.sh`) only has `screencap`; it samples once per
`INTERVAL` seconds with a top `BAND` percent, while v2's helpers mean an extra pause between screencap
samples and a soft-band depth.

## Volume routes

The TV sheet's volume rocker calls `script.<slug>_volume_step` with `steps: +1 / -1` (any integer,
up to ±20 per call). `--volume` chooses the route:

| Route | What the script sends |
|---|---|
| `tv` | `media_player.volume_up` / `volume_down` on the TV's `media_player` |
| `soundbar` | `volume_set` on the soundbar from its current `volume_level` when HA knows it, else `volume_up` / `volume_down`; the step is `--volume-step` (default 0.02) |
| `adb-cec` | `input keyevent 24 / 25` on the TV over ADB; HDMI-CEC passes the key to the soundbar or AVR |
| `remote` | `remote.send_command` with `VOLUME_UP` / `VOLUME_DOWN` through the Android TV Remote entity |

The tool refuses `soundbar` without `--soundbar` and `remote` without `--remote`, and it uses
`tv` when neither is available.

## What gets created

All entity ids use `slug`; all automations carry `[house3d-tv:<slug>]` in their description so `list`
and `remove` can find them and so the tool never overwrites something it did not make (it stops with
"exists and was not made by tv_setup.py for '<slug>'" if an id collides).

| Object | What it is |
|---|---|
| `input_boolean.<slug>_backlight_follows` | the "follow the picture" switch; the follow automation only acts while it is `on` |
| `input_number.<slug>_colour_interval` | 0–10 s, step 0.5; v2: extra pause between screencap samples (default 0), v1: seconds between samples (default 1) |
| `input_number.<slug>_colour_band` | 5–50 %, step 5; v2: soft-band depth (default 10), v1: top band height (default 15) |
| `input_select.<slug>_backlight_target` | the colour lights; the lamp that follows now is selected. The follow automation reads it for every colour, so picking another lamp in the TV sheet swaps without editing HA |
| `input_select.<slug>_colour_fade` | `100 ms` / `250 ms` / `500 ms`, default `250 ms`; the native fade for lamps that accept one |
| Webhook `tv_colour_<32 hex>` | random id, kept on re-runs; `POST` only, `local_only: true` |
| Automation `house3d_tv_<slug>_follow` — "<name>: backlight follows the picture" | webhook → the lamp in the target helper, mode `restart` (newest colour wins) |
| Automation `house3d_tv_<slug>_keeper` — "<name>: colour watcher keeper" | writes the interval/band helpers to `/data/local/tmp/topcolor.conf` and starts the script if its pid is dead, **only while the TV is on**; triggers on TV-on, every 10 minutes, HA start and helper changes; mode `queued` |
| `script.<slug>_volume_step` | field `steps` (integer, ±20); mode `queued`, max 20 |
| on the TV | `/data/local/tmp/topcolor_v2.sh`, `topcolor.pid`, `topcolor.conf` |
| on this machine | `tools/tv_setup.<slug>.json` (git-ignored): the answers, the webhook id, the ADB address and the previous plan values |

The TV script loop reads `HA_HOST`, `HA_PORT` and `HOOK` from its environment, writes its pid to
`/data/local/tmp/topcolor.pid`, re-reads the `INTERVAL=` / `BAND=` lines from `topcolor.conf` on every
loop, and posts `{r, g, b, dark, k}`. `dark=1` (a dark picture) means 2700 K at 13/255 instead of
black; `k > 0` is a near-neutral picture's colour temperature, clamped to the lamp's range. Otherwise
the lamp gets the hue/saturation of the top band, with brightness = the brightest channel (and a
floor).

## Transitions, per lamp

The follow automation picks the route **when each colour arrives**, so swapping the target lamp needs
no edit in HA. In order:

1. **A per-lamp step script exists**: `script.lamp_step_<lamp object id>` (restart mode). It is called
   with `{entity, hs | kelvin, brightness, transition, trusted: false}` and gets `transition: 0` —
   except an IKEA KAJPLATS, which gets `max(0.25 s, fade)`. Step scripts are the place for a lamp or
   bulb family that needs its own fade/brightness handling.
2. **An IKEA KAJPLATS without its own step script** goes through `script.light_soft_fade_step`, if
   that script exists. A KAJPLATS renders saturated reds and oranges as **green partway through a
   native fade**, and an instant change makes it **overshoot to about twice the brightness** for
   half a second. The guarded step script keeps the short fade only on green-safe paths.
   `light.turn_on` never sends a KAJPLATS a native `transition`.
3. **Anything else**: `light.turn_on` with `hs_color` (or `color_temp_kelvin`) and `brightness`, and
   the fade helper as its `transition` when it is above 0. TP-Link Tapo bulbs (e.g. L530) **ignore
   transitions**, so a step script for them is effectively instant; the automation still works, the
   fade just does not happen.

Brightness is the brightest channel with a floor (`--min-brightness`, default 13/255 for v2; v2's
script also keeps a 64 floor while following). A colour lamp that does not list an `hs`/`rgb`/`xy`
mode gets a warning during setup: it can follow brightness at best.

## Security

- **The webhook id is a secret.** Anyone who has the HA base URL and that id can post arbitrary
  colours to the lamp. The tool generates a random `tv_colour_` + 32 hex id and keeps it on re-runs
  (changing it would break the script already running on the TV). It is stored in
  `tools/tv_setup.<slug>.json` and appears in the automations' configs, which HA shows only to
  administrators.
- The webhook is `allowed_methods: [POST]` and **`local_only: true`**: Home Assistant rejects requests
  that do not come from its local network, so the id is not reachable from the internet even if it
  leaks. The TV must be on the same network for the watcher to work.
- The settings file is **git-ignored** (`.gitignore` has `tools/tv_setup.*.json`) and holds no token.
  The long-lived token comes from `HASS_TOKEN` and is never written by the tool.
- **ADB is powerful.** Network debugging lets anyone on the same network run shell commands as the
  TV's shell user. Keep the TV on a trusted LAN; turn network debugging off when it is not being set
  up. `--skip-adb` avoids giving the tool ADB access at all.
- Only `{r, g, b, dark, k}` leaves the TV. No frame, screenshot or pixel is uploaded; the averaging
  happens on the box.

## Troubleshooting

| Symptom | What to check | Fix |
|---|---|---|
| `add` stops with `ADB check failed` / `adb not found` | `adb devices` shows `offline` or `unauthorized`; TV developer options; same network | accept the debugging prompt on the TV, `adb kill-server && adb connect <ip>:5555`; or pass `--adb <path>`; `--skip-adb` sets up everything except the TV |
| The probe chose `MODE=cap` (about 1 sample/s) | was the screen awake? was the picture letterboxed or showing a menu bar? | put such a picture on screen and run `add --apply` again, or force `--mode auto --flip 0\|1` after checking `probe` by hand |
| Colours are wrong, inverted or washed out | `FLIP` is wrong for raw frames, or the top band is the wrong height | run the `probe` command above on a letterboxed film; switch to `--mode cap` if raw frames never verify; adjust the band helper |
| The lamp does not follow | `input_boolean.<slug>_backlight_follows`; the target helper; the lamp's colour mode; the TV item's `tvColour` | turn the switch on, pick the lamp, check the automation trace in HA, re-run `add --apply` to repair the plan fields |
| A KAJPLATS flashes green mid-fade or overshoots | it is on route 3 (native `light.turn_on` with a transition) | give it `script.light_soft_fade_step`, or a per-lamp `script.lamp_step_<lamp>`; the KAJPLATS guards live there |
| A Tapo does not fade | Tapo L530 ignores native transitions | expected; the colour still changes |
| The watcher stops after the TV reboots | the keeper only starts it while the TV is on | turn the TV on; the keeper runs on TV-on, every 10 minutes and on HA start; check it is enabled and `list` shows the keeper automation |
| Nothing works after a Home Assistant restart | keeper's `homeassistant start` trigger; helpers restored; webhook id unchanged | check the keeper trace; if an automation or helper was deleted, re-run `add --apply` (it reuses the saved webhook id) |
| `remove` says a helper "is not a UI helper; remove it yourself" | the entity was created by YAML or an integration, not the UI | delete it in Settings → Entities, or remove the YAML entry; the tool will not guess |
| `list` shows a TV but `add` refuses an id: `exists and was not made by tv_setup.py for '<slug>'` | a foreign entity/automation already uses that id | choose another `--slug`, or remove the old object yourself; the tool will not overwrite it |
| The volume rocker does nothing | the route's entity exists and is available; the script was created | `list` shows `script.<slug>_volume_step: present`; for `remote` the Android TV Remote integration must be loaded, for `adb-cec` the TV must answer ADB |
| The TV sheet has no "Backlight from the picture" section | the TV item has no plan link (`volumeScript`/`tvColour`) | link the TV in the editor, then re-run `add --apply`; `--tv-item` if several items match |

For a manual look at the TV side:

```sh
adb -s <tv-ip>:5555 shell sh /data/local/tmp/topcolor_v2.sh probe
adb -s <tv-ip>:5555 shell 'cat /data/local/tmp/topcolor.conf; cat /data/local/tmp/topcolor.pid'
adb -s <tv-ip>:5555 shell 'kill -0 $(cat /data/local/tmp/topcolor.pid) && echo running'
```

The dashboard plan lives in the Lovelace store `house3d-data`; the tool edits only the TV item's
`remote`, `volumeScript`, `tvColour` and the lamp's `follow`, re-reads before writing, and keeps the
old plan in `house3d_plan_prev`. See [`plan-format.md`](plan-format.md) for those fields.
