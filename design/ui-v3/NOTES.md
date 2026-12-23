# Gnomon UI design notes (v3)

A visual pass over v2 (`design/ui/`, left untouched for the build in flight).
The structure, interaction model and calibration design are unchanged and
documented in `design/ui/NOTES.md`. This file covers only what v3 adds.

Open `index.html` through any static server; the pages are ES modules.
`?theme=light`, `?theme=dark` and `?theme=sunset` force a theme. All names and
data are fictional.

- `curve.js` ports the current `src/curve` (`target()` on sun elevation) and
  adds a sample sun geometry and the solar azimuth.
- `v3.js` holds the new pieces: day strips, the mark, the horizon band, the
  swatch glow, ticking values, page warmth and the sunset theme.
- `mock.js` and `house.js` are the v2 mocks with strips and the scrubber
  wired in.

## What changed in v3

1. **Warm palette.** Cream paper background, warm white cards with a warm
   hairline border, and a terracotta accent replacing v2's blue. Amber and
   peach tints are used for the sun and for the colour-temperature ramp. Dark
   mode stays warm, with deep brown surfaces and warm grey ink. Room names,
   sheet sections and card titles are small-caps labels (12/16, +0.09em,
   uppercase).
2. **Day strips.** Each strip has 24 hourly bars on one 00–24 axis:
   - **Height** is brightness.
   - **Fill** is colour temperature on the warm ramp, from `--k-warm` (deep
     orange, 2,200 K) to `--k-cool` (pale peach, 5,500 K). This is an
     encoding, not the light's real colour. Brightness-only lights use a
     neutral `--k-none`.
   - Bars are the **mired** average of the hour, so the colour mean stays
     perceptual. An hour counts as on if the light was on for at least 15
     minutes of it.
   - **Target** is a thin outline on hours the light was on.
   - **Held and paused** periods are a taupe block (`--held-block`) behind the
     bars, minute-accurate. **Sleep** is the sleep wash and **offline** the
     amber wash.
   - **Events** are ticks along the top: grey for switches and commands,
     violet for holds, red for problems.
   - **Now** is a solid terracotta line; a **preview** is a dashed one.
   - Where it's used:
     - **Timeline:** line charts are replaced by strips per light under a
       sticky hour axis and Sun row. Problems mode outlines diverged hours in
       red and shows only problem ticks. The event log folds under each
       light.
     - **Status, desktop:** a strip column between the detail and the values.
       Past hours show what was reported and future hours show the curve at
       40% strength. A sticky axis card at the top of the rooms holds the
       hour labels, a Sun row and a second handle for the scrubber.
     - **Light sheet:** a larger "Today" strip with its axis and key. This is
       where a phone sees a light's day, since phone rows have no room for a
       strip.
3. **The mark follows the sun.** The header logo is a sundial seen from above,
   with north up. The shadow points away from the real solar azimuth. Its
   length is `2.2 / tan(elevation)`, clamped, so it's short at noon and long
   near sunrise and sunset. A small amber sun sits on the rim. At night the
   dial rests in grey with no shadow. It has an accessible label, such as
   "Sun at 231°, 18° up".
4. **The page follows the curve.** `--warmth` (0–1) comes from the current
   curve kelvin: `(high − k) / (high − low)`. The page background mixes up to
   70% toward `--bg-warm`, so at 2,200 K the page is a shade warmer, never
   orange. All text keeps AA contrast on the fully warmed background (see the
   palette table). There's a new **Display** card on the Curve page with:
   - Theme: System, Light, Dark or **Follows sunset**, which is dark from
     sunset until sunrise;
   - **Warm the page with the curve**, on by default.

   Both are per-browser preferences (localStorage). No server config is
   needed.
5. **House scrubber.** It sits in the Now card, over a strip of the house
   curve, and on desktop is mirrored on the rows' axis card.
   - Dragging previews the house at any time, in 5-minute steps.
   - A sticky bar reads "Previewing 19:30 · curve values, nothing is sent"
     with **Back to now**. Escape also returns.
   - In the Now card, the time and values turn terracotta and "Preview"
     replaces the phase.
   - In every row, values that would change tick to the curve value at that
     time and get a dotted terracotta underline. Swatches recolour.
   - What stays put:
     - held axes stay at the held value, in violet;
     - paused rooms and off, offline and waiting lights don't change;
     - staged lights show the colour they'd be staged at.
   - Every strip shows the dashed preview line. The horizon shows a ghost sun.
   - Nothing is posted. The browser computes the preview from curve samples
     sent with the page.
