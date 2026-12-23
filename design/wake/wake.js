// Wake mocks: a sunrise wake-up per room, drawn on top of the v3 mocks.
// The pages render the v3 Status page, Timeline or Curve page from
// ../ui-v3/, then add the wake pieces: the room's wake line, Waking rows,
// the light sheet's Wake section, the wake editor, wake bands on strips and
// a "Coming up" row. Everything here is sample data for the simulator's
// fictional house; 07:00 is only an example time.

import {
	calibrated,
	fmtK,
	hhmm,
	icon,
	defaults as p,
	st,
	status,
	swatch,
	target,
} from "../ui-v3/mock.js";
import { dayStrip } from "../ui-v3/v3.js";

export { hhmm, icon, st };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const esc = (s) =>
	String(s).replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
	);
export const sun = { sunrise: 372, sunset: 1084 };
export const theme = new URLSearchParams(location.search).get("theme");
const q = theme ? `?theme=${theme}` : "";

// A room's wake, as config plus the two live values set from the UI.
// Live: on, at. Everyday (editor): days, which lights. config.json only:
// rampMinutes, blendMinutes, startKelvin, lateMinutes, end brightness.
export const wake = {
	on: true,
	at: 420,
	days: [1, 1, 1, 1, 1, 1, 1],
	rampMinutes: 30,
	blendMinutes: 15,
	startKelvin: 2000,
	lateMinutes: 15,
};
const start = () => wake.at - wake.rampMinutes;
const end = () => wake.at + wake.blendMinutes;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const daysText = (d = wake.days) =>
	d.every(Boolean)
		? "every day"
		: d.slice(0, 5).every(Boolean) && !d[5] && !d[6]
			? "weekdays"
			: DAYS.filter((_, i) => d[i]).join(", ");

// The Bedroom's lights. `wakes` and `endPct` come from rooms.bedroom.wake in
// config; a listed light without a brightness ends at 100%.
export const bedroom = () => [
	{
		name: "Ceiling",
		caps: [2000, 6500],
		off: 0,
		wakes: true,
		model: "Ceiling light",
	},
	{
		name: "Bedside lamp",
		caps: [2200, 4000],
		off: -100,
		wakes: true,
		endPct: 60,
		model: "Colour temperature bulb",
	},
	{
		name: "Wardrobe strip",
		caps: null,
		off: 0,
		wakes: false,
		colour: false,
		model: "Dimmable strip",
	},
];

const mix = (a, b, u) => a + (b - a) * u;
const mixK = (a, b, u) => 1e6 / mix(1e6 / a, 1e6 / b, u);
// What wake asks of one light at minute t. Slow start: brightness follows
// u², colour moves in mired from the start colour to the curve's colour at
// the wake time. Calibration offsets apply throughout, as for the curve.
export function wakeAt(l, t) {
	const caps = l.caps ?? [2200, 6500];
	const endB = l.endPct ?? 100;
	const kWake = target(p, wake.at, sun).kelvin;
	if (t < start()) return null;
	if (t <= wake.at) {
		const u = (t - start()) / wake.rampMinutes;
		const raw = mixK(wake.startKelvin, kWake, u);
		return {
			phase: "ramp",
			b: 1 + (endB - 1) * u * u,
			raw,
			k: l.colour === false ? null : calibrated(raw, l.off, caps),
		};
	}
	const c = target(p, Math.min(t, end()), sun);
	const v = clamp((t - wake.at) / wake.blendMinutes, 0, 1);
	const raw = mixK(kWake, c.kelvin, v);
	return {
		phase: t < end() ? "blend" : "after",
		b: mix(endB, c.brightnessPct, v),
		raw,
		k: l.colour === false ? null : calibrated(raw, l.off, caps),
	};
}
export const curveAt = (l, t) => {
	const c = target(p, t, sun);
	return {
		b: c.brightnessPct,
		raw: c.kelvin,
		k:
			l.colour === false
				? null
				: calibrated(c.kelvin, l.off, l.caps ?? [2200, 6500]),
	};
};

