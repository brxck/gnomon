#!/usr/bin/env bun
import { calibrated } from "../core";
import type { Calibration } from "../core/calibration";
import { whiteRange } from "../core/xy";
// Development server: the real controller and status page, driven by the
// in-memory simulated house in real time. All names are fictional.
//
//   bun run dev                      PORT (8080), DEV_TIME=21:15 to shift the clock
//   kill -USR1 <pid>                 toggle the broker connection
//   kill -USR2 <pid>                 toggle the kitchen lights' availability
//   kill -WINCH <pid>                press a remote button nothing is bound to
import { target } from "../curve";
import { color, House, type Model, white } from "../sim/house";
import { clock } from "./clock";
import { serve } from "./http";
import { type Header, type Input, session } from "./session";
import { Settings } from "./settings";

// A number is a legacy single offset; an object, corrections by anchor.
const lights: [
	string,
	string,
	Partial<Model>,
	boolean,
	(number | Calibration)?,
][] = [
	["Floor lamp", "living_room", white, true],
	[
		"Ceiling light",
		"living_room",
		color,
		true,
		{ 2200: { warmthK: -150 }, 3500: { warmthK: -100 }, 5000: { warmthK: 50 } },
	],
	["Reading lamp", "living_room", white, true, 100],
	["Kitchen ceiling", "kitchen", { kelvin: [2700, 6500] }, false],
	["Counter strip", "kitchen", { colourModes: ["brightness"] }, true],
	["Desk lamp", "study", white, true],
	["Bedroom ceiling", "bedroom", { execute_if_off: true }, false],
	["Bedside lamp", "bedroom", { kelvin: [2200, 4000] }, true, -100],
];
const configured: Record<string, unknown> = {};
for (const [id, room, model, , offset] of lights) {
	const m = { ...white, ...model };
	configured[id] = {
		room,
		coordinator: "radio",
		...(typeof offset === "object"
			? { calibration: offset }
			: { cctOffsetK: offset ?? 0 }),
		capabilities: {
			kelvin: m.kelvin,
			colourModes: m.colourModes,
			miredStep: 1,
			brightnessStep: 1,
			execute_if_off: m.execute_if_off,
			reportLatencyMs: m.reportLatencyMs,
		},
	};
}

// The UI's settings edits are kept in memory here, not in a state file.
const edits = new Settings(
	{
		latitude: 51.5,
		longitude: -0.1,
		timezone: "Europe/London",
		verifiedModels: ["Hue White Ambiance"],
		profiles: {
			day: {},
			reading: { kelvin: [2400, 4000], bedtime: 1320, eveningPct: 35 },
		},
		rooms: {
			living_room: { profile: "day" },
			kitchen: { profile: "day" },
			study: { profile: "day" },
			bedroom: {
				profile: "day",
				wake: {
					at: "07:00",
					lights: {
						"Bedside lamp": { brightnessPct: 60 },
						"Bedroom ceiling": {},
					},
				},
			},
		},
		lights: configured,
		groups: {
			living_room: {
				topic: "Lounge",
				lights: ["Floor lamp", "Ceiling light", "Reading lamp"],
			},
			kitchen: {
				topic: "Kitchen",
				lights: ["Kitchen ceiling", "Counter strip"],
			},
		},
		followers: [
			{ device: "Reading plug", group: "living_room" },
			{ device: "Fan plug", group: "kitchen", offDelayMs: 120000 },
		],
		schedules: [{ devices: ["Seedling plug"], on: "04:00", off: "sunset-30m" }],
		remotes: {
			living_room_remote: {
				brightness_up_click: {
					light: "Ceiling light",
					set: { brightnessPct: 70 },
				},
			},
			desk_switch: {
				on: { light: "Desk lamp", set: { brightnessPct: 40 } },
			},
		},
	},
	undefined,
);
const settings = edits.config;

// DEV_TIME=HH:MM shifts the whole service clock to that local time.
const readClock = clock(settings);
let shift = 0;
const wanted = process.env["DEV_TIME"]?.match(/^(\d\d):(\d\d)$/);
if (wanted) {
	const minute = Number(wanted[1]) * 60 + Number(wanted[2]);
	shift = (((minute - readClock(Date.now()).minute) % 1440) + 1440) % 1440;
	shift *= 60000;
}
const now = () => Date.now() + shift;

const house = new House(7);
house.clock.now = now();
for (const [id, , model, on] of lights) house.light(id, model, on);
house.group("Lounge", "Floor lamp", "Ceiling light", "Reading lamp");
house.group("Kitchen", "Kitchen ceiling", "Counter strip");
for (const p of ["Reading plug", "Seedling plug", "Fan plug", "Desk plug"])
	house.plug(p);

