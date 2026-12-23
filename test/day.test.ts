import { expect, test } from "bun:test";
import { position, profile, type Sun, target } from "../src/curve";
import { clock } from "../src/service/clock";
import { History } from "../src/service/history";
import { read } from "../src/service/offline";
import {
	type Header,
	migrate,
	serialize,
	session,
} from "../src/service/session";
import {
	CURVE_STEP,
	daySamples,
	SUN_STEP,
	snapshot,
	statusSchema,
} from "../src/service/status";

const MIN = 60000;
const sample = read(await Bun.file("examples/day.jsonl").text());
const header: Header = sample.header;
const broker = { connected: true, ready: true };
const at = header.at;

// Equinox at the Greenwich meridian: the sun rises due east, crosses due
// south at noon and sets due west.
const north = clock({ latitude: 40, longitude: 0, timezone: "UTC" }, {});
const south = clock({ latitude: -35, longitude: 0, timezone: "UTC" }, {});
const equinox = Date.UTC(2026, 2, 20);

test("the sun's azimuth runs east, south, west in the north", () => {
	const { sun } = north(equinox);
	const g = sun.geometry;
	if (!g) throw Error("missing geometry");
	expect(g.latitude).toBe(40);
	expect(position(sun.sunrise, sun).azimuth).toBeCloseTo(90, -1);
	expect(position(g.noon, sun).azimuth).toBeCloseTo(180, 1);
	expect(position(sun.sunset, sun).azimuth).toBeCloseTo(270, -1);
	expect(position(g.noon, sun).elevation).toBeCloseTo(50, 0);
	// Clockwise through the day.
	let previous = -1;
	for (let m = sun.sunrise; m <= sun.sunset; m += 10) {
		const { azimuth } = position(m, sun);
		expect(azimuth).toBeGreaterThan(previous);
		previous = azimuth;
	}
});

test("the noon sun is due north in the south", () => {
	const { sun } = south(Date.UTC(2026, 11, 21));
	const g = sun.geometry;
	if (!g) throw Error("missing geometry");
	const az = position(g.noon, sun).azimuth;
	expect(Math.min(az, 360 - az)).toBeLessThan(1);
	expect(position(sun.sunrise, sun).azimuth).toBeLessThan(180);
	expect(position(sun.sunrise, sun).azimuth).toBeGreaterThan(90);
});

test("without geometry the sun still rises east and sets west", () => {
	const fixed: Sun = { sunrise: 360, sunset: 1080 };
	expect(position(360, fixed)).toEqual({ elevation: 0, azimuth: 90 });
	expect(position(720, fixed)).toEqual({ elevation: 45, azimuth: 180 });
	expect(position(1080, fixed).azimuth).toBe(270);
	expect(position(0, fixed).elevation).toBeLessThan(0);
});

test("curve samples cover the day every 5 minutes and match target()", () => {
	const p = profile.parse({});
	const { sun } = north(equinox);
	const day = daySamples({ day: p }, sun);
	const curve = day.curves["day"];
	if (!curve) throw Error("missing curve");
	expect(curve.kelvin).toHaveLength(1440 / CURVE_STEP + 1);
	expect(curve.brightnessPct).toHaveLength(289);
	for (const i of [0, 60, 100, 144, 230, 288]) {
		const v = target(p, i * CURVE_STEP, sun);
		expect(curve.kelvin[i]).toBe(Math.round(v.kelvin));
		expect(curve.brightnessPct[i]).toBeCloseTo(v.brightnessPct, 1);
	}
	expect(day.sun.elevation).toHaveLength(1440 / SUN_STEP + 1);
	expect(day.sun.azimuth[72]).toBeCloseTo(position(720, sun).azimuth, 1);
	expect(Math.max(...day.sun.elevation)).toBeCloseTo(50, -1);
});

test("the status snapshot carries the sun, the day and history", () => {
	const { c } = session(header, () => undefined);
	const s = statusSchema.parse(snapshot(c, broker, 720));
	expect(s.house.solar.azimuth).toBeCloseTo(180, 0);
	expect(s.day.curves["day"]?.kelvin).toHaveLength(289);
	expect(s.history["Lamp"]).toMatchObject({ hours: [], events: [] });
});

function lamp(run: ReturnType<typeof session>["run"], t: number, on = true) {
	run(t, {
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: on
			? { state: "ON", brightness: 127, color_temp: 400 }
			: { state: "OFF" },
		retained: false,
	});
}

