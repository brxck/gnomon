import { expect, test } from "bun:test";
import { naive, socket } from "../src/sim/ha";
import { color, House } from "../src/sim/house";
import { converge, fuzz, invariants } from "../src/sim/scenario";

test("late echo", () => {
	const h = new House();
	h.light("lamp", { reportLatencyMs: 5500 });
	const manual = naive(h, 6000);
	h.run(11900);
	expect(manual.has("light.lamp")).toBe(true);
	expect(() =>
		invariants(h, "lamp", { off: false, override: true, userAction: false }),
	).toThrow("Unattributed");
});
test("fade resurrection", () => {
	const h = new House();
	const b = h.light("lamp");
	naive(h);
	h.at(1400, () =>
		h.mqtt.publish("zigbee2mqtt/lamp/set", { state: "OFF", transition: 0.55 }),
	).run(1960);
	expect(b.value.on).toBe(false);
	h.run(2100);
	expect(() =>
		invariants(h, "lamp", { off: true, override: false, userAction: true }),
	).toThrow("turn-on");
});
test("burst flood", () => {
	const h = new House();
	for (let i = 0; i < 20; i++) h.light(String(i));
	naive(h);
	h.run(3100);
	expect(h.attempts.filter((a) => a.result === "BUFFER_FULL")).toHaveLength(57);
	expect(() =>
		invariants(h, "0", { off: false, override: false, userAction: false }),
	).toThrow("budget");
});
test("binding flash", () => {
	const h = new House();
	const b = h.light("lamp", {}, false);
	h.group("pair", "lamp");
	const remote = h.remote("button", "pair");
	naive(h);
	h.at(300, () => remote.switch(true)).run(600);
	expect(b.value).toMatchObject({ on: true, brightnessPct: 80 });
	expect(h.attempts).toHaveLength(0);
	converge(h, 1, 1000, () => b.value.brightnessPct === 20);
	h.run(1600);
});
test("mode drift", () => {
	for (const mode of ["xy", "hs", "ct"] as const) {
		const h = new House();
		h.light("lamp", { ...color, mode });
		const manual = naive(h);
		h.run(1300);
		expect(manual.has("light.lamp")).toBe(mode !== "ct");
	}
});
test("small adjustment erased", () => {
	const h = new House();
	const b = h.light("lamp");
	naive(h);
	h.at(1400, () =>
		h.mqtt.publish("zigbee2mqtt/lamp/set", { brightness: 61 }),
	).run(1800);
	expect(b.value.brightnessPct).toBe(24);
	h.run(2200);
	expect(b.value.brightnessPct).toBe(20);
});
test("retained discovery and qos retry", () => {
	const h = new House();
	h.light("lamp");
	h.group("pair", "lamp");
	h.mqtt.lose = () => true;
	const seen: string[] = [];
	h.mqtt.subscribe(
		"zigbee2mqtt/bridge/#",
		(p) => {
			if (p.retain) seen.push(p.topic);
		},
		1,
	);
	h.mqtt.subscribe("zigbee2mqtt/#", () => {
		throw Error("lost QoS 0");
	});
	h.run(2);
	expect(seen).toEqual([
		"zigbee2mqtt/bridge/devices",
		"zigbee2mqtt/bridge/groups",
	]);
});
test("group staging, readback and busy quirk", () => {
	const h = new House();
	const b = h.light(
		"lamp",
		{ midpoint: true, ignoreBusy: true, brightnessStep: 5 },
		false,
	);
	h.group("pair", "lamp");
	const reports: unknown[] = [];
	h.mqtt.subscribe("zigbee2mqtt/lamp", (p) => reports.push(p.payload));
	h.mqtt.publish("zigbee2mqtt/pair/set", {
		color_options: { execute_if_off: true },
		brightness: 54,
		transition: 1,
	});
	h.at(300, () => h.mqtt.publish("zigbee2mqtt/lamp/set", { state: "ON" }))
		.at(1200, () => h.mqtt.publish("zigbee2mqtt/lamp/get", { state: "" }))
		.run(1500);
	expect(b.value).toMatchObject({ on: false, brightnessPct: 20 });
	expect(reports).toHaveLength(4);
	expect(reports[3]).toMatchObject({ state: "OFF", brightness: 51 });
});
test("unauthenticated socket", () => {
	const h = new House();
	const frames: string[] = [];
	socket(h, (f) => frames.push(f.type))({
		type: "subscribe_events",
		id: 1,
		event_type: "state_changed",
	});
	h.run(2);
	expect(frames).toEqual(["auth_required", "auth_invalid"]);
});
test("replay bound actions with loss and jitter", () => {
	function replay(seed: number) {
		const trace: unknown[] = [];
		fuzz(
			seed,
			80,
			5000,
			(h) => {
				h.light("lamp", { drop: 0.3, jitter: 300 });
				h.group("pair", "lamp");
				const r = h.remote("button", "pair");
				h.mqtt.subscribe("zigbee2mqtt/+", (p) =>
					trace.push([h.clock.now, p.payload]),
				);
				return [
					() => r.switch(true),
					() => r.switch(false),
					() => r.dimmer("down"),
				];
			},
			(h) =>
				invariants(h, "lamp", {
					off: false,
					override: false,
					userAction: true,
				}),
		);
		return trace;
	}
	expect(replay(42)).toEqual(replay(42));
	expect(replay(42)).not.toEqual(replay(43));
});
test("virtual day", () => {
	const h = new House();
	h.light("lamp");
	naive(h, 60000);
	h.run(86400000);
	expect(h.attempts).toHaveLength(1439);
});
