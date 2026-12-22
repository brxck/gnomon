# Gnomon

Gnomon is an early TypeScript project for a standalone Bun lighting service.
It aims to keep lights adapting through the day while giving a button press
priority and leaving manual changes alone until the light turns off.

This first version runs in simulation. Live Zigbee2MQTT and Home Assistant
WebSocket adapters, presence handling and a service entry point are future work.
No Home Assistant custom component is planned.

## Try it

Run `bun install --frozen-lockfile`, `bun run check` and `bun test`.
The fictional tower in test/core.test.ts shows the config and timeline API.

## How it works

- src/curve takes local minutes since midnight and finite sunrise and sunset
  minutes supplied by the caller. Apply offsets before clamping. For polar
  day supply 0 and 1440, for polar night supply 720 twice. The default bounds
  keep at least four hours of daylight. The temperature blends a solar
  parabola with a tanh ramp. Brightness rises around dawn and dims over
  three hours to 20% by 23:00. Reducing light exposure matters even with
  warm bulbs. These defaults are adjustable, with no medical claims.
  A room sleep switch selects a separate target. Manual axes take precedence.
- src/core/config.ts validates profiles, rooms, model capabilities, groups
  and buttons. Resolve a group button once for a single power publish and
  use member reports for individual adaptation. Only enable execute_if_off
  for verified models. A staged command means colour temperature with
  color_options.execute_if_off enabled. Adaptive writes must omit power
  and use a transport that preserves the off state.
- Start each light with initial and feed in retained reports. Overrides
  are in memory and cannot be reconstructed from a retained value alone.
  Use milliseconds on one clock for events, report observation time,
  transitions and optional override TTL. Normalize HA context to a user ID
  only for user calls. HA executes its own calls. Remote actions produce
  commands. Reports alone never imply intent.
- Keep the reasons and commands returned on every pass. Update one Queue
  per coordinator with each light's latest decision. Feed sent events back
  at dispatch. Each axis records the request and its matching report.
  Allow transition time, report latency and 30 seconds before correcting
  an unexplained mismatch. Off reports release manual control. Unavailability
  preserves it.
- src/sim schedules a single bulb per scenario. A separate queue test
  exercises multiple lights. A user action gets the next available slot
  ahead of drift, FIFO among users. A busy bulb can ignore that first
  attempt. A later pass retries after the known transition. Convergence
  assumes stable targets, continued ticks and eventual delivery.

## License

MIT. See NOTICE for the Adaptive Lighting curve attribution.

## MQTT controller

Run `MQTT_URL=mqtt://localhost bun src/service/main.ts config.json` with an
MQTT 5 broker, retained Z2M device states and bridge inventory. Set an explicit IANA
`timezone` in config or use TZ. Config takes precedence. Provide
`latitude` and `longitude` in decimal degrees (north and east positive).
The first tick after local midnight recalculates NOAA sunrise and sunset.
Startup and offset changes log the UTC offset in minutes. For fixed times,
set both SUNRISE and SUNSET to local minutes after midnight (for example
360 and 1080). Coordinates are optional in fixed mode. The controller
ticks every ten seconds and dispatches at most once per 100 ms per radio.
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
- `GET /api/events` streams a snapshot followed by replacement light and room
  records keyed by id, house and broker updates, and individual log entries.
  Disable proxy buffering. Reconnecting gets a fresh snapshot.
- `PUT /api/mode` takes JSON like `{"room":"zone","mode":"sleep"}`. Omit room
  to set every room. Modes are `following`, `sleep` and `paused`.
- `PUT /api/calibration` and the legacy `/calibration` accept 25 K steps,
  capped at ±1,000 K. `DELETE /api/calibration/Lamp` restores the config value.

Example config.json using fictional MQTT names (one topic segment each).
Group lists must match the actual Z2M groups. The service uses MQTT
discovery instead of calling sleepEntity or legacy haAction mappings.

```json
{
  "latitude": 40, "longitude": -75, "timezone": "America/New_York",
  "profiles": {"day": {}},
  "rooms": {"zone": {"profile": "day", "sleepEntity": "sleep_zone"}},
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
      "up_press": {"light": "lamp", "step": 10},
      "down_hold": {"light": "lamp", "step": -5, "repeatMs": 300},
      "down_hold_release": {"light": "lamp", "stop": true},
      "scene": {"room": "zone", "sleep": "toggle"}
    }
  }
}
```

Map the actual JSON action strings for each remote. Holds time out after
ten seconds. Avoid duplicate direct bindings for mapped actions. External
JSON /set brightness and color_temp writes count as manual intent. MQTT.js
uses MQTT 5 No Local to exclude our writes. Reports alone (including
physical changes without an action or /set) cannot identify intent.
Enable Z2M last_seen for stale report ordering. Restart restores power,
readings and retained controls, but loses in-memory manual claims.

Use a converter supporting state=null for brightness without power
(genLevelCtrl moveToLevel). Only after verifying off-state colour on the
hardware, add the bridge model_id to verifiedModels and enable
execute_if_off in the light capabilities. The service writes color_options
before color_temp for staging.

Discovery publishes switches for pause, sleep, sleep_ZONE and adapt_ZONE.
Send ON or OFF to gnomon/KEY/set. Global sleep applies in addition to room
sleep. Pause and disabled adaptation leave explicit remote commands active.
Each gnomon/target_LIGHT/state sensor exposes kelvin and brightnessPct.

## Restarts and captures

The service writes changed holds and switches to `gnomon-state.json` in the
working directory. Set `stateFile` to use a durable writable volume. Each
version 1 snapshot is synced before atomic rename. Invalid snapshots move
to `.bad-<timestamp>` and startup continues empty. The file supplies switch
state on reconnect and the service republishes retained switch topics.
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
in-memory HMAC key per capture for friendly names and binding IDs, removes
HA action data and limits MQTT payload fields. Inspect before sharing.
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

Set `lights.Lamp.cctOffsetK` to **−150** if Lamp runs cool and needs a
warmer command. At 2,700 K this asks for 2,550 K. Positive values cool the
command. The default is zero. The allowed range is −1,700 through +7,300 K
so the reference command stays within 1,000–10,000 K.

Gnomon adds the same mired difference at every point on the curve,
including sleep and off-state staging, then limits the target to the bulb's
range. Different offsets split automatic group sends. Manual colour
holds remain absolute.

Tune a light on the loopback status server with a JSON request:

```sh
curl -X PUT http://127.0.0.1:8080/calibration \
  -H 'Content-Type: application/json' \
  -d '{"light":"Lamp","cctOffsetK":-150}'
```

The response contains the updated light state. GET /api/status exposes the same
`cctOffsetK` and `desired.kelvin` under `lights.Lamp`. Changes queue immediately
under the usual pause, availability, manual hold, staging and radio limits.
Runtime values persist in the state file and take precedence over config.
Send zero to disable correction.