// One light's day for its strip. `val(t)` is what it reported (null = off).
export function wakeStrip(l, o) {
	const now = o.now;
	const hs = [];
	for (let h = 0; h < 24; h++) {
		const ts = [];
		for (let t = h * 60; t < h * 60 + 60; t += 2) ts.push(t);
		const on = ts.filter((t) => t < now && o.val(t));
		const share = on.length / ts.length;
		const vs = on.map((t) => o.val(t));
		const avg = (f) => vs.reduce((a, v) => a + f(v), 0) / vs.length;
		const cs = ts.map((t) => curveAt(l, t));
		const end = (h + 1) * 60;
		hs.push({
			h,
			past: end <= now,
			partNow: end > now && h * 60 < now,
			b: share >= 0.25 ? avg((v) => v.b) : null,
			k:
				share >= 0.25 && l.colour !== false
					? 1e6 / avg((v) => 1e6 / v.k)
					: null,
			// Wake is the target while it runs, so the outline matches the bar.
			tb: share >= 0.25 ? avg((v) => v.tb ?? v.b) : cs[15].b,
			tk: l.colour === false ? null : cs[15].k,
		});
	}
	const bands = [...(o.bands ?? [])];
	let svg = dayStrip({
		hours: hs,
		bands,
		ticks: o.ticks ?? [],
		now: o.report ? null : now,
		cls: o.cls,
		label: o.label ?? `${l.name} today`,
	});
	// The ramp's real shape inside its band: hourly bars hide a 30-minute
	// ramp, so a thin line shows the slow start.
	if (o.rampLine) {
		const [a, b] = o.rampLine;
		const pts = [];
		for (let t = a; t <= Math.min(b, now); t += 2) {
			const v = o.val(t);
			if (v) pts.push(`${t},${(100 - (v.b / 100) * 94).toFixed(1)}`);
		}
		if (pts.length > 1)
			svg = svg.replace(
				"</svg>",
				`<polyline class="wk-line" points="${pts.join(" ")}"/></svg>`,
			);
	}
	return svg;
}

const pctN = (b) => Math.round(b);
const vB = (b) => `<span class="tk" data-v="${b}">${pctN(b)}</span>%`;
const vK = (k) =>
	k == null ? "—" : `<span class="tk" data-v="${k}">${fmtK(k)}</span> K`;

// One Status row. Same grid and columns as the v3 light row.
export function row(l, strip) {
	const dim = ["off", "staged"].includes(l.state);
	const kind = {
		waking: "sun",
		blending: "sun",
		held: "held",
		following: "following",
		off: "off",
		staged: "staged",
	}[l.state];
	const word = {
		waking: "Waking",
		blending: "Waking",
		held: "Held",
		following: "Following",
		off: "Off",
		staged: "Staged",
	}[l.state];
	const b =
		l.state === "off" || l.state === "staged"
			? "Off"
			: l.heldB
				? `<em>${pctN(l.b)}%</em>`
				: vB(l.b);
	const k = l.state === "off" ? "—" : vK(l.k);
	const sw =
		l.state === "off" ? null : l.colour === false ? (l.k ?? 2700) : l.k;
	const cal = l.off
		? `<span class="cal">${icon("cal", `Calibrated ${l.off < 0 ? "−" : "+"}${Math.abs(l.off)} K`)}</span>`
		: '<span class="cal"></span>';
	return `<button class="light${dim ? " dim" : ""}${l.open ? " open" : ""}" data-light="${esc(l.name)}">${swatch(l.state === "off" ? null : sw, "", l.state === "staged" ? 0 : l.b)}<span class="name">${esc(l.name)}</span><span class="line2">${st(kind, word, l.more ?? "")}</span><span class="strip">${strip ?? ""}</span><span class="v b">${b}</span><span class="v k">${k}</span>${cal}</button>`;
}

// The wake line under the room header.
export function wakeLine(w) {
	const sw = `<label class="wl-sw"><input type="checkbox" role="switch"${w.on === false ? "" : " checked"} aria-label="Wake Bedroom at ${hhmm(wake.at)}"></label>`;
	const time = `<button class="mode wl-time" data-s="following" aria-haspopup="dialog" aria-label="Wake time ${hhmm(wake.at)}. Edit wake"><span>${hhmm(wake.at)}</span>${icon("chev")}</button>`;
	const ic = w.kind === "missed" ? icon("late") : icon("sun");
	const head = {
		on: `<span class="wl-word">Wake</span>${time}`,
		off: `<span class="wl-word">Wake off</span>${time}`,
		waking: `<span class="wl-word">Waking</span>`,
		blend: `<span class="wl-word">Waking</span>`,
		skipped: `<span class="wl-word">Wake</span>${time}`,
		missed: `<span class="wl-word">Wake</span>${time}`,
	}[w.kind];
	const bar =
		w.progress != null
			? `<span class="wl-bar" role="progressbar" aria-label="Wake progress" aria-valuenow="${Math.round(w.progress * 100)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${(w.progress * 100).toFixed(1)}%"></i></span>`
			: "";
	return `<div class="wake-line" data-w="${w.kind}">${ic}${head}<span class="wl-more">${w.more}</span>${bar}${sw}</div>`;
}

