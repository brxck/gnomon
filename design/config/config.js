// Settings in the UI: shared pieces for the mocks. The pages render the v3
// mocks from ../ui-v3/ and add the editors. Everything is sample data for
// the simulator's fictional house.
//
// Three layers, as the build would hold them:
//   seed     config.json, validated as today. Its values are the defaults.
//   overlay  what was saved from the UI, kept in Gnomon's state file.
//   draft    unsaved edits on the Curve page, in this browser only.
// A value "differs from the default" when the saved value (overlay over
// seed) isn't the seed's value. A profile made in the UI has no seed, so
// its defaults are the schema defaults.

import {
	appbar,
	defaults,
	fmtK,
	hhmm,
	icon,
	kelvinRGB,
	signed,
	span,
	swatch,
} from "../ui-v3/mock.js";
import { mark } from "../ui-v3/v3.js";

export const sun = { sunrise: 372, sunset: 1084 };
export const theme = new URLSearchParams(location.search).get("theme");
export const q = theme ? `?theme=${theme}` : "";
export const qs = (s) => `${s}${theme ? `&theme=${theme}` : ""}`;
export const esc = (s) =>
	String(s).replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
	);
const clone = (o) => JSON.parse(JSON.stringify(o));

// A few glyphs the editors need, drawn like ../ui-v3's: 16 px, currentColor.
const extra = {
	more: '<circle cx="3.5" cy="8" r="1.4" fill="currentColor"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/><circle cx="12.5" cy="8" r="1.4" fill="currentColor"/>',
	copy: '<rect x="5" y="5" width="8.5" height="8.5" rx="2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 10.5V4a1.5 1.5 0 0 1 1.5-1.5H11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
	edit: '<path d="M10.5 2.8l2.7 2.7-7.6 7.6-3.3.6.6-3.3z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
	trash:
		'<path d="M2.8 4.5h10.4M6.2 4.5V3h3.6v1.5M4.2 4.5l.7 9h6.2l.7-9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
	download:
		'<path d="M8 2.5v7.5M4.8 7l3.2 3.2L11.2 7M3 13.2h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
	remote:
		'<rect x="4.5" y="1.5" width="7" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="5.5" r="1.3" fill="currentColor"/><path d="M6.5 9h3M6.5 11.5h3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
	gear: '<circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.8v2M8 12.2v2M1.8 8h2M12.2 8h2M3.6 3.6l1.4 1.4M11 11l1.4 1.4M3.6 12.4L5 11M11 5l1.4-1.4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
	reset:
		'<path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M4.6 1.8v2.9h2.9" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
	hand: '<path d="M5.5 8.5V3.8a1.1 1.1 0 0 1 2.2 0V8M7.7 7.5V3a1.1 1.1 0 0 1 2.2 0v4.5M9.9 7.5V4a1.1 1.1 0 0 1 2.2 0v5.3c0 2.7-1.7 4.7-4.3 4.7-1.6 0-2.6-.7-3.5-2L2.7 9.4a1.1 1.1 0 0 1 1.8-1.2l1 1.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
};
export const ico = (k, label = "") =>
	extra[k]
		? `<svg class="ico" data-k="${k}" viewBox="0 0 16 16" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${extra[k]}</svg>`
		: icon(k, label);

