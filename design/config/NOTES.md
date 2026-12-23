# Settings in the UI: mocks

Static mocks for editing Gnomon's settings in its web UI: room profiles, a
room's profile, how long manual changes last and remote buttons. Nothing is
implemented yet. A later change builds it.

Serve `design/` with any static server and open `config/index.html`. The
pages are ES modules. Add `?theme=light` or `?theme=dark` to force a theme.
The house is the simulator's fictional one, plus a Nursery. The remotes and
groups are made up too.

## How the mocks are built

- The pages render the v3 mocks from `../ui-v3/`, as `design/wake/` does, and
  add the editors. `ui-v3/` is unchanged.
- `config.js` holds the sample config, its saved overlay, the profile
  settings, one row renderer for every setting, the app bar with the Display
  menu, and the name sheet.
- `curve-page.js` is the Curve page. The editor is live: the steppers and
  switches change a draft, and the charts, readout and Moments redraw from it.
  Save and Revert work.
- `settings.js` is the Settings page and the button sheet.
- `config.css` is the only new stylesheet. It uses v3 tokens only. It copies
  the mark button, the menu heading and the checkbox box from
  `src/service/ui/gnomon.css`, where the built app already has them.
- There are two new marks:
  - a 6 px `--accent` dot means "differs from config.json";
  - the `--accent-wash` behind a row means "not saved yet".

  A filled `--accent` button is used for Save, Create and Duplicate. The
  `--bad-ink` text is used for Delete and Reset everything.

## Where things are saved

- **`config.json` is the seed and the defaults.** It's read and validated as
  today. Nothing in the UI writes to it.
- **The UI's edits are an overlay in the state file** (`stateFile`), next to
  holds and calibration. The overlay holds only what changed:
  - `profiles`: changed fields, whole profiles made in the UI, and renames and
    deletes;
  - `rooms.<id>.profile`;
  - `holdTtlMs`;
  - `remotes.<remote>.<button>`, where `null` removes a button.
- **Every write is checked against the full config.** Gnomon merges the
  overlay over `config.json` and parses the result with the same zod `config`
  schema, including the "Unknown binding" check. A write that fails is
  refused with the schema's message, shown next to the control. The UI
  catches the common errors before saving (see "Can't save").
- **Changes apply without a restart.** Gnomon swaps in the new config, like a
  reload:
  - profiles: the next tick uses the new curve;
  - room profile: that room's lights move to the new curve;
  - `holdTtlMs`: applies to new holds only (see below);
  - remotes: the next press uses the new binding.
- **On start-up**, the overlay is applied over `config.json`. If the merge
  fails, Gnomon logs why and starts from `config.json` alone. It keeps the
  overlay file, so nothing is lost, and Settings shows a banner.
- **Export config** (Settings → Saved here) downloads the merged JSON. It's
  `config.json` with the overlay applied, in the file's own shape: keys the
  file leaves to schema defaults stay out unless the overlay set them, and
  `stateFile`, `recording` and the rest are copied as they are. The MQTT
  broker comes from `MQTT_URL`, so there are no secrets to strip.
- **Reset everything** drops the overlay, after offering Export.

## Curve page: edit a profile

- The Profile card moves up, under the chart. On desktop it's the top of the
  right column. Every setting is a row: name, its default when it differs,
  the value and a control.
- **Description lines.** Most settings have none. A setting gets one only
  when it adds what the name doesn't, such as a unit, a range or a
  non-obvious effect ("Sun height", "18:00–24:00", "Ends at bedtime"), and
  only in a few words that fit one line at 390 px. A line that restates the
  name is dropped.
- **Controls.**
  - Numbers and times use the `mini-step` steppers from Match colours. Steps:
    - 100 K for colour;
    - 5° for the full-day sun;
    - 5% for the evening level;
    - 1% for sleep brightness;
    - 15 min for dim length and times;
    - 5 min for sunrise and sunset shifts.
  - On/off uses the White via colour checkbox row.
  - Times use steppers rather than `<input type="time">`. The ranges are
    short (bedtime is 18:00 to 24:00), so 15-minute steps are quick. A
    stepper also shows 24-hour time whatever the phone's locale; a native time
    input showed 12-hour on an en-US browser.
  - Each stepper stops at the schema's limits, and the warmest/coolest pair
    stops at each other.
- **Groups.** Colour, Evening, Sunrise, Sunset and Sleep. Each group head
  shows a live summary, for example "dims from 20:30" or "today 06:12".
- **Differs from the default.**
  - The row's name has an accent dot, and the line under it reads
    "config.json 23:00 · Reset". For a profile made in the UI it reads
    "Default …".
  - Reset puts that value back into the draft, so it's saved like any other
    edit.
  - The card's foot explains the dot, links Export config, and offers "Reset
    all N to config.json".
