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