6. **Glow and motion.**
   - Swatches glow in the light's actual colour: unblended black-body RGB,
     with radius and spread scaled by brightness.
   - Numbers tick over about 320 ms (ease-out) when they change: on preview,
     or on an SSE update in the build.
   - With `prefers-reduced-motion: reduce`, numbers jump, swatches don't
     ease, and the spinner stops.
7. **Horizon band** under the Now card. It shows:
   - the day's sky as a gradient, night → sunrise peach → pale noon → sunset
     amber → night;
   - the sun's path as a dotted arc, with the horizon line and the ground
     shaded below it;
   - ticks and labels at sunrise and sunset;
   - the sun's current position, glowing by day and a hollow disc below the
     horizon.

## Palette tokens

Light and dark values. The text tokens were checked against `--bg`,
`--surface`, `--surface-2` and the fully warmed `--bg-warm`; the worst case
is shown. All pass WCAG AA (4.5:1).

| Token | Light | Dark | Use | Worst contrast (light / dark) |
| --- | --- | --- | --- | --- |
| `--bg` | `#faf4ea` | `#17120e` | Paper | |
| `--bg-warm` | `#f1e1cb` | `#2a1b12` | Evening paper, mixed up to 70% | |
| `--surface` | `#fffcf7` | `#211a14` | Cards, sheet | |
| `--surface-2` | `#f4eadc` | `#2b221a` | Hover, selected nav | |
| `--line` | `#eadbc8` | `#3a2e24` | Hairlines, card borders | |
| `--line-strong` | `#d8c2a8` | `#524234` | Strip baseline, sheet handle | |
| `--ink` | `#2b2118` | `#f4e9dc` | Text | 12.3 / 13.0 |
| `--ink-2` | `#5e4a3a` | `#cdb9a5` | Secondary text | 6.5 / 8.2 |
| `--ink-3` | `#76604e` | `#ab947f` | Faint text, axis labels | 4.6 / 5.4 |
| `--accent` | `#a8481f` | `#ec8c5c` | Links, focus, scrubber, now line | 4.5 / 6.3 |
| `--accent-ink` | `#ffffff` | `#1d140e` | Text on accent | 5.8 / 7.3 |
| `--amber` | `#e98b3a` | `#e6873f` | Sun, sun path | graphic |
| `--peach` | `#f6cfa9` | `#e8bf98` | Tints | graphic |
| `--k-warm` → `--k-cool` | `#d65f26` → `#f8dcc0` | `#e0692d` → `#ead0b4` | Strip colour ramp | graphic |
| `--held-block` | `#e7d8c3` | `#4a3b2e` | Held or paused period | graphic |
| `--hold-ink` | `#7a3f8c` | `#d0a1e0` | Held word and values | 5.6 / 7.3 |
| `--sleep-ink` | `#4650a0` | `#a9b1ec` | Sleep word | 5.6 / 7.6 |
| `--warn-ink` | `#8a5200` | `#f2b65a` | Offline, late | 5.0 / 8.6 |
| `--bad-ink` | `#b3261e` | `#f28b7d` | Problems | 5.1 / 6.5 |
| `--good-ink` | `#2f6f1f` | `#8fcf6a` | No problems | 4.8 / 8.4 |
| `--sky-night` / `-rise` / `-day` / `-set` | `#eadbc8` `#f6c59a` `#fdf2e1` `#ee9d5e` | `#1d1611` `#6b3a22` `#3c2d21` `#7d3f1d` | Horizon band | graphic |

Held stays violet and sleep stays indigo. They are the only cool hues left, so
the exceptions still stand out on warm paper. The held *period* in strips is
taupe, as in the reference, so a strip isn't streaked with violet; the
violet tick marks when the hold started.

System fonts only, as before. Mono is kept for config keys and the capture
file name.

## Data the UI needs that the API lacks

