# Waking with light

Add a wake to a room in config.json. This fictional room uses existing light
IDs and a profile named day. Omit the block to leave a room alone.

```json
{
  "profile": "day",
  "wake": {
    "enabled": true,
    "at": "07:00",
    "days": [1, 2, 3, 4, 5],
    "lights": {
      "Reading lamp": { "brightnessPct": 60, "kelvin": 3200 },
      "Ceiling": {}
    },
    "rampMinutes": 30,
    "blendMinutes": 15,
    "startKelvin": 2000,
    "lateMinutes": 15
  }
}
```

Only lights is required. Select at least one light from this room. A wake
waits for a 24-hour time, which you can also set on Status. Days default to
every day (Monday 1 through Sunday 7). The wake date in the service timezone
determines the weekday even when the ramp starts the previous evening. A
repeated time runs once at its first occurrence. A nonexistent time moves
forward by the daylight-saving gap.

The example uses the default durations and starting colour. Brightness rises
from 1% on a quadratic curve to 100% unless specified. White moves in mireds
toward the configured kelvin or the profile colour at wake time. Calibration
and bulb limits apply. Dimmers receive brightness only. After the wake time,
lights blend into the live profile.

If a selected light is already on, the room skips that wake. A late start
within lateMinutes of ramp start joins at the current value. Later starts
are missed. A wake exits sleep. Entering sleep or pause during a wake cancels
it. Manual changes hold their own axes. Turning a light off leaves it off.
Switching off during the ramp cancels this occurrence and keeps the schedule.
From the wake time onward the switch disables future occurrences. Skipped and missed
notices last until the next occurrence.

Status saves edits in the service state file. PUT /api/wake uses the same
bearer token as mode changes. Send a room and a partial changes object,
for example `{"room":"studio","changes":{"at":"08:15","selected":["Ceiling"]}}`.
Other editable keys are enabled and days. GET /api/status and room events
include the effective wake. Home Assistant discovers the switch and a
24-hour text field via MQTT (wake_ROOM and time_ROOM).
