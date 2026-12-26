# Gnomon guide

Gnomon runs on Bun and controls Zigbee2MQTT lights over MQTT. It adjusts
colour temperature with the height of the sun and brightness with the
roomâs schedule. A manual change holds just that setting, so changing
brightness can leave colour on the curve. Curve updates omit power.

## Followers and schedules

Add either list to config.json or edit it in Settings. Both default to empty.
Use Zigbee2MQTT friendly names. Plugs need no entry in `lights`. List lights
there with their capabilities so Gnomon sends brightness and supported white
values. Give each device one rule and keep it outside its source group.

```json
{
  "followers": [
    {"device": "Reading plug", "group": "lounge", "offDelayMs": 500}
  ],
  "schedules": [
    {"devices": ["Seedling A", "Seedling B"], "on": "04:00", "off": "21:00",
     "offWhile": {"group": "studio"}},
    {"devices": ["Window lamp"], "on": "sunset-30m", "off": "sunrise+15m",
     "days": [5, 6]}
  ]
}
```

A follower switches on with the first group member and off when all are off.
Remote power commands act immediately. Reports cover other sources including
wakes. A light uses the first memberâs profile with its own calibration.
`mode` defaults to `both`. Choose `onOnly` or `offOnly` for one direction.
`onDelayMs` and `offDelayMs` default to zero milliseconds. An opposite edge
cancels a pending switch. Manual power changes last until the next group edge.

Schedules use local 24-hour HH:MM or sunrise and sunset with an optional
signed offset of up to 1439 minutes. The on minute is included and the off
minute excluded. Days select the start of an overnight window, Monday 1
through Sunday 7, every day by default. Startup and device reconnection
apply the current window. Manual power changes otherwise last until an edge.
An `offWhile` group turning on switches the devices off. When all members
are off again, Gnomon reapplies the current window.

## Room profiles

Choose a named profile for each room. An empty profile uses these defaults.

- Colour moves smoothly from 2200 K at â6Â° elevation to 5500 K at 45Â°.
  Set `kelvin` to a pair of limits and `fullDayElevation` to a positive
  angle up to 90Â°. Low winter sun can keep a room warmer all day.
- Brightness rises from `eveningPct` (20%) to full over 90 minutes after
  sunrise. It eases back down over `dimMinutes` (180) ending at `bedtime`
  (1380 local minutes, or 23:00). Enable `warmOnDim` to warm the colour
  as brightness falls.
- For `sunrise` and `sunset`, Gnomon adds `offset` in minutes before
  applying `earliest` and `latest` in local minutes. Moving a crossing
  stretches the solar schedule on either side while keeping noon fixed.
  During polar day or night colour follows elevation directly.
  Fixed schedules use a sine arc peaking at 45Â° halfway between events.
- Set `day` to `{"mode": "fixed", "sunrise": 420, "sunset": 1140}` for the
  same day every day, whatever the date or place. `sunrise` and `sunset`
  are local minutes (07:00 and 19:00 by default) at least an hour apart.
  Noon falls halfway between them, and the sun climbs symmetrically to
  `fullDayElevation` there, so colour is coolest at that noon. The
  `sunrise` and `sunset` windows are ignored. Bedtime, dimming, evening and
  sleep work as before. `day` defaults to `{"mode": "solar"}`, the real sun.
  Plug schedules' `sunrise` and `sunset` belong to no room, so they keep
  the real sun. Wakes use clock times only.
- Sleep selects `sleep` (2200 K and 5%). Manual holds still take priority.
  Rooms only need a profile. Remove obsolete sleep entity IDs and map
  remote actions to lights, groups or room sleep controls.

## Running the service

Install dependencies with `bun install --frozen-lockfile`.

