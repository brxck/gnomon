# Wake: UI mocks

Static mocks for a planned per-room sunrise wake. Nothing is implemented.
These pages show how wake would look on the v3 design.

Serve `design/` with any static server and open `wake/index.html`. The pages
are ES modules. Add `?theme=light` or `?theme=dark` to force a theme. The data
is the simulator's fictional house, and 07:00 is only an example time.

## How the mocks are built

- Each page renders the v3 mock from `../ui-v3/` (Status, Timeline or Curve).
  Then `wake.js` adds the wake parts. `ui-v3/` is unchanged.
- `scenes.js` holds one function for each state: at rest, and the morning
  states.
- `wake.css` is the only new stylesheet. It uses v3 tokens only:
  - wake's colour is `--k-warm`, the warm end of the strip ramp;
  - its wash is `--peach`;
  - its strip band is `--amber` at 18%.

  Like held (violet) and sleep (indigo), wake gets one hue of its own: the
  warm sunrise end of the palette.

## What wake adds to the UI

- **Wake line.** Rooms with a `wake` block in config get one line between the
  room header and the lights. It shows:
  - a sun icon, **Wake**, the time as a quiet button that opens the editor, a
    short detail (number of lights and days), and an on/off switch;
  - **Wake off**, greyed, when it's switched off. The line stays so wake can
    be switched back on.

  Rooms without a wake block show nothing.
- **Coming up.** The next wake is a row in the Now card's moments, for example
  "Bedroom wake · tomorrow · 07:00". During a ramp it moves to the top and
  counts down. Nothing is added to the app bar.
- **Waking.**
  - The room's mode button reads **Waking** on a peach wash, as Sleep does on
    its indigo wash. Wake ranks above sleep and below hold.
  - The wake line shows **Waking**, minutes to the wake time and a thin
    progress bar.
  - Each woken light shows **Waking** with "to 60% by 07:00" and its live
    brightness and colour, with calibration applied.
- **Blend.** After the wake time, the line and rows still read Waking, with
  "into the curve by 07:15". After that the room reads Following.
- **Light sheet.**
  - The values table changes to **Now | At 07:00**, or **Now | Curve at
    07:15** during the blend.
  - A **Wake** section lists Started, the end values, Then and Stops, with an
    Edit link.
  - The Today strip shows the wake band and the ramp line.
  - The calibration note says the offset applies to wake colours too.
- **Held mid-ramp.** The light shows Held, in violet, on the axis that was
  changed. On colour lights, colour keeps waking, as holds work today. The
  line says "1 light held".
- **Skipped (already lit).** No banner. The wake line shows "skipped · Ceiling
  on", and Recent has "Bedroom wake skipped", with the reason and the next
  wake.
- **Missed (Gnomon was down).** The wake line has the warn icon and reads
  "missed · Gnomon off". Recent gives the reason: it started too late, and
  wakes more than 15 min late are skipped. A catch-up within that limit looks
  like a normal ramp from the ramp's current value, with a Recent line, so it
  has no mock of its own.
- **Strips.** A wake band covers the whole window, from start to the end of the
  blend, with a wake tick at the start. Hourly bars hide a 30-minute ramp, so a
  thin line draws the slow-start shape inside the band.
- **Timeline.** Each woken light gets a "Wake 06:30–07:15" fact, the band, the
  tick and the ramp line on its strip, and wake events in its log: start, wake
  time, done. The header facts list the wake.
- **Curve page.**
  - The wake window is a band on the morning of both charts, with a "Bedroom
    wake" line at the wake time.
  - It has its own legend entry and a row in Moments.
  - A note says the curve itself doesn't change.

## Settings: where each one lives

A room has no wake until its config adds a `wake` block. Once there, the block
must list the lights. Everything else has a product default.

| Setting | Default | Where | Key (proposed) |
| --- | --- | --- | --- |
| On/off | on | Wake line switch, editor. Live, token-gated, mirrored to HA | (state) |
| Wake time | none, set in config or the UI | Editor time field. Live, token-gated, mirrored to HA | `at` |
| Days | every day | Editor day buttons | `days` |
| Which lights wake | the lights listed | Editor checkboxes | `lights` |
| End brightness per light | 100% | config.json only. Shown read-only in the editor | `lights.<light>.brightnessPct` |
| Ramp length | 30 min | config.json only (Advanced, read-only) | `rampMinutes` |
| Blend length | 15 min | config.json only (Advanced, read-only) | `blendMinutes` |
| Start colour | 2,000 K, limited to each bulb's range | config.json only (Advanced, read-only) | `startKelvin` |
| Latest catch-up | 15 min | config.json only (Advanced, read-only) | `lateMinutes` |

The editor is a sheet, like the light sheet. It holds:

- the on/off switch;
- a native time field, so phones get their own time picker;
- the v3 segmented control, with each day toggled on its own;
- one checkbox per light, with its end brightness shown.

**Advanced** is a closed disclosure with the config-only values, read-only,
next to their keys, as the Curve page's Profile card does. Changes save as you
go, like calibration ("Saved · next wake tomorrow at 07:00").

## Questions

1. **Default end brightness.** 100%, or the curve's brightness at the wake
   time? The mocks use 100%. In December at 07:00 the curve is about 64%, so
   100% means the blend dims the lights a little.
2. **Days and lights from the UI.** They are written like on/off and time,
   token-gated. Should they also be mirrored to Home Assistant, or kept to
   on/off and time only?
3. **Switching wake off mid-ramp.** Should the switch on the wake line end
   today's wake, with lights staying where they are and then following, and
   also turn off future wakes? Or should it only stop today? The mocks don't
   show a separate "stop today" control.
4. **Pause during a ramp.** Sleep cancels the day's wake. Should picking Paused
   in the mode menu stop wake for the day, or freeze it and resume?
5. **Skipped and missed lines.** How long should they stay: until midnight, or
   until the next wake? The mocks show them through the morning.
6. **Brightness-only lights.** Can they be woken? Brightness only, no colour.
   The editor lists the Wardrobe strip unticked to leave this open.
7. **Time field format.** The native field follows the browser's locale, so it
   shows 07:00 AM in an en-US browser. Is that fine, or should it always be
   24-hour like the rest of the UI?
