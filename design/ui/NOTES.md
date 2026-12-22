# Gnomon UI design notes (v2)

Static mocks for three screens: the live status page, the day timeline
report and the curve preview. Open `index.html` through any static server.
The pages are ES modules, so `file://` won't load them. Each page follows the
system light or dark setting, and `?theme=dark` or `?theme=light` forces one.
All names and data are fictional.

The mocks draw from sample view-model objects in each page (`house.js` is
the shared evening house). `mock.js` ports `src/curve` and `calibrated()`
from `src/core`, so the curves and calibrated values are real. This
JavaScript only feeds the mocks. The build should render the HTML on the
server, the way `src/service/report.ts` does now, and keep the browser script
to menus, the calibration stepper, polling and hover.

## What changed in v2

Brock's review of v1: the toggles on the room cards were awkward, and the
status badges and alignment needed work. He also asked for per-light colour
calibration (gnomon#7).

- **No toggle rows.** Each room header has one compact **mode button** showing
  the room's mode: Following, Sleep or Paused. Tapping it opens a small menu
  (`status-mode.html`). The house-wide Pause and Sleep are the same button
  in the Now card, labelled "All rooms" (`status-sleep-all.html`). Routine
  "Following" is a borderless grey button. Sleep and Paused get a fill, so a
  room that isn't normal stands out without a banner.
- **One status component.** A 14 px icon and one word at 13/18, with no pill.
  It's the same everywhere: light rows, mode buttons, the sheet and the
  timeline facts. The word is coloured only for exceptions: held (violet
  diamond), sleep (indigo moon), offline (amber), problems (red). Routine
  states stay grey: following, staged, off, waiting, paused. The words are
  Following, Held, Staged, Off, Offline, Waiting, Sleep and Paused. Detail
  follows in lower case ("brightness · 20:41 · Living room remote").
- **Alignment.** Each light row sits on one grid:
  `swatch | name | status | detail | brightness | colour | calibration`.
  - On a phone, a row is two lines. The name and values are on line 1. The
    status and detail start on line 2 at the name's left edge.
  - On desktop, a row is one table line. Every room card uses the same
    column template, so the values line up across rooms.
  - Desktop rooms are one column of full-width cards, so there are no ragged
    heights and no masonry gutters.
  - Values sit in fixed right-aligned columns (`5ch` for brightness, `8ch`
    for colour). A held axis is the one value shown in violet.
  - Off lights show "Off" and "—" in the same columns rather than a badge.
- **Type rhythm.** Four sizes only: titles 17/24, primary lines 15/20,
  secondary lines 13/18 and labels 12/16. All numbers are tabular, with
  `font-variant-numeric` set on the root. Times are now tabular system sans
  instead of `ui-monospace`, which sat on a different baseline. Mono is kept
  only for config keys and replay frames.
- **Moments, parameters and tables** are CSS grids with fixed numeric columns:
  label | relative | time, and label | value | config key. Rules run the full
  row width, because the columns use padding rather than `column-gap`.
- **Light sheet.** Tapping a row opens a sheet: a bottom sheet on a phone and
  a 420 px side panel on desktop. It replaces v1's inline expansion, which
  broke the row grid. It holds the Curve and Light values, the hold, and
  calibration.

## Visual language (unchanged)

- A calm utility. Warm paper background, white cards, one blue accent for
  links, focus and selection. System fonts only: `-apple-system, system-ui…`
  and `ui-monospace` for code.
- Colour temperature is the only place colour carries warm-to-cool meaning:
  swatches, the colour strip under CCT charts, the split calibration
  swatch and the calibration slider's track. They are all blended toward
  white so they read as light, not paint.
- Every state has an icon and a word as well as a colour.
- One y-axis per chart. Brightness and CCT are two stacked charts sharing the
  x-axis. Target is grey dashed and reported is solid blue.
- Dark mode uses its own selected steps. Text contrast is at least 4.5:1.
- Phone first. Touch targets are at least 44 px. Smaller visuals, such as the
  32 px mode button, get an invisible 44 px hit area.

## Interaction model

### Status (`GET /`)

- **Room mode** is one value over the two existing MQTT switches:
  - Following is `adapt_ROOM` on and `sleep_ROOM` off.
  - Sleep is `sleep_ROOM` on.
  - Paused is `adapt_ROOM` off.

  If both are set from outside (sleep on and adapt off), the button shows
  Paused and the menu notes that sleep is on underneath. Picking a mode
  posts the switch change through `Controller.toggle`. The button shows busy
  until the retained state echoes back.
- **All rooms** is the same control over `pause` and `sleep`. Its menu reads
  Following, Sleep everywhere and Pause everything.
- The room menu also has **Match colours…**, which appears when the room has
  two or more colour lights.
- While the broker is down, mode buttons and calibration are disabled
  (`status-offline.html`).
- Light rows, in order of what they answer: what it is, what it's doing, and
  the values.
  - Following: no detail line; it's the normal case.
  - Held: the held axes · since · source.
  - Staged: off · colour set for power-on. The colour column shows the staged
    kelvin in grey.
  - Off: the reason it isn't staged, if any.
  - Offline: since when · any hold kept.
  - Waiting: no report yet.
  - Lights in a sleeping or paused room show Sleep or Paused instead of
    Following.
- **Calibrated marker.** A 12 px half-filled circle (◑) sits in its own
  column after the colour value, with a tooltip like "Calibrated −150 K". The
  row's colour value stays the *curve* target, which is what the light should
  look like. The calibrated output is in the sheet.
- Recent events use plain sentences, newest first. Calibration changes appear
  as "Living room ceiling calibrated to −150 K" with the re-sent value.

### Light sheet and calibration

- **Header:** swatch (the light's actual output), name, room, model and
  colour range. The status line uses the same component as the row.
- **Values:** label | Curve | Light. For a calibrated light, Colour shows the
  curve target and what the light gets (`desired.kelvin`) with the ◑ marker.
  A held axis is violet. For an off light the column is headed "Staged".
- **Hold:** what's held, at what value, since when, from where, and when it
  releases.
- **Colour calibration:**
  - Heading with a plain word: Not calibrated, Runs cool (negative offset) or
    Runs warm (positive offset).
  - A split swatch: curve target on the left and what the light gets on the
    right, with the kelvin under each half.
  - Stepper: **− Warmer** | offset | **Cooler +**, in 25 K steps. The offset
    is shown as `cctOffsetK` with its reference: "−150 K at 2,700 K".
  - A slider underneath covers −500 to +500 K, with a warm-to-cool track and
    the stepper's value.
  - Live line, with `aria-live`:
    - nothing at rest;
    - "Sending 2,100 K…" while in flight;
    - "Sent · the light now gets 2,100 K" once confirmed;
    - "Off · saved, and staged for when it turns on";
    - "Colour is held at …, so you won't see a change until the hold ends".
      Colour holds are absolute in #7, so the offset doesn't apply to them.
  - Limit note, an amber box: "At this bulb's warmest, 2,200 K. The full
    correction returns once the target is above 2,270 K." It appears when
    `calibrated()` clamps (`status-calibrate-limit.html`).
  - Config row: "Config `cctOffsetK` −50 K · saved value in use", with
    **Reset to −50 K**, which is disabled when the values match.
  - **Match with the other ⟨room⟩ lights** opens the room sheet.
- Each step sends `PUT /calibration {light, cctOffsetK}` straight away; #7
  re-sends the light at once. Steps are debounced to about 250 ms so holding
  a button doesn't flood the radio. The stepper keeps the last value the user
  chose, even if a slower response arrives later.

### Match colours (room)

- A sheet listing every light in the room with a swatch of what it gets, its
  name, "Gets 2,100 K", the offset, and − and + buttons (40 px, 25 K steps).
  - Off lights are listed but disabled: "Off · turn on to compare".
  - Brightness-only lights are marked "brightness only".
- The header says what all of them are asked for ("all lights asked for
  2,200 K"), which is the room's current curve target.
- It's kept simple: no test pattern and no temporary override. See the open
  questions.

### Timeline report (`gnomon report`)

- Same structure as v1, restyled:
  - Summary and per-light facts use the status component in a row with equal
    gaps, instead of pills.
  - Light card heads are name over capabilities on the left and facts on the
    right, aligned on the first line.
  - The event log has an `8ch` time column (wide enough for `hh:mm:ss`) and
    a 14 px icon column.
  - The folded "No problems" rows are a fixed three-column grid on desktop.
- Calibration:
  - The CCT target line is the **calibrated** target, the reducer's
    `desired.kelvin`, so a calibrated light doesn't look diverged.
  - Capabilities read "runs cool, −150 K".
  - There's a Calibrated fact, and calibration changes get a ◑ marker on the
    rail and a log line ("Calibrated −100 K → −150 K from the status page,
    re-sent").

The rest of the timeline is unchanged from v1:

- One self-contained HTML file per capture, in local time.
- Bands show held periods, sleep periods and, in problems mode, divergence
  windows. Problem events also draw a thin red line through both charts.
- **Only problems** is a two-way segmented control in a sticky toolbar. In
  the built file it should be pure CSS (radio inputs and `:has()`).
- Replay diffs: one card per differing frame, Recorded and Replay side by
  side, changed fields bold and underlined. Violations get a red left rule
  and come first.

### Curve preview (`GET /curve`)

- As in v1: the curves, moments, night shading, sleep reference and
  scrubber.
- Moments and the parameter list are aligned grids. Parameters are
  label | value | config key.
- New **Calibrated lights** card, shown when a profile's rooms have any:
  light | offset | gets, at the scrubbed time. It follows the scrubber, so you
  can see where a bulb's limit bites (the Kitchen ceiling's 2,700 K floor in
  the evening).

## Data each screen needs

| Screen | Data | Exists today? |
| --- | --- | --- |
| Status | readiness | Yes, `ready` on `GET /` |
| Status | light state: on, reported values, desired, available, overrides with expiry | Yes, `lights` (`State`) on `GET /` |
| Status | light's room and display name | In config, not served |
| Status | hold start time and source | **No.** Add `since` and `source` to `State.overrides`, persisted |
| Status | offline since | **No.** Add `availableAt` |
| Status | pre-staged versus plain off | Derivable from `caps.execute_if_off` and the last command's `stage` |
| Status | room mode (`adapt_ROOM`, `sleep_ROOM`) and house mode (`pause`, `sleep`) | In `Controller.switches`, not served |
| Status | switch write endpoint | **No.** Add `POST /api/switch/:key {on}` |
| Status | plain-language events, including calibration changes | **Partly.** `calibrate` inputs are in the frame log; wording is needed |
| Calibration | effective offset | **Yes**, `lights[id].cctOffsetK` (#7) |
| Calibration | what the light gets | **Yes**, `lights[id].desired.kelvin`, calibrated and clamped (#7) |
| Calibration | the curve target before calibration, for the split swatch and the Curve column | **No.** `desired` is already calibrated. Serve `target: {brightnessPct, kelvin}` per light, or the room's profile target. The mocks recompute it |
| Calibration | bulb range, to explain the limit | Yes, `caps.kelvin` |
| Calibration | whether the limit is biting | Derivable: compare the unclamped shift with `desired.kelvin`. Or serve `calibrationLimited: true` |
| Calibration | config default and whether a saved value overrides it | **No.** Snapshot offsets take precedence over config, but `GET /` doesn't say which applies. Serve `cctOffsetKConfig` (or `calibration: {offsetK, configK, saved}`) |
| Calibration | reset to config | **Partly.** `PUT` with the config value works but leaves a saved copy that would shadow a later config edit. Add `DELETE /calibration/:light`, or accept `cctOffsetK: null`, to drop the saved value |
| Calibration | write | **Yes**, `PUT /calibration {light, cctOffsetK}`, loopback and same-origin only (#7) |
| Calibration | confirmation that the re-send landed | Derivable: the next report confirming `desired.kelvin`, as claims already do |
| Timeline | per-light target, reported, sleep, overrides, command, reasons | Yes, `Decision` rows |
| Timeline | calibration changes | Yes, `calibrate` inputs in the capture (#7) |
| Timeline | room per light, local time | Room in header config; local offset from `header.at` and `header.minute` |
| Timeline | missing reports | **No.** Add a reason when a claim expires unconfirmed |
| Timeline | divergence windows | Derivable, but compare against the calibrated `desired`, not the raw curve |
| Timeline | replay diffs and structured violations | `replay()` returns them; `report` doesn't take them yet |
| Curve | profiles, sun, rooms per profile, lights' `cctOffsetK` and ranges | In memory and config, not served |
| Curve | curve samples | Computable. Serve 289 samples per profile; the browser applies `calibrated()` per light, or the server serves it |

## Build plan (PRs)

1. **Status data.** Add `GET /api/status` with:
   - readiness, now, sun and moments;
   - room and house modes;
   - rooms with their lights, each with the curve `target`, `desired`,
     `cctOffsetK`, `cctOffsetKConfig` and `caps`;
   - recent events.

   Add `since` and `source` to holds, `availableAt`, a missing-report reason,
   and calibration wording in the event feed. Keep JSON on `GET /` for
   `Accept: application/json`.
2. **Status page.** Server-rendered HTML from a shared `src/ui/` module.
   Mode menus post `POST /api/switch/:key`. The light sheet and the match
   sheet use `PUT /calibration`, plus a reset that drops the saved value.
   Inline script handles polling, menus, the stepper and the sheet (about 120
   lines). Include the offline and empty states.
3. **Timeline report.** Rebuild `report.ts` on `src/ui/`: local time, rooms,
   bands, rail, divergence against calibrated targets, CSS-only problems
   filter, replay diffs and calibration markers.
4. **Curve preview.** `GET /curve` with sampled curves, the scrubber,
   parameters and the calibrated-lights table.

## Open questions

- **Calibration at the warm end.** The default curve sits at 2,200 K from
  about 18:15 to bedtime. For a bulb whose range also starts at 2,200 K, a
  "runs cool, needs warmer" correction is clamped all evening, which is when
  mismatches are most visible. The sheet explains this (the limit note), but
  the fix is outside the UI. Options:
  - accept it;
  - lower the profile's warm end only for bulbs that can go warmer (Hue
    ambiance reaches 2,000 K);
  - apply a warmer correction as a slight dim at the floor.

  My recommendation: accept it for now and keep the note.
- **Matching at a reference colour.** Matching by eye is easiest when every
  light shows the same colour. Today the match sheet uses the live curve
  target. A "hold the room at 2,700 K for five minutes" preview would need a
  temporary override in the controller. My recommendation: skip it until
  live matching proves awkward.
- **Toggle and calibration access.** #7 already restricts `PUT /calibration`
  to loopback and same-origin. The same rule should cover the switch
  endpoint. If the page is ever served beyond loopback, both need auth.
- **Releasing a hold** from the sheet ("Follow again") is still left out. The
  sheet now has room for it if wanted.
- **Room pause wording.** The UI says "Paused" over `adapt_ROOM` inverted, to
  match the global pause.
