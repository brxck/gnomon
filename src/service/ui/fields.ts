// A profile's settings as editor rows: one entry per control, in groups,
// with the schema's limits. Pure, so tests can use it.
import type { Profile, Sun } from "../../curve";
import { target } from "../../curve/solar";
import type { Curve } from "./day";
import { fmtK, type House, hhmm, type Moments, signed, span } from "./format";

// Today's sun as the status stream has it.
export type DaySun = House["sun"];

type Base = { key: string; label: string; hint?: string };
export type NumberField = Base & {
	kind: "step" | "time";
	step: number;
	min: (p: Profile) => number;
	max: (p: Profile) => number;
	fmt: (v: number) => string;
	swatch?: boolean;
	get: (p: Profile) => number;
	set: (p: Profile, v: number) => Profile;
};
export type BoolField = Base & {
	kind: "bool";
	get: (p: Profile) => boolean;
	set: (p: Profile, v: boolean) => Profile;
};
export type Field = NumberField | BoolField;
export type Group = {
	title: string;
	note: (p: Profile, m: Moments) => string;
	fields: Field[];
};

const clock = (m: number) => (m === 1440 ? "24:00" : hhmm(m));
const minutes = (m: number) => (m % 60 ? span(m) : `${m / 60} h`);
const kelvin = (v: number) => `${fmtK(v)} K`;
type Window = "sunrise" | "sunset";
type Edge = "offset" | "earliest" | "latest";
const windowOf = (p: Profile, w: Window) =>
	w === "sunrise" ? p.sunrise : p.sunset;
function edge(w: Window, e: Edge) {
	return {
		get: (p: Profile) => windowOf(p, w)[e],
		set: (p: Profile, v: number): Profile => {
			const next = { ...windowOf(p, w), [e]: v };
			return w === "sunrise" ? { ...p, sunrise: next } : { ...p, sunset: next };
		},
	};
}
// Limits from the profile schema; a window's edges stop at each other only
// through the schema's check, so the editor can show it.
const windows: [Window, string, number, number][] = [
	["sunrise", "Sunrise", 180, 600],
	["sunset", "Sunset", 840, 1320],
];
export const GROUPS: Group[] = [
	{
		title: "Colour",
		note: (p) => `${fmtK(p.kelvin[0])}–${fmtK(p.kelvin[1])} K`,
		fields: [
			{
				key: "kelvin.0",
				label: "Warmest",
				kind: "step",
				step: 100,
				min: () => 1000,
				max: (p) => p.kelvin[1],
				fmt: kelvin,
				swatch: true,
				get: (p) => p.kelvin[0],
				set: (p, v) => ({ ...p, kelvin: [v, p.kelvin[1]] }),
			},
			{
				key: "kelvin.1",
				label: "Coolest",
				kind: "step",
				step: 100,
				min: (p) => p.kelvin[0],
				max: () => 10000,
				fmt: kelvin,
				swatch: true,
				get: (p) => p.kelvin[1],
				set: (p, v) => ({ ...p, kelvin: [p.kelvin[0], v] }),
			},
			{
				key: "fullDayElevation",
				label: "Full day at",
				hint: "Sun height",
				kind: "step",
				step: 5,
				min: () => 5,
				max: () => 90,
				fmt: (v) => `${v}°`,
				get: (p) => p.fullDayElevation,
				set: (p, v) => ({ ...p, fullDayElevation: v }),
			},
			{
				key: "warmOnDim",
				label: "Warm as it dims",
				kind: "bool",
				get: (p) => p.warmOnDim,
				set: (p, v) => ({ ...p, warmOnDim: v }),
			},
		],
	},
	{
		title: "Evening",
		note: (_, m) => `dims from ${hhmm(m.eveningDim)}`,
		fields: [
			{
				key: "eveningPct",
				label: "Evening level",
				hint: "At bedtime",
				kind: "step",
				step: 5,
				min: () => 1,
				max: () => 100,
				fmt: (v) => `${v}%`,
				get: (p) => p.eveningPct,
				set: (p, v) => ({ ...p, eveningPct: v }),
			},
			{
				key: "dimMinutes",
				label: "Dim over",
				hint: "Ends at bedtime",
				kind: "step",
				step: 15,
				min: () => 15,
				max: () => 360,
				fmt: minutes,
				get: (p) => p.dimMinutes,
				set: (p, v) => ({ ...p, dimMinutes: v }),
			},
			{
				key: "bedtime",
				label: "Bedtime",
				hint: "18:00–24:00",
				kind: "time",
				step: 15,
				min: () => 1080,
				max: () => 1440,
				fmt: clock,
				get: (p) => p.bedtime,
				set: (p, v) => ({ ...p, bedtime: v }),
			},
		],
	},
	...windows.map(
		([w, title, lo, hi]): Group => ({
			title,
			note: (_, m) => `today ${hhmm(w === "sunrise" ? m.sunrise : m.sunset)}`,
			fields: [
				{
					key: `${w}.offset`,
					label: "Shift",
					kind: "step",
					step: 5,
					min: () => -180,
					max: () => 180,
					fmt: (v) => (v ? signed(v, " min") : "0 min"),
					...edge(w, "offset"),
				},
				{
					key: `${w}.earliest`,
					label: "Not before",
					kind: "time",
					step: 15,
					min: () => lo,
					max: () => hi,
					fmt: clock,
					...edge(w, "earliest"),
				},
				{
					key: `${w}.latest`,
					label: "Not after",
					kind: "time",
					step: 15,
					min: () => lo,
					max: () => hi,
					fmt: clock,
					...edge(w, "latest"),
				},
			],
		}),
	),
	{
		title: "Sleep",
		note: (p) => `${p.sleep.brightnessPct}% · ${fmtK(p.sleep.kelvin)} K`,
		fields: [
			{
				key: "sleep.brightnessPct",
				label: "Brightness",
				kind: "step",
				step: 1,
				min: () => 1,
				max: () => 100,
				fmt: (v) => `${v}%`,
				get: (p) => p.sleep.brightnessPct,
				set: (p, v) => ({ ...p, sleep: { ...p.sleep, brightnessPct: v } }),
			},
			{
				key: "sleep.kelvin",
				label: "Colour",
				kind: "step",
				step: 100,
				min: () => 1000,
				max: () => 10000,
				fmt: kelvin,
				swatch: true,
				get: (p) => p.sleep.kelvin,
				set: (p, v) => ({ ...p, sleep: { ...p.sleep, kelvin: v } }),
			},
		],
	},
];
export const FIELDS = GROUPS.flatMap((g) => g.fields);
export const show = (f: Field, p: Profile) =>
	f.kind === "bool" ? (f.get(p) ? "On" : "Off") : f.fmt(f.get(p));
