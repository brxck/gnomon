import { type Profile, type Sun, target, type Values } from "../curve";
import { type Calibration, calibrated } from "./calibration";
import type { Caps, CtVia, WhiteOptions } from "./config";
import { extendsWhite, useXy, whiteRange } from "./xy";
export const axes = ["brightnessPct", "kelvin"] as const;
type Axis = keyof Values;
type Patch = { [K in Axis]?: number | undefined };
export type Command = Patch & {
	power?: boolean | undefined;
	transition: number;
	user: boolean;
	stage?: boolean;
};
export const graceMs = 30000;
type Report = Patch & { mode?: string; offLocus?: boolean; on: boolean };
export { calibrated };
export type Event =
	| { type: "calibrate"; calibration: Calibration }
	// Show a colour for comparing lights, ahead of the curve and holds and
	// with calibration applied, until a time or a stop.
	| { type: "preview"; kelvin: number; brightnessPct: number; until: number }
	| { type: "preview"; stop: true }
	// Send white as colour temperature or as xy from now on.
	| { type: "via"; ctVia: CtVia; options?: WhiteOptions }
	| { type: "tick"; minute: number; sun: Sun }
	// A new curve or hold length from a settings change. Holds already
	// running keep their end time.
	| { type: "config"; profile: Profile; holdTtlMs: number }
	| { type: "report"; value: Report; at: number }
	| { type: "availability"; available: boolean }
	| { type: "sleep"; sleep: boolean }
	| {
			type: "remote" | "external";
			set: Patch;
			power?: boolean | undefined;
			ttl?: number;
			transition?: number;
			hold?: Axis[];
			// The remote or switch's config id, when known.
			by?: string | undefined;
	  }
	| { type: "sent"; command: Command };
export type State = {
	calibration: Calibration;
	// A colour shown for comparison. Holds stay stored underneath.
	preview?: { kelvin: number; brightnessPct: number; until: number };
	caps: Caps;
	sentXy?: boolean;
	profile: Profile;
	minute: number;
	sun: Sun;
	sleep: boolean;
	available: boolean;
	desired: Values;
	commanded?: { asked: Command; when: number };
	confirmed?: Report;
	lastReport: number;
	claims: Partial<
		Record<Axis, { asked: number; confirmed?: number; until: number }>
	>;
	overrides: Partial<
		Record<
			Axis,
			{
				value: number;
				since?: number;
				source?: "report" | "remote" | "external" | "ha" | "restored";
				by?: string | undefined;
				until: number;
			}
		>
	>;
	stopping: boolean;
	stopUntil?: number;
	powerFadeUntil?: number;
	offlineAt?: number;
	holdTtlMs: number;
	busyUntil?: number;
	retry?: Command;
};
export function initial(
	profile: Profile,
	caps: Caps,
	minute: number,
	sun: Sun,
	calibration: Calibration = {},
	holdTtlMs = 43200000,
): State {
	const desired = target(profile, minute, sun);
	desired.kelvin = calibrated(desired.kelvin, calibration, whiteRange(caps));
	return {
		profile,
		caps,
		minute,
		sun,
		sleep: false,
		available: true,
		desired,
		calibration,
		lastReport: -Infinity,
		claims: {},
		overrides: {},
		holdTtlMs,
		stopping: false,
	};
}
export function close(c: Caps, a: Axis, x: number | undefined, y: number) {
	return (
		x !== undefined &&
		(a === "kelvin"
			? Math.abs(1e6 / x - 1e6 / y) <= c.miredStep / 2 + 1e-6
			: Math.abs(x - y) <= c.brightnessStep / 2 + 1e-6)
	);
}
function manualColour(c: Caps, prior: Report | undefined, next: Report) {
	if ((c.ctVia === "xy" || extendsWhite(c)) && next.mode === "xy")
		return next.offLocus && !prior?.offLocus;
	return (
		(next.mode === "xy" || next.mode === "hs") && prior?.mode !== next.mode
	);
}
// A new offset or white mode re-sends the colour target straight away.
const resends = (e: Event) => e.type === "calibrate" || e.type === "via";
const capsAfter = (caps: Caps, e: Event): Caps =>
	e.type === "via" ? { ...caps, ...e.options, ctVia: e.ctVia } : caps;
