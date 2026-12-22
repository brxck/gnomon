import { expect, test } from "bun:test";
import { elevation, profile, type Sun, target } from "../src/curve";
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

test("sleep ignores undefined overrides", () => {
	const p = profile.parse({});
	expect(
		target(p, 600, { sunrise: 360, sunset: 1080 }, true, {
			brightnessPct: undefined,
		}),
	).toEqual(p.sleep);
});