// ---------- The house's config ----------
export const seed = {
	holdTtlMs: 43200000,
	profiles: {
		day: clone(defaults),
		nursery: {
			...clone(defaults),
			kelvin: [2000, 4500],
			bedtime: 1170,
			dimMinutes: 120,
			eveningPct: 10,
			warmOnDim: true,
			sleep: { kelvin: 2000, brightnessPct: 2 },
		},
	},
	rooms: {
		living: { profile: "day" },
		kitchen: { profile: "day" },
		study: { profile: "day" },
		bedroom: { profile: "day" },
		nursery: { profile: "nursery" },
	},
};
export const ROOM = {
	living: "Living room",
	kitchen: "Kitchen",
	study: "Study",
	bedroom: "Bedroom",
	nursery: "Nursery",
};
// Saved from the UI: day's bedtime and sunset shift, and a profile made here.
export const overlay = {
	profiles: {
		day: { bedtime: 1350, sunset: { offset: -30 } },
		reading: { ...clone(defaults), kelvin: [2400, 4000], eveningPct: 35 },
	},
	rooms: {},
};
const merge = (a, b) => {
	if (b === undefined) return clone(a);
	if (a === undefined || Array.isArray(b) || typeof b !== "object")
		return clone(b);
	const o = clone(a);
	for (const k of Object.keys(b)) o[k] = merge(a[k], b[k]);
	return o;
};
export const profilesOf = (ov = overlay) => {
	const out = {};
	for (const k of new Set([
		...Object.keys(seed.profiles),
		...Object.keys(ov.profiles),
	]))
		out[k] = merge(seed.profiles[k], ov.profiles[k]);
	return out;
};
export const roomsUsing = (name, ov = overlay) =>
	Object.entries({ ...seed.rooms, ...ov.rooms })
		.filter(([, r]) => r.profile === name)
		.map(([id]) => ROOM[id]);
// Defaults a profile's values are compared with.
export const baseOf = (name) => seed.profiles[name] ?? defaults;
export const fromConfig = (name) => Object.hasOwn(seed.profiles, name);

// ---------- Profile settings ----------
export const get = (o, path) => path.split(".").reduce((v, k) => v?.[k], o);
export function set(o, path, v) {
	const ks = path.split(".");
	let t = o;
	for (const k of ks.slice(0, -1)) t = t[k];
	t[ks.at(-1)] = v;
}
const H = (m) => (m === 1440 ? "24:00" : hhmm(m));
const mins = (m) => (m % 60 ? span(m) : `${m / 60} h`);
// One entry per control. kind: step (stepper), time, bool.
export const GROUPS = [
	{
		title: "Colour",
		note: (p) => `${fmtK(p.kelvin[0])}–${fmtK(p.kelvin[1])} K`,
		fields: [
			{
				key: "kelvin.0",
				label: "Warmest",
				hint: "Night and the evening dim",
				kind: "step",
				step: 100,
				min: () => 1000,
				max: (p) => p.kelvin[1],
				fmt: (v) => `${fmtK(v)} K`,
				sw: true,
			},
			{
				key: "kelvin.1",
				label: "Coolest",
				hint: "Midday, with the sun high",
				kind: "step",
				step: 100,
				min: (p) => p.kelvin[0],
				max: () => 10000,
				fmt: (v) => `${fmtK(v)} K`,
				sw: true,
			},
			{
				key: "fullDayElevation",
				label: "Full day at",
				hint: "Sun height for the coolest, brightest light",
				kind: "step",
				step: 5,
				min: () => 5,
				max: () => 90,
				fmt: (v) => `${v}°`,
			},
			{
				key: "warmOnDim",
				label: "Warm as it dims",
				hint: "Colour follows brightness down after sunset",
				kind: "bool",
			},
		],
	},
	{
		title: "Evening",
		note: (p, ms) =>
			`dims from ${hhmm(ms.find((m) => m.label === "Evening dim")?.at ?? 0)}`,
		fields: [
			{
				key: "eveningPct",
				label: "Evening level",
				hint: "Brightness at bedtime",
				kind: "step",
				step: 5,
				min: () => 1,
				max: () => 100,
				fmt: (v) => `${v}%`,
			},
			{
				key: "dimMinutes",
				label: "Dim over",
				hint: "Ends at bedtime",
				kind: "step",
				step: 15,
				min: () => 15,
				max: () => 360,
				fmt: mins,
			},
			{
				key: "bedtime",
				label: "Bedtime",
				hint: "18:00 to midnight",
				kind: "time",
				step: 15,
				min: () => 1080,
				max: () => 1440,
				fmt: H,
			},
		],
	},
	...[
		["sunrise", "Sunrise", 180, 600, "Sunrise"],
		["sunset", "Sunset", 840, 1320, "Sunset"],
	].map(([k, title, lo, hi, label]) => ({
		title,
		note: (p, ms) =>
			`today ${hhmm(ms.find((m) => m.label === label)?.at ?? 0)}`,
		fields: [
			{
				key: `${k}.offset`,
				label: "Shift",
				hint: `Earlier or later than the real ${k}`,
				kind: "step",
				step: 5,
				min: () => -180,
				max: () => 180,
				fmt: (v) => (v ? signed(v, " min") : "0 min"),
			},
			{
				key: `${k}.earliest`,
				label: "Not before",
				hint: `${hhmm(lo)} or later`,
				kind: "time",
				step: 15,
				min: () => lo,
				max: () => hi,
				fmt: H,
			},
			{
				key: `${k}.latest`,
				label: "Not after",
				hint: `${hhmm(hi)} or earlier`,
				kind: "time",
				step: 15,
				min: () => lo,
				max: () => hi,
				fmt: H,
			},
		],
	})),
	{
		title: "Sleep",
		note: (p) =>
			`${swatch(p.sleep.kelvin, "", p.sleep.brightnessPct)} ${p.sleep.brightnessPct}% · ${fmtK(p.sleep.kelvin)} K`,
		fields: [
			{
				key: "sleep.brightnessPct",
				label: "Brightness",
				hint: "When a room is set to Sleep",
				kind: "step",
				step: 1,
				min: () => 1,
				max: () => 100,
				fmt: (v) => `${v}%`,
			},
			{
				key: "sleep.kelvin",
				label: "Colour",
				kind: "step",
				step: 100,
				min: () => 1000,
				max: () => 10000,
				fmt: (v) => `${fmtK(v)} K`,
				sw: true,
			},
		],
	},
];
export const FIELDS = GROUPS.flatMap((g) => g.fields);
export const show = (f, v) =>
	f.kind === "bool" ? (v ? "On" : "Off") : f.fmt(v);
