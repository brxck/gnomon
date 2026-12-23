import { z } from "zod";
import { profile, range, values } from "../curve";

export const offsetK = z.number().min(-1700).max(7300);

import { wake } from "./wake";

const id = z.string().min(1);
// How white is sent: as a colour temperature, or as xy on the locus.
export const ctVia = z.enum(["ct", "xy"]);
export type CtVia = z.infer<typeof ctVia>;
// Whether a light can take white as xy, as the checks below require.
export const xyWhite = (c: {
	colourModes: readonly string[];
	kelvin: readonly [number, number];
}) => c.colourModes.includes("xy") && c.kelvin[0] >= 1667;
export const capabilities = z
	.strictObject({
		kelvin: range,
		colourModes: z.array(z.enum(["ct", "xy", "hs", "brightness"])).nonempty(),
		ctVia: ctVia.optional(),
		miredStep: z.number().positive(),
		brightnessStep: z.number().positive(),
		execute_if_off: z.boolean().default(false),
		reportLatencyMs: z.number().nonnegative(),
	})
	.refine((c) => c.ctVia !== "xy" || c.colourModes.includes("xy"), {
		path: ["ctVia"],
		message: "ctVia xy requires xy in colourModes",
	})
	.refine((c) => c.ctVia !== "xy" || c.kelvin[0] >= 1667, {
		path: ["kelvin"],
		message: "ctVia xy requires a minimum of 1667 K",
	});
export type Caps = z.infer<typeof capabilities>;
const map = <T extends z.ZodType>(schema: T) => z.record(id, schema);
export const config = z
	.strictObject({
		holdTtlMs: z.number().positive().default(43200000),
		latitude: z.number().min(-90).max(90).optional(),
		longitude: z.number().min(-180).max(180).optional(),
		timezone: id.optional(),
		stateFile: id.optional(),
		recording: z
			.strictObject({
				path: id,
				maxBytes: z.number().int().positive().default(10485760),
				redact: z.boolean().default(false),
			})
			.optional(),
		verifiedModels: z.array(id).default([]),
		profiles: map(profile),
		rooms: map(z.object({ profile: id, wake: wake.optional() })),
		lights: map(
			z.object({
				room: id,
				coordinator: id,
				cctOffsetK: offsetK.optional(),
				capabilities,
			}),
		),
		groups: map(z.object({ topic: id, lights: z.array(id).nonempty() })),
		remotes: map(
			map(
				z.union([
					z.strictObject({ room: id, sleep: z.literal("toggle") }),
					z.strictObject({
						light: id,
						step: z.number().min(-100).max(100),
						repeatMs: z.number().min(200).optional(),
					}),
					z.strictObject({ light: id, stop: z.literal(true) }),
					z.strictObject({ group: id, power: z.boolean() }),
					z.strictObject({
						light: id,
						set: values.partial().refine((v) => Object.keys(v).length > 0),
					}),
				]),
			),
		),
	})
	.refine(
		(c) =>
			Object.entries(c.rooms).every(([room, r]) =>
				Object.keys(r.wake?.lights ?? {}).every(
					(light) => c.lights[light]?.room === room,
				),
			) &&
			Object.values(c.rooms).every((r) =>
				Object.hasOwn(c.profiles, r.profile),
			) &&
			Object.values(c.lights).every((l) => Object.hasOwn(c.rooms, l.room)) &&
			Object.values(c.groups).every((g) =>
				g.lights.every((l) => Object.hasOwn(c.lights, l)),
			) &&
			Object.values(c.remotes).every((buttons) =>
				Object.values(buttons).every((b) =>
					"room" in b
						? Object.hasOwn(c.rooms, b.room)
						: "group" in b
							? Object.hasOwn(c.groups, b.group)
							: Object.hasOwn(c.lights, b.light),
				),
			),
		"Unknown binding",
	);
export type Config = z.infer<typeof config>;
export function bind(c: Config, remote: string, button: string) {
	const action = c.remotes[remote]?.[button];
	if (action && "group" in action)
		return { ...c.groups[action.group], power: action.power };
	return action;
}
