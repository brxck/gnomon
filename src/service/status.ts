import { z } from "zod";
import { axes, type State } from "../core";
import {
	anchorsFor,
	point as calibrationPoint,
	levelAt,
	shiftAt,
	tintAt,
	warmthAt,
} from "../core/calibration";
import { capabilities, configCalibration, ctVia } from "../core/config";
import { run, wake } from "../core/wake";
import { whiteRange } from "../core/xy";
import { position, profile, type Sun, target, times, values } from "../curve";
import type { Controller } from "./controller";
import { lightHistory } from "./history";
import { schedule } from "./schedule";
import type { Decision } from "./session";

export const mode = z.enum(["following", "sleep", "paused"]);
const n = z.number(),
	str = z.string(),
	bool = z.boolean();
const sun = z.object({
	sunrise: n,
	sunset: n,
	geometry: z
		.object({
			noon: n,
			base: n,
			amplitude: n,
			latitude: n.optional(),
			declination: n.optional(),
		})
		.optional(),
});
const calibrationSchema = z.record(str, calibrationPoint);
const point = values.partial().extend({ on: bool, mode: str.optional() });
const light = z.object({
	id: str,
	room: str,
	model: str.nullable(),
	reported: point.nullable(),
	lastReport: n.nullable(),
	offlineAt: n.nullable(),
	available: bool,
	target: values,
	desired: values,
	caps: capabilities,
	// The calibration in use, and config's, by anchor kelvin.
	calibration: calibrationSchema,
	calibrationConfig: calibrationSchema,
	// The house's anchors, limited to this light's range.
	anchorsK: z.array(n),
	// The correction at the current curve target.
	correctionNow: z.object({ warmthK: n, tint: n, levelPct: n }),
	// A colour shown for Match colours, until a time.
	preview: z.object({ kelvin: n, until: n }).nullable(),
	// Its bridge model is in verifiedModels.
	verified: bool,
	// Config's white mode; caps.ctVia is the one in use.
	ctViaConfig: ctVia,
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
			// The remote or switch's config id, when known.
			by: str.nullable(),
			until: n.nullable(),
			release: str,
		}),
	),
});
// since: when the mode last changed, or null if it hasn't since start-up.
const room = z.object({
	wake: wake
		.extend({
			selected: z.array(str),
			run: run.optional(),
			next: n.optional(),
			label: str,
		})
		.optional(),
	id: str,
	profile: str,
	mode,
	since: n.nullable(),
});
const house = z.object({
	mode,
	since: n.nullable(),
	minute: n,
	sun,
	// Where the sun is now, in degrees: azimuth clockwise from north.
	solar: z.object({ elevation: n, azimuth: n }),
	// Calibration anchors and the Match colours preview, from config.
	calibration: z.object({
		anchorsK: z.array(n),
		previewPct: n,
		previewMinutes: n,
	}),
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
	calibration: calibrationSchema.optional(),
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
// The day's curve and sun, sampled for the scrubber, the strips' future
// hours and the horizon band. It changes once a day, or with the config.
const samples = z.object({ brightnessPct: z.array(n), kelvin: z.array(n) });
export const CURVE_STEP = 5;
export const SUN_STEP = 10;
const dayRecord = z.object({
	sunrise: n,
	sunset: n,
	sun: z.object({ elevation: z.array(n), azimuth: z.array(n) }),
	curves: z.record(str, samples),
});
// Settings saved from the UI, in brief: why they were set aside at
// start-up if they were, how many changes there are, and each room whose
// profile was picked here, with config.json's profile for it.
const settingsRecord = z.object({
	fallback: z.array(z.object({ path: str, message: str })).nullable(),
	changes: n,
	rooms: z.record(str, str.nullable()),
});
export type SettingsStatus = z.infer<typeof settingsRecord>;
export const noSettings: SettingsStatus = {
	fallback: null,
	changes: 0,
	rooms: {},
};
export const statusSchema = z.object({
	now: n,
	broker: z.object({ connected: bool, ready: bool }),
	house,
	settings: settingsRecord,
	profiles: z.record(str, profile),
	rooms: z.record(str, room),
	lights: z.record(str, light),
	log: z.array(log),
	day: dayRecord,
	history: z.record(str, lightHistory),
});
export type Status = z.infer<typeof statusSchema>;
export type Events = {
	snapshot: Status;
	light: Status["lights"][string];
	room: Status["rooms"][string];
	house: Status["house"];
	broker: Status["broker"];
	log: Status["log"][number];
	day: Status["day"];
	history: Status["history"][string] & { id: string };
	profiles: Status["profiles"];
	settings: Status["settings"];
	// A button pressed on a remote, for pairing.
	action: { device: string; action: string; at: number };
};
const one = (x: number) => Math.round(x * 10) / 10;
// Curve samples every 5 minutes, 00:00 to 24:00, and the sun every 10.
export function daySamples(
	profiles: Status["profiles"],
	today: Sun,
): Status["day"] {
	const at = (step: number) =>
		Array.from({ length: 1440 / step + 1 }, (_, i) => i * step);
	const path = at(SUN_STEP).map((m) => position(m, today));
	return {
		sunrise: today.sunrise,
		sunset: today.sunset,
		sun: {
			elevation: path.map((p) => one(p.elevation)),
			azimuth: path.map((p) => one(p.azimuth)),
		},
		curves: Object.fromEntries(
			Object.entries(profiles).map(([id, p]) => {
				const v = at(CURVE_STEP).map((m) => target(p, m, today));
				return [
					id,
					{
						brightnessPct: v.map((x) => one(x.brightnessPct)),
						kelvin: v.map((x) => Math.round(x.kelvin)),
					},
				];
			}),
		),
	};
}
// Memoised on the sun and config, which is what it depends on.
const days = new WeakMap<object, { sun: string; day: Status["day"] }>();
function dayOf(c: Controller): Status["day"] {
	const key = JSON.stringify(c.sun);
	const hit = days.get(c.config);
	if (hit?.sun === key) return hit.day;
	const day = daySamples(c.config.profiles, c.sun);
	days.set(c.config, { sun: key, day });
	return day;
}

// Log entries worth a sentence on the status page: commands, user changes,
// calibration, availability and sleep, but not routine reports or ticks.
const notable = new Set(["sent", "remote", "external", "calibrate", "sleep"]);
export function entry(d: Decision): Events["log"] | undefined {
	if (
		!notable.has(d.event) &&
		d.event !== "availability" &&
		!(
			d.event === "config" && d.reasons.some((r) => r.startsWith("profile "))
		) &&
		!(d.event === "report" && d.reasons.some((r) => r.endsWith(" inferred")))
	)
		return;
	const { at, id, event, reasons, calibration, sleep, command } = d;
	return {
		at,
		id,
		event,
		reasons,
		calibration,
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
function holdsOf(s: State): Events["light"]["holds"] {
	return axes.flatMap((axis) => {
		const h = s.overrides[axis];
		return h
			? [
					{
						axis,
						value: h.value,
						since: h.since ?? null,
						source: h.source ?? "unknown",
						by: h.by ?? null,
						until: Number.isFinite(h.until) ? h.until : null,
						release: "off or expiry",
					},
				]
			: [];
	});
}
function statusOf(
	s: State,
	roomMode: z.infer<typeof mode>,
	held: boolean,
): Events["light"]["status"] {
	if (!s.available) return "offline";
	if (!s.confirmed || s.stopping) return "waiting";
	if (!s.confirmed.on)
		return s.caps.execute_if_off && s.commanded?.asked.stage ? "staged" : "off";
	if (roomMode === "paused") return roomMode;
	return held ? "held" : roomMode;
}
export function snapshot(
	c: Controller,
	broker: Events["broker"],
	minute: number,
	settings: SettingsStatus = noSettings,
): Status {
	const current = (id?: string) => c.modeOf(id);
	const since = (id = "") => c.modes.get(id)?.since ?? null;
	const curves: Status["house"]["curves"] = Object.fromEntries(
		Object.entries(c.config.profiles).map(([id, p]) => {
			return [
				id,
				{
					point: target(p, minute, c.sun),
					moments: {
						...times(p, c.sun),
						eveningDim: p.bedtime - p.dimMinutes,
						bedtime: p.bedtime,
					},
				},
			];
		}),
	);
	function wakeStatus(id: string) {
		const w = c.wake(id);
		if (!w) return;
		const { next, label } = schedule(w, c.now(), c.config.timezone);
		return { ...w, next, label, run: structuredClone(c.wakes.get(id)?.run) };
	}
	const rooms = Object.fromEntries(
		Object.entries(c.config.rooms).map(([id, r]) => [
			id,
			{
				id,
				wake: wakeStatus(id),
				profile: r.profile,
				mode: current(id),
				since: since(id),
			},
		]),
	);
	const lights = Object.fromEntries(
		Array.from(c.states, ([id, s]): [string, Events["light"]] => {
			const config = c.config.lights[id];
			if (!config) throw Error("Unknown light");
			const holds = holdsOf(s);
			const brightness = s.overrides.brightnessPct;
			const raw = target(
				s.profile,
				s.minute,
				s.sun,
				s.sleep,
				brightness ? { brightnessPct: brightness.value } : {},
			);
			// The Curve column: brightness without the hold, and the colour
			// for that brightness before calibration.
			const plain = target(s.profile, s.minute, s.sun, s.sleep);
			const [low, high] = whiteRange(s.caps);
			const reciprocal =
				1 / raw.kelvin + shiftAt(raw.kelvin, s.calibration) / 1e6;
			return [
				id,
				{
					id,
					room: config.room,
					model: c.models.get(id) ?? null,
					holds,
					reported: s.confirmed ?? null,
					lastReport: Number.isFinite(s.lastReport) ? s.lastReport : null,
					offlineAt: s.offlineAt ?? null,
					available: s.available,
					target: { brightnessPct: plain.brightnessPct, kelvin: raw.kelvin },
					desired: s.desired,
					caps: s.caps,
					calibration: s.calibration,
					calibrationConfig: configCalibration(config),
					anchorsK: anchorsFor(c.config.calibration.anchorsK, [low, high]),
					correctionNow: {
						warmthK: Math.round(warmthAt(raw.kelvin, s.calibration)),
						tint: Math.round(tintAt(raw.kelvin, s.calibration)),
						levelPct: Math.round(levelAt(raw.kelvin, s.calibration)),
					},
					ctViaConfig: config.capabilities.ctVia ?? "ct",
					saved: c.calibrations.has(id),
					preview: s.preview
						? { kelvin: s.preview.kelvin, until: s.preview.until }
						: null,
					verified: c.config.verifiedModels.includes(c.models.get(id) ?? ""),
					calibrationLimited:
						!s.overrides.kelvin &&
						(reciprocal < 1 / high || reciprocal > 1 / low),
					status: statusOf(s, current(config.room), holds.length > 0),
				},
			];
		}),
	);
	return {
		now: c.now(),
		broker,
		settings,
		profiles: c.config.profiles,
		house: {
			minute,
			sun: c.sun,
			solar: (({ elevation, azimuth }) => ({
				elevation: one(elevation),
				azimuth: one(azimuth),
			}))(position(minute, c.sun)),
			curves,
			mode: current(),
			since: since(),
			calibration: c.config.calibration,
		},
		rooms,
		lights,
		log: c.log.flatMap((d) => entry(d) ?? []).slice(-50),
		day: dayOf(c),
		history: Object.fromEntries(
			[...c.states.keys()].map((id) => [id, c.history.view(id, c.now())]),
		),
	};
}