// Rules the schema already has, as messages next to the controls.
export function problems(p) {
	const out = {};
	for (const k of ["sunrise", "sunset"])
		if (p[k].earliest > p[k].latest)
			out[`${k}.earliest`] =
				`Not before must be at or before Not after, ${hhmm(p[k].latest)}.`;
	return out;
}

// One setting as a row: label and hint, value, control. `over`: the saved
// value differs from the default. `edited`: not saved yet.
export function field(f, p, o) {
	const v = get(p, f.key);
	const saved = get(o.saved, f.key);
	const base = get(o.base, f.key);
	const edited = o.draft && v !== saved;
	const over = saved !== base;
	const id = `f-${f.key.replace(".", "-")}`;
	const problem = o.problems?.[f.key];
	const reset =
		v !== base
			? `<button class="btn quiet inline reset" data-reset="${f.key}" aria-label="Reset ${esc(f.label)} to ${esc(show(f, base))}">${ico("reset")}Reset</button>`
			: "";
	const sub = over
		? `<small class="def">${o.fromConfig ? "config.json" : "Default"} ${esc(show(f, base))}${reset ? ` · ${reset}` : ""}</small>`
		: edited && reset
			? `<small class="def">${o.fromConfig ? "config.json" : "Default"} ${esc(show(f, base))} · ${reset}</small>`
			: f.hint
				? `<small>${esc(f.hint)}</small>`
				: "";
	const cls = `mrow prow${over ? " over" : ""}${edited ? " edited" : ""}${problem ? " bad" : ""}`;
	const name = `<span class="name"><label for="${id}">${esc(f.label)}</label>${sub}</span>`;
	if (f.kind === "bool")
		return `<div class="${cls} prow-bool">${name}<button class="pswitch" id="${id}" role="switch" aria-checked="${v}" data-key="${f.key}"><span class="v">${v ? "On" : "Off"}</span><span class="box${v ? " on" : ""}" aria-hidden="true">${v ? icon("check") : ""}</span></button></div>`;
	const lo = f.min(p);
	const hi = f.max(p);
	return `<div class="${cls}">${name}<span class="v">${f.sw ? swatch(v, "", 60) : ""}<output for="${id}">${esc(f.fmt(v))}</output></span><span class="mini-step" id="${id}" role="group" aria-label="${esc(f.label)}"><button class="btn sq" data-key="${f.key}" data-d="${-f.step}"${v - f.step < lo ? " disabled" : ""} aria-label="${esc(f.label)}, less">${icon("minus")}</button><button class="btn sq" data-key="${f.key}" data-d="${f.step}"${v + f.step > hi ? " disabled" : ""} aria-label="${esc(f.label)}, more">${icon("plus")}</button></span></div>${problem ? `<p class="note warn prow-note">${icon("late")}<span>${esc(problem)}</span></p>` : ""}`;
}