Run `MQTT_URL=mqtt://localhost bun src/service/main.ts config.json` with an
MQTT 5 broker and retained bridge inventory. After the startup grace period,
Gnomon requests power over Z2M `/get` for available lights without a retained
or live power report. Reads share the coordinator's rate limit with writes
and retry at most once per minute until power is known. Set an explicit IANA
`timezone` in config or use TZ. Config takes precedence. Provide
`latitude` and `longitude` in decimal degrees (north and east positive).
The first tick after local midnight recalculates NOAA sunrise and sunset.
Startup and offset changes log the UTC offset in minutes. For fixed times,
set both SUNRISE and SUNSET to local minutes after midnight (for example
360 and 1080). Coordinates are optional in fixed mode. The controller
ticks every ten seconds and dispatches at most once per 100 ms per radio.

Example config.json using fictional MQTT names (one topic segment each).
Group lists must match the actual Z2M groups.

```json
{
  "latitude": 40, "longitude": -75, "timezone": "America/New_York",
  "profiles": {"day": {}},
  "rooms": {"zone": {"profile": "day"}},
  "verifiedModels": [],
  "lights": {
    "lamp": {
      "room": "zone", "coordinator": "radio",
      "capabilities": {
        "kelvin": [2200, 6500], "colourModes": ["ct"],
        "miredStep": 1, "brightnessStep": 1, "reportLatencyMs": 500
      }
    }
  },
  "groups": {"all": {"topic": "all", "lights": ["lamp"]}},
  "remotes": {
    "button": {
      "on_press": {"group": "all", "power": true},
      "off_press": {"group": "all", "power": false},
      "single": {"light": "lamp", "power": "toggle"},
      "double": {"group": "all", "power": "toggle"},
      "dim_hold": {"group": "all", "step": -5, "repeatMs": 300},
      "dim_release": {"group": "all", "stop": true},
      "up_press": {"light": "lamp", "step": 10},
      "down_hold": {"light": "lamp", "step": -5, "repeatMs": 300},
      "down_hold_release": {"light": "lamp", "stop": true},
      "scene": {"room": "zone", "sleep": "toggle"}
    }
  }
}
```

### Remote buttons

Settings â Remotes shows **Fade on**, **Fade off** and **Fade on changes**
in seconds. In config.json, use whole milliseconds (zero is instant).
The top-level `remoteFades` below shows the defaults and one optional
override for a fictional remote.

```json
{
  "remoteFades": {
    "on": 400, "off": 400, "change": 200,
    "byRemote": {"desk_switch": {"off": 1200}}
  }
}
```

Toggle uses the fade for the resulting power state. Steps and brightness
or colour sets use `change`. Each omitted field inherits the house value.
An action like `{"light":"lamp","power":false,"fadeMs":0}` overrides both
levels. Repeating steps cap each fade at `repeatMs`, including the first.
Fades leave hold durations and curve timing unchanged.

Use `power: true`, `false` or `"toggle"` with either a light or a group.
Toggle turns the target off if any targeted light was last reported on.
Otherwise it turns the target on. Turning on clears manual holds and
returns each light to its curve.

A positive step brightens and a negative step dims by percentage points.
Group steps start from each lit member's own level and skip lights that
are off. Use `repeatMs` (at least 200 ms) to repeat until a matching
`stop` action. A single hold signal times out after ten seconds. If the
remote sends more hold signals in the same direction, they keep the
original step schedule and reset the timeout to twice `repeatMs` (up to
ten seconds) from the latest signal.

Each button takes one action or a nonempty array. Gnomon processes actions
in order without waiting for device reports. For example, if the group
`pair` contains `lamp_a` and `lamp_b`, this button turns both on and then
holds their brightness at 100% while colour follows the curve.

```json
{
  "full_press": [
    {"group": "pair", "power": true},
    {"light": "lamp_a", "set": {"brightnessPct": 100}},
    {"light": "lamp_b", "set": {"brightnessPct": 100}}
  ]
}
```

