import { z } from "zod";
export const pct = z.number().min(1).max(100);
export const kelvin = z.number().min(1000).max(10000);
export const range = z.tuple([kelvin, kelvin]).refine(([a, b]) => a <= b);
export const values = z.object({ kelvin, brightnessPct: pct });
export type Values = z.infer<typeof values>;
const window = (min: number, max: number) =>
	z
		.object({
			offset: z.number().default(0),
			earliest: z.number().min(min).max(max).default(min),
			latest: z.number().min(min).max(max).default(max),
		})
		.refine((w) => w.earliest <= w.latest)
		.prefault({});
export const profile = z.strictObject({
	kelvin: range.default([2200, 5500]),
	sunrise: window(180, 600),
	sunset: window(840, 1320),
	bedtime: z.number().min(1080).max(1440).default(1380),
	dimMinutes: z.number().min(1).max(360).default(180),
	eveningPct: pct.default(20),
	sleep: values.default({ kelvin: 2200, brightnessPct: 5 }),
	warmOnDim: z.boolean().default(false),
});
export type Profile = z.infer<typeof profile>;
export type Sun = { sunrise: number; sunset: number };
export const clamp = (x: number, min: number, max: number) =>
	Math.max(min, Math.min(max, x));
// Adaptive Lighting's 5–95% fit, rescaled to meet the constant sections exactly.
function ramp(x: number) {
	return (Math.tanh(Math.atanh(0.9) * (2 * clamp(x, 0, 1) - 1)) / 0.9 + 1) / 2;
}
function event(time: number, w: Profile["sunrise"]) {
	return clamp(time + w.offset, w.earliest, w.latest);
}
// All times are local minutes from midnight.
export function target(
	p: Profile,
	time: number,
	sun: Sun,
	sleep = false,
	overrides: Partial<Values> = {},
): Values {
	const t = ((time % 1440) + 1440) % 1440;
	const rise = event(sun.sunrise, p.sunrise),
		set = event(sun.sunset, p.sunset);
	const position = 1 - ((2 * t - rise - set) / (set - rise)) ** 2;
	const daylight = Math.min(
		ramp((t - rise + 15) / 75),
		ramp((set - t + 15) / 75),
	);
	const morning = ramp((t - rise + 15) / 75);
	const evening = ramp((p.bedtime - t) / p.dimMinutes);
	const brightnessPct =
		overrides.brightnessPct ??
		(sleep
			? p.sleep.brightnessPct
			: p.eveningPct + (100 - p.eveningPct) * Math.min(morning, evening));
	const [low, high] = p.kelvin;
	const warmthLimit = p.warmOnDim ? brightnessPct / 100 : 1;
	const k = sleep
		? p.sleep.kelvin
		: low +
			(high - low) *
				Math.min(warmthLimit, (Math.max(position, 0) + daylight) / 2);
	return { brightnessPct, kelvin: overrides.kelvin ?? clamp(k, low, high) };
}
