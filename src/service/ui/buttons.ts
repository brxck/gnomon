// Remote buttons and saved changes in words, and the button sheet's draft.
// Pure, so tests can use it.
import type { Binding } from "../../core/config";
import type { Change } from "../../core/overlay";
import { GROUPS } from "./fields";
import { fmtK, roomName, span } from "./format";

export type Kind = "none" | "sleep" | "step" | "stop" | "power" | "set";
// The sheet's choices, in the schema's five binding shapes plus Nothing.
export const KINDS: [Kind, string, string, string][] = [
	["none", "off", "Nothing", ""],
	["sleep", "sleep", "Sleep on or off", ""],
	["step", "plus", "Brighter or dimmer", ""],
	["stop", "paused", "Stop stepping", "On release"],
	["power", "power", "Group on or off", ""],
	["set", "tune", "Set a light", ""],
];
export function kindOf(b: Binding | null): Kind {
	if (!b) return "none";
	if ("room" in b) return "sleep";
	if ("group" in b) return "power";
	if ("stop" in b) return "stop";
	if ("set" in b) return "set";
	return "step";
}
// What a button does: an icon, a line, and a note.
export function describe(b: Binding | null): [string, string, string] {
	if (!b) return ["off", "Nothing", "seen, not used"];
	if ("room" in b) return ["sleep", `${roomName(b.room)} sleep on/off`, ""];
	if ("group" in b)
		return ["power", `${b.group} ${b.power ? "on" : "off"}`, ""];
	if ("stop" in b) return ["paused", `${b.light}: stop`, ""];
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
		`${b.light} ${b.step < 0 ? "−" : "+"}${Math.abs(b.step)}%`,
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
	power: boolean;
	// Set a light: null leaves that one as it is. One of them is needed.
	brightnessPct: number | null;
	kelvin: number | null;
};
export function draftOf(
	b: Binding | null,
	first: { room: string; light: string; group: string },
): Draft {
	const d: Draft = {
		kind: kindOf(b),
		...first,
		step: 10,
		repeatMs: null,
		power: true,
		brightnessPct: 50,
		kelvin: null,
	};
	if (!b) return d;
	if ("room" in b) return { ...d, room: b.room };
	if ("group" in b) return { ...d, group: b.group, power: b.power };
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
export function bindingOf(d: Draft): Binding | null {
	switch (d.kind) {
		case "none":
			return null;
		case "sleep":
			return { room: d.room, sleep: "toggle" };
		case "power":
			return { group: d.group, power: d.power };
		case "stop":
			return { light: d.light, stop: true };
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
function fieldName(path: string) {
	for (const g of GROUPS)
		for (const f of g.fields)
			if (f.key === path || f.key.startsWith(`${path}.`))
				return g.title === "Sunrise" || g.title === "Sunset"
					? `${g.title} ${f.label.toLowerCase()}`
					: f.label;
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
		case "remote":
			return {
				what: `${c.remote} ${c.button}`,
				how: !c.action ? "removed" : c.was ? "changed" : "new button",
			};
	}
}
