// Today's history per light, for the day strips: 24 hourly buckets of what
// the light reported, the periods it was held, paused, asleep or offline,
// and the moments worth a tick. Small enough to persist with the state file,
// so a restart doesn't blank the day. Time comes in with each call.
import { z } from "zod";
import { summary } from "../core/calibration";
import type { Decision } from "./session";

export const periodKinds = ["held", "paused", "sleep", "offline"] as const;
export type PeriodKind = (typeof periodKinds)[number];
export const tickKinds = ["ev", "hold", "bad", "cal"] as const;
export type Flags = Record<PeriodKind, boolean>;

const n = z.number();
// Per hour: minutes on, then sums over the minutes on of reported
// brightness, minutes with a reported colour, reported mireds, target
// brightness, target mireds, and minutes held.
const bucket = z.tuple([n, n, n, n, n, n, n]);
const period = z.object({
	kind: z.enum(periodKinds),
	from: n,
	to: n.nullable(),
});
const event = z.object({ at: n, kind: z.enum(tickKinds), text: z.string() });
const lightDay = z.object({
	hours: z.array(bucket).length(24),
	periods: z.array(period),
	events: z.array(event),
	commands: n,
	problems: n,
	last: z
		.object({
			at: n,
			on: z.boolean(),
			b: n.nullable(),
			k: n.nullable(),
			tb: n,
			tk: n,
			held: z.boolean(),
		})
		.nullable(),
});
export const savedHistory = z.object({
	day: n,
	lights: z.record(z.string(), lightDay),
});
export type SavedHistory = z.infer<typeof savedHistory>;
type LightDay = z.infer<typeof lightDay>;
export type Period = z.infer<typeof period>;
export type HistoryEvent = z.infer<typeof event>;

// What the API serves per light: only hours with time on, averaged.
export const hourSchema = z.object({
	h: n,
	on: n,
	b: n.nullable(),
	k: n.nullable(),
	tb: n.nullable(),
	tk: n.nullable(),
	held: z.boolean(),
	bad: z.boolean(),
});
export const lightHistory = z.object({
	day: n,
	hours: z.array(hourSchema),
	periods: z.array(period),
	events: z.array(event),
	commands: n,
	problems: n,
});
export type LightHistory = z.infer<typeof lightHistory>;

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const PERIODS = 32;
const EVENTS = 48;
// An hour counts as on after 15 minutes. It diverged if the light sat more
// than 10 points or 25 mireds from its target while not held.
const ON_MINUTES = 15;
const BAD_PCT = 10;
const BAD_MIRED = 25;

const empty = (): LightDay => ({
	hours: Array.from({ length: 24 }, () => [0, 0, 0, 0, 0, 0, 0]),
	periods: [],
	events: [],
	commands: 0,
	problems: 0,
	last: null,
});
const round = (x: number, digits = 2) => {
	const f = 10 ** digits;
	return Math.round(x * f) / f;
};

