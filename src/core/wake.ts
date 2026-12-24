import { z } from "zod";
import type { Values } from "../curve";
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
export const days = z
	.array(z.number().int().min(1).max(7))
	.nonempty()
	.refine((d) => new Set(d).size === d.length);
const kelvin = z.number().min(1000).max(10000);
const duration = z.number().int().min(0).max(360);
export const wake = z.strictObject({
	at: time.optional(),
	enabled: z.boolean().default(true),
	days: days.default([1, 2, 3, 4, 5, 6, 7]),
	lights: z
		.record(
			z.string().min(1),
			z.strictObject({
				brightnessPct: z.number().min(1).max(100).default(100),
				kelvin: kelvin.optional(),
			}),
		)
		.refine((l) => Object.keys(l).length > 0),
	rampMinutes: duration.min(1).default(30),
	blendMinutes: duration.default(15),
	lateMinutes: duration.default(15),
	startKelvin: kelvin.default(2000),
});
export type Wake = z.infer<typeof wake>;
export const edit = z
	.strictObject({
		enabled: z.boolean(),
		at: time,
		days,
		selected: z
			.array(z.string())
			.nonempty()
			.refine((l) => new Set(l).size === l.length),
	})
	.partial();
export const run = z.object({
	at: z.number(),
	status: z.enum(["waking", "missed", "skipped", "stopped", "done"]),
	lit: z.string().optional(),
	started: z.array(z.string()),
});
export type Run = z.infer<typeof run>;
export const settings = z.object({ changes: edit, run: run.optional() });
export type Settings = z.infer<typeof settings>;
export const minute = 60000;
export function ramp(
	w: Wake,
	id: string,
	elapsed: number,
	endK: number,
	curve: Values,
) {
	const end = w.lights[id];
	const blending = elapsed > 0;
	const u = blending
		? Math.min(1, elapsed / w.blendMinutes)
		: Math.max(0, 1 + elapsed / w.rampMinutes);
	const b = end?.brightnessPct ?? 100,
		k = end?.kelvin ?? endK;
	const from = blending ? k : w.startKelvin,
		to = blending ? curve.kelvin : k;
	return {
		brightnessPct: blending
			? b + (curve.brightnessPct - b) * u
			: 1 + (b - 1) * u * u,
		kelvin: 1 / ((1 - u) / from + u / to),
	};
}
