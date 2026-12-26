import { expect, test } from "bun:test";
import fc from "fast-check";
import {
	anchorsFor,
	calibrated,
	calibration,
	edit,
	isSteep,
	legacy,
	nearestAnchor,
	shiftAt,
	uncalibrated,
} from "../src/core/calibration";
import { config } from "../src/core/config";

// The single-offset formula Gnomon used before anchors.
function old(k: number, offsetK: number, [low, high]: [number, number]) {
	if (!offsetK) return Math.max(low, Math.min(high, k));
	const delta = 1e6 / (2700 + offsetK) - 1e6 / 2700;
	return 1e6 / Math.max(1e6 / high, Math.min(1e6 / low, 1e6 / k + delta));
}

test("one point behaves exactly like the old offset", () => {
	fc.assert(
		fc.property(
			fc.integer({ min: 1000, max: 10000 }),
			fc.integer({ min: -1000, max: 1000 }),
			(k, offset) => {
				const range: [number, number] = [2000, 6500];
				expect(calibrated(k, legacy(offset), range)).toBeCloseTo(
					old(k, offset, range),
					9,
				);
			},
		),
	);
	expect(legacy(0)).toEqual({});
	expect(legacy(-150)).toEqual({ 2700: { warmthK: -150 } });
});

test("between anchors the shift is linear in mired, and held beyond them", () => {
	const c = { 2200: { warmthK: -50 }, 5000: { warmthK: 150 } };
	const at = (k: number) => shiftAt(k, c);
	const warm = 1e6 / 2150 - 1e6 / 2200,
		cool = 1e6 / 5150 - 1e6 / 5000;
	expect(at(2200)).toBeCloseTo(warm, 9);
	expect(at(5000)).toBeCloseTo(cool, 9);
	expect(at(1800)).toBeCloseTo(warm, 9);
	expect(at(6500)).toBeCloseTo(cool, 9);
	const mid = 1e6 / ((1e6 / 2200 + 1e6 / 5000) / 2);
	expect(at(mid)).toBeCloseTo((warm + cool) / 2, 9);
	// Key order doesn't matter.
	expect(shiftAt(3000, { 5000: c[5000], 2200: c[2200] })).toBeCloseTo(
		at(3000),
		9,
	);
});

test("results stay in range and never reverse", () => {
	const c = {
		2200: { warmthK: -150 },
		3500: { warmthK: 100 },
		5000: { warmthK: -200 },
	};
	expect(isSteep(c)).toBe(false);
	let last = 0;
	for (let k = 1500; k <= 10000; k += 10) {
		const out = calibrated(k, c, [2000, 6500]);
		expect(out).toBeGreaterThanOrEqual(2000 - 1e-9);
		expect(out).toBeLessThanOrEqual(6500 + 1e-9);
		expect(out).toBeGreaterThanOrEqual(last - 1e-9);
		last = out;
		expect(uncalibrated(1e6 / (1e6 / k + shiftAt(k, c)), c)).toBeCloseTo(k, 3);
	}
});

test("the schema rejects anchors too far apart and warmth below 1000 K", () => {
	const steep = { 2200: { warmthK: -600 }, 2700: { warmthK: 600 } };
	expect(isSteep(steep)).toBe(true);
	const parsed = calibration.safeParse(steep);
	expect(parsed.success).toBe(false);
	expect(calibration.safeParse({ 1500: { warmthK: -600 } }).success).toBe(
		false,
	);
	expect(calibration.safeParse({ abc: {} }).success).toBe(false);
	expect(calibration.safeParse({ 2200: { gain: 1 } }).success).toBe(false);
	expect(calibration.safeParse({ 2200: { tint: 21 } }).success).toBe(false);
	expect(calibration.safeParse({ 2200: { levelPct: 45 } }).success).toBe(false);
	expect(calibration.safeParse({ 2200: { levelPct: 101 } }).success).toBe(
		false,
	);
	expect(
		calibration.safeParse({ 2200: { tint: -20, levelPct: 50 } }).success,
	).toBe(true);
	expect(calibration.safeParse(legacy(-1000)).success).toBe(true);
});

test("anchors clamp to the light's range and merge", () => {
	expect(anchorsFor([2200, 3500, 5000], [2700, 6500])).toEqual([
		2700, 3500, 5000,
	]);
	expect(anchorsFor([2200, 3500, 5000], [2200, 2700])).toEqual([2200, 2700]);
	expect(nearestAnchor(2450, [2200, 3500, 5000])).toBe(2200);
	expect(nearestAnchor(3000, [2200, 3500, 5000])).toBe(3500);
});

test("the first edit fills every anchor from the current blend", () => {
	const anchors = [2200, 3500, 5000];
	const before = legacy(-150);
	const next = edit(before, 2200, { warmthK: -200 }, anchors);
	expect(Object.keys(next).sort()).toEqual(["2200", "3500", "5000"]);
	expect(next[2200]).toEqual({ warmthK: -200 });
	// The others keep what the old offset gave there.
	for (const k of [3500, 5000])
		expect(calibrated(k, next, [1000, 10000])).toBeCloseTo(
			calibrated(k, before, [1000, 10000]),
			-1,
		);
	// Once on the anchors, an edit changes only its own.
	const again = edit(next, 3500, { warmthK: 0 }, anchors);
	expect(again[2200]).toEqual(next[2200]);
	expect(again[5000]).toEqual(next[5000]);
	expect(again[3500]).toEqual({ warmthK: 0 });
	// Nothing left to correct is no calibration.
	expect(edit({}, 2200, { warmthK: 0 }, anchors)).toEqual({});
});

const light = {
	room: "a",
	coordinator: "radio",
	capabilities: {
		kelvin: [2200, 6500],
		colourModes: ["ct"],
		miredStep: 1,
		brightnessStep: 1,
		reportLatencyMs: 0,
	},
};
const house = (l: Record<string, unknown>, extra = {}) => ({
	profiles: { day: {} },
	rooms: { a: { profile: "day" } },
	lights: { Lamp: { ...light, ...l } },
	groups: {},
	remotes: {},
	...extra,
});

test("config takes calibration or cctOffsetK, and anchors default", () => {
	const both = config.safeParse(
		house({ cctOffsetK: -100, calibration: { 2200: { warmthK: -50 } } }),
	);
	expect(both.success).toBe(false);
	expect(both.error?.issues[0]?.path).toEqual([
		"lights",
		"Lamp",
		"calibration",
	]);
	const parsed = config.parse(
		house({ calibration: { 2200: { warmthK: -50 } } }),
	);
	expect(parsed.calibration.anchorsK).toEqual([2200, 3500, 5000]);
	expect(
		config.parse(house({}, { calibration: { anchorsK: [2700, 4000] } }))
			.calibration.anchorsK,
	).toEqual([2700, 4000]);
});
