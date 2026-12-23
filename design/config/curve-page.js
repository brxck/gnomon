// The Curve page with the profile editable in place. Every control is live:
// steppers, times and switches change the draft, and the charts, the
// scrubber readout and Moments redraw from it. Save moves the draft into the
// saved layer; Revert drops it.
//
// ?s= rest | edited | invalid | saved | menu | new | duplicate | rename |
//     delete | delete-blocked      ?p= day | nursery | reading

import {
	calibrated,
	chart,
	defaults,
	hover,
	kstrip,
	moments,
	phase,
	target,
} from "../ui-v3/mock.js";
import { kelvinGlow, sunsetTheme, warm } from "../ui-v3/v3.js";
import {
	bar,
	baseOf,
	esc,
	FIELDS,
	field,
	fmtK,
	fromConfig,
	GROUPS,
	get,
	hhmm,
	ico,
	icon,
	kelvinRGB,
	nameSheet,
	overlay,
	problems,
	profilesOf,
	q,
	roomsUsing,
	set,
	signed,
	sun,
	swatch,
	wireBar,
} from "./config.js";

const params = new URLSearchParams(location.search);
const s = params.get("s") ?? "rest";
let name =
	params.get("p") ??
	(s === "delete" ? "reading" : s === "delete-blocked" ? "nursery" : "day");
const clock = 970;
let at = Number(params.get("t") ?? (s === "edited" ? 1260 : clock));
let saved = profilesOf();
let draft = null;
let savedNote = "";
let menuOpen = s === "menu";
const clone = (o) => JSON.parse(JSON.stringify(o));

// Starting states for the screenshots.
if (s === "edited" || s === "invalid") {
	draft = clone(saved[name]);
	draft.eveningPct = 30;
	draft.warmOnDim = true;
	draft.dimMinutes = 120;
	if (s === "invalid") {
		draft = clone(saved[name]);
		draft.sunrise.earliest = 420;
		draft.sunrise.latest = 360;
	}
}
if (s === "saved")
	savedNote = `Saved · ${roomsUsing(name).join(", ")} now follow the new curve`;

const cal = {
	day: [
		["Living room ceiling", -150, [2000, 6500]],
		["Bedside lamp", 100, [2200, 4000]],
		["Kitchen ceiling", -75, [2700, 6500]],
	],
	nursery: [],
	reading: [],
};
const narrow = () => innerWidth < 900;
const changes = () =>
	draft
		? FIELDS.filter((f) => get(draft, f.key) !== get(saved[name], f.key))
		: [];

function sheet() {
	const from = [
		["defaults", "Defaults"],
		...Object.keys(saved).map((k) => [k, k]),
	];
	if (s === "new")
		return nameSheet({
			icon: "plus",
			title: "New profile",
			sub: "A curve you can give to any room",
			value: "guest-room",
			from,
			start: "Defaults",
			ok: "Create",
			after: `<p class="faint foot">It opens on this page to edit. No room uses it until you pick it on a room’s menu on Status.</p>`,
		});
	if (s === "duplicate")
		return nameSheet({
			icon: "copy",
			title: `Duplicate ${name}`,
			sub: "A copy of every setting, saved values included",
			value: "nursery",
			error: "There’s already a profile called <b>nursery</b>.",
			ok: "Duplicate",
		});
	if (s === "rename")
		return nameSheet({
			icon: "edit",
			title: `Rename ${name}`,
			sub: `Used by ${roomsUsing(name).join(", ")}`,
			value: "everyday",
			ok: "Rename",
			after: `<p class="faint foot">Rooms on ${esc(name)} move to the new name with it. ${fromConfig(name) ? `<code>${esc(name)}</code> is in <code>config.json</code>; the rename is saved in Gnomon and shows up in Export config.` : ""}</p>`,
		});
	if (s === "delete") {
		return `<div class="scrim"></div><aside class="sheet small-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg">${ico("trash")}</span><div><h2 id="sheet-h">Delete ${esc(name)}?</h2><p class="faint">No rooms use it</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
<p class="help">${esc(name)} was made here, so deleting it removes it for good. Export config first if you want a copy.</p>
<div class="sheet-actions"><button class="btn">Cancel</button><button class="btn danger">Delete</button></div></aside>`;
	}
	if (s === "delete-blocked") {
		const rs = roomsUsing(name);
		return `<div class="scrim"></div><aside class="sheet small-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg">${ico("trash")}</span><div><h2 id="sheet-h">Can’t delete ${esc(name)} yet</h2><p class="faint">${rs.length} room${rs.length === 1 ? " uses" : "s use"} it</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
<p class="help">Give ${rs.length === 1 ? "this room" : "these rooms"} another profile first, from the room’s menu on Status.</p>
<ul class="match">${rs.map((r) => `<li class="mrow plain"><span class="name">${esc(r)}</span><a class="btn quiet" href="status.html?s=menu${q ? `&${q.slice(1)}` : ""}">Change on Status</a></li>`).join("")}</ul>
<div class="sheet-actions"><button class="btn">Close</button></div></aside>`;
	}
	return "";
}

