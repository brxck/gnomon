// Remote buttons and saved changes in words, and the button sheet's draft.
// Pure, so tests can use it.
import type { Action, Binding } from "../../core/config";
import type { Change } from "../../core/overlay";
import { type Field, GROUPS, type Group } from "./fields";
import { fmtK, roomName, span } from "./format";

export type Kind =
	| "none"
	| "sleep"
	| "step"
	| "stop"
	| "groupStep"
	| "groupStop"
	| "power"
	| "lightPower"
	| "set";
export const KINDS: [Kind, string, string, string][] = [
	["none", "off", "Nothing", ""],
	["sleep", "sleep", "Sleep on or off", ""],
	["step", "plus", "Brighter or dimmer", ""],
	["stop", "paused", "Stop stepping", "On release"],
	["groupStep", "plus", "Dim or brighten group", ""],
	["groupStop", "paused", "Stop group stepping", "On release"],
	["power", "power", "Group on or off", ""],
	["lightPower", "power", "Light on or off", ""],
	["set", "tune", "Set a light", ""],
];
export function kindOf(b: Action | null): Kind {
	if (!b) return "none";
	if ("room" in b) return "sleep";
	if ("group" in b)
		return "step" in b ? "groupStep" : "stop" in b ? "groupStop" : "power";
	if ("power" in b) return "lightPower";
	if ("stop" in b) return "stop";
	if ("set" in b) return "set";
	return "step";
}
// What a button does: an icon, a line, and a note.
export function describe(b: Binding | null): [string, string, string] {
	if (!b) return ["off", "Nothing", "seen, not used"];
	if (Array.isArray(b))
		return ["remote", b.map((a) => describe(a)[1]).join(" → "), ""];
	return describeAction(b);
}
function describeAction(b: Action): [string, string, string] {
	if ("room" in b) return ["sleep", `${roomName(b.room)} sleep on/off`, ""];
	if ("power" in b) {
		const target = "group" in b ? b.group : b.light;
		return [
			"power",
			b.power === "toggle"
				? `Toggle ${target}`
				: `${target} ${b.power ? "on" : "off"}`,
			"",
		];
	}
	const target = "group" in b ? b.group : b.light;
	if ("stop" in b) return ["paused", `${target}: stop`, ""];
	if ("set" in b) {
		const to = [
			b.set.brightnessPct !== undefined ? `${b.set.brightnessPct}%` : "",
			b.set.kelvin !== undefined ? `${fmtK(b.set.kelvin)} K` : "",
		]
			.filter(Boolean)
			.join(" · ");
		return ["tune", `${b.light} to ${to}`, ""];
	}
	return [
		b.step < 0 ? "minus" : "plus",
		`${target} ${b.step < 0 ? "−" : "+"}${Math.abs(b.step)}%`,
		b.repeatMs ? `every ${b.repeatMs} ms while held` : "",
	];
}