// ---------- App bar with the display menu ----------
// The built app opens Display from the mark (src/service/ui/mark.tsx).
// Settings joins that menu, under Display.
export function bar(current, o = {}) {
	const open = Boolean(o.menu);
	const b = appbar(current, { ok: true, text: "Live" }, o.clock);
	const themes = [
		["system", "System", "Follow this device"],
		["light", "Light", "Always light"],
		["dark", "Dark", "Always dark"],
		["sunset", "Follows sunset", "Dark from sunset to sunrise"],
	];
	const t = theme ?? "system";
	const menu = `<div class="menu display" role="menu" id="menu-display"${open ? "" : " hidden"}><p class="menu-h">Display · this browser</p>${themes.map(([k, title, desc]) => `<button role="menuitemradio" aria-checked="${k === t}"><span></span><span class="mi"><b>${title}</b><span>${desc}</span></span>${k === t ? icon("check") : "<span></span>"}</button>`).join("")}<hr><p class="menu-h">House</p><a role="menuitem" href="settings.html${q}"${current === "settings" ? ' aria-current="page"' : ""}>${ico("gear")}<span class="mi"><b>Settings</b><span>Manual changes, remotes, export</span></span><span></span></a></div>`;
	const c = o.clock ?? { minute: 1275, sun };
	return b
		.replace(
			/<a class="brand"[^>]*>[\s\S]*?Gnomon<\/a>/,
			`<span class="brand"><span class="display-wrap menu-wrap"><button class="mark-btn" aria-haspopup="menu" aria-expanded="${open}" aria-controls="menu-display" aria-label="Display and settings">${mark(c.minute, c.sun)}</button>${menu}</span><a href="index.html${q}">Gnomon</a></span>`,
		)
		.replace(/href="(status-evening|timeline|curve)\.html/g, (m, p) =>
			p === "curve"
				? 'href="curve.html'
				: p === "status-evening"
					? 'href="status.html'
					: `href="../ui-v3/${p}.html`,
		);
}
// Open and close the display menu in the mocks.
export function wireBar() {
	document.addEventListener("click", (e) => {
		const btn = e.target.closest(".mark-btn");
		const menu = document.getElementById("menu-display");
		if (!menu || e.target.closest("#menu-display")) return;
		const open = Boolean(btn) && menu.hidden;
		menu.hidden = !open;
		document
			.querySelector(".mark-btn")
			.setAttribute("aria-expanded", String(open));
	});
}

// A small name sheet: new, duplicate, rename.
export function nameSheet(o) {
	const opts = o.from
		? `<label class="fld"><span>Start from</span><select>${o.from.map(([k, t]) => `<option${k === o.start ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`
		: "";
	return `<div class="scrim"></div><aside class="sheet small-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg">${ico(o.icon)}</span><div><h2 id="sheet-h">${esc(o.title)}</h2><p class="faint">${o.sub}</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
<label class="fld"><span>Name</span><input type="text" value="${esc(o.value)}" autocapitalize="none" spellcheck="false"${o.error ? ' aria-invalid="true" aria-describedby="name-err"' : ""}></label>
${o.error ? `<p class="note warn" id="name-err">${icon("late")}<span>${o.error}</span></p>` : `<p class="faint foot">Lower case letters, numbers and dashes. It’s the profile’s key in <code>config.json</code>.</p>`}
${opts}${o.after ?? ""}
<div class="sheet-actions"><button class="btn">Cancel</button><button class="btn fill"${o.error ? " disabled" : ""}>${esc(o.ok)}</button></div></aside>`;
}
export { fmtK, hhmm, icon, kelvinRGB, signed, span, swatch };
