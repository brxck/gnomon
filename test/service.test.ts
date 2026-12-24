import { expect, test } from "bun:test";
import { axes, close } from "../src/core";
import { config } from "../src/core/config";
import { Controller } from "../src/service/controller";
import { color, House, white } from "../src/sim/house";
import { converge, fuzz, invariants, settled } from "../src/sim/scenario";

function start(h: House, stage = false, offset = 0) {
	const cfg = config.parse({
		verifiedModels: [
			"Hue White Ambiance",
			...([...h.bulbs.values()].some((b) => b.caps.ctVia === "xy")
				? ["Hue Color"]
				: []),
		],
		profiles: { day: {} },
		rooms: {
			a: { profile: "day" },
			b: { profile: "day" },
		},
		lights: Object.fromEntries(
			[...h.bulbs].map(([id, b]) => [
				id,
				{
					room: id === "other" ? "b" : "a",
					coordinator: "radio",
					cctOffsetK: id === "lamp" ? offset : 0,
					capabilities: {
						kelvin: b.caps.kelvin,
						colourModes: b.caps.colourModes,
						ctVia: b.caps.ctVia,
						miredStep: 1,
						brightnessStep: 1,
						reportLatencyMs: b.caps.reportLatencyMs,
						execute_if_off: stage,
					},
				},
			]),
		),
		groups: Object.fromEntries(
			[...h.groups].map(([topic, lights]) => [topic, { topic, lights }]),
		),
		remotes: h.groups.has("pair")
			? {
					button: {
						toggle: { group: "pair", power: "toggle" },
						single: { light: "lamp", power: "toggle" },
						dim: { group: "pair", step: -5, repeatMs: 500 },
						stop: { group: "pair", stop: true },
						full: [
							{ group: "pair", power: true },
							...(h.groups
								.get("pair")
								?.map((light) => ({ light, set: { brightnessPct: 100 } })) ??
								[]),
						],
						on: { group: "pair", power: true },
						off: { group: "pair", power: false },
						down_press: { light: "lamp", step: -10 },
						down_hold: { group: "pair", step: -2, repeatMs: 300 },
						down_hold_release: { group: "pair", stop: true },
						hold: { light: "lamp", step: -5, repeatMs: 250 },
						release: { light: "lamp", stop: true },
						scene: { room: "a", sleep: "toggle" },
					},
				}
			: {},
	});
	const c = new Controller(
		cfg,
		(topic, value, retain) =>
			h.mqtt.publish(topic, value, { retain: retain ?? false, local: true }),
		() => h.clock.now,
		0,
		{ sunrise: 360, sunset: 1080 },
		() => undefined,
	);
	const stop = h.mqtt.subscribe("#", (p) => {
		if (!p.local || !p.topic.endsWith("/set"))
			c.receive(p.topic, p.payload, p.retain);
	});
	let running = true;
	function pump() {
		if (!running) return;
		c.flush();
		h.at(h.clock.now + 25, pump);
	}
	pump();
	c.discover();
	return {
		c,
		stop: () => {
			running = false;
			stop();
		},
	};
}
function safe(c: Controller, h: House, off = false) {
	const latest = c.log.at(-1) as { at: number; reasons: string[] } | undefined;
	const s = c.states.get("lamp");
	invariants(h, "lamp", {
		off,
		inferredDuringGrace: axes.some(
			(a) =>
				latest?.at === h.clock.now &&
				latest.reasons.includes(`${a} inferred`) &&
				h.clock.now < (s?.claims[a]?.until ?? 0),
		),
	});
}
test("late echo and mode drift never claim user intent", () => {
	for (const mode of ["xy", "hs", "ct"] as const) {
		const h = new House();
		h.light("lamp", { ...color, mode, reportLatencyMs: 5500 });
		const { c } = start(h);
		h.at(6000, () => c.tick(0)).run(11900, () => safe(c, h));
		expect(h.attempts).toHaveLength(1);
		expect(c.states.get("lamp")?.claims.brightnessPct?.confirmed).toBeDefined();
	}
});
test("fade cannot resurrect a light", () => {
	const h = new House();
	h.light("lamp");
	const { c } = start(h);
	h.at(1400, () =>
		h.mqtt.publish("zigbee2mqtt/lamp/set", { state: "OFF", transition: 0.55 }),
	)
		.at(1500, () => c.tick(720))
		.run(3000, () => safe(c, h, h.clock.now >= 1960));
	expect(h.bulbs.get("lamp")?.value.on).toBeFalse();
});
for (const cycle of [true, false]) {
	test(`group ON restores both axes ${cycle ? "after OFF" : "while lit"}`, () => {
		const h = new House();
		const ids = ["lamp", "second", "third"];
		for (const id of ids) {
			const bulb = h.light(id, { ...color, jitter: 0 });
			const send = bulb.send.bind(bulb);
			bulb.send = (cmd) => {
				if (cmd.power) {
					if (!bulb.value.on) {
						// Hue reports its remembered level before applying ON values.
						bulb.value.on = true;
						bulb.publish();
					} else if (!cmd.brightnessPct && !cmd.kelvin) return;
				}
				send(cmd);
			};
		}
		h.group("pair", ...ids);
		const { c } = start(h);
		h.run(2000);
		c.action("button", "dim");
		h.run(2300);
		c.action("button", "stop");
		h.run(34000);
		for (const bulb of h.bulbs.values()) {
			bulb.value.kelvin = 4000;
			bulb.publish();
		}
		h.run(35000);
		for (const state of c.states.values()) {
			expect(state.overrides.brightnessPct?.source).toBe("remote");
			expect(state.overrides.kelvin?.source).toBe("report");
		}
		if (cycle) c.action("button", "off");
		h.run(35900);
		if (cycle)
			for (const state of c.states.values())
				expect(state.overrides).toEqual({});
		c.action("button", "on");
		h.run(37000);
		c.action("button", "on");
		h.run(39000);
		for (const [id, bulb] of h.bulbs) {
			const state = c.states.get(id);
			if (!state) throw Error(id);
			expect(state.overrides).toEqual({});
			for (const axis of axes)
				expect(
					close(state.caps, axis, bulb.value[axis], state.desired[axis]),
				).toBeTrue();
		}
		expect(h.attempts.find((a) => a.set.state === "ON")).toMatchObject({
			name: "pair",
			set: { brightness: expect.any(Number), color_temp: expect.any(Number) },
		});
		h.run(70000);
		for (const bulb of h.bulbs.values()) {
			bulb.value.brightnessPct = 65;
			bulb.publish();
		}
		h.run(71000);
		for (const state of c.states.values())
			expect(state.overrides.brightnessPct?.source).toBe("report");
	});
}
test("mixed group toggles off together and back onto the curve", () => {
	const h = new House();
	h.light("lamp", {}, false);
	h.light("second");
	h.group("pair", "lamp", "second");
	const { c } = start(h);
	h.run(500);
	c.action("button", "toggle");
	h.run(1800);
	expect(h.attempts.find((a) => a.name === "pair")).toMatchObject({
		name: "pair",
		set: { state: "OFF" },
	});
	c.action("button", "toggle");
	h.run(4000);
	for (const [id, b] of h.bulbs) {
		expect(b.value.on).toBeTrue();
		expect(c.states.get(id)?.overrides).toEqual({});
		expect(b.value.brightnessPct).toBeCloseTo(
			c.states.get(id)?.desired.brightnessPct ?? -1,
			0,
		);
	}
});
test("light toggles independently and explicit on clears a hold", () => {
	const h = new House();
	h.light("lamp");
	h.light("second");
	h.group("pair", "lamp", "second");
	const { c } = start(h);
	h.run(500);
	c.action("button", "single");
	h.run(1800);
	expect(h.bulbs.get("lamp")?.value.on).toBeFalse();
	expect(h.bulbs.get("second")?.value.on).toBeTrue();
	c.action("button", "single");
	h.run(3500);
	expect(h.bulbs.get("lamp")?.value.on).toBeTrue();
	c.action("button", "down_press");
	expect(c.states.get("lamp")?.overrides.brightnessPct).toBeDefined();
	c.action("button", "on");
	expect(c.states.get("lamp")?.overrides).toEqual({});
});
test("group repeats from each lit member's own level until release", () => {
	const h = new House();
	h.light("lamp");
	h.light("second");
	h.light("other", {}, false);
	h.group("pair", "lamp", "second", "other");
	const { c } = start(h);
	h.run(500);
	c.action("button", "down_press");
	const levels = () =>
		[...c.states.values()].map((s) => s.overrides.brightnessPct?.value);
	const base = c.states.get("second")?.confirmed?.brightnessPct ?? 0;
	c.action("button", "dim");
	expect(levels()).toEqual([base - 15, base - 5, undefined]);
	h.run(1100);
	c.action("button", "stop");
	h.run(2500);
	expect(levels()).toEqual([base - 20, base - 10, undefined]);
});
test("one button powers on before setting both lights to full", () => {
	const h = new House();
	h.light("lamp", {}, false);
	h.light("second", {}, false);
	h.group("pair", "lamp", "second");
	const { c } = start(h);
	h.run(500);
	c.action("button", "full");
	h.run(3000);
	expect(h.attempts.slice(0, 3).map((a) => a.name)).toEqual([
		"pair",
		"lamp",
		"second",
	]);
	for (const [id, b] of h.bulbs) {
		expect(b.value).toMatchObject({ on: true, brightnessPct: 100 });
		expect(c.states.get(id)?.overrides.brightnessPct?.value).toBe(100);
	}
});
test("remote fades resolve by action, remote and house, capped on every repeat", () => {
	for (const [key, on, seconds] of [
		["on", false, 0.7],
		["off", true, 0.9],
		["toggle", true, 0.9],
		["toggle", false, 0.7],
		["down_press", true, 0.6],
		["hold", true, 0.25],
		["colour", true, 0],
		["level", true, 0.6],
	] as const) {
		const h = new House();
		h.light("lamp", {}, on);
		h.group("pair", "lamp");
		const { c } = start(h);
		expect(c.config.remoteFades).toEqual({ on: 400, off: 400, change: 200 });
		c.config = config.parse({
			...c.config,
			remoteFades: {
				on: 700,
				off: 800,
				byRemote: { button: { off: 900, change: 600 } },
			},
			remotes: {
				button: {
					...c.config.remotes["button"],
					colour: { light: "lamp", set: { kelvin: 3200 }, fadeMs: 0 },
					level: { light: "lamp", set: { brightnessPct: 65 } },
				},
			},
		});
		h.run(2000);
		h.attempts.length = 0;
		c.action("button", key);
		h.run(key === "hold" ? 2400 : 2100);
		expect(h.attempts.map((a) => a.set.transition)).toEqual(
			key === "hold" ? [seconds, seconds] : [seconds],
		);
	}
});
test("burst coalesces and press jumps ahead of drift", () => {
	const h = new House();
	for (let i = 0; i < 20; i++) h.light(String(i));
	h.light("lamp", {}, false);
	h.light("second", {}, false);
	h.group("pair", "lamp", "second");
	const r = h.remote("button");
	const { c } = start(h);
	h.at(150, () => c.tick(0))
		.at(160, () => r.switch(true))
		.run(3100, () => safe(c, h));
	expect(h.attempts[1]).toMatchObject({ name: "pair", set: { state: "ON" } });
	expect(h.attempts[1]?.at).toBeLessThan(265);
	expect(
		[...h.bulbs.values()].every((b) => b.value.brightnessPct === 20),
	).toBeTrue();
});
test("bound turn-on uses staged colour immediately", () => {
	const h = new House();
	const b = h.light("lamp", {}, false);
	h.group("pair", "lamp");
	const r = h.remote("button", "pair");
	const { c } = start(h, true);
	h.run(299, () => safe(c, h, true));
	h.at(300, () => r.switch(true)).run(301);
	expect(b.value.on).toBeTrue();
	expect(b.value.kelvin).toBeLessThan(2210);
	converge(h, 1, 1400, () => b.value.brightnessPct === 20);
	h.run(1701);
});
test("small adjustment survives drift and unavailability until off", () => {
	const h = new House();
	const b = h.light("lamp");
	const { c } = start(h);
	h.run(1400);
	h.mqtt.publish("zigbee2mqtt/lamp/set", { brightness: 61 });
	h.run(1800);
	c.receive("zigbee2mqtt/lamp/availability", "offline");
	c.tick(720);
	c.receive("zigbee2mqtt/lamp/availability", "online");
	h.run(3000);
	expect(b.value.brightnessPct).toBe(24);
	expect(b.value.kelvin).toBeGreaterThan(5400);
	h.mqtt.publish("zigbee2mqtt/lamp/set", { state: "OFF" });
	h.run(3300);
	expect(c.states.get("lamp")?.overrides).toEqual({});
});
test("continuous adaptation, room sleep and pause", () => {
	const h = new House();
	const a = h.light("lamp"),
		b = h.light("other");
	const { c } = start(h);
	h.run(1000);
	c.tick(720);
	h.run(2000);
	expect(a.value.brightnessPct).toBe(100);
	c.receive("gnomon/sleep_a/set", "ON");
	h.run(3000);
	expect(a.value.brightnessPct).toBe(5);
	expect(b.value.brightnessPct).toBe(100);
	c.receive("gnomon/pause/set", "ON");
	c.tick(0);
	h.run(4000);
	expect(b.value.brightnessPct).toBe(100);
});
test("restart ignores retained switch state and presses", () => {
	const h = new House();
	h.light("lamp", {}, false);
	h.group("pair", "lamp");
	const first = start(h);
	h.run(500);
	first.c.toggle("sleep_a", true);
	first.stop();
	h.mqtt.publish("zigbee2mqtt/lamp", { state: "OFF" }, { retain: true });
	h.mqtt.publish("zigbee2mqtt/button", { action: "on" }, { retain: true });
	const { c } = start(h);
	h.run(1500);
	expect(c.states.get("lamp")).toMatchObject({
		sleep: false,
		confirmed: { on: false },
	});
	expect(h.attempts).toHaveLength(0);
});
for (const release of [true, false]) {
	test(`repeated hold keeps cadence with ${release ? "explicit" : "lost"} release`, () => {
		const h = new House();
		h.light("lamp");
		h.group("pair", "lamp");
		const { c } = start(h);
		h.run(1000);
		const base = c.states.get("lamp")?.confirmed?.brightnessPct ?? 0;
		const level = () => c.states.get("lamp")?.overrides.brightnessPct?.value;
		for (let elapsed = 0; elapsed <= 1000; elapsed += 250) {
			h.run(1000 + elapsed);
			c.action("button", "down_hold");
			expect(level()).toBe(base - 2 * (1 + Math.floor(elapsed / 300)));
		}
		if (release) c.action("button", "down_hold_release");
		h.run(2600);
		expect(c.holds.has("lamp")).toBe(false);
		expect(level()).toBe(base - (release ? 8 : 12));
		c.action("button", "down_press");
		expect(level()).toBe(release ? base - 18 : 1);
	});
}
test("hold repeats until release", () => {
	const h = new House();
	const b = h.light("lamp");
	h.group("pair", "lamp");
	const { c } = start(h);
	h.run(1000);
	c.action("button", "hold");
	h.run(1400);
	c.action("button", "release");
	h.run(2200);
	expect(b.value.brightnessPct).toBe(10);
});
test("seeded bound interleavings with loss and jitter", () => {
	for (let seed = 1; seed <= 100; seed++) {
		let service: Controller | undefined;
		const house = fuzz(
			seed,
			80,
			5000,
			(h) => {
				h.light("lamp", { ...white, drop: 0.3, jitter: 300 });
				h.group("pair", "lamp");
				const r = h.remote("bound", "pair");
				service = start(h).c;
				return [
					() => r.switch(true),
					() => r.switch(false),
					() => r.dimmer("down"),
				];
			},
			(h) => {
				if (service) safe(service, h);
				if (h.attempts.at(-1)?.set.state) throw Error("Automatic power");
			},
		);
		const bulb = house.bulbs.get("lamp");
		if (!bulb || !service) throw Error("Missing fixture");
		const c = service;
		bulb.drop = 0;
		const remote = house.remote("tail", "pair");
		house.run(6000);
		remote.switch(true);
		for (let t = 7000; t <= 80000; t += 1000) house.at(t, () => c.tick(720));
		house.run(37600);
		const state = () => {
			const s = c.states.get("lamp");
			if (!s) throw Error("Missing lamp");
			return s;
		};
		settled(state(), bulb.value);
		house.run(40000);
		const before = bulb.value.brightnessPct;
		expect(bulb.value.on).toBeTrue();
		remote.dimmer(bulb.value.brightnessPct > 50 ? "down" : "up");
		house.run(40001);
		const brightnessPct = bulb.value.brightnessPct;
		expect(Math.abs(brightnessPct - before)).toBeGreaterThan(2);
		house.run(71600, () => {
			if (bulb.value.brightnessPct !== brightnessPct)
				throw Error(`Reverted press seed ${seed}`);
		});
		settled(state(), bulb.value, { brightnessPct });
		remote.switch(false);
		house.run(72100);
		expect(state().overrides).toEqual({});
		remote.switch(true);
		house.run(74000);
		settled(state(), bulb.value);
	}
});
test("model verification blocks staging on other devices", () => {
	const h = new House();
	h.light("lamp", color, false);
	start(h, true);
	h.run(1000);
	expect(h.attempts).toHaveLength(0);
});
test("shared drift uses native group and manual colour splits it", () => {
	const h = new House();
	h.light("lamp");
	h.light("other");
	h.group("pair", "lamp", "other");
	const { c } = start(h);
	h.run(1000);
	expect(h.attempts).toHaveLength(1);
	expect(h.attempts[0]).toMatchObject({ name: "pair", set: { state: null } });
	h.mqtt.publish("zigbee2mqtt/lamp/set", { color_temp: 400 });
	h.run(1400);
	c.tick(720);
	h.run(2400);
	expect(h.bulbs.get("lamp")?.value.kelvin).toBe(2500);
	expect(h.bulbs.get("lamp")?.value.brightnessPct).toBe(100);
	expect(h.bulbs.get("other")?.value.kelvin).toBeGreaterThan(5400);
});
test("mixed calibration splits adaptation and accepts calibrated reports", () => {
	const h = new House();
	const b = h.light("lamp");
	h.light("second");
	h.group("pair", "lamp", "second");
	const { c } = start(h, false, 150);
	h.run(1500);
	expect(h.attempts.map((a) => a.name).sort()).toEqual(["lamp", "second"]);
	c.tick(720);
	h.run(3500);
	const state = c.states.get("lamp");
	expect(state?.desired.kelvin).toBeGreaterThan(5500);
	expect(Math.round(1e6 / b.value.kelvin)).toBe(
		Math.round(1e6 / (state?.desired.kelvin ?? 0)),
	);
	expect(state?.claims.kelvin?.confirmed).toBeDefined();
	expect(state?.overrides).toEqual({});
	c.toggle("sleep", true);
	h.run(5000);
	expect(b.value.kelvin).toBeGreaterThan(2250);
	expect(b.value.kelvin).toBeLessThan(2350);
});
test("pre-stage applies calibration while off", () => {
	const h = new House();
	const b = h.light("lamp", {}, false);
	start(h, true, 150);
	h.run(500);
	expect(b.value.on).toBeFalse();
	expect(b.value.kelvin).toBeGreaterThan(2250);
	expect(b.value.kelvin).toBeLessThan(2350);
});

