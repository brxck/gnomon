import { z } from "zod";
export const pct = z.number().min(1).max(100);
export const kelvin = z.number().min(1000).max(10000);
export const range = z
	.tuple([kelvin, kelvin])
	.refine(([a, b]) => a <= b, "The warmest must be at or below the coolest");
export const values = z.object({ kelvin, brightnessPct: pct });
export type Values = z.infer<typeof values>;
const window = (min: number, max: number) =>
	z
		.object({
			offset: z.number().default(0),
			earliest: z.number().min(min).max(max).default(min),
			latest: z.number().min(min).max(max).default(max),
		})
		.refine((w) => w.earliest <= w.latest, {
			path: ["earliest"],
			message: "Not before must be at or before Not after",
		})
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
export { clamp, elevation, position, type Sun, target } from "./solar";
