import { expect, test } from "bun:test";
import { bars, curveAt, marks, previewOf, sunAt } from "../src/service/ui/day";
import { shadow } from "../src/service/ui/mark";

const curve = {
	brightnessPct: Array.from({ length: 289 }, (_, i) => (i < 144 ? 20 : 100)),
	kelvin: Array.from({ length: 289 }, () => 2700),
};
const day = {
	sunrise: 360,
	sunset: 1080,
	sun: {
		elevation: Array.from({ length: 145 }, (_, i) => 45 - Math.abs(i - 72)),
		azimuth: Array.from({ length: 145 }, (_, i) => (i * 2.5 + 0) % 360),
	},
	curves: { day: curve },
};

test("curve and sun interpolate between samples", () => {
	expect(curveAt(curve, 717.5)).toEqual({ brightnessPct: 60, kelvin: 2700 });
	expect(sunAt(day, 725).elevation).toBeCloseTo(44.5, 5);
	expect(sunAt(day, 5).azimuth).toBeCloseTo(1.25, 5);
});

test("strip bars show reported past hours and the curve after now", () => {
	const history = {
		day: 0,
		hours: [
			{
				h: 1,
				on: 60,
				b: 40,
				k: 2500,
				tb: 20,
				tk: 2200,
				held: false,
				bad: true,
			},
		],
		periods: [{ kind: "held" as const, from: 90 * 60000, to: null }],
		events: [{ at: 60 * 60000, kind: "ev" as const, text: "Came on" }],
		commands: 3,
		problems: 0,
	};
	const b = bars(history, 125, { curve, colour: true });
	expect(b[1]).toMatchObject({
		future: false,
		b: 40,
		k: 2500,
		tb: 20,
		bad: true,
	});
	expect(b[0]?.b).toBeNull();
	expect(b[2]?.future).toBe(false);
	expect(b[3]).toMatchObject({ future: true, b: 20, k: 2700 });
	expect(b[23]?.b).toBe(100);
	const sleep = bars(history, 125, {
		curve,
		sleep: { brightnessPct: 5, kelvin: 2200 },
		colour: false,
	});
	expect(sleep[5]).toMatchObject({ b: 5, k: null });
	expect(marks(history, 125)).toEqual({
		bands: [{ from: 90, to: 125, cls: "held" }],
		ticks: [{ at: 60, kind: "ev" }],
	});
});

test("the preview keeps holds, paused rooms and lights that are off", () => {
	const light = {
		status: "held" as const,
		holds: [{ axis: "brightnessPct" as const, value: 40 }],
		caps: { colourModes: ["ct"] },
	};
	const at = { brightnessPct: 90, kelvin: 4000 };
	// biome-ignore lint/suspicious/noExplicitAny: a partial light is enough here
	const l = light as any;
	expect(previewOf(l, "following", at)).toEqual({
		b: 40,
		k: 4000,
		same: false,
	});
	expect(previewOf(l, "paused", at).same).toBe(true);
	expect(previewOf({ ...l, status: "off" }, "following", at).same).toBe(true);
	expect(
		previewOf({ ...l, status: "staged", holds: [] }, "following", at),
	).toEqual({ b: null, k: 4000, same: false });
});

test("the mark's shadow is long near the horizon, short at noon, gone at night", () => {
	const low = shadow(100, 5);
	const high = shadow(180, 60);
	expect(shadow(0, -3)).toBeNull();
	expect(low && high && low.length > high.length * 2).toBe(true);
});
