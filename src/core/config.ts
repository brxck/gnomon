import { z } from "zod";
import { profile, range, values } from "../curve";
import {
	type Calibration,
	calibration,
	calibrationSettings,
	legacy,
} from "./calibration";
import { days, wake } from "./wake";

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
		redderWhites: z.boolean().optional(),
		extendWhite: z.boolean().optional(),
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
export const whiteOptions = z.strictObject({
	redderWhites: z.boolean().optional(),
	extendWhite: z.boolean().optional(),
});
export type WhiteOptions = z.infer<typeof whiteOptions>;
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
const device = id.regex(/^[^/+#\0]+$/, "Use a single MQTT device name");
const edge = id.regex(
	/^(?:(?:[01]\d|2[0-3]):[0-5]\d|sun(?:rise|set)(?:[+-](?:\d{1,3}|1[0-3]\d\d|14[0-3]\d)m)?)$/,
	"Use HH:MM, sunrise or sunset with optional ±minutes (sunset-30m)",
);
export const followers = z.array(
	z.strictObject({
		device,
		group: id,
		onDelayMs: fade.default(0),
		offDelayMs: fade.default(0),
		mode: z.enum(["both", "onOnly", "offOnly"]).default("both"),
	}),
);
export const schedules = z.array(
	z
		.strictObject({
			devices: z.array(device).nonempty(),
			on: edge,
			off: edge,
			days: days.default([1, 2, 3, 4, 5, 6, 7]),
			offWhile: z.strictObject({ group: id }).optional(),
		})
		.refine((s) => s.on !== s.off, "Choose different on and off times"),
);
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
				calibration: calibration.optional(),
				capabilities,
			}),
		),
		groups: map(z.object({ topic: id, lights: z.array(id).nonempty() })),
		remotes: map(map(binding)),
		remoteFades: remoteFades.prefault({}),
		followers: followers.default([]),
		schedules: schedules.default([]),
		calibration: calibrationSettings.prefault({}),
	})
	// Each reference must name something that exists. The issue's path is
	// the field that names it, so an editor can show it in place.
	.superRefine((c, ctx) => {
		const used = new Set(Object.values(c.groups).map((g) => g.topic));
		function claim(name: string, path: (string | number)[]) {
			if (used.has(name))
				ctx.addIssue({
					code: "custom",
					path,
					message: "Device already automated or used as a group topic",
				});
			used.add(name);
		}
		function source(
			group: string,
			targets: string[],
			path: (string | number)[],
		) {
			if (!Object.hasOwn(c.groups, group))
				ctx.addIssue({ code: "custom", path, message: "Unknown group" });
			else if (c.groups[group]?.lights.some((l) => targets.includes(l)))
				ctx.addIssue({
					code: "custom",
					path,
					message: "Device belongs to its own source group",
				});
		}
		c.followers.forEach((f, i) => {
			claim(f.device, ["followers", i, "device"]);
			source(f.group, [f.device], ["followers", i, "group"]);
		});
		c.schedules.forEach((s, i) => {
			s.devices.forEach((d, j) => {
				claim(d, ["schedules", i, "devices", j]);
			});
			if (s.offWhile)
				source(s.offWhile.group, s.devices, [
					"schedules",
					i,
					"offWhile",
					"group",
				]);
		});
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
		for (const [k, l] of Object.entries(c.lights)) {
			check(Object.hasOwn(c.rooms, l.room), ["lights", k, "room"]);
			if (l.cctOffsetK !== undefined && l.calibration)
				ctx.addIssue({
					code: "custom",
					path: ["lights", k, "calibration"],
					message: "Use calibration or cctOffsetK, not both",
				});
		}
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
// A light's calibration from config: its own, or its legacy offset as one
// point.
export const configCalibration = (
	l:
		| { calibration?: Calibration | undefined; cctOffsetK?: number | undefined }
		| undefined,
): Calibration => l?.calibration ?? legacy(l?.cctOffsetK);
export function bind(c: Config, remote: string, button: string) {
	const value = c.remotes[remote]?.[button];
	function resolve(a: Action) {
		if (!("group" in a)) return a;
		const { group, ...effect } = a;
		return { ...c.groups[group], ...effect };
	}
	return Array.isArray(value) ? value.map(resolve) : value && resolve(value);
}