// The wake editor: a sheet like the light sheet.
export function editor(o = {}) {
	const lights = bedroom();
	const lrow = (l) =>
		`<li class="wl-row${l.wakes ? "" : " dim"}"><label><input type="checkbox"${l.wakes ? " checked" : ""}><span class="name">${esc(l.name)}<small>${l.colour === false ? "Brightness only" : `${fmtK(Math.max(wake.startKelvin, l.caps[0]))} K start${l.caps[0] > wake.startKelvin ? ", its warmest" : ""}`}</small></span></label><span class="v">${l.wakes ? `to ${l.endPct ?? 100}%` : "—"}</span></li>`;
	const days = DAYS.map(
		(d, i) =>
			`<button aria-pressed="${Boolean(wake.days[i])}" aria-label="${d}">${d[0]}</button>`,
	).join("");
	const adv = `<details class="adv sec"${o.advanced ? " open" : ""}><summary><h3>Advanced</h3><span class="faint">config.json</span>${icon("chev")}</summary>
<dl class="params"><dt>Ramp</dt><dd>${wake.rampMinutes} min</dd><dd><code>rampMinutes</code></dd><dt>Blend into the curve</dt><dd>${wake.blendMinutes} min</dd><dd><code>blendMinutes</code></dd><dt>Start colour</dt><dd>${fmtK(wake.startKelvin)} K</dd><dd><code>startKelvin</code></dd><dt>Run if late by up to</dt><dd>${wake.lateMinutes} min</dd><dd><code>lateMinutes</code></dd><dt>End brightness</dt><dd>per light</dd><dd><code>lights.&lt;light&gt;</code></dd></dl>
<p class="faint foot">Read-only. Change <code>rooms.bedroom.wake</code> in <code>config.json</code> and restart.</p></details>`;
	return `<div class="scrim"></div><aside class="sheet wake-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg wk">${icon("sun")}</span><div><h2 id="sheet-h">Wake</h2><p class="faint">Bedroom · lights rise before the wake time, then follow the curve</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
<label class="opt wl-on"><input type="checkbox" role="switch"${wake.on ? " checked" : ""}><span>Wake this room</span></label>
<section class="sec"><div class="sec-head"><h3>Time</h3><span class="faint">${daysText()}</span></div><div class="wl-time-row"><input class="wake-time" type="time" value="${hhmm(wake.at)}" step="300" aria-label="Wake time"><p class="faint">Starts ${hhmm(start())}<br>Following the curve by ${hhmm(end())}</p></div>
<div class="days" role="group" aria-label="Days">${days}</div></section>
<section class="sec"><div class="sec-head"><h3>Lights</h3><span class="faint">end brightness</span></div><ul class="wl-lights">${lights.map(lrow).join("")}</ul>
<p class="faint foot">If any of the room’s lights is already on at ${hhmm(start())}, wake doesn’t start that day.</p></section>
${adv}
<p class="live">${icon("ok")}<span>Saved · next wake tomorrow at ${hhmm(wake.at)}</span></p></aside>`;
}

// Render the v3 Status page, then add the wake parts.
// m: the v3 status model. w: { line, rows, mode, coming, sheet }.
export function wakeStatus(m, w) {
	status(m);
	const card = document.getElementById("r-bedroom")?.closest("section.room");
	if (card) {
		card
			.querySelector(".room-head")
			.insertAdjacentHTML("afterend", wakeLine(w.line));
		if (w.waking) {
			const b = card.querySelector(".room-head .mode");
			b.dataset.s = "waking";
			b.setAttribute("aria-label", "Bedroom mode: Waking");
			b.innerHTML = `${icon("sun")}<span>Waking</span>${icon("chev")}`;
		}
		if (w.sub) card.querySelector(".room-sub").textContent = w.sub;
		const lis = card.querySelectorAll(".lights > li");
		w.rows.forEach((l, i) => {
			if (lis[i]) lis[i].innerHTML = row(l, l.strip);
		});
	}
	// Coming up: the next wake joins the Now card's moments.
	if (w.coming) {
		const ul = document.querySelector(".moments");
		const li = `<li class="${w.coming.next ? "next " : ""}wk-moment"><span>${icon("sun")}${w.coming.label}</span><span class="in">${w.coming.in}</span><time>${w.coming.at}</time></li>`;
		if (w.coming.first) {
			for (const x of ul.querySelectorAll(".next")) x.classList.remove("next");
			ul.insertAdjacentHTML("afterbegin", li);
		} else ul.insertAdjacentHTML("beforeend", li);
	}
	if (w.editor) {
		document.body.insertAdjacentHTML("beforeend", editor(w.editor));
		document.body.classList.add("has-sheet");
	}
	if (w.sheet) patchSheet(w.sheet);
}

