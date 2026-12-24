import { expect, test } from "bun:test";
import {
	daySun,
	elevation,
	position,
	profile,
	type Sun,
	target,
	times,
} from "../src/curve";
import { clock } from "../src/service/clock";

const p = profile.parse({});
const read = clock({ latitude: 40, longitude: 0, timezone: "UTC" }, {});
const summer = read(Date.UTC(2026, 5, 21)).sun;
const winter = read(Date.UTC(2026, 11, 21)).sun;
function day(sun: Sun) {
	return Array.from({ length: 1440 }, (_, t) => target(p, t, sun));
}
for (const sun of [summer, winter]) {
	test(
		"bounded monotone ramps around solar noon on day with sunrise at " +
			sun.sunrise,
		() => {
			const g = sun.geometry;
			if (!g) throw Error("missing solar geometry");
			const samples = day(sun);
			const noon = target(p, g.noon, sun);
			expect(elevation(g.noon, g)).toBeCloseTo(
				sun === summer ? 73.45 : 26.55,
				0,
			);
			expect(samples[0]?.kelvin).toBe(p.kelvin[0]);
			expect(noon.kelvin).toBe(Math.max(...samples.map((v) => v.kelvin)));
			let previous = samples[0];
			for (const [t, v] of samples.entries()) {
				if (!previous) throw Error("missing midnight");
				expect(v.kelvin >= p.kelvin[0] && v.kelvin <= p.kelvin[1]).toBe(true);
				expect(v.brightnessPct >= p.eveningPct && v.brightnessPct <= 100).toBe(
					true,
				);
				for (const axis of ["kelvin", "brightnessPct"] as const) {
					expect(
						t <= g.noon ? v[axis] >= previous[axis] : v[axis] <= previous[axis],
					).toBe(true);
				}
				previous = v;
			}
			expect(target(p, sun.sunrise, sun).brightnessPct).toBe(p.eveningPct);
			expect(target(p, sun.sunrise + 90, sun).brightnessPct).toBe(100);
			expect(target(p, p.bedtime - p.dimMinutes / 2, sun).brightnessPct).toBe(
				60,
			);
			expect(target(p, p.bedtime, sun).brightnessPct).toBe(p.eveningPct);
		},
	);
}
test("summer has longer bright and cool periods", () => {
	for (const axis of ["kelvin", "brightnessPct"] as const) {
		const duration = (sun: Sun) =>
			day(sun).filter((v) => v[axis] > (axis === "kelvin" ? 3000 : 90)).length;
		expect(duration(summer)).toBeGreaterThan(duration(winter));
	}
});
test("sleep and independent manual axes", () => {
	expect(target(p, 720, summer, true)).toEqual(p.sleep);
	expect(target(p, 720, summer, true, { kelvin: 3100 })).toEqual({
		...p.sleep,
		kelvin: 3100,
	});
	const warm = { ...p, warmOnDim: true };
	expect(
		target(warm, 720, summer, false, { brightnessPct: 10 }).kelvin,
	).toBeLessThan(target(p, 720, summer).kelvin);
	expect(
		target(warm, 720, summer, false, { kelvin: 4000, brightnessPct: 10 })
			.kelvin,
	).toBe(4000);
});
test("offsets are applied before window limits", () => {
	const shifted = profile.parse({
		sunrise: { offset: 500, latest: 500 },
		sunset: { offset: -500, earliest: 960 },
	});
	expect(target(shifted, 500, summer).brightnessPct).toBe(20);
	expect(target(shifted, 960, summer).kelvin).toBe(
		target(p, summer.sunset, summer).kelvin,
	);
});
test("profiles follow the real sun unless they choose fixed times", () => {
	expect(p.day).toEqual({ mode: "solar", sunrise: 420, sunset: 1140 });
	expect(profile.parse({ day: { mode: "fixed" } }).day).toEqual({
		mode: "fixed",
		sunrise: 420,
		sunset: 1140,
	});
	expect(
		profile.safeParse({ day: { mode: "fixed", sunrise: 600, sunset: 630 } })
			.success,
	).toBe(false);
	expect(profile.safeParse({ day: "fixed" }).success).toBe(false);
});
test("the real-sun curve is unchanged", () => {
	// Hourly on the summer solstice at 40° N, as before fixed days existed.
	const before = [
		[20, 2200],
		[20, 2200],
		[20, 2200],
		[20, 2200],
		[20, 2201],
		[39.6, 2535],
		[100, 3384],
		[100, 4446],
		[100, 5292],
		[100, 5500],
		[100, 5500],
		[100, 5500],
		[100, 5500],
		[100, 5500],
		[100, 5500],
		[100, 5500],
		[100, 5311],
		[100, 4480],
		[100, 3418],
		[100, 2556],
		[100, 2202],
		[79.3, 2200],
		[40.7, 2200],
		[20, 2200],
	];
	expect(
		Array.from({ length: 24 }, (_, h) => {
			const v = target(p, h * 60, summer);
			return [Math.round(v.brightnessPct * 10) / 10, v.kelvin];
		}),
	).toEqual(before);
	expect(daySun(p, summer)).toBe(summer);
	expect(times(p, summer)).toEqual({
		sunrise: summer.sunrise,
		sunset: summer.sunset,
	});
});
test("a fixed day is the same on every date and ignores the windows", () => {
	const fixed = profile.parse({
		day: { mode: "fixed", sunrise: 450, sunset: 1170 },
		sunrise: { offset: 120, earliest: 500, latest: 500 },
		sunset: { offset: -200 },
	});
	const polar = { sunrise: 0, sunset: 1440 };
	const plain = { sunrise: 300, sunset: 1300 };
	const curve = (sun: Sun) =>
		Array.from({ length: 1440 }, (_, t) => target(fixed, t, sun));
	const reference = curve(summer);
	for (const sun of [winter, polar, plain])
		expect(curve(sun)).toEqual(reference);
	for (const sun of [summer, winter, plain])
		expect(times(fixed, sun)).toEqual({ sunrise: 450, sunset: 1170 });
	// Brightness ramps from the fixed sunrise; bedtime is untouched.
	expect(target(fixed, 450, winter).brightnessPct).toBe(fixed.eveningPct);
	expect(target(fixed, 540, winter).brightnessPct).toBe(100);
	expect(target(fixed, fixed.bedtime, winter).brightnessPct).toBe(
		fixed.eveningPct,
	);
});
test("a fixed sun is symmetric about the midpoint and peaks at full day", () => {
	const fixed = profile.parse({
		day: { mode: "fixed", sunrise: 420, sunset: 1080 },
		fullDayElevation: 50,
	});
	const sun = daySun(fixed, winter);
	const g = sun.geometry;
	if (!g) throw Error("missing fixed geometry");
	expect(g.noon).toBe(750);
	expect(elevation(750, g)).toBeCloseTo(50, 6);
	expect(elevation(420, g)).toBeCloseTo(0, 6);
	expect(elevation(1080, g)).toBeCloseTo(0, 6);
	for (const d of [30, 120, 300, 600])
		expect(elevation(750 - d, g)).toBeCloseTo(elevation(750 + d, g), 6);
	expect(position(750, sun)).toEqual({ elevation: 50, azimuth: 180 });
	// The coolest at noon, warming evenly either side of it.
	const k = (t: number) => target(fixed, t, winter).kelvin;
	expect(k(750)).toBe(fixed.kelvin[1]);
	expect(k(600)).toBe(k(900));
	expect(k(300)).toBe(fixed.kelvin[0]);
});
