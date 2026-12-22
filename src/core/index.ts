import { clamp, type Profile, type Sun, target, type Values } from "../curve";
import type { Caps } from "./config";
export const axes = ["brightnessPct", "kelvin"] as const;
type Axis = keyof Values;
type Patch = Partial<Values>;
export type Command = Patch & {
	power?: boolean;
	transition: number;
	user: boolean;
	stage?: boolean;
};
type Report = Patch & { on: boolean };
export function calibrated(
	k: number,
	offsetK: number,
	[low, high]: Caps["kelvin"],
) {
	if (!offsetK) return clamp(k, low, high);
	const delta = 1e6 / (2700 + offsetK) - 1e6 / 2700;
	return 1e6 / clamp(1e6 / k + delta, 1e6 / high, 1e6 / low);
}
export type Event =
	| { type: "calibrate"; cctOffsetK: number }
	| { type: "tick"; minute: number; sun: Sun }
	| { type: "report"; value: Report; at: number }
	| { type: "availability"; available: boolean }
	| { type: "sleep"; sleep: boolean }
	| {
			type: "remote" | "ha" | "external";
			context?: string;
			set: Patch;
			power?: boolean;
			ttl?: number;
	  }
	| { type: "sent"; command: Command };
export type State = {
	cctOffsetK: number;
	caps: Caps;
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
	overrides: Partial<Record<Axis, { value: number; until: number }>>;
	stopping: boolean;
	busyUntil?: number;
	retry?: Command;
};
export function initial(
	profile: Profile,
	caps: Caps,
	minute: number,
	sun: Sun,
	cctOffsetK = 0,
): State {
	const desired = target(profile, minute, sun);
	desired.kelvin = calibrated(desired.kelvin, cctOffsetK, caps.kelvin);
	return {
		profile,
		caps,
		minute,
		sun,
		sleep: false,
		available: true,
		desired,
		cctOffsetK,
		lastReport: -Infinity,
		claims: {},
		overrides: {},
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
export function reduce(previous: State, e: Event, now: number) {
	const s: State = {
		...previous,
		claims: { ...previous.claims },
		overrides: { ...previous.overrides },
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
			s.cctOffsetK = e.cctOffsetK;
			break;
		case "availability":
			s.available = e.available;
			break;
		case "tick":
			s.minute = e.minute;
			s.sun = e.sun;
			break;
		case "sleep":
			s.sleep = e.sleep;
			break;
		case "sent": {
			const cmd = e.command;
			if (cmd.user && now < (s.busyUntil ?? 0)) s.retry = cmd;
			if (cmd.transition) s.busyUntil = now + cmd.transition;
			s.commanded = { asked: cmd, when: now };
			for (const a of axes) {
				const asked = cmd[a];
				if (asked !== undefined)
					s.claims[a] = {
						asked,
						until: now + cmd.transition + c.reportLatencyMs + 30000,
					};
			}
			return done("sent");
		}
		case "report": {
			if (e.at < s.lastReport || !s.available)
				return done("stale or unavailable");
			s.lastReport = e.at;
			s.confirmed = e.value;
			if (!e.value.on) {
				if (previous.confirmed?.on) {
					s.retry = undefined;
					s.overrides = {};
					s.claims = {};
				}
				s.stopping = false;
			} else {
				for (const a of axes) {
					const claim = s.claims[a],
						v = e.value[a];
					if (claim && v !== undefined && close(c, a, v, claim.asked))
						s.claims[a] = { ...claim, confirmed: v };
				}
			}
			break;
		}
		case "external":
		case "ha":
		case "remote": {
			s.retry = undefined;
			if (e.power !== undefined) s.stopping = !e.power;
			if (e.type !== "ha" || e.context) {
				for (const a of axes) {
					const value = e.set[a];
					if (value !== undefined)
						s.overrides[a] = { value, until: now + (e.ttl ?? Infinity) };
				}
				if (e.type === "remote")
					user = { ...e.set, power: e.power, user: true, transition: 0 };
			}
			break;
		}
	}
	const manual: Patch = {};
	for (const a of axes) {
		const o = s.overrides[a];
		if (o && now >= o.until) delete s.overrides[a];
		else if (o) manual[a] = o.value;
	}
	s.desired = target(s.profile, s.minute, s.sun, s.sleep, manual);
	s.desired.kelvin = calibrated(
		s.desired.kelvin,
		manual.kelvin === undefined ? s.cctOffsetK : 0,
		c.kelvin,
	);
	if (!s.available) return done("unavailable");
	if (user) return done("remote", user);
	if (s.retry && now >= (s.busyUntil ?? 0)) {
		const retry = s.retry;
		s.retry = undefined;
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
	if (!s.confirmed || s.stopping) return done("waiting for power report");
	const stage = !s.confirmed.on;
	if (stage && !c.execute_if_off) return done("off");
	const cmd: Command = { user: false, transition: stage ? 0 : 500, stage };
	for (const a of axes) {
		if (s.overrides[a]) {
			reasons.push(`${a} manual`);
			continue;
		}
		if (a === "kelvin" ? !c.colourModes.includes("ct") : stage) continue;
		if (e.type === "calibrate" && a === "kelvin") {
			cmd.kelvin = s.desired.kelvin;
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
	if (e.type !== "calibrate" && last && now < last.when + last.asked.transition)
		return done("transition");
	return done(stage ? "pre-stage" : "drift", cmd);
}
