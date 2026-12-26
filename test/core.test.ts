import { expect, test } from "bun:test";
import fc from "fast-check";
import { axes, close, type Event, initial, reduce } from "../src/core";
import { bind, capabilities, config } from "../src/core/config";
import { Bucket, Queue } from "../src/core/queue";
import { profile } from "../src/curve";
import { Scenario, SimCoordinator, type Step } from "../src/sim";

const caps = capabilities.parse({
	kelvin: [2000, 6000],
	colourModes: ["ct"],
	miredStep: 2,
	brightnessStep: 2,
	reportLatencyMs: 150,
});
const sun = { sunrise: 360, sunset: 1080 };
const start = () => initial(profile.parse({}), caps, 720, sun);
test("power fades protect brightness through latency and grace, then allow outside changes", () => {
	for (const power of [true, false]) {
		const report = (at: number, brightnessPct: number): Event => ({
			type: "report",
			at,
			value: { on: true, brightnessPct },
		});
		let state = reduce(start(), report(0, 80), 0).state;
		state = reduce(
			state,
			{ type: "remote", power, set: {}, transition: 40000 },
			1,
		).state;
		state = reduce(
			state,
			{ type: "sent", command: { power, user: true, transition: 40000 } },
			100,
		).state;
		if (!power) expect(state.stopUntil).toBe(70250);
		state = reduce(state, report(35000, 50), 35000).state;
		state = reduce(state, report(70249, 30), 70249).state;
		expect(state.overrides).toEqual({});
		expect(
			reduce(state, report(70251, 65), 70251).state.overrides.brightnessPct
				?.source,
		).toBe("report");
	}
});
const tick: Event = { type: "tick", minute: 720, sun };
const manual: Event = { type: "remote", set: { brightnessPct: 30 } };
const ticks = (from: number, count: number): Step[] =>
	Array.from({ length: count }, (_, i) => [from + i * 1000, tick]);
