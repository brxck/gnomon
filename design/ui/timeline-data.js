// Sample capture for the timeline mocks: fictional rooms and lights.
// Times are local minutes since midnight. Each light is a small spec that
// mock.js turns into target and reported series.
export const model = {
	file: "capture.jsonl",
	date: "Mon 21 Dec",
	frames: "18,240",
	sun: { sunrise: 372, sunset: 1084 },
	rooms: [
		{
			id: "living",
			name: "Living room",
			lights: [
				{
					id: "floor",
					name: "Floor lamp",
					caps: "2,200–6,500 K",
					commands: 41,
					summary: "41 commands, followed all day",
					on: [
						[420, 540],
						[1020, 1400],
					],
					events: [
						{ at: 420, kind: "switch", label: "Living room remote: on" },
						{ at: 540, kind: "switch", label: "Living room remote: off" },
						{ at: 1020, kind: "switch", label: "Living room remote: on" },
						{ at: 1400, kind: "power", label: "Turned off at the lamp" },
					],
				},
				{
					id: "ceiling",
					name: "Ceiling",
					caps: "2,200–6,500 K · pre-stages · runs cool, −150 K",
					commands: 29,
					cctOffsetK: -150,
					cctOffsetAt: (t) => (t >= 1085 ? -150 : -100),
					on: [[1020, 1410]],
					holds: [{ axis: "brightnessPct", from: 1241, to: 1410, value: 70 }],
					events: [
						{ at: 1020, kind: "switch", label: "Living room remote: on" },
						{
							at: 1085,
							sec: ":40",
							kind: "cal",
							label: "Calibrated −100 K → −150 K from the status page, re-sent",
						},
						{
							at: 1241,
							sec: ":12",
							kind: "switch",
							label: "Living room remote: brightened to 70%",
						},
						{
							at: 1241,
							sec: ":12",
							kind: "hold",
							label: "Held on brightness at 70%",
						},
						{
							at: 1302,
							sec: ":03",
							kind: "late",
							label: "Late report ignored: stamped 21:41:58, after a newer one",
						},
						{ at: 1410, kind: "release", label: "Turned off · hold released" },
					],
				},
			],
		},
		{
			id: "kitchen",
			name: "Kitchen",
			lights: [
				{
					id: "ceiling",
					name: "Ceiling",
					caps: "2,700–6,500 K",
					commands: 23,
					on: [
						[810, 860],
						[1100, 1290],
					],
					diverge: [
						{
							from: 1170,
							to: 1184,
							k: 4000,
							label:
								"Diverged 14 min: reported 4,000 K, target 2,200 K (bulb reset after a power blip?)",
						},
					],
					events: [
						{ at: 810, kind: "switch", label: "Kitchen switch: on" },
						{ at: 860, kind: "switch", label: "Kitchen switch: off" },
						{ at: 1100, kind: "switch", label: "Kitchen switch: on" },
						{
							at: 1170,
							sec: ":40",
							kind: "late",
							label: "No report for 3 commands (19:30–19:43)",
						},
						{
							at: 1184,
							kind: "command",
							label: "Correction sent after grace period",
						},
						{ at: 1290, kind: "switch", label: "Kitchen switch: off" },
					],
				},
				{
					id: "strip",
					name: "Counter strip",
					caps: "brightness only",
					noColour: true,
					commands: 12,
					summary: "12 commands, brightness only",
					on: [[1100, 1290]],
					events: [
						{ at: 1100, kind: "switch", label: "Kitchen switch: on (group)" },
					],
				},
			],
		},
		{
			id: "bedroom",
			name: "Bedroom",
			lights: [
				{
					id: "bedside",
					name: "Bedside lamp",
					caps: "2,200–4,000 K",
					commands: 9,
					summary: "9 commands, sleep from 22:30",
					on: [[1320, 1425]],
					sleep: [[1350, 1440]],
					events: [
						{ at: 1320, kind: "switch", label: "Bedroom remote: on" },
						{ at: 1350, kind: "sleep", label: "Bedroom remote: sleep on" },
						{ at: 1425, kind: "switch", label: "Bedroom remote: off" },
					],
				},
				{
					id: "ceiling",
					name: "Ceiling",
					caps: "2,200–6,500 K · pre-stages",
					commands: 14,
					on: [],
					sleep: [[1350, 1440]],
					events: [
						{ at: 600, kind: "stage", label: "Pre-staged 5,300 K while off" },
						{ at: 1080, kind: "stage", label: "Pre-staged 3,700 K while off" },
						{
							at: 1350,
							sec: ":04",
							kind: "bad",
							label:
								"Replay: automatic power-on while observed off (line 9,120)",
						},
					],
				},
			],
		},
		{
			id: "study",
			name: "Study",
			lights: [
				{
					id: "desk",
					name: "Desk lamp",
					caps: "2,200–6,500 K",
					commands: 31,
					on: [
						[480, 720],
						[1080, 1318],
					],
					holds: [{ axis: "brightnessPct", from: 1152, to: 1318, value: 40 }],
					events: [
						{ at: 480, kind: "switch", label: "Desk switch: on" },
						{ at: 720, kind: "switch", label: "Desk switch: off" },
						{ at: 1080, kind: "switch", label: "Desk switch: on" },
						{
							at: 1152,
							sec: ":30",
							kind: "switch",
							label: "Desk switch: dimmed to 40%",
						},
						{
							at: 1152,
							sec: ":30",
							kind: "hold",
							label: "Held on brightness at 40%",
						},
						{
							at: 1188,
							kind: "diff",
							label: "Replay differs from recording (line 6,411)",
						},
						{ at: 1318, kind: "release", label: "Turned off · hold released" },
					],
				},
			],
		},
	],
};
export const replay = {
	replay: "alternative.json",
	violations: 1,
	diffs: [
		{
			at: 1188,
			sec: ":00",
			line: "6,411",
			light: "Desk lamp",
			summary:
				"The alternative profile goes down to 2,000 K, so replay sent a colour change where the recording only held brightness.",
			was: "tick · hold<br>reasons: brightnessPct manual<br>command: —",
			now: "tick · <mark>drift</mark><br>reasons: brightnessPct manual<br>command: <mark>kelvin 2,000</mark> · 500 ms",
		},
		{
			at: 1350,
			sec: ":04",
			line: "9,120",
			light: "Bedroom ceiling",
			violation: true,
			summary:
				"<b>Invariant violation:</b> replay turned on a light that was observed off and nobody asked. Check <code>execute_if_off</code> for this model in the alternative config.",
			was: "sleep · pre-stage<br>command: kelvin 2,200 · stage",
			now: "sleep · <mark>drift</mark><br>command: <mark>power on</mark> · brightness 5% · kelvin 2,200",
		},
	],
};
