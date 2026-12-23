import { expect, test } from "bun:test";
import { House } from "../src/sim/house";
import { fuzz, invariants } from "../src/sim/scenario";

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
				}),
		);
		return trace;
	}
	expect(replay(42)).toEqual(replay(42));
	expect(replay(42)).not.toEqual(replay(43));
});