export class History {
	day: number;
	lights = new Map<string, LightDay>();
	constructor(day: number) {
		this.day = day;
	}
	// The local midnight for an epoch time and its local minute.
	static midnight(at: number, minute: number) {
		return Math.floor(at / MINUTE) * MINUTE - Math.floor(minute) * MINUTE;
	}
	private get(id: string) {
		let l = this.lights.get(id);
		if (!l) {
			l = empty();
			this.lights.set(id, l);
		}
		return l;
	}
	// A new local day closes the old one: every light starts empty, and
	// periods still open carry over from midnight.
	clock(at: number, minute: number) {
		const day = History.midnight(at, minute);
		if (Math.abs(day - this.day) < 12 * HOUR) return;
		const forward = day > this.day;
		for (const [id, l] of this.lights) {
			if (forward && l.last) this.integrate(l, l.last.at, day);
			const next = empty();
			next.periods = l.periods
				.filter((p) => p.to === null)
				.map((p) => ({ ...p, from: day }));
			next.last = l.last && { ...l.last, at: day };
			this.lights.set(id, next);
		}
		this.day = day;
	}
	// Add the last known state over [from, to), split at hour boundaries.
	private integrate(l: LightDay, from: number, to: number) {
		const s = l.last;
		if (!s?.on) return;
		let t = Math.max(from, this.day);
		const end = Math.min(to, this.day + 24 * HOUR);
		while (t < end) {
			const h = Math.floor((t - this.day) / HOUR);
			const stop = Math.min(end, this.day + (h + 1) * HOUR);
			const dt = (stop - t) / MINUTE;
			const b = l.hours[h];
			if (!b) break;
			b[0] += dt;
			b[1] += dt * (s.b ?? s.tb);
			if (s.k !== null) {
				b[2] += dt;
				b[3] += (dt * 1e6) / s.k;
			}
			b[4] += dt * s.tb;
			b[5] += (dt * 1e6) / s.tk;
			if (s.held) b[6] += dt;
			t = stop;
		}
	}
	private period(l: LightDay, kind: PeriodKind, on: boolean, at: number) {
		const open = l.periods.find((p) => p.kind === kind && p.to === null);
		if (on && !open) {
			l.periods.push({ kind, from: at, to: null });
			if (l.periods.length > PERIODS) {
				const i = l.periods.findIndex((p) => p.to !== null);
				l.periods.splice(i < 0 ? 0 : i, 1);
			}
		} else if (!on && open) open.to = at;
	}
	private event(
		l: LightDay,
		at: number,
		kind: HistoryEvent["kind"],
		text: string,
	) {
		if (kind === "bad") l.problems++;
		l.events.push({ at, kind, text });
		if (l.events.length > EVENTS) l.events.shift();
	}
	// One decision from the controller, with the light's flags after it.
	// Brightness-only lights have no colour worth comparing.
	note(d: Decision, flags: Flags, colour = true) {
		const l = this.get(d.id);
		const before = l.last;
		this.integrate(l, before?.at ?? d.at, d.at);
		const r = d.reported;
		const on = !flags.offline && !!r?.on;
		l.last = {
			at: d.at,
			on,
			b: r?.brightnessPct ?? null,
			k: colour ? (r?.kelvin ?? null) : null,
			tb: d.target.brightnessPct,
			tk: d.target.kelvin,
			held: flags.held,
		};
		for (const kind of periodKinds) this.period(l, kind, flags[kind], d.at);
		if (d.event === "sent") l.commands++;
		for (const [kind, text] of [
			...changes(d, flags, before, on),
			...troubles(d),
		])
			this.event(l, d.at, kind, text);
	}
	// What the API serves for one light, up to the given time.
	view(id: string, at: number): LightHistory {
		const l = this.lights.get(id) ?? empty();
		const hours: LightHistory["hours"] = [];
		// Count the time since the last decision as well.
		const copy: LightDay = structuredClone(l);
		if (copy.last) this.integrate(copy, copy.last.at, at);
		copy.hours.forEach(([on, b, kOn, m, tb, tm, held], h) => {
			if (on < 0.5) return;
			const lit = on >= ON_MINUTES;
			const rb = lit ? b / on : null;
			const rk = lit && kOn >= ON_MINUTES ? 1e6 / (m / kOn) : null;
			const target = { b: tb / on, k: 1e6 / (tm / on) };
			const isHeld = held >= on / 2;
			hours.push({
				h,
				on: round(on, 0),
				b: rb === null ? null : round(rb, 0),
				k: rk === null ? null : round(rk, -1),
				tb: round(target.b, 0),
				tk: round(target.k, -1),
				held: isHeld,
				bad:
					!isHeld &&
					((rb !== null && Math.abs(rb - target.b) > BAD_PCT) ||
						(rk !== null && Math.abs(1e6 / rk - 1e6 / target.k) > BAD_MIRED)),
			});
		});
		return {
			day: this.day,
			hours,
			// Copies, so a later change shows up against this view.
			periods: l.periods.map((p) => ({ ...p })),
			events: [...l.events],
			commands: l.commands,
			problems: l.problems,
		};
	}
	save(): SavedHistory {
		return {
			day: this.day,
			lights: Object.fromEntries(
				[...this.lights].map(([id, l]) => [
					id,
					{
						...l,
						hours: l.hours.map((b) => b.map((x) => round(x)) as typeof b),
					},
				]),
			),
		};
	}
	// Restore a saved day, if it's today. Lights no longer configured go.
	load(saved: SavedHistory | undefined, ids: Iterable<string>) {
		if (!saved || Math.abs(saved.day - this.day) >= 12 * HOUR) return;
		const keep = new Set(ids);
		for (const [id, saved_] of Object.entries(saved.lights)) {
			if (!keep.has(id)) continue;
			const l = structuredClone(saved_);
			// The service was down since the last decision: close what was open
			// then, and count nothing for the gap.
			const end = l.last?.at ?? null;
			for (const p of l.periods) if (p.to === null) p.to = end ?? p.from;
			l.last = null;
			this.lights.set(id, l);
		}
	}
}
type Tick = [HistoryEvent["kind"], string];
type Last = LightDay["last"];
// Switches, power, calibration and holds, as ticks.
function changes(d: Decision, flags: Flags, before: Last, on: boolean): Tick[] {
	const out: Tick[] = [];
	if (d.event === "remote")
		out.push([
			"ev",
			d.reasons.find(
				(r) =>
					r === "schedule" ||
					r.startsWith("followed ") ||
					r.startsWith("off while "),
			) ?? "Remote or switch",
		]);
	if (d.event === "external") out.push(["ev", "Set outside Gnomon"]);
	if (d.event === "calibrate")
		out.push(["cal", `Calibrated to ${summary(d.calibration ?? {}, signed)}`]);
	if (d.event === "availability" && flags.offline)
		out.push(["bad", "Went offline"]);
	else if (d.event === "availability" && before && !before.on && on)
		out.push(["ev", "Back online"]);
	if (d.event === "report" && before && before.on !== on && !flags.offline)
		out.push(["ev", on ? "Came on" : "Went off"]);
	const inferred = d.reasons.filter((x) => x.endsWith(" inferred"));
	const axes = inferred.map((x) =>
		x.startsWith("kelvin") ? "colour" : "brightness",
	);
	if (axes.length)
		out.push(["hold", `Held on ${axes.join(" + ")}, changed at the light`]);
	else if (flags.held && before && !before.held) out.push(["hold", "Held"]);
	else if (!flags.held && before?.held) out.push(["hold", "Hold released"]);
	return out;
}
function troubles(d: Decision): Tick[] {
	const out: Tick[] = [];
	if (d.reasons.includes("stale or unavailable"))
		out.push(["bad", "Late or dropped report"]);
	if (d.reasons.includes("retry lost OFF"))
		out.push(["bad", "Turn-off was lost; sent again"]);
	return out;
}
const signed = (k: number) =>
	k === 0 ? "0 K" : `${k < 0 ? "−" : "+"}${Math.abs(Math.round(k))} K`;