function profileMenu() {
	const rs = roomsUsing(name);
	const del = rs.length
		? `<button role="menuitem" aria-disabled="true">${ico("trash")}<span class="mi"><b>Delete ${esc(name)}</b><span>Used by ${esc(rs.join(", "))}</span></span><span></span></button>`
		: `<button role="menuitem" class="danger">${ico("trash")}<span class="mi"><b>Delete ${esc(name)}</b><span>No rooms use it</span></span><span></span></button>`;
	return `<div class="menu" role="menu" id="menu-prof"${menuOpen ? "" : " hidden"}><a role="menuitem" href="curve.html?s=new${q ? `&${q.slice(1)}` : ""}">${icon("plus")}<span class="mi"><b>New profile</b><span>From the defaults or a copy</span></span><span></span></a><a role="menuitem" href="curve.html?s=duplicate${q ? `&${q.slice(1)}` : ""}">${ico("copy")}<span class="mi"><b>Duplicate ${esc(name)}</b><span>Same settings, new name</span></span><span></span></a><a role="menuitem" href="curve.html?s=rename${q ? `&${q.slice(1)}` : ""}">${ico("edit")}<span class="mi"><b>Rename ${esc(name)}</b><span>Its rooms follow the new name</span></span><span></span></a><hr>${del}</div>`;
}

function editor() {
	const p = draft ?? saved[name];
	const ms = moments(p, sun);
	const base = baseOf(name);
	const o = {
		saved: saved[name],
		base,
		draft: Boolean(draft),
		fromConfig: fromConfig(name),
		problems: draft ? problems(draft) : {},
	};
	const over = FIELDS.filter(
		(f) => get(saved[name], f.key) !== get(base, f.key),
	).length;
	const n = changes().length;
	const bad = Object.keys(o.problems).length;
	const groups = GROUPS.map(
		(g) =>
			`<div class="pgroup"><div class="sec-head"><h3>${g.title}</h3><span class="faint">${g.note(p, ms)}</span></div>${g.fields.map((f) => field(f, p, o)).join("")}</div>`,
	).join("");
	const rooms = roomsUsing(name);
	const barHtml = n
		? `<div class="savebar" role="region" aria-label="Unsaved changes"><span class="sb-t"><b>${n} change${n === 1 ? "" : "s"}</b> not saved<small>${bad ? "Fix the highlighted setting to save" : rooms.length ? `Saving applies to ${esc(rooms.join(", "))}` : "No rooms use this profile"}</small></span><button class="btn" id="revert">Revert</button><button class="btn fill" id="save"${bad ? " disabled" : ""}>Save</button></div>`
		: "";
	const live =
		savedNote && !n
			? `<p class="live" aria-live="polite">${icon("ok")}<span>${esc(savedNote)}</span></p>`
			: "";
	const foot = `<div class="pfoot"><p class="faint"><span class="odot" aria-hidden="true"></span> ${o.fromConfig ? `Differs from <code>config.json</code>.` : "Differs from the defaults."} Saved in Gnomon; <a href="settings.html${q}#export">Export config</a> to copy into <code>config.json</code>.</p>${over ? `<button class="btn quiet" id="reset-all">${ico("reset")}Reset all ${over} to ${o.fromConfig ? "config.json" : "defaults"}</button>` : ""}</div>`;
	return `<section class="card pedit" id="pedit" aria-labelledby="pe-h"><div class="card-head"><h2 id="pe-h">Profile</h2><span class="faint"><code>${esc(name)}</code>${o.fromConfig ? " · config.json" : " · made here"}</span></div>${live}${groups}${foot}${barHtml}</section>`;
}