// The light sheet during wake: the status line, a Now / At table, the
// Today strip with the wake band, and a Wake section.
function patchSheet(s) {
	const sh = document.querySelector(".sheet");
	if (!sh) return;
	sh.querySelector(".sheet-head .swatch").outerHTML = swatch(s.k, "lg", s.b);
	sh.querySelector(".sheet-st").innerHTML = st(
		s.held ? "held" : "sun",
		s.held ? "Held" : "Waking",
		s.more,
	);
	sh.querySelector(".vt").outerHTML =
		`<div class="vt" role="table" aria-label="Wake values"><span role="columnheader"></span><span role="columnheader">Now</span><span role="columnheader">${s.toLabel}</span><span role="cell">Brightness</span><span role="cell" class="v">${pctN(s.b)}%</span><span role="cell" class="v">${pctN(s.toB)}%</span><span role="cell">Colour</span><span role="cell" class="v">${fmtK(s.k)} K ${icon("cal", "calibrated")}</span><span role="cell" class="v">${fmtK(s.toK)} K</span></div>`;
	const ss = sh.querySelector(".sheet-strip .dstrip");
	if (ss) ss.outerHTML = s.strip;
	sh.querySelector(".strip-key")?.insertAdjacentHTML(
		"beforeend",
		'<li><i class="k-wake"></i>Wake</li>',
	);
	sh.querySelector(".vt").insertAdjacentHTML(
		"afterend",
		`<section class="sec"><div class="sec-head"><h3>Wake</h3><a href="edit.html${q}">Edit</a></div><dl class="kv wk-kv">${s.kv.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("")}</dl></section>`,
	);
	const lbl = sh.querySelector(".split-lbl span");
	if (lbl) lbl.innerHTML = lbl.innerHTML.replace("Curve", "Wake");
	const live = sh.querySelector("#cal .live");
	if (live) live.innerHTML = `${icon("sun")}<span>${s.calNote}</span>`;
	const foot = sh.querySelector(".foot");
	if (foot)
		foot.innerHTML = foot.innerHTML.replace(
			/Last report [\d:]+/,
			`Last report ${s.lastReport}`,
		);
}

// ---------- Morning house ----------
// The v3 house in the morning: Bedroom first, the other rooms mostly off.
const swt = (...at) => at.map((a) => ({ at: a, kind: "ev" }));
export function morningRooms(minute, bedroomLights) {
	const t = target(p, minute, sun);
	const kitchenOn = minute >= 410;
	return [
		{ id: "bedroom", name: "Bedroom", lights: bedroomLights },
		{
			id: "kitchen",
			name: "Kitchen",
			lights: [
				kitchenOn
					? {
							name: "Ceiling",
							state: "following",
							...t,
							caps: [2700, 6500],
							day: { on: [[410, 1440]], ticks: swt(410) },
						}
					: {
							name: "Ceiling",
							state: "off",
							caps: [2700, 6500],
							day: { on: [] },
						},
				{
					name: "Counter strip",
					state: "off",
					colour: false,
					note: "brightness only",
					day: { on: [] },
				},
			],
		},
		{
			id: "living",
			name: "Living room",
			lights: [
				{ name: "Floor lamp", state: "off", day: { on: [] } },
				{ name: "Ceiling", state: "off", caps: [2000, 6500], day: { on: [] } },
				{ name: "Reading lamp", state: "off", day: { on: [] } },
			],
		},
		{
			id: "study",
			name: "Study",
			lights: [{ name: "Desk lamp", state: "off", day: { on: [] } }],
		},
	];
}
// Placeholder Bedroom lights for the v3 renderer; wakeStatus replaces the
// rows. The sheet still reads caps, offset and model from here.
export const v3Light = (l, v, extra = {}) => ({
	name: l.name,
	state: v ? "following" : "off",
	brightnessPct: v?.b,
	kelvin: v?.k ?? undefined,
	curveKelvin: v?.raw,
	curveBrightness: v?.b,
	cctOffsetK: l.off,
	configOffsetK: l.off,
	caps: l.caps ?? undefined,
	colour: l.colour,
	model: l.model,
	live: "sent",
	day: { on: [] },
	...extra,
});