test("history buckets reported hours, periods and events", () => {
	const { c, run } = session(header, () => undefined);
	// On from 01:00 to 02:30 at 50% and 2,500 K, held from 02:05.
	run(at + 60 * MIN, { type: "tick", minute: 60 });
	lamp(run, at + 60 * MIN);
	run(at + 60 * MIN, { type: "flush" });
	for (let m = 61; m <= 150; m++) {
		run(at + m * MIN, { type: "tick", minute: m });
		if (m === 125)
			run(at + m * MIN, {
				type: "mqtt",
				topic: "zigbee2mqtt/Lamp/set",
				value: { brightness: 127 },
				retained: false,
			});
	}
	lamp(run, at + 150 * MIN, false);
	run(at + 180 * MIN, { type: "mode", mode: "sleep" });
	const h = c.history.view("Lamp", at + 200 * MIN);
	expect(h.day).toBe(at);
	const [one, two, three] = h.hours;
	expect(one).toMatchObject({ h: 1, on: 60, b: 50, k: 2500 });
	expect(two).toMatchObject({ h: 2, on: 30, b: 50, k: 2500, held: true });
	expect(three).toBeUndefined();
	// Brightness sat at 50% against a 20% night target: a divergence.
	expect(one?.bad).toBe(true);
	expect(two?.bad).toBe(false);
	expect(h.periods).toEqual([
		{ kind: "held", from: at + 125 * MIN, to: at + 150 * MIN },
		{ kind: "sleep", from: at + 180 * MIN, to: null },
	]);
	expect(h.events.map((e) => [e.at, e.kind, e.text])).toEqual([
		[at + 60 * MIN, "ev", "Came on"],
		[at + 125 * MIN, "ev", "Set outside Gnomon"],
		[at + 125 * MIN, "hold", "Held"],
		[at + 150 * MIN, "ev", "Went off"],
		[at + 150 * MIN, "hold", "Hold released"],
	]);
	expect(h.commands).toBeGreaterThan(0);
});

test("history survives a restart without counting the downtime", () => {
	const { c, run } = session(header, () => undefined);
	lamp(run, at + 60 * MIN);
	run(at + 90 * MIN, { type: "tick", minute: 90 });
	const saved = migrate(JSON.parse(serialize(c)));
	expect(saved.history?.day).toBe(at);
	// Not part of the state that is saved straight away.
	expect(JSON.parse(serialize(c, false)).history).toBeUndefined();

	// Back an hour later, with the lamp still on.
	const later = at + 150 * MIN;
	const next = session(
		{ ...header, at: later, minute: 150, saved },
		() => undefined,
	);
	expect(next.c.history.view("Lamp", later).hours).toEqual(
		c.history.view("Lamp", at + 90 * MIN).hours,
	);
	lamp(next.run, later);
	next.run(later + 10 * MIN, { type: "tick", minute: 160 });
	const hours = next.c.history.view("Lamp", later + 10 * MIN).hours;
	expect(hours.map((x) => [x.h, x.on])).toEqual([
		[1, 30],
		[2, 10],
	]);

	// A saved day that isn't today is dropped.
	const tomorrow = at + 1440 * MIN;
	const fresh = session(
		{ ...header, at: tomorrow, minute: 0, saved },
		() => undefined,
	);
	expect(fresh.c.history.view("Lamp", tomorrow).hours).toEqual([]);
	// A malformed history doesn't cost the rest of the state.
	expect(migrate({ ...saved, history: { day: "x" } }).switches).toEqual(
		saved.switches,
	);
});

test("a new local day starts empty and carries open periods from midnight", () => {
	const h = new History(at);
	const d = {
		id: "Lamp",
		event: "report",
		reasons: [],
		target: { brightnessPct: 20, kelvin: 2200 },
		reported: { on: true, brightnessPct: 40, kelvin: 2700 },
		sleep: true,
		overrides: [],
	};
	const flags = { held: false, paused: false, sleep: true, offline: false };
	h.note({ ...d, at: at + 1380 * MIN }, flags);
	h.clock(at + 1441 * MIN, 1);
	expect(h.day).toBe(at + 1440 * MIN);
	const view = h.view("Lamp", at + 1500 * MIN);
	expect(view.periods).toEqual([
		{ kind: "sleep", from: at + 1440 * MIN, to: null },
	]);
	expect(view.hours.map((x) => [x.h, x.on])).toEqual([[0, 60]]);
	// A repeated clock in the same day changes nothing.
	h.clock(at + 1500 * MIN, 60);
	expect(h.day).toBe(at + 1440 * MIN);
});

test("brightness-only lights keep no colour, so it can't diverge", () => {
	const h = new History(at);
	const d = {
		id: "Strip",
		event: "report",
		reasons: [],
		target: { brightnessPct: 50, kelvin: 2200 },
		reported: { on: true, brightnessPct: 50, kelvin: 4000 },
		sleep: false,
		overrides: [],
	};
	const flags = { held: false, paused: false, sleep: false, offline: false };
	h.note({ ...d, at }, flags, false);
	h.note({ ...d, at: at + 60 * MIN }, flags, false);
	expect(h.view("Strip", at + 60 * MIN).hours[0]).toMatchObject({
		k: null,
		bad: false,
	});
});
