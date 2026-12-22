# Gnomon UI design notes

Static mocks for three screens: the live status page, the day timeline
report and the curve preview. Open `index.html` through any static server.
The pages are ES modules, so `file://` won't load them. Each page follows the
system light or dark setting, and `?theme=dark` or `?theme=light` forces one.
All names and data are fictional.

The mocks draw from sample view-model objects embedded in each page, and
`mock.js` ports `src/curve` so the curves are real default-profile curves.
This JavaScript only feeds the mocks. The build should render the HTML on
the server, the way `src/service/report.ts` does now, and keep the browser
script to toggles, polling and hover.

## Visual language

- A calm utility. Warm paper background, white cards, one blue accent for
  switches and links. System fonts only: `-apple-system, system-ui …` for
  text and `ui-monospace` for times and numbers.
- Colour temperature is the only place colour carries warm-to-cool meaning.
  A light's swatch and the thin colour strip under each CCT chart show the
  approximate black-body colour. Both are blended toward white so they read
  as light, not paint.
- Each state has a fixed role, and none relies on colour alone. Every one
  also has an icon and a word.
  - **Held** is violet with a diamond.
  - **Sleep** is indigo with a moon.
  - **Unavailable or late** is amber with a triangle.
  - **Problem or violation** is red with a cross.
  - **Replay difference** is red with an outlined delta.
- Charts follow one rule: one y-axis per chart. Brightness and CCT are always
  two stacked charts that share the x-axis. They never share a dual axis.
  Target is a grey dashed line and reported is a solid blue line, with a
  legend. Hover shows a crosshair and tooltip, synced across the pair.