function render() {
	const p = draft ?? saved[name];
	const dirty = changes().length > 0;
	document.body.classList.toggle("dirty", dirty);
	sunsetTheme(clock, sun);
	warm(target(defaults, clock, sun).kelvin, defaults.kelvin);
	const rooms = roomsUsing(name);
	const scroll = scrollY;
	document.body.innerHTML = `${bar("curve", { clock: { minute: clock, sun } })}
<div class="report-head"><div><div class="meta"><span>Wed 23 Dec</span><span>Sunrise 06:12 · sunset 18:04</span></div><h1>Curve</h1></div>
<div class="prof-pick"><label for="prof">Profile</label><select id="prof"${dirty ? ' disabled title="Save or revert first"' : ""}>${Object.keys(
		saved,
	)
		.map((k) => `<option${k === name ? " selected" : ""}>${k}</option>`)
		.join(
			"",
		)}</select><div class="menu-wrap"><button class="icon-btn" id="prof-more" aria-haspopup="menu" aria-expanded="${menuOpen}" aria-controls="menu-prof" aria-label="Profile actions">${ico("more")}</button>${profileMenu()}</div><span class="faint">${rooms.join(", ") || "No rooms"}</span></div></div>
<main class="curve-layout"><section class="card chart-card" aria-label="Today’s curve"><div class="legend"><span><i class="curve"></i>${dirty ? "Editing" : "Curve"}</span>${dirty ? '<span><i class="target"></i>Saved</span>' : ""}<span><i class="sleep"></i>Sleep target</span><span><i class="band sleep"></i>Night</span></div>
<div class="lc-charts"><h3>Brightness <span>%</span></h3><div class="chart" id="cb"></div><h3>Colour temperature <span>K</span></h3><div class="chart" id="ck"></div><div class="kstrip" id="cs"></div></div>
<label class="sr" for="scrub">Time of day</label><input class="scrub" id="scrub" type="range" min="0" max="1435" step="5">
<div class="readout" aria-live="polite"><span class="swatch glow lg" id="rsw"></span><time class="big" id="rt"></time><span class="big" id="rv"></span><span class="faint" id="rp"></span></div></section>
<aside class="stack">${editor()}<section class="card"><h2>Moments</h2><ul class="moments" id="mom"></ul></section>${cal[name]?.length ? `<section class="card"><div class="card-head"><h2>Calibrated lights</h2><span class="faint" id="calat"></span></div><div class="caltab" id="caltab" role="table"></div></section>` : ""}</aside></main>${sheet()}`;
	if (sheet()) document.body.classList.add("has-sheet");
	charts(p);
	const old = moments(saved[name], sun);
	document.getElementById("mom").innerHTML = moments(p, sun)
		.map((m) => {
			const was = old.find((x) => x.label === m.label)?.at;
			return `<li${was !== m.at ? ' class="moved"' : ""}><span>${m.label}</span><span class="in">${was !== m.at ? `was ${hhmm(was)}` : ""}</span><time>${hhmm(m.at)}</time></li>`;
		})
		.join("");
	scrollTo(0, scroll);
	wire();
}

const list = [];
function charts(p) {
	const dirty = changes().length > 0;
	const small = dirty && narrow();
	const ms = moments(p, sun);
	const pts = (pp, f) =>
		Array.from({ length: 289 }, (_, i) => [i * 5, f(target(pp, i * 5, sun))]);
	const night = [
		{ from: 0, to: ms[0].at - 15, cls: "b-sleep" },
		{ from: p.bedtime, to: 1440, cls: "b-sleep" },
	];
	const vlines = ms.map((m) => ({
		at: m.at,
		label: m.label,
		short: {
			Sunrise: "Rise",
			Sunset: "Set",
			"Evening dim": "Dim",
			Bedtime: "Bed",
		}[m.label],
	}));
	const tip = (t) => {
		const v = target(p, t, sun);
		return `<b>${hhmm(t)}</b> · ${Math.round(v.brightnessPct)}% · ${fmtK(v.kelvin)} K`;
	};
	const onHover = (t) => t != null && pick(Math.round(t / 5) * 5, false);
	const was = (f) =>
		dirty ? [{ cls: "s-target", pts: pts(saved[name], f) }] : [];
	list.length = 0;
	list.push(
		chart(document.getElementById("cb"), {
			height: small ? 120 : 190,
			top: 36,
			yMin: 0,
			yMax: 100,
			yTicks: [0, 50, 100],
			axis: false,
			bands: night,
			vlines,
			label: "Brightness curve",
			series: [
				...was((v) => v.brightnessPct),
				{ cls: "s-curve", pts: pts(p, (v) => v.brightnessPct), area: true },
				{
					cls: "s-sleep",
					pts: [
						[0, p.sleep.brightnessPct],
						[1440, p.sleep.brightnessPct],
					],
				},
			],
			tip,
			onHover,
		}),
		chart(document.getElementById("ck"), {
			height: small ? 96 : 170,
			top: small ? 8 : 20,
			yMin: 2000,
			yMax: 6000,
			yTicks: small ? [2000, 6000] : [2000, 4000, 6000],
			fmtY: (v) => `${v / 1000}k`,
			bands: night,
			vlines: vlines.map((v) => ({ at: v.at })),
			label: "Colour temperature curve",
			series: [
				...was((v) => v.kelvin),
				{ cls: "s-curve", pts: pts(p, (v) => v.kelvin) },
				{
					cls: "s-sleep",
					pts: [
						[0, p.sleep.kelvin],
						[1440, p.sleep.kelvin],
					],
				},
			],
			tip,
			onHover,
		}),
	);
	kstrip(document.getElementById("cs"), (t) => target(p, t, sun).kelvin);
	pick(at, true);
}

