import { expect, test } from "bun:test";
import { config } from "../src/core/config";
import { Controller } from "../src/service/controller";
import { type Header, session } from "../src/service/session";
import { House } from "../src/sim/house";
import { settled } from "../src/sim/scenario";

const ids = ["l1", "l2", "l3", "l4", "l5", "l6"];
const cfg = config.parse({
	profiles: { day: {} },
	rooms: { a: { profile: "day" } },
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

test("a lost OFF command does not stop adaptation forever", () => {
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

test("a hold restored at startup is released when the first report is OFF", () => {
	const { c, mqtt } = harness({
		lights: { l1: { brightnessPct: { value: 30, until: null } } },
	});
	// The light was switched off while Gnomon was down.
	mqtt(10, "zigbee2mqtt/l1", { state: "OFF", brightness: 76 }, true);
	mqtt(60000, "zigbee2mqtt/l1", { state: "ON", brightness: 76 });
	expect(c.states.get("l1")?.overrides).toEqual({});
});

test("an external colour pick holds the colour instead of reverting it", () => {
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
});

test("a group power press stays one group send when a member holds colour", () => {
	const { c, sent, mqtt, flush } = harness({
		lights: { l3: { kelvin: { value: 2700, until: null } } },
	});
	expect(c.states.get("l3")?.overrides.kelvin).toBeDefined();
	mqtt(1000, "zigbee2mqtt/btn", { action: "on" });
	flush(1000, 2000);
	expect(sent.map((s) => s.topic)).toEqual(["zigbee2mqtt/all/set"]);
});

test("a dimmer press bound directly to the group is not reverted", () => {
	const h = new House();
	const b = h.light("lamp");
	h.group("pair", "lamp");
	const remote = h.remote("bound", "pair");
	const c = new Controller(
		config.parse({
			...cfg,
			lights: { lamp: { ...cfg.lights["l1"] } },
			groups: { pair: { topic: "pair", lights: ["lamp"] } },
			remotes: {},
		}),
		(topic, value, retain) =>
			h.mqtt.publish(topic, value, { retain: retain ?? false, local: true }),
		() => h.clock.now,
		720,
		{ sunrise: 360, sunset: 1080 },
		() => undefined,
	);
	h.mqtt.subscribe("#", (p) => {
		if (!p.local || !p.topic.endsWith("/set"))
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
	const state = c.states.get("lamp");
	if (!state) throw Error("Missing lamp");
	settled(state, b.value, { brightnessPct: pressed });
});

test("external OFF respects fade and retries only once", () => {
	const { mqtt, flush, sent, run } = harness();
	mqtt(0, "zigbee2mqtt/l1", { state: "ON", brightness: 100 });
	mqtt(1, "zigbee2mqtt/l1/set", { state: "OFF", transition: 2 });
	mqtt(32000, "zigbee2mqtt/l1", { state: "ON" });
	flush(32000, 32100);
	expect(sent).toHaveLength(0);
	for (const t of [32101, 70000, 110000]) {
		mqtt(t, "zigbee2mqtt/l1", { state: "ON" });
		run(t, { type: "tick", minute: 720 });
		flush(t, t + 500);
	}
	expect(
		sent.filter((s) => (s.value as { state?: string }).state === "OFF"),
	).toHaveLength(1);
	expect(sent.length).toBeGreaterThan(1);
});
test("long outage releases holds and short outage preserves them", () => {
	const { mqtt, c } = harness();
	const topic = "zigbee2mqtt/l1";
	mqtt(0, topic, { state: "ON", brightness: 100 });
	mqtt(1, `${topic}/set`, { brightness: 100 });
	for (const [start, end] of [
		[2, 100],
		[101, 61000],
	] as const) {
		mqtt(start, `${topic}/availability`, "offline");
		mqtt(end, `${topic}/availability`, "online");
		mqtt(end + 1, topic, { state: "ON", brightness: 100 });
		expect(Boolean(c.states.get("l1")?.overrides.brightnessPct)).toBe(
			end === 100,
		);
	}
});
test("frontend presets, moves, steps and effects hold their axis", () => {
	for (const key of [
		"brightness_step",
		"brightness_move",
		"color_temp_step",
		"color_temp_move",
		"effect",
		"color_temp",
	]) {
		const { mqtt, c } = harness();
		mqtt(0, "zigbee2mqtt/l1/set", {
			[key]: key === "effect" ? "blink" : key === "color_temp" ? "warm" : 10,
		});
		expect(Object.keys(c.states.get("l1")?.overrides ?? {})).toEqual([
			key.startsWith("brightness") ? "brightnessPct" : "kelvin",
		]);
	}
});
test("bridge groups resolve by IEEE address and tolerate mismatches", () => {
	const { mqtt, c } = harness();
	const members = ids.map((id) => ({ ieee_address: `addr${id}` }));
	mqtt(0, "zigbee2mqtt/bridge/groups", [
		{ friendly_name: "all", members },
		{ friendly_name: "extra", members: members.slice(0, 2) },
	]);
	mqtt(
		1,
		"zigbee2mqtt/bridge/devices",
		members.map((m, i) => ({ ...m, friendly_name: ids[i] })),
	);
	mqtt(2, "zigbee2mqtt/extra/set", { brightness: 127 });
	expect(
		[...c.states.values()].map((s) => s.overrides.brightnessPct?.value),
	).toEqual([50, 50, undefined, undefined, undefined, undefined]);
	expect(() =>
		mqtt(3, "zigbee2mqtt/bridge/groups", [
			{ friendly_name: "all", members: members.slice(1) },
		]),
	).not.toThrow();
});
test("mode changes hold colour and configured TTL expires", () => {
	const { run, c } = session(
		{ ...header(), config: { ...cfg, holdTtlMs: 100 } },
		() => undefined,
	);
	for (const [at, color_mode] of [
		[0, "ct"],
		[1, "hs"],
	] as const)
		run(at, {
			type: "mqtt",
			topic: "zigbee2mqtt/l1",
			value: { state: "ON", color_mode },
			retained: false,
		});
	expect(c.states.get("l1")?.overrides.kelvin).toBeDefined();
	run(101, { type: "tick", minute: 720 });
	expect(c.states.get("l1")?.overrides).toEqual({});
});

test("extra bridge member forces individual drift", () => {
	const { mqtt, sent, flush } = harness();
	const members = ids.map((id) => ({ ieee_address: id }));
	mqtt(
		0,
		"zigbee2mqtt/bridge/devices",
		ids.map((id) => ({ friendly_name: id, ieee_address: id })),
	);
	mqtt(1, "zigbee2mqtt/bridge/groups", [
		{
			friendly_name: "all",
			members: [...members, { ieee_address: "unknown" }],
		},
	]);
	for (const id of ids)
		mqtt(2, `zigbee2mqtt/${id}`, {
			state: "ON",
			brightness: 12,
			color_temp: 400,
		});
	flush(10, 810);
	expect(sent.map((x) => x.topic)).toEqual(
		ids.map((id) => `zigbee2mqtt/${id}/set`),
	);
});
test("live clock reset and stale retained report", () => {
	const { mqtt, c } = harness();
	const topic = "zigbee2mqtt/l1";
	mqtt(30000, topic, { state: "ON", last_seen: 30000 });
	mqtt(30001, topic, { state: "OFF", last_seen: 29000 }, true);
	expect(c.states.get("l1")?.confirmed?.on).toBe(true);
	mqtt(1000, topic, { state: "OFF", last_seen: 1000 });
	expect(c.states.get("l1")?.confirmed?.on).toBe(false);
});