function wakePower(s: State, start?: boolean): Command | undefined {
	const c = s.caps;
	if (start && !s.stopping && !s.confirmed?.on) {
		return {
			power: true,
			user: false,
			transition: 0,
			...(!s.overrides.brightnessPct
				? { brightnessPct: s.desired.brightnessPct }
				: {}),
			...(!s.overrides.kelvin &&
			(c.ctVia === "xy" || c.colourModes.includes("ct"))
				? { kelvin: s.desired.kelvin }
				: {}),
		};
	}
	return undefined;
}
function overridesAfter(previous: State, e: Event) {
	return e.type === "remote" && e.power ? {} : { ...previous.overrides };
}
function recordSent(s: State, cmd: Command, now: number) {
	if (cmd.kelvin !== undefined) s.sentXy = useXy(s.caps, cmd.kelvin, s.sentXy);
	const until = now + cmd.transition + s.caps.reportLatencyMs + graceMs;
	// Power-only commands can also produce intermediate brightness reports.
	if (cmd.user && cmd.power !== undefined)
		s.powerFadeUntil = cmd.transition ? until : now;
	if (cmd.power === false && s.stopping) s.stopUntil = until;
	if (cmd.power !== false && cmd.user && now < (s.busyUntil ?? 0))
		s.retry = cmd;
	if (cmd.transition) s.busyUntil = now + cmd.transition;
	s.commanded = { asked: cmd, when: now };
	for (const a of axes) {
		const asked = cmd[a];
		if (asked !== undefined) s.claims[a] = { asked, until };
	}
}
export function reduce(
	previous: State,
	e: Event,
	now: number,
	waking?: { values: Values; start: boolean },
) {
	const s: State = {
		...previous,
		claims: { ...previous.claims },
		overrides: overridesAfter(previous, e),
		caps: capsAfter(previous.caps, e),
	};
	const c = s.caps;
	const reasons: string[] = [];
	const commands: Command[] = [];
	function done(reason: string, command?: Command) {
		if (command) commands.push(command);
		reasons.push(reason);
		return { state: s, commands, reasons };
	}
	let user: Command | undefined;
	switch (e.type) {
		case "calibrate":
			s.calibration = e.calibration;
			break;
		case "preview":
			if ("stop" in e) delete s.preview;
			else
				s.preview = {
					kelvin: e.kelvin,
					brightnessPct: e.brightnessPct,
					until: e.until,
				};
			break;
		case "via":
			// Set with the state above, so the checks below use it.
			break;
		case "availability":
			if (!e.available) s.offlineAt ??= now;
			s.available = e.available;
			break;
		case "tick":
			s.minute = e.minute;
			s.sun = e.sun;
			break;
		case "sleep":
			s.sleep = e.sleep;
			break;
		case "config":
			s.profile = e.profile;
			s.holdTtlMs = e.holdTtlMs;
			break;
		case "sent": {
			recordSent(s, e.command, now);
			return done("sent");
		}
		case "report": {
			if ((e.at < s.lastReport && s.lastReport - e.at <= 5000) || !s.available)
				return done("stale or unavailable");
			s.lastReport = e.at;

			const cycle = s.offlineAt !== undefined && now - s.offlineAt > 60000;
			delete s.offlineAt;
			s.confirmed = {
				...(previous.confirmed?.on && e.value.on && !cycle
					? previous.confirmed
					: {}),
				...e.value,
			};
			if (!e.value.on || cycle) {
				delete s.retry;
				s.overrides = {};
				s.claims = {};
				s.stopping = false;
				delete s.powerFadeUntil;
			} else {
				for (const a of axes) {
					const prior = previous.confirmed?.[a],
						next = e.value[a];
					const modeChange =
						a === "kelvin" && manualColour(c, previous.confirmed, e.value);
					const changed =
						prior !== undefined &&
						next !== undefined &&
						!close(
							{
								...c,
								miredStep: c.miredStep * 4,
								brightnessStep: c.brightnessStep * 4,
							},
							a,
							prior,
							next,
						);
					// The claim covers every intermediate value through the end of grace.
					if (
						previous.confirmed?.on &&
						now >= (s.claims[a]?.until ?? 0) &&
						(a !== "brightnessPct" || now >= (s.powerFadeUntil ?? 0)) &&
						(changed || modeChange)
					) {
						s.overrides[a] = {
							value: next ?? prior ?? s.desired[a],
							since: now,
							source: "report",
							until: now + s.holdTtlMs,
						};
						reasons.push(`${a} inferred`);
					}
					const claim = s.claims[a],
						v = e.value[a];
					if (claim && v !== undefined && close(c, a, v, claim.asked))
						s.claims[a] = { ...claim, confirmed: v };
				}
			}
			break;
		}
		case "external":
		case "remote": {
			delete s.retry;
			if (e.power !== undefined) {
				s.stopping = !e.power;
				s.stopUntil = now + (e.transition ?? 0) + c.reportLatencyMs + graceMs;
			}
			if (e.type === "remote")
				user = {
					...e.set,
					power: e.power,
					user: true,
					transition: e.transition ?? 0,
				};
			for (const a of axes) {
				const value =
					e.set[a] ??
					(e.hold?.includes(a)
						? (s.confirmed?.[a] ?? s.desired[a])
						: undefined);
				if (value !== undefined)
					s.overrides[a] = {
						value,
						since: now,
						source: e.type,
						by: e.by,
						until: now + (e.ttl ?? s.holdTtlMs),
					};
			}
			break;
		}
	}
	const ended = endPreview(s, e, now, reasons);
	if (ended) reasons.push("preview ended");
	const manual: Partial<Values> = {};
	for (const a of axes) {
		const o = s.overrides[a];
		if (o && now >= o.until) delete s.overrides[a];
		else if (o) manual[a] = o.value;
	}
	s.desired = calibratedTarget(s, manual, waking?.values);
	if (!s.available) return done("unavailable");
	if (user) return done("remote", user);
	if (s.retry && now >= (s.busyUntil ?? 0)) {
		const retry = s.retry;
		delete s.retry;
		if (
			(retry.power !== undefined && retry.power !== s.confirmed?.on) ||
			axes.some(
				(a) =>
					retry[a] !== undefined &&
					s.overrides[a] &&
					!close(c, a, s.confirmed?.[a], retry[a]),
			)
		)
			return done("retry after transition", retry);
	}

	if (s.stopping && now >= (s.stopUntil ?? 0)) {
		s.stopping = false;
		if (s.confirmed?.on)
			return done("retry lost OFF", {
				power: false,
				user: true,
				transition: 0,
			});
	}
	const power = wakePower(s, waking?.start);
	if (power) return done("wake", power);
	if (!s.confirmed || s.stopping) return done("waiting for power report");
	const stage = !s.confirmed.on;
	if (stage && !c.execute_if_off) return done("off");
	const cmd: Command = { user: false, transition: stage ? 0 : 500, stage };
	// Starting or ending a preview sends both axes, holds included, at once.
	const switched = (e.type === "preview" && !!s.preview && !stage) || ended;
	const resend = resends(e) || switched;
	for (const a of axes) {
		if (s.overrides[a] && !s.preview && !switched) {
			reasons.push(`${a} manual`);
			continue;
		}
		if (
			a === "kelvin" ? c.ctVia !== "xy" && !c.colourModes.includes("ct") : stage
		)
			continue;
		if (switched || (resend && a === "kelvin")) {
			cmd[a] = s.desired[a];
			continue;
		}
		const wanted = s.desired[a],
			claim = s.claims[a],
			actual = s.confirmed[a];
		if (
			close(c, a, actual, wanted) &&
			(!claim || close(c, a, claim.asked, wanted) || now >= claim.until)
		)
			continue;
		if (claim && close(c, a, claim.asked, wanted) && now < claim.until) {
			reasons.push(
				claim.confirmed === undefined
					? "awaiting report"
					: "confirmed claim in grace",
			);
			continue;
		}
		cmd[a] = wanted;
	}
	if (axes.every((a) => cmd[a] === undefined)) return done("hold");
	const last = s.commanded;
	if (!resend && last && now < last.when + last.asked.transition)
		return done("transition");
	return done(
		stage ? "pre-stage" : s.preview ? "preview" : ended ? "restore" : "drift",
		cmd,
	);
}

