// Bug repros from the independent review. Each test asserts the intended
// behaviour and is marked test.failing until the bug is fixed; remove
// `.failing` when the fix lands.
import { expect, test } from "bun:test";
import { config } from "../src/core/config";
import { Controller } from "../src/service/controller";
import { type Header, session } from "../src/service/session";
import { House } from "../src/sim/house";

const ids = ["l1", "l2", "l3", "l4"];
const cfg = config.parse({
	profiles: { day: {} },
	rooms: { a: { profile: "day", sleepEntity: "a" } },
	lights: Object.fromEntries(
		ids.map((id) => [
			id,
			{
				room: "a",
				coordinator: "r",
				capabilities: {
					kelvin: [2200, 6500],
					colourModes: ["ct", "xy"],
					miredStep: 1,
					brightnessStep: 1,
					reportLatencyMs: 100,
				},
			},
		]),
	),
	groups: { all: { topic: "all", lights: ids } },
	remotes: {
		btn: {
			on: { group: "all", power: true },
			off: { group: "all", power: false },
		},
	},
});
const header = (saved: Partial<Header["saved"]> = {}): Header => ({
	version: 1,
	config: cfg,
	sun: { sunrise: 360, sunset: 1080 },
	minute: 720,
	at: 0,
	saved: { switches: {}, lights: {}, ...saved },
});
function harness(saved?: Partial<Header["saved"]>) {
	const sent: { at: number; topic: string; value: unknown }[] = [];
	let now = 0;
	const s = session(header(saved), (topic, value) => {
		if (topic.startsWith("zigbee2mqtt/")) sent.push({ at: now, topic, value });
	});
	const run = (at: number, input: Parameters<typeof s.run>[1]) => {
		now = at;
		s.run(at, input);
	};
	const mqtt = (at: number, topic: string, value: unknown, retained = false) =>
		run(at, { type: "mqtt", topic, value, retained });
	const flush = (from: number, to: number) => {
		for (let t = from; t < to; t += 25) run(t, { type: "flush" });
	};
	return { c: s.c, sent, mqtt, flush, run };
}

test.failing("a lost OFF command does not stop adaptation forever", () => {
	const { c, mqtt, flush, run } = harness();
	mqtt(
		0,
		"zigbee2mqtt/l1",
		{ state: "ON", brightness: 51, color_temp: 455 },
		true,
	);
	mqtt(1000, "zigbee2mqtt/btn", { action: "off" });
	flush(1000, 1500); // the OFF is sent, but the radio drops it: no OFF report
	// The bulb keeps reporting ON, for example its periodic attribute report.
	mqtt(60000, "zigbee2mqtt/l1", {
		state: "ON",
		brightness: 51,
		color_temp: 455,
	});
	for (let t = 70000; t < 700000; t += 10000)
		run(t, { type: "tick", minute: 720 });
	expect(c.states.get("l1")?.stopping).toBe(false);
});

test.failing(
	"a hold restored at startup is released when the first report is OFF",
	() => {
		const { c, mqtt } = harness({
			lights: { l1: { brightnessPct: { value: 30, until: null } } },
		});
		// The light was switched off while Gnomon was down.
		mqtt(10, "zigbee2mqtt/l1", { state: "OFF", brightness: 76 }, true);
		mqtt(60000, "zigbee2mqtt/l1", { state: "ON", brightness: 76 });
		expect(c.states.get("l1")?.overrides).toEqual({});
	},
);

test.failing(
	"an HA colour pick holds the colour instead of reverting it",
	() => {
		const { c, sent, mqtt, flush } = harness();
		mqtt(
			10,
			"zigbee2mqtt/l1",
			{ state: "ON", brightness: 254, color_temp: 183 },
			true,
		);
		mqtt(5000, "zigbee2mqtt/l1/set", {
			state: "ON",
			color: { x: 0.7, y: 0.3 },
		});
		mqtt(5300, "zigbee2mqtt/l1", {
			state: "ON",
			brightness: 254,
			color_mode: "xy",
			color: { x: 0.7, y: 0.3 },
		});
		flush(5300, 7000);
		expect(sent.filter((s) => s.at >= 5000)).toEqual([]);
		expect(c.states.get("l1")?.overrides.kelvin).toBeDefined();
	},
);

test.failing(
	"a group power press stays one group send when a member holds colour",
	() => {
		const { sent, mqtt, flush } = harness({
			lights: { l3: { kelvin: { value: 2700, until: null } } },
		});
		for (const id of ids) mqtt(10, `zigbee2mqtt/${id}`, { state: "OFF" }, true);
		mqtt(1000, "zigbee2mqtt/btn", { action: "on" });
		flush(1000, 2000);
		expect(sent.map((s) => s.topic)).toEqual(["zigbee2mqtt/all/set"]);
	},
);

test.failing(
	"a dimmer press bound directly to the group is not reverted",
	() => {
		// The sim fuzz test ("seeded bound interleavings") does this and passes,
		// because its invariants only check safety, not that a user change sticks.
		const h = new House();
		const b = h.light("lamp");
		h.group("pair", "lamp");
		const remote = h.remote("bound", "pair");
		const c = new Controller(
			config.parse({
				...cfg,
				lights: { lamp: { ...cfg.lights.l1 } },
				groups: { pair: { topic: "pair", lights: ["lamp"] } },
				remotes: {},
			}),
			(topic, value, retain) =>
				h.mqtt.publish(topic, value, { retain, context: "self" }),
			() => h.clock.now,
			720,
			{ sunrise: 360, sunset: 1080 },
			() => {},
		);
		h.mqtt.subscribe("#", (p) => {
			if (p.context !== "self" || !p.topic.endsWith("/set"))
				c.receive(p.topic, p.payload, p.retain);
		});
		const pump = () => {
			c.flush();
			if (h.clock.now < 50000) h.at(h.clock.now + 25, pump);
		};
		pump();
		h.run(3000);
		h.at(40000, () => remote.dimmer("down")).run(40050);
		const pressed = b.value.brightnessPct;
		h.run(45000);
		expect(b.value.brightnessPct).toBe(pressed);
	},
);
