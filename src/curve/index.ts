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
	fullDayElevation: z.number().positive().max(90).default(45),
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
export type Sun = {
	sunrise: number;
	sunset: number;
	geometry?: { noon: number; base: number; amplitude: number };
};
export const clamp = (x: number, min: number, max: number) =>
	Math.max(min, Math.min(max, x));

function ease(x: number) {
	const u = clamp(x, 0, 1);
	return u * u * (3 - 2 * u);
}
function event(time: number, w: Profile["sunrise"]) {
	return clamp(time + w.offset, w.earliest, w.latest);
}

// Sine of elevation = sin(latitude) sin(declination) +
// cos(latitude) cos(declination) cos(hour angle).
export function elevation(minute: number, g: NonNullable<Sun["geometry"]>) {
	const sine =
		g.base + g.amplitude * Math.cos(((minute - g.noon) * Math.PI) / 720);
	return (Math.asin(clamp(sine, -1, 1)) * 180) / Math.PI;
}

export function target(
	p: Profile,
	time: number,
	sun: Sun,
	sleep = false,
	overrides: Partial<Values> = {},
): Values {
	if (sleep) return { ...p.sleep, ...overrides };
	const t = ((time % 1440) + 1440) % 1440;
	const rise = event(sun.sunrise, p.sunrise),
		set = event(sun.sunset, p.sunset);
	const daylight = ease((t - rise) / 90) * ease((p.bedtime - t) / p.dimMinutes);
	const brightnessPct =
		overrides.brightnessPct ?? p.eveningPct + (100 - p.eveningPct) * daylight;
	const [low, high] = p.kelvin;
	const g = sun.geometry;
	// Shift each horizon crossing to its configured time, fading the
	// correction away at noon and midnight. Polar days have no crossings.
	let degrees: number;
	if (g) {
		const distance = ((t - g.noon + 2160) % 1440) - 720;
		const morning = distance < 0;
		const horizon = Math.abs((morning ? sun.sunrise : sun.sunset) - g.noon);
		const adjusted = clamp(morning ? g.noon - rise : set - g.noon, 1, 719);
		const elapsed = Math.abs(distance);
		// Interpolate on either side of the horizon so even large offsets
		// cannot reverse the solar clock.
		const solarMinutes =
			sun.sunset - sun.sunrise >= 1440 || sun.sunset === sun.sunrise
				? elapsed
				: elapsed <= adjusted
					? (elapsed * horizon) / adjusted
					: horizon +
						((elapsed - adjusted) * (720 - horizon)) / (720 - adjusted);
		degrees = elevation(g.noon + solarMinutes, g);
	} else {
		// Fixed schedules and older recordings lack geographic information.
		degrees =
			45 * Math.sin(Math.PI * clamp((t - rise) / (set - rise), -0.5, 1.5));
	}
	const cool = ease((degrees + 6) / ((p.fullDayElevation ?? 45) + 6));
	const warmth = p.warmOnDim ? brightnessPct / 100 : 1;
	return {
		brightnessPct,
		kelvin: overrides.kelvin ?? Math.round(low + (high - low) * cool * warmth),
	};
}
