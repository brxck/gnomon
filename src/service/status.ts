import { z } from "zod";
import { axes } from "../core";
import { capabilities } from "../core/config";
import { clamp, profile, target, values } from "../curve";
import type { Controller } from "./controller";
import type { Decision } from "./session";

export const mode = z.enum(["following", "sleep", "paused"]);
const n = z.number(),
	str = z.string(),
	bool = z.boolean();
const sun = z.object({
	sunrise: n,
	sunset: n,
	geometry: z.object({ noon: n, base: n, amplitude: n }).optional(),
});
const point = values.partial().extend({ on: bool, mode: str.optional() });
const light = z.object({
	id: str,
	room: str,
	reported: point.nullable(),
	lastReport: n.nullable(),
	offlineAt: n.nullable(),
	available: bool,
	target: values,
	desired: values,
	caps: capabilities,
	cctOffsetK: n,
	cctOffsetKConfig: n,
	saved: bool,
	calibrationLimited: bool,
	status: z.enum([
		"following",
		"held",
		"staged",
		"off",
		"offline",
		"waiting",
		"sleep",
		"paused",
	]),
	holds: z.array(
		z.object({
			axis: z.enum(axes),
			value: n,
			since: n.nullable(),
			source: str,
			until: n.nullable(),
			release: str,
		}),
	),
});
const room = z.object({ id: str, profile: str, mode });
const house = z.object({
	mode,
	minute: n,
	sun,
	curves: z.record(
		str,
		z.object({
			point: values,
			moments: z
				.object({ sunrise: n, sunset: n })
				.extend({ eveningDim: n, bedtime: n }),
		}),
	),
});
const log = z.object({
	at: n,
	id: str,
	event: str,
	reasons: z.array(str),
	offsetK: n.optional(),
	sleep: bool,
	command: z
		.object({
			power: bool.optional(),
			brightnessPct: n.optional(),
			kelvin: n.optional(),
			stage: bool.optional(),
			user: bool,
		})
		.optional(),
});
export const statusSchema = z.object({
	now: n,
	broker: z.object({ connected: bool, ready: bool }),
	house,
	profiles: z.record(str, profile),
	rooms: z.record(str, room),
	lights: z.record(str, light),
	log: z.array(log),
});
export type Status = z.infer<typeof statusSchema>;
export type Events = {
	snapshot: Status;
	light: Status["lights"][string];
	room: Status["rooms"][string];
	house: Status["house"];
	broker: Status["broker"];
	log: Status["log"][number];
};

// Log entries worth a sentence on the status page: commands, user changes,
// calibration, availability and sleep, but not routine reports or ticks.
const notable = new Set(["sent", "remote", "external", "calibrate", "sleep"]);
export function entry(d: Decision): Events["log"] | undefined {
	if (
		!notable.has(d.event) &&
		d.event !== "availability" &&
		!(d.event === "report" && d.reasons.some((r) => r.endsWith(" inferred")))
	)
		return;
	const { at, id, event, reasons, offsetK, sleep, command } = d;
	return {
		at,
		id,
		event,
		reasons,
		offsetK,
		sleep,
		command: command && {
			power: command.power,
			brightnessPct: command.brightnessPct,
			kelvin: command.kelvin,
			stage: command.stage,
			user: command.user,
		},
	};
}
export function snapshot(
	c: Controller,
	broker: Events["broker"],
	minute: number,
): Status {
	const switches = c.switches;
	function current(id?: string): z.infer<typeof mode> {
		if (switches.get("pause") || (id && !switches.get(`adapt_${id}`)))
			return "paused";
		return switches.get("sleep") || (id && switches.get(`sleep_${id}`))
			? "sleep"
			: "following";
	}
	const curves: Status["house"]["curves"] = Object.fromEntries(
		Object.entries(c.config.profiles).map(([id, p]) => {
			const time = (key: "sunrise" | "sunset") =>
				clamp(c.sun[key] + p[key].offset, p[key].earliest, p[key].latest);
			return [
				id,
				{
					point: target(p, minute, c.sun),
					moments: {
						sunrise: time("sunrise"),
						sunset: time("sunset"),
						eveningDim: p.bedtime - p.dimMinutes,
						bedtime: p.bedtime,
					},
				},
			];
		}),
	);
	const rooms = Object.fromEntries(
		Object.entries(c.config.rooms).map(([id, r]) => [
			id,
			{ id, profile: r.profile, mode: current(id) },
		]),
	);
	const lights = Object.fromEntries(
		Array.from(c.states, ([id, s]): [string, Events["light"]] => {
			const config = c.config.lights[id];
			if (!config) throw Error("Unknown light");
			const holds = axes.flatMap((axis) => {
				const h = s.overrides[axis];
				return h
					? [
							{
								axis,
								value: h.value,
								since: h.since ?? null,
								source: h.source ?? "unknown",
								until: Number.isFinite(h.until) ? h.until : null,
								release: "off or expiry",
							},
						]
					: [];
			});
			const brightness = s.overrides.brightnessPct;
			const raw = target(
				s.profile,
				s.minute,
				s.sun,
				s.sleep,
				brightness ? { brightnessPct: brightness.value } : {},
			);
			const [low, high] = s.caps.kelvin;
			const reciprocal =
				1 / raw.kelvin + (1 / (2700 + s.cctOffsetK) - 1 / 2700);
			const roomMode = current(config.room);
			return [
				id,
				{
					id,
					room: config.room,
					holds,
					reported: s.confirmed ?? null,
					lastReport: Number.isFinite(s.lastReport) ? s.lastReport : null,
					offlineAt: s.offlineAt ?? null,
					available: s.available,
					target: raw,
					desired: s.desired,
					caps: s.caps,
					cctOffsetK: s.cctOffsetK,
					cctOffsetKConfig: config.cctOffsetK ?? 0,
					saved: c.offsets.has(id),
					calibrationLimited:
						!s.overrides.kelvin &&
						(reciprocal < 1 / high || reciprocal > 1 / low),
					status: !s.available
						? "offline"
						: !s.confirmed || s.stopping
							? "waiting"
							: !s.confirmed.on
								? s.caps.execute_if_off && s.commanded?.asked.stage
									? "staged"
									: "off"
								: roomMode === "paused"
									? roomMode
									: holds.length
										? "held"
										: roomMode,
				},
			];
		}),
	);
	return {
		now: c.now(),
		broker,
		profiles: c.config.profiles,
		house: { minute, sun: c.sun, curves, mode: current() },
		rooms,
		lights,
		log: c.log.flatMap((d) => entry(d) ?? []).slice(-50),
	};
}