Map the actual JSON action strings for each remote. Holds time out after
ten seconds. Avoid duplicate direct bindings for mapped actions. External
JSON /set brightness and color_temp writes count as manual intent. MQTT.js
uses MQTT 5 No Local to exclude our writes. Reports alone (including
physical changes without an action or /set) cannot identify intent.
Enable Z2M last_seen for stale report ordering. Restart reads power,
readings and retained controls from MQTT.

Use a converter supporting state=null for brightness without power
(genLevelCtrl moveToLevel). Only after verifying off-state colour on the
hardware, add the bridge model_id to verifiedModels and enable
execute_if_off in the light capabilities. The service writes color_options
before color_temp or color for staging.

### White temperatures via xy

For strips whose white mode is inaccurate, set `"ctVia": "xy"` in that
light's capabilities and include `"xy"` in `colourModes`. Set the usable
kelvin range (minimum 1667 K). The default is native `"ct"`. Calibration
and history stay in kelvin. A reported colour far from the white curve
triggers the usual manual colour hold.

Two more per-light capabilities control colour output:

- `redderWhites` defaults to true. Below 3000 K the xy shift grows linearly
  to (+0.03, â0.03) at 2000 K and stays there down to 1667 K. Set it to
  false for the unmodified Planckian curve. Native CT is unchanged.
- `extendWhite` defaults to false. Enable it on CT + xy lights to use xy
  beyond the native `kelvin` limits, down to 1667 K and up to 10000 K.
  Keep the native limits in config. After calibration, the target must
  return 50 K inside the range (at most a quarter of its width) to
  switch back to CT. Always-on White via colour takes precedence.

The light sheet's White via colour switch sets the same thing at runtime,
for lights with `"xy"` in `colourModes` and a minimum of at least 1667 K.
Config's `ctVia` is the default. A different choice is saved in the state
file and takes precedence; switching back to config's value removes it.
Either way, the current colour target is re-sent in the new mode at once.

Discovery publishes switches for pause, sleep, sleep_ZONE and adapt_ZONE.
Send ON or OFF to gnomon/KEY/set. Global sleep applies in addition to room
sleep. Pause and disabled adaptation leave explicit remote commands active.
Each gnomon/target_LIGHT/state sensor exposes kelvin and brightnessPct.

## Status server and API

Open `http://127.0.0.1:8080/` for the live status page: the curve now and
what's coming up, a card per room with its mode and lights, and recent
events. Tap a light for its sheet: curve and light values, any hold and
who set it, and colour calibration with Warmer and Cooler steps at the
anchor nearest the curve. A room's mode menu has Match coloursâ¦, which
lists the room's lights side by side with their corrections. Sheets have their own links, `#/status/light/Lamp` and
`#/status/match/zone`. It updates over the event stream below, and a banner shows when
the stream or the MQTT broker is down. Changing a mode needs the token if
one is set; the page asks for it after the first refused write and keeps it
in the browser.

The status server listens on `127.0.0.1:8080` by default. Set `GNOMON_HOST`
and `PORT` to change the bind address. For Docker use `0.0.0.0` and restrict
network access. `GNOMON_ALLOWED_HOSTS` replaces the comma-separated hostname
list `localhost,127.0.0.1`. Preserve Host through a reverse proxy. HTTP and
HTTPS origins must match Host including port. Reads expose household state.
Set `GNOMON_TOKEN` or `GNOMON_TOKEN_FILE` to require an Authorization header
with `Bearer <token>` on writes. Use TLS at the proxy.