const start = now();
const header: Header = {
	version: 1,
	config: settings,
	saved: { version: 1, switches: {}, lights: {} },
	at: start,
	...readClock(start),
};
const { c, run } = session(header, (topic, value, retain = false) =>
	house.mqtt.publish(topic, value, { retain, local: true }),
);
let connected = true;
function dispatch(input: Input) {
	const frame = run(now(), input);
	api.update(input, frame.decisions);
}
const api = await serve(c, dispatch, header.minute, {
	port: Number(process.env["PORT"] ?? 8080),
	token: process.env["GNOMON_TOKEN"],
	hot: true,
	settings: edits,
});
for (const topic of [
	"zigbee2mqtt/+",
	"zigbee2mqtt/bridge/devices",
	"zigbee2mqtt/bridge/groups",
	"zigbee2mqtt/+/availability",
	"zigbee2mqtt/+/set",
	"gnomon/+/set",
])
	house.mqtt.subscribe(topic, (p) => {
		if (connected && !p.local)
			dispatch({
				type: "mqtt",
				topic: p.topic,
				value: p.payload,
				retained: p.retain,
			});
	});
// Fill today's history up to start-up with a plausible day, so the strips
// and the Timeline have something to show. Development only.
const day: Record<
	string,
	{ on: [number, number][]; hold?: [number, number]; late?: number }
> = {
	"Floor lamp": {
		on: [
			[420, 540],
			[1020, 1440],
		],
	},
	"Ceiling light": { on: [[1020, 1440]], hold: [1241, 1440] },
	"Reading lamp": { on: [[1080, 1440]] },
	"Kitchen ceiling": {
		on: [
			[410, 470],
			[1080, 1230],
		],
		late: 1150,
	},
	"Counter strip": { on: [[1000, 1440]] },
	"Desk lamp": {
		on: [
			[540, 720],
			[790, 1440],
		],
		hold: [1152, 1440],
	},
	"Bedroom ceiling": { on: [[395, 440]] },
	"Bedside lamp": {
		on: [
			[390, 430],
			[1290, 1440],
		],
	},
};
const midnight = start - header.minute * 60000;
for (const [id, spec] of Object.entries(day)) {
	const s = c.states.get(id);
	if (!s) continue;
	let was = false;
	for (let m = 0; m < header.minute; m += 5) {
		const on = spec.on.some(([a, b]) => m >= a && m < b);
		const held = !!spec.hold && m >= spec.hold[0] && m < spec.hold[1];
		const t = target(s.profile, m, s.sun);
		const k = calibrated(t.kelvin, s.calibration, whiteRange(s.caps));
		const brightnessPct = held
			? id === "Desk lamp"
				? 40
				: 70
			: t.brightnessPct;
		const late = spec.late !== undefined && m === spec.late;
		c.history.note(
			{
				at: midnight + m * 60000,
				id,
				event: on === was ? "tick" : "report",
				reasons: late ? ["stale or unavailable"] : [],
				target: { brightnessPct, kelvin: k },
				reported: {
					on,
					brightnessPct: late ? brightnessPct + 25 : brightnessPct,
					kelvin: k,
				},
				sleep: false,
				overrides: held ? ["brightnessPct"] : [],
			},
			{ held, paused: false, sleep: false, offline: false },
		);
		was = on;
	}
}
c.discover();
setInterval(() => {
	house.run(now());
	if (connected) dispatch({ type: "flush" });
}, 25);
setInterval(() => {
	if (connected) dispatch({ type: "tick", ...readClock(now()) });
}, 10000);
setTimeout(() => {
	c.announce();
	dispatch({ type: "tick", ...readClock(now()) });
	api.connection(true, true);
}, 1000);

// A couple of button presses, so the page shows holds and their sources.
const press = (remote: string, action: string) =>
	house.at(now(), () =>
		house.mqtt.publish(`zigbee2mqtt/${remote}`, { action }),
	);
setTimeout(() => press("desk_switch", "on"), 3000);
setTimeout(() => press("living_room_remote", "brightness_up_click"), 4000);
// SIGWINCH presses a button nothing is bound to, for pairing on Settings:
// in turn, one on the living room remote and one on a remote not bound yet.
let unbound = 0;
process.on("SIGWINCH", () => {
	const [remote, action] =
		unbound++ % 2
			? ["bedside_remote", "single"]
			: ["living_room_remote", "brightness_down_click"];
	press(remote, action);
	process.stdout.write(`pressed ${remote} ${action}\n`);
});

process.on("SIGUSR1", () => {
	connected = !connected;
	api.connection(connected, connected);
	process.stdout.write(
		`${connected ? "broker connected" : "broker disconnected"}\n`,
	);
});
let kitchen = true;
process.on("SIGUSR2", () => {
	kitchen = !kitchen;
	for (const id of ["Kitchen ceiling", "Counter strip"])
		house.at(now(), () =>
			house.mqtt.publish(
				`zigbee2mqtt/${id}/availability`,
				{ state: kitchen ? "online" : "offline" },
				{ retain: true },
			),
		);
	process.stdout.write(`${kitchen ? "kitchen online" : "kitchen offline"}\n`);
});
process.stdout.write(
	`Gnomon dev server on ${api.server.url} (pid ${process.pid})\n`,
);
