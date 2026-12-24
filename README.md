# Gnomon

Gnomon keeps your lights in step with the day. Colour temperature follows
the height of the sun where you live: cool and bright around midday, warm
after sunset. Brightness follows your room's schedule, easing down in the
evening towards bedtime.

It's a small service that talks to Zigbee2MQTT over MQTT. There's no hub
plugin and no cloud.

## What it does

- **Follows the sun.** Gnomon computes sunrise, sunset and solar elevation
  daily from your location, so the curve shifts with the seasons.
- **Respects your hand.** If you change a light with a remote, a switch or
  an app, Gnomon holds that setting until the light is turned off. Changing
  brightness leaves colour on the curve, and changing colour leaves
  brightness on it.
- **[Wake](docs/wake.md)** can turn on selected lights before a set time.
  Outside an explicit wake, automatic updates never change power. Lights
  that support it are pre-set while off, so they come on at the right colour.
- **Maps remote buttons.** Toggle one light or a whole group, dim the
  lights that are on, or run [several actions](docs/guide.md#remote-buttons)
  in order with one press. Adjust fades for on, off and brightness or
  colour changes in Settings, with overrides per remote or button action.
- **Puts presses first.** Button presses go out ahead of curve updates, and
  sends are paced so the Zigbee network isn't flooded.
- **Calibrates bulbs.** Give a light that runs warm or cool a fixed offset,
  so all the lights in a room match.
- **Has a sleep mode** for each room or the whole house, plus pause switches
  that show up in Home Assistant through MQTT discovery.

## Quick start

```sh
bun install --frozen-lockfile
MQTT_URL=mqtt://localhost bun src/service/main.ts config.json
```

You need Bun, an MQTT 5 broker and Zigbee2MQTT. Set `latitude`,
`longitude` and `timezone` in `config.json`, and list your rooms, lights,
groups and remotes. [docs/guide.md](docs/guide.md) covers configuration,
holds, calibration, the API, Docker, recording and replay.

## Development

Use Bun 1.4.5. Run `bun run check` for a frozen install, lint, typecheck and tests.
Run `bun run audit` separately to check the lockfile against registry advisories.
New packages use exact versions, a seven-day minimum release age and no install scripts.

`bun test` runs the suite against a simulated house with a virtual clock,
including randomised runs that check that lights never turn on by themselves,
manual changes stick, and lights reach their target.

## License

MIT. See [LICENSE](LICENSE).