- **Live preview.** While a draft differs from the saved profile:
  - the chart draws the draft as the curve, and the saved curve dashed (the
    timeline's `s-target` style), with "Editing" and "Saved" in the legend;
  - the scrubber readout shows the draft value and "saved 60% · 2,200 K";
  - Moments mark any moment that moved, with "was 23:00";
  - on phones, the chart card shrinks and sticks to the top, so the curve
    stays in view while the settings scroll under it. On desktop the chart
    card is sticky in its column.
- **Save and Revert.**
  - A bar sticks to the bottom of the card. It shows the number of changes
    and which rooms saving will affect, with Revert and Save.
  - The profile picker is disabled while there are unsaved changes ("Save or
    revert first").
  - Saving shows "Saved · Living room, Kitchen, Study, Bedroom now follow the
    new curve".
  - The draft lives in the browser only. Leaving the page asks first.
- **Can't save.**
  - Sunrise's or sunset's Not before is later than Not after. The schema
    refines this, and the steppers alone can reach it.
  - The rows turn amber, a warn note says why, and Save is disabled with "Fix
    the highlighted setting to save".

## Curve page: manage profiles

- A `⋯` button next to the profile picker opens a menu in the room-menu style:
  - New profile;
  - Duplicate *name*;
  - Rename *name*;
  - Delete *name*.
- **New and Duplicate** open a small sheet:
  - Name, in mono, because it's the key in `config.json`: lower case letters,
    numbers and dashes;
  - for New, "Start from" (Defaults or any profile). Duplicate copies the
    current one, saved values included.
  - A taken name is refused inline.
- **Rename** moves every room on the profile to the new name. For a
  `config.json` profile, the rename lives in the overlay and shows up in
  Export config.
- **Delete is blocked while a room uses the profile.**
  - The menu item is greyed and says which rooms.
  - If opened anyway (from a link), the sheet lists the rooms, each with
    "Change on Status".
  - A profile no room uses gets a plain confirmation.
  - Gnomon refuses a delete that would leave a room without a profile, since
    the schema's room check would fail anyway.

## Status: a room's profile

- The room's menu (the mode button) gets a **Profile** section between the
  modes and Match colours. Each profile is a radio item with a summary: its
  colour range, its bedtime, and "config.json" on the room's configured one.
- "Edit profiles…" links to the Curve page.
- Picking applies at once, like picking a mode. Recent logs "Nursery now uses
  the reading profile", with what it was and where the lights are going.
- The room's sub line names its profile ("2 lights · 1 on · reading"), with
  the accent dot when it differs from `config.json`.

## Settings

- **Way in.** The Display menu behind the mark (`mark.tsx`) gets a House
  section with Settings, under the per-browser Display options. The route is
  `#/settings`. The nav keeps its three tabs: a fourth doesn't fit a phone
  bar next to the brand and Live.
- **Manual changes** (`holdTtlMs`).
  - A stepper in hours, 1 to 72, with the explanation that a hold also ends
    when the light is turned off.
  - It saves as you step, like calibration, with a live line.
  - Holds already running keep their end time: `until` is set when the hold
    starts. The live line says so, naming one.
- **Remotes.**
  - Each remote lists its buttons. Each button shows what it does in words,
    with an icon, and its Zigbee2MQTT `action` name in mono under it.
  - Buttons Gnomon has seen pressed but that do nothing are listed greyed
    ("Nothing · seen, not used"). Gnomon already subscribes to
    `zigbee2mqtt/+`, so it can keep the last few actions per device.
  - The accent dot marks buttons added or changed here.
  - **A button** opens a sheet:
    - **When pressed**: a radio list of Nothing, Sleep on or off, Brighter or
      dimmer, Stop stepping, Group on or off, and Set a light;
    - then only that action's fields: room, light or group (selects), step
      (stepper, negative dims), Repeat while held with its interval (200 ms
      or more), On/Off for groups, and brightness and colour for Set;
    - Remove, Cancel, Save.

    These match the schema's five binding shapes, plus Nothing.
  - **Add a button** waits for a press on that remote ("Press the button on
    Bedside remote…"), then opens the sheet with the button filled in. Add a
    remote works the same way for a device that isn't bound yet.
- **Saved here.**
  - Lists each overlay change in words, linked to where it's edited.
  - Export config, and Reset everything to config.json. Reset everything asks
    first and offers Export.
- **In config.json only.** A closed `details` card lists what stays in the
  file:
  - location and time zone, and the MQTT broker (`MQTT_URL`, from the
    environment);
  - lights and coordinators, Zigbee2MQTT groups;
  - recording, verified models.

  It also points to where wakes, calibration and White via colour are
  edited. The wake editor's Advanced section does the same.

## Not designed here

These keep their own editors:

- wakes (gnomon#24);
- calibration and White via colour (the light sheet).

The profile and button rows reuse their patterns: steppers, the checkbox row,
the live line, and the "config value · Reset" line.

## Open questions

1. **Can `config.json` profiles be renamed and deleted from the UI?** The
   mocks allow it, recorded in the overlay. The catch: if `config.json` later
   adds a room on a profile the overlay deleted, the merge fails at start-up
   and Gnomon falls back to `config.json` alone. The alternative is to allow
   editing only and disable Rename and Delete with "Defined in config.json".
   Recommendation: allow it, as mocked. The fallback is safe and Settings
   flags it.
2. **Where does Settings live?** Mocked under Display in the mark's menu,
   which keeps the phone nav at three tabs. The alternative is a fourth nav
   tab. Recommendation: the menu, plus the Curve page's "Export config" link.
3. **What does a profile made in the UI compare against?** Mocked: the schema
   defaults, shown as "Default …". The alternative is the profile it was
   copied from. Recommendation: schema defaults. They're stable, and the
   copy's source can itself change.