function pick(t, cursor) {
	at = t;
	const p = draft ?? saved[name];
	const v = target(p, t, sun);
	const w = target(saved[name], t, sun);
	const el = document.getElementById("scrub");
	el.value = t;
	el.setAttribute(
		"aria-valuetext",
		`${hhmm(t)}, ${Math.round(v.brightnessPct)} percent, ${Math.round(v.kelvin)} kelvin`,
	);
	const rsw = document.getElementById("rsw");
	rsw.style.background = kelvinRGB(v.kelvin);
	rsw.style.setProperty("--glow", kelvinGlow(v.kelvin));
	rsw.style.setProperty("--gb", (v.brightnessPct / 100).toFixed(2));
	document.getElementById("rt").textContent = hhmm(t);
	document.getElementById("rv").textContent =
		`${Math.round(v.brightnessPct)}% · ${fmtK(v.kelvin)} K`;
	const differs =
		Math.round(v.brightnessPct) !== Math.round(w.brightnessPct) ||
		Math.abs(v.kelvin - w.kelvin) > 5;
	document.getElementById("rp").textContent = differs
		? `saved ${Math.round(w.brightnessPct)}% · ${fmtK(w.kelvin)} K`
		: phase(p, sun, t);
	const ct = document.getElementById("caltab");
	if (ct) {
		document.getElementById("calat").textContent = `at ${hhmm(t)}`;
		ct.innerHTML = `<span role="columnheader">Light</span><span role="columnheader">Offset</span><span role="columnheader">Gets</span>${cal[
			name
		]
			.map(([n, o, caps]) => {
				const k = calibrated(v.kelvin, o, caps);
				return `<span role="cell">${n}</span><span role="cell" class="v">${signed(o)}</span><span role="cell" class="v">${swatch(k, "", v.brightnessPct)}${fmtK(k)} K</span>`;
			})
			.join("")}`;
	}
	if (cursor)
		for (const c of list) {
			hover(c.el, t, null);
			const line = c.el.querySelector(".cursor");
			line.setAttribute("x1", c.el._x(t));
			line.setAttribute("x2", c.el._x(t));
			line.setAttribute("visibility", "visible");
		}
}

function edit(key, value) {
	draft ??= clone(saved[name]);
	set(draft, key, value);
	savedNote = "";
	render();
}
function wire() {
	wireBar();
	document
		.getElementById("scrub")
		.addEventListener("input", (e) => pick(Number(e.target.value), true));
	document.getElementById("prof").addEventListener("change", (e) => {
		name = e.target.value;
		draft = null;
		render();
	});
	document.getElementById("prof-more").addEventListener("click", () => {
		menuOpen = !menuOpen;
		render();
	});
	const ed = document.getElementById("pedit");
	ed.addEventListener("click", (e) => {
		const b = e.target.closest("button");
		if (!b) return;
		if (b.dataset.d)
			edit(
				b.dataset.key,
				get(draft ?? saved[name], b.dataset.key) + Number(b.dataset.d),
			);
		else if (b.dataset.reset)
			edit(b.dataset.reset, get(baseOf(name), b.dataset.reset));
		else if (b.classList.contains("pswitch"))
			edit(b.dataset.key, !get(draft ?? saved[name], b.dataset.key));
		else if (b.id === "revert") {
			draft = null;
			render();
		} else if (b.id === "save") {
			overlay.profiles[name] = clone(draft);
			saved = profilesOf();
			draft = null;
			savedNote = `Saved · ${roomsUsing(name).join(", ") || "no rooms"} now follow the new curve`;
			render();
		} else if (b.id === "reset-all") {
			draft = clone(baseOf(name));
			render();
		}
	});
	ed.addEventListener("change", (e) => {
		const t = e.target;
		if (t.type !== "time" || !t.value) return;
		const [h, m] = t.value.split(":").map(Number);
		edit(
			t.dataset.key,
			t.dataset.key === "bedtime" && h * 60 + m === 0 ? 1440 : h * 60 + m,
		);
	});
}
addEventListener("resize", () => render());
render();
if (s === "edited" || s === "invalid") {
	// Bring the edited settings into view under the sticky chart on phones.
	const target_ = document.querySelector(
		s === "invalid" ? ".prow.bad" : ".prow.edited",
	);
	if (narrow() && target_)
		scrollTo(0, target_.getBoundingClientRect().top + scrollY - 420);
}