import { capabilities } from "../src/core/config";
import { kelvinToXy, xyToKelvin } from "../src/core/xy";

test("xy whites round trip and require xy support", () => {
	for (let k = 2000; k <= 6500; k++) {
		expect(Math.abs((xyToKelvin(kelvinToXy(k)) ?? 0) - k)).toBeLessThan(3);
	}
	const caps = capabilities.parse({
		kelvin: [2000, 6500],
		colourModes: ["ct"],
		brightnessStep: 1,
		miredStep: 1,
		reportLatencyMs: 100,
	});
	expect(() => capabilities.parse({ ...caps, ctVia: "xy" })).toThrow(
		"requires xy",
	);
});
test("xy strip stages calibrated white, follows daylight and holds hand-set red", () => {
	const h = new House();
	const b = h.light(
		"lamp",
		{ ...color, colourModes: ["xy"], ctVia: "xy", mode: "xy" },
		false,
	);
	const { c } = start(h, true, 150);
	h.run(500);
	const state = () => c.states.get("lamp");
	expect(b.value.on).toBeFalse();
	expect(
		h.attempts.some(
			(a) =>
				a.set.color && a.set.color_options?.execute_if_off && !a.set.color_temp,
		),
	).toBeTrue();
	expect(b.value.kelvin).toBeCloseTo(state()?.desired.kelvin ?? 0, -1);
	h.mqtt.publish("zigbee2mqtt/lamp/set", { state: "ON" });
	h.at(2000, () => c.tick(720)).run(35000);
	expect(state()?.confirmed?.kelvin).toBeGreaterThan(3000);
	const daylight = state();
	expect(
		daylight &&
			close(
				daylight.caps,
				"kelvin",
				daylight.confirmed?.kelvin,
				daylight.desired.kelvin,
			),
	).toBeTrue();
	expect(state()?.overrides.kelvin).toBeUndefined();
	h.mqtt.publish("zigbee2mqtt/lamp", {
		state: "ON",
		color_mode: "xy",
		color: { x: 0.68, y: 0.31 },
		color_temp: 250,
	});
	h.run(35500);
	expect(state()?.overrides.kelvin?.source).toBe("report");
	expect(state()?.confirmed?.kelvin).toBeUndefined();
});
