import { expect, test } from "bun:test";
import fc from "fast-check";
import { profile, target } from "../src/curve";

const p = profile.parse({}),
	sun = { sunrise: 360, sunset: 1080 };
test("sun clamps, warming, dimming and midnight", () => {
	fc.assert(
		fc.property(fc.integer({ min: 1080, max: 1439 }), (t) => {
			const a = target(p, t, sun),
				b = target(p, t + 1, sun);
			expect(a.kelvin).toBeGreaterThanOrEqual(b.kelvin);
			expect(a.brightnessPct).toBeGreaterThanOrEqual(b.brightnessPct);
			expect(target(p, t, { sunrise: -20, sunset: 1600 })).toEqual(
				target(p, t, { sunrise: 180, sunset: 1320 }),
			);
		}),
	);
	expect(target(p, 1439, sun)).toEqual(target(p, 0, sun));
	expect(target(p, 720, sun, true)).toEqual(p.sleep);
	expect(target(p, 1380, sun).brightnessPct).toBeCloseTo(20);
	expect(target(p, 1290, sun).brightnessPct).toBeCloseTo(60);
	expect(
		target({ ...p, warmOnDim: true }, 720, sun, false, { brightnessPct: 10 })
			.kelvin,
	).toBeCloseTo(2530);
});
test("365 days per latitude including polar day and night", () => {
	for (const lat of [0, 35, -52, 70]) {
		let last = target(p, 0, sun);
		for (let day = 0; day < 365; day++) {
			const dec = 0.409 * Math.sin((2 * Math.PI * (day - 80)) / 365);
			const angle = -Math.tan((lat * Math.PI) / 180) * Math.tan(dec);
			const half =
				(720 * Math.acos(Math.max(-1, Math.min(1, angle)))) / Math.PI;
			for (let t = 0; t < 1440; t++) {
				const v = target(p, t, { sunrise: 720 - half, sunset: 720 + half });
				if (
					!(
						v.kelvin >= 2200 &&
						v.kelvin <= 5500 &&
						v.brightnessPct >= 1 &&
						v.brightnessPct <= 100 &&
						Math.abs(last.kelvin - v.kelvin) < 60 &&
						Math.abs(last.brightnessPct - v.brightnessPct) < 2
					)
				)
					throw Error(JSON.stringify({ lat, day, t, v, last }));
				last = v;
			}
		}
	}
});