test("late reports and quantisation settle without manual claims or repeated sends", () => {
	const s = new Scenario(start());
	s.run(
		[
			[
				400,
				{ type: "report", at: 300, value: { on: true, brightnessPct: 40 } },
			],
			...ticks(500, 5),
		],
		6000,
	);
	expect(s.sent).toHaveLength(1);
	expect(s.state.claims.kelvin?.confirmed).toBeDefined();
	expect(s.state.overrides).toEqual({});
});
test("off stays off even when staging is supported", () => {
	for (const stage of [true, false]) {
		const s = new Scenario(
			{ ...start(), caps: { ...caps, execute_if_off: stage } },
			false,
		);
		s.run(ticks(0, 5), 5000, (r) => expect(r.bulb.value.on).toBeFalse());
		expect(s.sent).toHaveLength(Number(stage));
	}
});
test("manual brightness survives sleep, ticks and unavailability until off", () => {
	const s = new Scenario(start());
	s.run(
		[
			[951, manual],
			[1200, { type: "sleep", sleep: true }],
			[1900, { type: "availability", available: false }],
			[2500, { type: "availability", available: true }],
			...ticks(3000, 35),
		],
		38000,
		(r) => {
			if (r.clock.now > 1000) expect(r.bulb.value.brightnessPct).toBe(30);
		},
	);
	expect(s.sent[1]?.at).toBe(1000);
	expect(s.state.overrides.brightnessPct).toBeDefined();
	s.run([[38100, { type: "remote", power: false, set: {} }]], 39000);
	expect(s.state.overrides).toEqual({});
});
test("flood coalesces by light and user goes first", () => {
	const q = new Queue(new Bucket(100)),
		c = new SimCoordinator(100);
	for (let i = 0; i < 1000; i++)
		q.update(String(i % 10), { user: false, transition: 0, kelvin: 3000 + i });
	q.update("switch", { user: true, transition: 0, power: true });
	const ids = [];
	for (let t = 0; t < 2000; t++) {
		const item = q.pop(t);
		if (item) {
			expect(c.send(t)).toBe("OK");
			expect(c.send(t)).toBe("BUFFER_FULL");
			ids.push(item.id);
		}
	}
	expect(ids[0]).toBe("switch");
	expect(ids.length).toBe(11);
});
test("fade-out reports on and ignores competing writes", () => {
	const s = new Scenario(start());
	s.bulb.send({ power: false, user: true, transition: 700 });
	s.pass({ type: "external", power: false, set: {} });
	s.bulb.send({ power: true, user: true, transition: 0 });
	s.run(ticks(0, 3), 3000);
	expect(s.sent).toHaveLength(0);
	expect(s.state.confirmed?.on).toBeFalse();
});
test("dropped send converges within 34 stable ticks after recovery", () => {
	const s = new Scenario(start());
	s.bulb.drop = 1;
	s.run([], 500);
	s.bulb.drop = 0;
	s.run(ticks(1000, 34), 35000);
	for (const a of axes)
		expect(close(caps, a, s.bulb.value[a], s.state.desired[a])).toBeTrue();
});
test("random interleavings preserve manual intent", () => {
	fc.assert(
		fc.property(
			fc.array(
				fc.constantFrom<Event>(
					tick,
					manual,
					{ type: "external", set: { kelvin: 2600 } },
					{ type: "external", set: { brightnessPct: 20 } },
					{ type: "sleep", sleep: true },
					{ type: "availability", available: false },
					{ type: "availability", available: true },
					{ type: "report", at: 0, value: { on: true } },
				),
				{ maxLength: 80 },
			),
			(events) => {
				const s = new Scenario(start());
				let held = false;
				s.run(
					events.map((e, i) => [i * 131, e]),
					events.length * 131 + 1000,
					(r) => {
						if (held && !r.state.overrides.brightnessPct)
							throw Error("lost override");
						held = !!r.state.overrides.brightnessPct;
					},
				);
			},
		),
	);
});
test("external hold and expiry", () => {
	const e = { type: "external", set: { kelvin: 2500 }, ttl: 100 } as const;
	const s = reduce(start(), e, 0).state;
	expect(s.overrides.kelvin).toBeDefined();
	expect(reduce(s, tick, 100).state.overrides).toEqual({});
});
test("demo group binding", () => {
	const c = config.parse({
		profiles: { day: {} },
		rooms: { tower: { profile: "day" } },
		lights: {
			lamp: { room: "tower", coordinator: "bridge", capabilities: caps },
		},
		groups: { all: { topic: "demo", lights: ["lamp"] } },
		remotes: {
			wand: {
				tap: { group: "all", power: true },
			},
		},
	});
	expect(bind(c, "wand", "tap")).toEqual({
		topic: "demo",
		lights: ["lamp"],
		power: true,
	});
	const tap = { group: "all", power: "toggle" };
	for (const bad of [
		[],
		{ light: "lamp", power: "on" },
		{ group: "all", step: 5, repeatMs: 100 },
		{ light: "lamp", group: "all", power: true },
		{ group: "missing", power: "toggle" },
		{ light: "missing", power: "toggle" },
		[tap, { light: "missing", step: 1 }],
		[tap, { group: "all", stop: false }],
	]) {
		expect(
			config.safeParse({ ...c, remotes: { wand: { tap: bad } } }).success,
		).toBeFalse();
	}
});
test("manual action gets the next slot and retries after a busy fade", () => {
	const s = new Scenario(start());
	s.run([[251, manual], ...ticks(900, 4)], 5000);
	expect(s.sent[1]?.at).toBe(300);
	expect(s.bulb.value.brightnessPct).toBe(30);
});

import { calibrated } from "../src/core";
import { legacy } from "../src/core/calibration";

test("kelvin correction at 2700 is constant in mireds and limited by bulb", () => {
	const range: [number, number] = [2000, 6500];
	expect(calibrated(2700, legacy(-150), range)).toBeCloseTo(2550);
	expect(1e6 / calibrated(5000, legacy(-150), range) - 200).toBeCloseTo(
		1e6 / 2550 - 1e6 / 2700,
	);
	expect(calibrated(2100, legacy(-500), range)).toBeCloseTo(2000);
	expect(calibrated(6500, legacy(150), range)).toBeCloseTo(6500);
});

for (const type of ["remote", "external"] as const) {
	test(`${type} holds record their source and expiry without mutating the input`, () => {
		const before = start();
		const { state } = reduce(
			before,
			{ type, set: { kelvin: 3200 }, ttl: 500 },
			100,
		);
		expect(state.overrides.kelvin).toEqual({
			value: 3200,
			since: 100,
			until: 600,
			source: type,
		});
		expect(before.overrides).toEqual({});
		expect(reduce(state, tick, 600).state.overrides.kelvin).toBeUndefined();
	});
}
