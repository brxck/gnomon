import { z } from "zod";
import { profile, range, values } from "../curve";
import { wake } from "./wake";

export const offsetK = z.number().min(-1700).max(7300);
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
const power = z.union([z.boolean(), z.literal("toggle")]);
export const fade = z.number().int().nonnegative();
export const fadeKey = z.enum(["on", "off", "change"]);
const fades = z.strictObject({ on: fade, off: fade, change: fade });
const remoteFades = fades.extend({
	on: fade.default(400),
	off: fade.default(400),
	change: fade.default(200),
	byRemote: map(fades.partial()).optional(),
});
const fadeMs = fade.optional();
const step = {
	fadeMs,
	step: z.number().min(-100).max(100),
	repeatMs: z.number().min(200).optional(),
};
const action = z.union([
	z.strictObject({ room: id, sleep: z.literal("toggle") }),
	z.strictObject({ light: id, ...step }),
	z.strictObject({ group: id, ...step }),
	z.strictObject({ group: id, stop: z.literal(true) }),
	z.strictObject({ light: id, stop: z.literal(true) }),
	z.strictObject({ group: id, power, fadeMs }),
	z.strictObject({ light: id, power, fadeMs }),
	z.strictObject({
		fadeMs,
		light: id,
		set: values
			.partial()
			.refine((v) => Object.keys(v).length > 0, "Set a brightness or colour"),
	}),
]);
export type Action = z.infer<typeof action>;
export const binding = z.union([action, z.array(action).nonempty()]);
export type Binding = z.infer<typeof binding>;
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
		remotes: map(map(binding)),
		remoteFades: remoteFades.prefault({}),
	})
	// Each reference must name something that exists. The issue's path is
	// the field that names it, so an editor can show it in place.
	.superRefine((c, ctx) => {
		const check = (ok: boolean, path: (string | number)[]) => {
			if (!ok)
				ctx.addIssue({ code: "custom", message: "Unknown binding", path });
		};
		for (const [k, r] of Object.entries(c.rooms)) {
			check(Object.hasOwn(c.profiles, r.profile), ["rooms", k, "profile"]);
			for (const light of Object.keys(r.wake?.lights ?? {}))
				check(c.lights[light]?.room === k, [
					"rooms",
					k,
					"wake",
					"lights",
					light,
				]);
		}
		for (const [k, l] of Object.entries(c.lights))
			check(Object.hasOwn(c.rooms, l.room), ["lights", k, "room"]);
		for (const [k, g] of Object.entries(c.groups))
			g.lights.forEach((l, i) => {
				check(Object.hasOwn(c.lights, l), ["groups", k, "lights", i]);
			});
		for (const [r, buttons] of Object.entries(c.remotes))
			for (const [b, value] of Object.entries(buttons)) {
				const actions = Array.isArray(value) ? value : [value];
				actions.forEach((a, i) => {
					const [key, ok] =
						"room" in a
							? ["room", Object.hasOwn(c.rooms, a.room)]
							: "group" in a
								? ["group", Object.hasOwn(c.groups, a.group)]
								: ["light", Object.hasOwn(c.lights, a.light)];
					check(ok, [
						"remotes",
						r,
						b,
						...(Array.isArray(value) ? [i] : []),
						key,
					]);
				});
			}
	});
export type Config = z.infer<typeof config>;
export function bind(c: Config, remote: string, button: string) {
	const value = c.remotes[remote]?.[button];
	function resolve(a: Action) {
		if (!("group" in a)) return a;
		const { group, ...effect } = a;
		return { ...c.groups[group], ...effect };
	}
	return Array.isArray(value) ? value.map(resolve) : value && resolve(value);
}