// Every field the sheet can show, so switching kinds keeps what was typed.
export type Draft = {
	kind: Kind;
	room: string;
	light: string;
	group: string;
	step: number;
	repeatMs: number | null;
	power: boolean | "toggle";
	fadeMs?: number;
	// Set a light: null leaves that one as it is. One of them is needed.
	brightnessPct: number | null;
	kelvin: number | null;
};
export function draftOf(
	b: Action | null,
	first: { room: string; light: string; group: string },
): Draft {
	const d: Draft = {
		kind: kindOf(b),
		...(b && "fadeMs" in b && b.fadeMs !== undefined
			? { fadeMs: b.fadeMs }
			: {}),
		...first,
		step: 10,
		repeatMs: null,
		power: true,
		brightnessPct: 50,
		kelvin: null,
	};
	if (!b) return d;
	if ("room" in b) return { ...d, room: b.room };
	if ("group" in b) {
		if ("step" in b)
			return {
				...d,
				group: b.group,
				step: b.step,
				repeatMs: b.repeatMs ?? null,
			};
		return { ...d, group: b.group, power: "power" in b ? b.power : d.power };
	}
	if ("power" in b) return { ...d, light: b.light, power: b.power };
	if ("stop" in b) return { ...d, light: b.light };
	if ("set" in b)
		return {
			...d,
			light: b.light,
			brightnessPct: b.set.brightnessPct ?? null,
			kelvin: b.set.kelvin ?? null,
		};
	return { ...d, light: b.light, step: b.step, repeatMs: b.repeatMs ?? null };
}
export function bindingOf(d: Draft): Action | null {
	const action = effectOf(d);
	if (
		action &&
		d.fadeMs !== undefined &&
		!("stop" in action || "room" in action)
	)
		return { ...action, fadeMs: d.fadeMs };
	return action;
}
function effectOf(d: Draft): Action | null {
	switch (d.kind) {
		case "none":
			return null;
		case "sleep":
			return { room: d.room, sleep: "toggle" };
		case "power":
			return { group: d.group, power: d.power };
		case "lightPower":
			return { light: d.light, power: d.power };
		case "stop":
			return { light: d.light, stop: true };
		case "groupStop":
			return { group: d.group, stop: true };
		case "groupStep":
			return {
				group: d.group,
				step: d.step,
				...(d.repeatMs === null ? {} : { repeatMs: d.repeatMs }),
			};
		case "set":
			return {
				light: d.light,
				set: {
					...(d.brightnessPct === null
						? {}
						: { brightnessPct: d.brightnessPct }),
					...(d.kelvin === null ? {} : { kelvin: d.kelvin }),
				},
			};
		case "step":
			return d.repeatMs === null
				? { light: d.light, step: d.step }
				: { light: d.light, step: d.step, repeatMs: d.repeatMs };
	}
}
export const sameBinding = (a: Binding | null, b: Binding | null) =>
	JSON.stringify(a) === JSON.stringify(b);

// A profile field's dotted path in words, such as "Sunset shift".
function inGroup(g: Group, f: Field) {
	if (g.title === "Sunrise" || g.title === "Sunset")
		return `${g.title} ${f.label.toLowerCase()}`;
	if (g.title === "Day")
		return f.kind === "choice" ? "Day" : `Fixed ${f.label.toLowerCase()}`;
	return f.label;
}
function fieldName(path: string) {
	for (const g of GROUPS)
		for (const f of g.fields)
			if (f.key === path || f.key.startsWith(`${path}.`)) return inGroup(g, f);
	return path;
}
export const hours = (ms: number) => {
	const m = Math.round(ms / 60000);
	return m % 60 ? span(m) : `${m / 60} h`;
};
// A saved change in words: what changed, and how.
export function changeLine(c: Change): { what: string; how: string } {
	switch (c.kind) {
		case "profile":
			return {
				what: `Profile ${c.profile}`,
				how: c.made
					? "new"
					: c.fields.map(fieldName).join(", ").toLowerCase() || "changed",
			};
		case "renamed":
			return { what: `Profile ${c.from}`, how: `renamed to ${c.to}` };
		case "deleted":
			return { what: `Profile ${c.profile}`, how: "deleted" };
		case "room":
			return {
				what: roomName(c.room),
				how: `uses ${c.profile}${c.was ? `, was ${c.was}` : ""}`,
			};
		case "holdTtlMs":
			return {
				what: "Manual changes",
				how: `${hours(c.value)}, was ${hours(c.was)}`,
			};
		case "fade":
			return {
				what: fadeLabels[c.field],
				how: `${c.value / 1000} s, was ${c.was / 1000} s`,
			};
		case "followers":
		case "schedules":
			return {
				what: c.kind === "followers" ? "Followers" : "Schedules",
				how: String(c.count),
			};
		case "remote":
			return {
				what: `${c.remote} ${c.button}`,
				how: !c.action ? "removed" : c.was ? "changed" : "new button",
			};
	}
}
export const fadeLabels = {
	on: "Fade on",
	off: "Fade off",
	change: "Fade on changes",
};