- `GET /api/status` returns the snapshot (also `/` with `Accept: application/json`).
  See `Status` and `Events` in `src/service/status.ts`. Times are epoch ms,
  curve times are local minutes from midnight. Decisions also go to stdout.
  Room and house modes carry `since`, when the mode last changed (null if
  it hasn't since the state file began recording it). Holds carry `by`,
  the remote's config id when a mapped remote set them. Lights carry the
  bridge `model`, and `target` is the curve value before calibration and
  brightness holds.
- The snapshot also has `house.solar`, the sun's elevation and azimuth now
  (degrees, azimuth clockwise from north); `day`, the curve per profile every
  5 minutes from 00:00 to 24:00 and the sun's elevation and azimuth every 10;
  and `history`, each light's day so far: hours on with mean reported
  brightness and colour against target, held, paused, sleep and offline
  periods, event ticks, and command and problem counts.
- `GET /api/events` streams a snapshot followed by replacement light and room
  records keyed by id, house and broker updates, individual log entries, and
  `day` and per-light `history` records when they change. Disable proxy
  buffering. Reconnecting gets a fresh snapshot.
- `PUT /api/mode` takes JSON like `{"room":"zone","mode":"sleep"}`. Omit room
  to set every room. Modes are `following`, `sleep` and `paused`.
- `PUT /api/calibration` takes `{"light":"Lamp","atK":2200,"warmthK":-50}`,
  with optional `tint` (whole steps, Â±20) and `levelPct` (50â100):
  the correction at one of the light's `anchorsK`, capped at Â±1,000 K. The
  first edit fills the light's other anchors from its current blend. A
  result that would make a warmer target come out cooler is refused with
  422 and the reason. The older `{"light":"Lamp","cctOffsetK":-150}` (25 K
  steps, also on the legacy `/calibration`) sets the one-point form.
  `DELETE /api/calibration/Lamp` restores the config value. Lights carry
  `calibration`, config's `calibrationConfig`, their `anchorsK` and
  `correctionNow`, the warmth, tint and level at the current target.
- `PUT /api/preview` takes `{"room":"zone","kelvin":2200}` or
  `{"light":"Lamp","kelvin":2200}` and shows that temperature, calibrated,
  on the room's colour lights that are on (or the one light), at
  `calibration.previewPct` for `calibration.previewMinutes`.
  `{"room":"zone","stop":true}` sends them back to the curve. It returns
  the affected light records, which carry `preview` (`kelvin` and `until`)
  while it lasts. The house record has `calibration` with the anchors and
  preview settings.
- `PUT /api/white` takes `{"light":"Lamp","ctVia":"xy"}` or `"ct"` and
  accepts optional booleans `redderWhites` and `extendWhite`. It returns the light record. `caps.ctVia` is the mode in use and
  `ctViaConfig` is config's. `"xy"` is refused for lights that can't take it.
- `/api/config` reads and edits the settings saved from the page (see
  [Settings from the page](#settings-from-the-page)). `GET /api/config`
  returns each profile's values with the ones it's compared with (`base`),
  where it came from (`from`, its config.json name or null) and the fields
  saved here (`changed`); each room's profile with config.json's; the hold
  length; every remote button with config.json's binding; the last few
  actions seen per Zigbee2MQTT device (`seen`); and the list of `changes`,
  each with the `key` that resets it. Every write answers with the same view.
  - `POST /api/config/profiles` takes `{"name":"reading"}` for a profile
    with the schema defaults, or `{"name":"reading","from":"day"}` for a
    copy. Names are lower case letters, numbers and dashes.
  - `PUT /api/config/profiles/day` takes a whole profile, as in config.json.
  - `POST /api/config/profiles/day/rename` takes `{"name":"evening"}`.
  - `DELETE /api/config/profiles/day` is refused (409) while a room uses it.
  - `PUT /api/config/rooms/zone` takes `{"profile":"evening"}`.
  - `PUT /api/config/hold` takes `{"holdTtlMs":14400000}`.
  - `PUT /api/config/remoteFades` takes e.g. `{"field":"on","ms":600}`.
  - `PUT /api/config/remotes/button/dim` takes a binding, as in config.json.
    `DELETE` removes the button.
  - `DELETE /api/config/overlay/<key>` undoes one change, with the `key`
    from `changes` joined by `/`: `holdTtlMs`, `rooms/zone`,
    `remotes/button/dim`, `profiles/day`, `profiles/day/sunrise/earliest`,
    `renamed/day` or `deleted/day`. `DELETE /api/config/overlay` drops
    them all.
  - `GET /api/config/export` downloads config.json with the changes merged
    in. It has the location in it, so it needs the token if one is set.

  A refused write answers 400, 404 or 409 with `errors`, each a dotted
  `path` such as `profiles.day.sunrise.earliest` and a `message`. The
  event stream sends `profiles` and `settings` when they change, and an
  `action` event for each button press, with the device and its action.

### Settings from the page

`config.json` is the starting point, and nothing writes to it. Settings
changed from the page are kept as an overlay in the state file, next to
holds and calibration: changed profile fields, profiles made on the page,
renamed and deleted profiles, each room's profile, `holdTtlMs` and remote
buttons. Only what differs from config.json is kept, so setting a value
back to config.json's drops it from the overlay.

Every change is merged over config.json and checked with the same schema,
including that every room's profile and every button's light, group or
room exists. A change that fails is refused and nothing changes. One that
passes applies at once, with no restart: lights move to their room's new
curve and their Home Assistant target sensors update, the next button press
uses the new binding, and a new hold length applies to new holds only.
Holds already running keep their end time.

At start-up the overlay is merged over config.json the same way. If it no
longer fits (say config.json gained a room on a profile that was deleted on
the page), Gnomon logs why and runs on config.json alone. The overlay stays
in the state file, the status snapshot's `settings.fallback` lists what
failed, and resetting a change or everything from the page clears it.
Export config writes config.json with the changes merged, in the file's own
shape: keys it leaves to the schema defaults stay out unless a change set
them.

#### Editing a profile on the Curve page

The Curve page lists the picked profile's settings under the chart, in
groups: Day, Colour, Evening, Sunrise, Sunset and Sleep. Day switches
between Real sun and Fixed times; Fixed times shows its own Sunrise and
Sunset and hides the Sunrise and Sunset groups. The Status page's horizon
and Sun row then show the fixed day of the house's main profile. Numbers and times step
with â and +, within the schema's limits; times step by 15 minutes, in
24-hour time. A dot after a setting's name means it differs from
config.json, or from the schema defaults for a profile made on the page.
The line under it gives that value, and Reset puts it back.

Edits are a draft in the browser until Save. While there is one, the chart
draws it with the saved curve dashed beside it, the readout and Moments show
what moved, and a bar at the bottom says how many changes there are and
which rooms saving affects, with Revert and Save. On a phone the chart
shrinks and sticks to the top while you scroll the settings. Leaving the
page with a draft asks first. If a sunrise's or sunset's Not before ends up
later than its Not after, the rows turn amber and Save waits until it's
fixed.

The `â¯` button next to the profile picker makes a new profile (from the
defaults or a copy of one), duplicates, renames or deletes the picked one.
Names are lower case letters, numbers and dashes. Renaming moves every room
on the profile with it. A profile can't be deleted while a room uses it:
give those rooms another profile first.

#### A room's profile, and Settings

A room's menu on Status (its mode button) has a Profile section: each
profile with its colour range and bedtime, "config.json" on the room's
configured one, and Edit profilesâ¦, which opens the Curve page. Picking one
applies at once. Recent notes it ("Bedroom now uses the reading profile",
with what it was and where the lights are going), and the room's sub line
names its profile, with the dot when it isn't config.json's.

Settings is in the menu behind the mark in the header, under House, at
`#/settings`:

- **Manual changes** sets `holdTtlMs` in hours, 1 to 72. It saves as you
  step. Holds already running keep their end time, and the line under it
  names one.
- **Remotes** lists each remote's buttons in words, with the Zigbee2MQTT
  `action` under each. Buttons pressed recently that do nothing are listed
  too. A button opens a sheet to choose what it does: nothing, sleep on or
  off, power or dimming controls for lights and groups, or set a light.
  Use Add action to append another effect. Select its number to edit it
  or choose Nothing to omit it. Add a button waits for a press on that remote
  and opens the sheet for it; Add a remote does the same for a device that
  isn't bound yet.
- **Saved here** lists every change kept in the overlay, with Export config
  and Reset everything to config.json. If the overlay was set aside at
  start-up, a banner says why and each change can be reset on its own.
- **In config.json only** lists what the page doesn't edit: location and
  time zone, the MQTT broker, lights, groups, recording and verified models.

### Working on the page

`bun run dev` runs the real controller and the status page against the
simulated house in real time, with no broker. The page hot-reloads as you
edit `src/service/ui/`. `PORT` sets the port (8080) and `DEV_TIME=21:15`
shifts the clock to that local time. The day's history before start-up is
filled with a sample day, so the strips and the Timeline have something to
show. Two simulated remotes set holds a few seconds after start. Send the process `SIGUSR1` to drop or
restore the broker connection, `SIGUSR2` to take the kitchen lights
offline or back, and `SIGWINCH` to press a remote button nothing is bound
to, for trying Add a button and Add a remote on Settings.

The page is Preact with `@preact/signals`, bundled by Bun's HTML import and
styled by `src/service/ui/gnomon.css`, which follows the mocks in
`design/ui-v3/`. Each light row subscribes only to its own light's signal.
Theme and page warmth are per-browser settings behind the header mark,
kept in localStorage.

## Docker

The image runs as the unprivileged `bun` user, reads `/config/config.json`
and keeps its state file in the `/data` volume. It listens on `0.0.0.0:8080`
inside the container; publish the port on loopback or behind a proxy, and set
`GNOMON_ALLOWED_HOSTS` to the proxy's hostname. See `compose.example.yaml`.

```sh
docker build -t gnomon .
docker run -d --name gnomon \
  -e MQTT_URL=mqtt://broker:1883 -e TZ=America/New_York \
  -v "$PWD/config.json:/config/config.json:ro" -v gnomon-data:/data \
  -p 127.0.0.1:8080:8080 gnomon
```

## Restarts and captures

The service writes changed holds and switches to `gnomon-state.json` in the
working directory. Set `stateFile` to use a durable writable volume. Each
version 1 snapshot is synced before atomic rename. Invalid snapshots move
to `.bad-<timestamp>` and startup continues empty. The file supplies switch
state on reconnect and the service republishes retained switch topics.
Today's per-light history is saved with it, at least every 5 minutes, so a
restart keeps the day's strips; a saved day that isn't today is dropped.
Legacy name keys migrate to IEEE addresses when bridge devices arrive.
Update config names after a Z2M rename. Holds expire
after 12 hours by default (top-level `holdTtlMs` in milliseconds). Legacy null
expiries get this limit on restore. OFF clears holds even on first observation,
as does ON after more than 60 seconds offline. An unexplained change over two
steps while on can hold an axis after its transition, report latency and 30 s
grace. Directly bound changes during that interval can be indistinguishable
from echoes. Explicit external sets take effect even during grace.

The service resolves group members from Z2M bridge devices and groups. Drift uses
individual lights until both inventories confirm exact membership. A missing
or mismatched group logs a warning. Colour holds allow group power presses.

To enable recording, add this property to the config object.

```json
"recording": {"path":"capture.jsonl","maxBytes":10485760,"redact":true}
```

Each run starts a new file (timestamp suffix if the path exists). The cap is
per file and stops recording before the next whole line would exceed it.
Plan disk space for timer frames too, including 40 queue polls per second.
The first line contains config, initial switches and holds, time and sun.
Each subsequent line pairs an MQTT input, tick or flush with its decisions.

Raw recordings include MQTT payloads and config. Redaction uses a fresh
in-memory HMAC key per capture for friendly names and binding IDs
and limits MQTT payload fields. Inspect before sharing.
Times, behavior, model IDs and button actions remain visible.

```sh
bun run gnomon replay examples/day.jsonl -o replay.jsonl
bun run gnomon replay examples/day.jsonl --config alternative.json
bun run gnomon report replay.jsonl -o out.html
bun run gnomon report examples/day.jsonl -o day.html
```

Replay uses recorded observations and virtual time without connecting to MQTT.
Keep IDs aligned with the header when changing profiles. Differences include
line numbers and both decision lists. A difference or invariant violation
returns exit status 1. The simulation checks cover automatic power-on against
observed off state, holds inferred during send grace and coordinator spacing.
Replay cannot predict physical responses to changed commands. The offline
UTC charts flag reports rejected as stale or unavailable. Packets lost before
reaching the service are unobservable.

### Calibrating a light

A light can carry a warmth correction at up to a few anchor temperatures.
Keys are kelvin; `warmthK` is how far to move the command at that anchor.
Negative values warm it, for a light that runs cool:

```json
"lights": {
  "Lamp": {
    "calibration": {
      "2200": { "warmthK": -50 },
      "3500": { "warmthK": 25 },
      "5000": { "warmthK": 150 }
    }
  }
},
"calibration": { "anchorsK": [2200, 3500, 5000] }
```

Each point is a mired shift at its anchor. Between anchors Gnomon blends
the shifts linearly in mired, and beyond the outer anchors it holds the end
value, at every point on the curve including sleep and off-state staging.
Then it limits the target to the bulb's range. Neighbouring points may
differ by at most half the mired gap between them, so a warmer target never
comes out cooler.

A point can also carry `tint` and `levelPct`, blended the same way:

- `tint` (â20 to +20, default 0) moves white across the locus in steps of
  0.001 Duv in CIE 1960 uv. Positive is greener, negative more magenta.
  Colour temperature carries no tint, so it reaches the light only while
  it sends white as xy (White via colour, or the extended band).
- `levelPct` (50 to 100, default 100) scales the brightness Gnomon sends,
  holds included. It only turns a light down. The 1/254 floor still holds.

Both apply where Gnomon talks to the light, and are looked up at the curve
target the sent colour came from. Reports are read back the same way: xy
against the tinted white Gnomon sends, brightness divided by the level. So
status, holds and claims stay in curve terms, and Gnomon doesn't take its
own tint or level for a change made at the light. A real colour is still
off the curve and still held.

`calibration.anchorsK` (default 2,200, 3,500 and 5,000 K) is where the page
offers corrections. Anchors outside a light's range move to its ends, and
repeats merge. Stored points stay where they are if the anchors change.

`cctOffsetK` still works and means the one point at 2,700 K: **â150**
asks for 2,550 K at 2,700 K and the same mired shift everywhere. Setting
both on one light is an error. Different calibrations split automatic
group sends. Manual colour holds remain absolute.

Tune a light on the loopback status server with a JSON request:

```sh
curl -X PUT http://127.0.0.1:8080/api/calibration \
  -H 'Content-Type: application/json' \
  -d '{"light":"Lamp","atK":2200,"warmthK":-50}'
```

The response contains the updated light record. Changes queue immediately
under the usual pause, availability, manual hold, staging and radio limits.
Runtime values persist in the state file under `calibrations`, by device
address, and take precedence over config. A state file from an older
version, with `offsets`, is read as one-point calibrations and written back
in the new shape.

#### Matching colours at the anchors

Match colours on a room steps through the anchors. Each step shows the
anchor on every colour light in the room, calibrated, at 60% for 10
minutes by default:

```json
"calibration": { "anchorsK": [2200, 3500, 5000], "previewPct": 60, "previewMinutes": 10 }
```

Pick one light as the reference (by default a verified bulb on native
colour temperature) and adjust the others until they look like it:
warmth, tint where the light sends white as colour, and brightness, which
only turns a light down. A light’s own sheet has the same rows for the
anchor picked there, with a button that shows that anchor on the light
alone.

A preview goes ahead of holds and works in a paused room. It ends when it
times out, when you finish or close the sheet, or when the light is turned
off or changed by hand, and the light goes back to the curve. A paused
room’s lights also go back to the curve.

## License

MIT. See [LICENSE](../LICENSE).
