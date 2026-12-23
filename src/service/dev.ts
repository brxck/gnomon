#!/usr/bin/env bun
// Development server: the real controller and status page, driven by the
// in-memory simulated house in real time. All names are fictional.
//
//   bun run dev                      PORT (8080), DEV_TIME=21:15 to shift the clock
//   kill -USR1 <pid>                 toggle the broker connection
//   kill -USR2 <pid>                 toggle the kitchen lights' availability
import { config } from "../core/config";
import { color, House, type Model, white } from "../sim/house";
import { clock } from "./clock";
import { serve } from "./http";
import { type Header, type Input, session } from "./session";

const lights: [string, string, Partial<Model>, boolean, number?][] = [
	["Floor lamp", "living_room", white, true],
	["Ceiling light", "living_room", color, true, -150],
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
		cctOffsetK: offset ?? 0,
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

const settings = config.parse({
	latitude: 51.5,
	longitude: -0.1,
	timezone: "Europe/London",
	verifiedModels: ["Hue White Ambiance"],
	profiles: { day: {} },
	rooms: {
		living_room: { profile: "day" },
		kitchen: { profile: "day" },
		study: { profile: "day" },
		bedroom: { profile: "day" },
	},
	lights: configured,
	groups: {},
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
});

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