// A preview ends at its time, when the light goes off, or when someone
// changes the light by hand. True if this event ended one.
function endPreview(s: State, e: Event, now: number, reasons: string[]) {
	if (!s.preview) return false;
	const byHand =
		e.type === "remote" ||
		e.type === "external" ||
		(e.type === "report" &&
			(!e.value.on || reasons.some((r) => r.endsWith(" inferred"))));
	if (now < s.preview.until && !byHand) return false;
	delete s.preview;
	return true;
}
// What the light should get: a preview as asked, else the curve with its
// holds. Either way calibrated, except colour holds, which aren't shifted.
function calibratedTarget(s: State, manual: Partial<Values>, wake?: Values) {
	const range = whiteRange(s.caps);
	if (s.preview)
		return {
			brightnessPct: s.preview.brightnessPct,
			kelvin: calibrated(s.preview.kelvin, s.calibration, range),
		};
	const t = desiredFor(s, manual, wake);
	t.kelvin = calibrated(t.kelvin, colourOffset(s, manual), range);
	return t;
}
function colourOffset(s: State, manual: Partial<Values>): Calibration {
	return manual.kelvin === undefined ? s.calibration : {};
}
function desiredFor(s: State, manual: Partial<Values>, wake?: Values) {
	return wake
		? { ...wake, ...manual }
		: target(s.profile, s.minute, s.sun, s.sleep, manual);
}