export const same = (f: Field, a: Profile, b: Profile) => f.get(a) === f.get(b);
// Copy one field's value from another profile.
export const copyField = (f: Field, into: Profile, from: Profile): Profile =>
	f.kind === "bool" ? f.set(into, f.get(from)) : f.set(into, f.get(from));
// The fields where two profiles differ.
export const differing = (a: Profile, b: Profile) =>
	FIELDS.filter((f) => !same(f, a, b));
// One step, clamped to the field's limits.
export function stepped(f: NumberField, p: Profile, direction: 1 | -1) {
	const v = f.get(p) + direction * f.step;
	return f.set(p, Math.max(f.min(p), Math.min(f.max(p), v)));
}
// What the schema would refuse, as a message by field key. The steppers
// keep every other value in range.
export function problems(p: Profile): Record<string, string> {
	const out: Record<string, string> = {};
	for (const [w] of windows) {
		const win = windowOf(p, w);
		if (win.earliest > win.latest)
			out[`${w}.earliest`] =
				`Not before must be at or before Not after, ${clock(win.latest)}.`;
	}
	return out;
}
// A profile's moments today, as the service works them out.
export function momentsOf(p: Profile, sun: DaySun): Moments {
	const time = (w: Window) => {
		const win = windowOf(p, w);
		return Math.max(win.earliest, Math.min(win.latest, sun[w] + win.offset));
	};
	return {
		sunrise: time("sunrise"),
		sunset: time("sunset"),
		eveningDim: p.bedtime - p.dimMinutes,
		bedtime: p.bedtime,
	};
}
// A profile's curve every 5 minutes, like the service's day samples.
export function curveOf(p: Profile, sun: DaySun): Curve {
	const s: Sun = sun.geometry
		? { sunrise: sun.sunrise, sunset: sun.sunset, geometry: sun.geometry }
		: { sunrise: sun.sunrise, sunset: sun.sunset };
	const v = Array.from({ length: 289 }, (_, i) => target(p, i * 5, s));
	return {
		brightnessPct: v.map((x) => Math.round(x.brightnessPct * 10) / 10),
		kelvin: v.map((x) => Math.round(x.kelvin)),
	};
}