| Need | For | Today | Proposal |
| --- | --- | --- | --- |
| Hourly history per light: on share, mired-mean reported kelvin, mean reported brightness | Status strips, sheet strip | **No.** `GET /` has the current state only; history is only in captures | Keep a 24-slot ring per light in the controller (in memory, persisted with the snapshot), updated from reports. Serve `history: [{h, onShare, b, k}]` on `GET /api/status`. About 24 × 3 numbers per light |
| Hold, pause, sleep and offline *intervals* today | Strip shading | **Partly.** Holds have `since` (planned in v2), nothing records when they ended | Keep today's closed intervals per light: `periods: [{kind, from, to}]`, trimmed at midnight |
| Today's switch and command times per light | Strip ticks | **Partly.** In the event feed, not keyed by light | Add `light` to events, or `ticks: [{at, kind}]` per light |
| Curve samples for the day (house profile and each room's profile) | Now-card strip, scrubber preview, future hours | **No.** Planned for `/curve` in v2 | Serve 289 samples per profile on `GET /api/status`; the browser picks per room. Sleep target per profile |
| Solar azimuth | Mark shadow | **No.** `src/curve/solar.ts` has elevation only (`base`, `amplitude`, `noon`) | Serve `sun: {elevation, azimuth}` for now, or latitude and declination so the browser computes it. Azimuth = atan2(sin H, cos H sin φ − tan δ cos φ) + 180° |
| Sun elevation by time | Horizon arc, Sun row | **Derivable** from `geometry` if it's served | Serve `sun.geometry` |
| Current curve kelvin | Page warmth | **Yes**, the house curve point already on `GET /` | Server sets `--warmth` inline, so there's no flash |
| Display preferences | Theme, follows sunset, warmth | Not needed server-side | localStorage |

Timeline strips need nothing new: hourly buckets come from the capture's
`Decision` rows, which already have target, reported, overrides and sleep.

## What changes in the built UI

- **`gnomon.css`:**
  - swap the palette blocks for the v3 tokens and add `--page`;
  - make the section labels small caps;
  - add the `.dstrip`, `.hours`, `.strip-key`, `.hscrub`, `.preview-bar`,
    `.horizon`, `.swatch.glow`, `.axis-card` and `.tl-*` rules and the
    reduced-motion block.
- **`src/ui/` (shared server rendering):** a `dayStrip()` that returns an SVG
  string (as in `v3.js`), `mark(sun)` and `horizon(sun, minute)`.
  - All render on the server, so strips and the mark cost no browser script.
  - SVGs use a 0–1440 viewBox with `preserveAspectRatio="none"` and
    `vector-effect: non-scaling-stroke`, so one strip scales to any column.
- **Status page:**
  - a strip column in desktop rows (hidden under 900 px);
  - the sticky axis card;
  - the Now card's curve strip and scrubber;
  - the horizon band;
  - the preview bar;
  - glowing swatches (inline `--glow` and `--gb`);
  - `--warmth` inline on `<html>`.
- **Light sheet:** a "Today" section after the values table.
- **Browser script** (about 60 more lines):
  - the scrubber preview, which recomputes values from the served curve
    samples, toggles `.pv` and `.chg`, moves the dashed lines and handles
    Back to now and Escape;
  - `tick()` for SSE value changes;
  - re-rendering the mark every 5 minutes;
  - the sunset theme check on each minute tick.
- **Timeline report (`report.ts`):**
  - replace the line charts and rail with one strip per light;
  - add a sticky axis with a Sun row;
  - fold the events under each light;
  - in problems mode, outline diverged hours.

  The file stays self-contained.
- **Curve page:**
  - restyled charts;
  - glowing readout swatch;
  - the Display card (localStorage).

## Open questions

- **Hourly resolution on the Timeline.** One bar per hour reads well and
  matches the status strips, but it hides short events, such as a 10-minute
  divergence. Options:
  - keep 24 bars and rely on ticks and red outlines;
  - use 15-minute bars on desktop only;
  - show the hour bars with a click-to-zoom line chart for that hour.

  My recommendation: keep 24 bars; problems are already outlined and ticked,
  and the event log has exact times.
- **History storage for status strips.** The strips need about a day of
  per-light history in the service. Options:
  - an in-memory ring, lost on restart until it refills;
  - persist it in the snapshot;
  - read today's capture file at start-up.

  My recommendation: persist the ring in the snapshot. It's small, and a
  restart shouldn't blank the day.
- **Where Display settings live.** v3 puts them on the Curve page, because
  there's no settings screen. Options:
  - keep them there;
  - put a small display menu behind the header mark;
  - add a Settings page later.

  My recommendation: the header-mark menu. It's reachable from every screen,
  and the mark is already about the sun.
- **Held colour.** Held keeps its violet word and values. Strips shade held
  time taupe, as in the reference. If the violet clashes with the warm
  palette, a deep plum or a terracotta-outline treatment are options. My
  recommendation: keep violet; it's the one exception colour people learn.
- **Warmth in dark mode.** Warmth mixes toward `#2a1b12`, which is subtle on
  brown. That's fine as it is, but it could also be skipped in dark mode.
  My recommendation: keep it; it's the same rule in both themes.