- Dark mode uses its own selected steps, not an inversion. Text contrast is
  at least 4.5:1 in both modes. Muted text uses `--ink-3` (#6e726c on white,
  #959993 on #1a1c1b).
- Phone first. Touch targets are at least 44 px. At 900 px and wider, the
  status page becomes a side column (now and recent) next to room cards in
  two columns. Timeline cards put the event log beside the charts.

## Interaction model

### Status (`GET /`)

- Read-only apart from switches. Those map one-to-one onto the existing MQTT
  switches:
  - **Pause everything** is `pause`.
  - **Sleep everywhere** is `sleep`.
  - Room **Sleep** is `sleep_ROOM`.
  - Room **Pause** is `adapt_ROOM` inverted.
- Toggling posts to the service. The switch shows a busy state until the
  next status payload confirms it, and reverts with an inline error if it
  doesn't. It goes through `Controller.toggle`, so HA and MQTT see the same
  retained state as a remote press.
- While the broker is down, the page shows the last known state and disables
  the switches (`status-offline.html`).
- The page refreshes by polling `GET /api/status` every 5 s, and immediately
  after a toggle. That's cheaper than SSE and enough for a 10 s tick.
- Light rows answer "what is it doing and why" in one line. A held light can
  expand (`status-held.html`) to show the held value against the curve's
  value, what still follows, since when and from what, and when the hold
  releases (on turn-off). There's no release button, because toggles are the
  only controls. See the open questions.
- Light states, in display order:
  - following (or sleep, or paused)
  - held on brightness, colour or both
  - off and pre-staged
  - off
  - unavailable (any kept hold is listed)
  - waiting for a first report
- Recent events use plain sentences, newest first: "Desk switch: dimmed to
  40%", "Desk lamp held on brightness", "Living room: 2 lights dimmed to
  71%". Drift commands are grouped per room and minute, so the list stays
  readable.

### Timeline report (`gnomon report`)

- One self-contained HTML file per capture, in local time. Today's report
  uses UTC.
- Lights are grouped by room. Each light card has a header of chips
  (commands, holds, sleep, problems), a brightness chart, a CCT chart with a
  colour strip, a marker rail and the event log.
- Bands show held periods, sleep periods and, in problems mode, divergence
  windows. Problem events also draw a thin red line through both charts.
- **Only problems** is a two-way segmented control in a sticky toolbar.
  Lights with no problems fold to a single row. The remaining charts dim
  everything except the problem windows, and the log lists only the problems.
  In the built file this should be pure CSS (radio inputs and `:has()`), so
  the report stays one static file without script. Room chips jump to
  sections.
- Replay diffs get their own section with one card per differing frame:
  time, light and capture line, a one-sentence explanation, then
  Recorded and Replay side by side (stacked on a phone). Changed fields are
  bold and underlined, not only coloured. Invariant violations carry a red
  left rule and come first in the problem count.

### Curve preview (`GET /curve`)

- Today's brightness and CCT curves per profile, with:
  - sunrise, sunset, evening dim (bedtime minus `dimMinutes`) and bedtime
    marked;
  - night shaded;
  - the sleep target as a dotted reference line.
- The scrubber is a native `<input type="range">` in 5-minute steps,
  keyboard accessible, with an `aria-valuetext` of time and values. Hovering
  either chart moves it too. The readout shows the time, the brightness, the
  CCT, a swatch and the phase.
- A profile select compares profiles. The parameter list shows each value
  next to its config key, so tuning means editing `config.json` and
  reloading. Nothing is editable here.

## Data each screen needs

| Screen | Data | Exists today? |
| --- | --- | --- |
| Status | readiness | Yes, `ready` on `GET /` |
| Status | light state: on, reported values, target, available, overrides with expiry | Yes, `lights` (`State`) on `GET /` |
| Status | light's room and display name | In config, not served |
| Status | hold start time and source (which remote, HA or external `/set`) | **No.** Add `since` and `source` to `State.overrides` and persist them in the snapshot |
| Status | unavailable since | **No.** Add an `availableAt` timestamp on availability changes |
| Status | pre-staged versus plain off | Derivable: off, `caps.execute_if_off` and the last command has `stage` |
| Status | switches (pause, sleep, `sleep_ROOM`, `adapt_ROOM`) | In `Controller.switches`, not served |
| Status | sun, profile, now, next moments | Sun and profiles are in memory, moments are computable. Not served |
| Status | switch write endpoint | **No.** The HTTP server is GET-only |
| Status | plain-language events | **Partly.** `log` has decisions without their input. Remote, button and switch identity live only in the frame input |
| Timeline | per-light target, reported, sleep, overrides, command, reasons | Yes, `Decision` rows in the capture |
| Timeline | room per light, local time | Room is in the header config. Local offset follows from `header.at` and `header.minute` |
| Timeline | switch presses and what they did | Yes, retained-free `action` inputs plus `config.remotes` |
| Timeline | late or stale reports | Yes, the `stale or unavailable` reason |
| Timeline | missing reports (a claim expires unconfirmed) | **No.** Add a reason when a claim expires without `confirmed` |
| Timeline | divergence windows | Derivable: reported is not `close()` to target past transition, latency and 30 s, while on and not held |
| Timeline | replay diffs and violations | `replay()` returns them, but `report` doesn't take them. Violations are plain strings, so make them `{at, id, line, kind, message}` |
| Curve | profiles, sun, rooms per profile | In memory and config, not served |
| Curve | curve samples | Computable. Serve 289 samples per profile (5 min) so the browser needs no curve code |

## Build plan (PRs)

1. **Status data.** Add `GET /api/status` with readiness, now, sun,
   moments, switches, rooms with their lights, and recent events. Add `since`
   and `source` to holds (snapshot schema, backward-compatible: missing
   means unknown), `availableAt`, and a missing-report reason. Add an event
   feed in `session.run` that turns frames into sentences, grouped per room
   and minute. Keep JSON on `GET /` for `Accept: application/json`, so
   existing curl scripts still work. Tests for the event wording and the
   payload.
2. **Status page.** Server-rendered HTML on `GET /` from a shared
   `src/ui/` module (CSS string, layout, SVG chart helpers taken from
   `report.ts`). Add `POST /api/switch/:key {on}` through
   `Controller.toggle`, plus about 40 lines of inline script for polling and
   toggles. Include the offline and empty states.
3. **Timeline report.** Rebuild `report.ts` on `src/ui/`: local time,
   rooms, bands and marker rail, divergence detection, and a CSS-only
   problems filter. Add `gnomon report capture.jsonl --replay [--config
   alt.json] -o out.html` to embed the replay diffs and structured
   violations. Snapshot test on `examples/day.jsonl`.
4. **Curve preview.** Add `GET /curve` with sampled curves per profile, the
   scrubber and the parameter table. Optionally add `gnomon curve
   config.json -o curve.html` for tuning without a running service.

## Open questions

- **Toggle access.** The HTTP server binds `127.0.0.1`. If the page is
  reached through a reverse proxy or another host, the switches need
  protection. My recommendation: keep loopback by default, add an optional
  `http.host` setting, and require a same-origin `POST` with a custom header.
  Add auth only if Brock exposes it.
- **Releasing a hold.** Today a hold ends only when the light turns off. A
  per-light "Follow again" control would be the one non-toggle control. My
  recommendation: leave it out for now and revisit after living with the
  status page.
- **Room pause wording.** The MQTT switch is `adapt_ROOM`, on by default. The
  UI says "Pause" with the sense inverted, to match the global pause.
