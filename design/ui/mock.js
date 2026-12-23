// Gnomon UI design mocks: shared rendering for the static pages.
// The curve maths is a straight port of src/curve/index.ts so the charts show
// real default-profile curves. Everything else is sample data in each page.

const params = new URLSearchParams(location.search);
const theme = params.get("theme");
if (theme === "dark" || theme === "light")
	document.documentElement.dataset.theme = theme;

export const defaults = {
	kelvin: [2200, 5500],
	sunrise: { offset: 0, earliest: 180, latest: 600 },
	sunset: { offset: 0, earliest: 840, latest: 1320 },
	bedtime: 1380,
	dimMinutes: 180,
	eveningPct: 20,
	sleep: { kelvin: 2200, brightnessPct: 5 },
	warmOnDim: false,
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ramp = (x) =>
	(Math.tanh(Math.atanh(0.9) * (2 * clamp(x, 0, 1) - 1)) / 0.9 + 1) / 2;
const event = (t, w) => clamp(t + w.offset, w.earliest, w.latest);
export function target(p, time, sun, sleep = false, overrides = {}) {
	const t = ((time % 1440) + 1440) % 1440;
	const rise = event(sun.sunrise, p.sunrise);
	const set = event(sun.sunset, p.sunset);
	const position = 1 - ((2 * t - rise - set) / (set - rise)) ** 2;
	const daylight = Math.min(
		ramp((t - rise + 15) / 75),
		ramp((set - t + 15) / 75),
	);
	const morning = ramp((t - rise + 15) / 75);
	const evening = ramp((p.bedtime - t) / p.dimMinutes);
	const brightnessPct =
		overrides.brightnessPct ??
		(sleep
			? p.sleep.brightnessPct
			: p.eveningPct + (100 - p.eveningPct) * Math.min(morning, evening));
	const [low, high] = p.kelvin;
	const limit = p.warmOnDim ? brightnessPct / 100 : 1;
	const k = sleep
		? p.sleep.kelvin
		: low +
			(high - low) * Math.min(limit, (Math.max(position, 0) + daylight) / 2);
	return { brightnessPct, kelvin: overrides.kelvin ?? clamp(k, low, high) };
}
export function moments(p, sun) {
	return [
		{
			at: event(sun.sunrise, p.sunrise),
			label: "Sunrise",
			short: "Rise",
			key: "sunrise",
		},
		{
			at: event(sun.sunset, p.sunset),
			label: "Sunset",
			short: "Set",
			key: "sunset",
		},
		{
			at: p.bedtime - p.dimMinutes,
			label: "Evening dim",
			short: "Dim",
			key: "dim",
		},
		{ at: p.bedtime, label: "Bedtime", short: "Bed", key: "bed" },
	].sort((a, b) => a.at - b.at);
}
export function phase(p, sun, t) {
	const m = Object.fromEntries(moments(p, sun).map((x) => [x.key, x.at]));
	if (t < m.sunrise - 15) return "Night";
	if (t < m.sunrise + 60) return "Sunrise ramp";
	if (t < m.sunset - 60) return "Daylight";
	if (t < m.dim) return "Sunset ramp";
	if (t < m.bed) return "Evening dim";
	return "Night";
}

// Approximate sRGB of a black-body colour temperature (Tanner Helland fit).
export function kelvinRGB(k) {
	const t = k / 100;
	const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
	const g =
		t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755;
	const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
	// Blend toward white so swatches read as light, not paint.
	const c = (x) => Math.round(clamp(x, 0, 255) * 0.62 + 97);
	return `rgb(${c(r)} ${c(g)} ${c(b)})`;
}
export const hhmm = (m) => {
	const t = ((Math.round(m) % 1440) + 1440) % 1440;
	return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
export const span = (mins) => {
	const h = Math.floor(mins / 60);
	const m = Math.round(mins % 60);
	return h ? `${h} h ${m} min` : `${m} min`;
};
export const fmtK = (k) =>
	`${Math.round(k / 10) * 10}`.replace(/\B(?=(\d{3})+$)/, ",");
// Port of calibrated() from src/core (gnomon#7): cctOffsetK is defined at a
// 2,700 K reference and applied as the same mired shift along the whole curve,
// then limited to the bulb's range.
export const REF_K = 2700;
export function calibrated(k, offsetK, [low, high] = [2200, 6500]) {
	if (!offsetK) return clamp(k, low, high);
	const delta = 1e6 / (REF_K + offsetK) - 1e6 / REF_K;
	return 1e6 / clamp(1e6 / k + delta, 1e6 / high, 1e6 / low);
}
// Unclamped: what the offset would ask for, to tell when the bulb limit bites.
export const shifted = (k, offsetK) =>
	1e6 / (1e6 / k + (1e6 / (REF_K + offsetK) - 1e6 / REF_K));
export const signed = (n, unit = " K") =>
	n === 0
		? `0${unit}`
		: `${n < 0 ? "−" : "+"}${String(Math.abs(Math.round(n))).replace(/\B(?=(\d{3})+$)/, ",")}${unit}`;
export const offsetWord = (o) =>
	o === 0 ? "Not calibrated" : o < 0 ? "Runs cool" : "Runs warm";
const esc = (s) =>
	String(s).replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
	);

// Small icon set. Every glyph draws in currentColor, so the status component
// (.st) and the event lists set the colour once per kind.
const icons = {
	switch:
		'<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2"/>',
	command: '<path d="M8 3v10" stroke="currentColor" stroke-width="2"/>',
	following:
		'<path d="M1.5 9.5c1.6-3.2 3-4.5 4.3-4.5 2.6 0 2.4 6.5 5 6.5 1.3 0 2.4-1.3 3.7-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
	hold: '<path d="M8 2l6 6-6 6-6-6z" fill="currentColor"/>',
	release:
		'<path d="M8 2.5l5.5 5.5-5.5 5.5-5.5-5.5z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
	sleep:
		'<path d="M11.5 10.8A5.5 5.5 0 0 1 6 2.6a5.5 5.5 0 1 0 7.4 7.4 5.4 5.4 0 0 1-1.9.8z" fill="currentColor"/>',
	late: '<path d="M8 1.8l6.6 11.7H1.4z" fill="currentColor"/><path d="M8 6.2v3.6M8 11.4v.5" stroke="var(--surface)" stroke-width="1.6"/>',
	bad: '<circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.6 5.6l4.8 4.8m0-4.8l-4.8 4.8" stroke="var(--surface)" stroke-width="1.7"/>',
	diff: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5l3.5 7h-7z" fill="none" stroke="currentColor" stroke-width="1.4"/>',
	power:
		'<path d="M8 2v6M4.6 4.4a5 5 0 1 0 6.8 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	off: '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/>',
	paused:
		'<path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" stroke-width="2.4"/>',
	stage:
		'<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.2 2"/>',
	offline:
		'<path d="M3 3l10 10M2 6.5a9 9 0 0 1 12 0M4.5 9a5.5 5.5 0 0 1 7 0M8 12.2v.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
	waiting:
		'<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v3.2l2.2 1.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
	cal: '<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 3a5 5 0 0 1 0 10z" fill="currentColor"/>',
	tune: '<path d="M2 5h12M2 11h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="10" cy="5" r="2" fill="var(--surface)" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="11" r="2" fill="var(--surface)" stroke="currentColor" stroke-width="1.5"/>',
	chev: '<path d="M4.5 6.5L8 10l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
	check:
		'<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
	close:
		'<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
	minus:
		'<path d="M3.5 8h9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	plus: '<path d="M3.5 8h9M8 3.5v9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	ok: '<circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5 8.2l2 2 4-4.4" fill="none" stroke="var(--surface)" stroke-width="1.7" stroke-linecap="round"/>',
};
icons.pause = icons.paused;
icons.held = icons.hold;
icons.unavailable = icons.offline;
icons.staged = icons.stage;
icons.calib = icons.cal;
export const icon = (k, label = "") =>
	`<svg class="ico" data-k="${k}" viewBox="0 0 16 16" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${icons[k] ?? ""}</svg>`;
// The one status component: icon + word, same size and position everywhere.
export const st = (kind, word, more = "") =>
	`<span class="st" data-s="${kind}">${icon(kind)}<span class="st-w">${esc(word)}</span></span>${more ? `<span class="st-more">${more}</span>` : ""}`;

const _NS = "http://www.w3.org/2000/svg";
// Line chart over local minutes. One y-axis per chart, always.
export function chart(el, o) {
	const from = o.from ?? 0;
	const to = o.to ?? 1440;
	const H = o.height ?? 140;
	const padL = 40;
	const padR = o.endLabels ? 64 : 8;
	const padT = o.top ?? 8;
	const padB = o.axis === false ? 4 : 20;
	const draw = () => {
		const W = el.clientWidth || 320;
		const x = (m) => padL + ((m - from) / (to - from)) * (W - padL - padR);
		const y = (v) =>
			padT + (1 - (v - o.yMin) / (o.yMax - o.yMin)) * (H - padT - padB);
		let s = "";
		for (const b of o.bands ?? [])
			s += `<rect class="${b.cls}" x="${x(b.from)}" y="${padT}" width="${Math.max(1, x(b.to) - x(b.from))}" height="${H - padT - padB}"/>`;
		for (const v of o.yTicks)
			s += `<line class="${v === o.yMin ? "base" : "grid"}" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/><text x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${o.fmtY ? o.fmtY(v) : v}</text>`;
		if (o.axis !== false) {
			const step = W < 500 ? 360 : 180;
			for (let m = Math.ceil(from / step) * step; m <= to; m += step)
				s += `<text x="${x(m)}" y="${H - 4}" text-anchor="middle">${hhmm(m).slice(0, 2)}</text>`;
		}
		// Labels stagger into a second row when they would collide.
		const ends = [-Infinity, -Infinity];
		for (const v of o.vlines ?? []) {
			s += `<line class="${v.cls ?? "vline"}" x1="${x(v.at)}" x2="${x(v.at)}" y1="${padT - 2}" y2="${H - padB}"/>`;
			if (!v.label) continue;
			const text = W < 600 && v.short ? v.short : v.label;
			const row = x(v.at) + 3 > ends[0] ? 0 : 1;
			const w = text.length * 6.8 + 8;
			const lx = Math.min(x(v.at) + 3, W - padR - w + 8);
			ends[row] = lx + w;
			s += `<text class="vlabel" x="${lx}" y="${padT - 20 + row * 12}">${esc(text)}</text>`;
		}
		for (const ser of o.series) {
			let d = "";
			let pen = false;
			for (const [m, v] of ser.pts) {
				if (v == null) {
					pen = false;
					continue;
				}
				d += `${pen ? "L" : "M"}${x(m).toFixed(1)},${y(v).toFixed(1)}`;
				pen = true;
			}
			if (ser.area) {
				const first = ser.pts[0][0];
				const last = ser.pts.at(-1)[0];
				s += `<path class="area" d="${d}L${x(last)},${y(o.yMin)}L${x(first)},${y(o.yMin)}Z"/>`;
			}
			s += `<path class="${ser.cls}${ser.dim ? " dim" : ""}" d="${d}" vector-effect="non-scaling-stroke"/>`;
			if (o.endLabels && ser.label) {
				const lastPt = [...ser.pts].reverse().find((p) => p[1] != null);
				if (lastPt)
					s += `<text class="endlabel" x="${W - padR + 6}" y="${y(lastPt[1]) + (ser.labelDy ?? 4)}">${esc(ser.label)}</text>`;
			}
		}
		if (o.now != null)
			s += `<line class="nowline" x1="${x(o.now)}" x2="${x(o.now)}" y1="${padT - 4}" y2="${H - padB}"/><circle cx="${x(o.now)}" cy="${padT - 4}" r="3" fill="var(--ink)"/>`;
		s += `<line class="cursor" x1="0" x2="0" y1="${padT}" y2="${H - padB}" visibility="hidden"/>`;
		el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="${esc(o.label ?? "")}">${s}</svg><div class="tip" hidden></div>`;
		el._x = x;
		el._inv = (px) =>
			clamp(from + ((px - padL) / (W - padL - padR)) * (to - from), from, to);
	};
	draw();
	addEventListener("resize", draw);
	if (o.tip) {
		const move = (ev) => {
			const r = el.getBoundingClientRect();
			const m = el._inv(ev.clientX - r.left);
			hover(el, m, o.tip(m));
			o.onHover?.(m);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerleave", () => {
			hover(el, null);
			o.onHover?.(null);
		});
	}
	return { redraw: draw, el };
}
export function hover(el, m, html) {
	const tip = el.querySelector(".tip");
	const cur = el.querySelector(".cursor");
	if (m == null || !html) {
		tip.hidden = true;
		cur?.setAttribute("visibility", "hidden");
		return;
	}
	const px = el._x(m);
	tip.hidden = false;
	tip.innerHTML = html;
	tip.style.left = `${clamp(px, 70, el.clientWidth - 70)}px`;
	tip.style.top = "8px";
	cur.setAttribute("x1", px);
	cur.setAttribute("x2", px);
	cur.setAttribute("visibility", "visible");
}
// A row of event markers sharing the chart's x scale.
export function rail(el, markers, o = {}) {
	const from = o.from ?? 0;
	const to = o.to ?? 1440;
	const padR = o.endLabels ? 64 : 8;
	const draw = () => {
		const W = el.clientWidth || 320;
		const x = (m) => 40 + ((m - from) / (to - from)) * (W - 40 - padR);
		let s = `<line class="grid" x1="40" x2="${W - padR}" y1="11" y2="11"/>`;
		for (const k of markers) {
			if (k.kind === "command")
				s += `<line x1="${x(k.at)}" x2="${x(k.at)}" y1="6" y2="16" stroke="var(--ink-3)" stroke-width="1"${k.dim ? ' opacity="0.3"' : ""}/>`;
			else
				s += `<g transform="translate(${x(k.at) - 6} 5) scale(0.75)"${k.dim ? ' opacity="0.3"' : ""} class="mk" data-k="${k.kind}"><title>${esc(`${hhmm(k.at)} ${k.label ?? ""}`)}</title>${icons[k.kind] ?? ""}</g>`;
		}
		el.innerHTML = `<svg viewBox="0 0 ${W} 22" height="22" aria-hidden="true">${s}</svg>`;
	};
	draw();
	addEventListener("resize", draw);
}
// Colour strip: what colour the light is along the day.
export function kstrip(el, fn, from = 0, to = 1440, padR = 8) {
	const stops = [];
	for (let m = from; m <= to; m += (to - from) / 48)
		stops.push(
			`${kelvinRGB(fn(m))} ${(((m - from) / (to - from)) * 100).toFixed(1)}%`,
		);
	el.style.marginLeft = "40px";
	el.style.marginRight = `${padR}px`;
	el.style.background = `linear-gradient(90deg, ${stops.join(",")})`;
}

// ---------- Status page ----------
const mark = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 12L5 16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 2v10" stroke="var(--warn)" stroke-width="2.2" stroke-linecap="round"/></svg>`;
export function appbar(current, conn = { ok: true, text: "Live" }) {
	const nav = [
		["status", "Status", "status-midday.html"],
		["timeline", "Timeline", "timeline.html"],
		["curve", "Curve", "curve.html"],
	];
	const q = theme ? `?theme=${theme}` : "";
	return `<header class="bar"><a class="brand" href="index.html${q}">${mark}Gnomon</a>${conn ? `<span class="conn"><span class="dot${conn.ok ? "" : " off"}"></span>${esc(conn.text)}</span>` : ""}<nav aria-label="Screens">${nav.map(([k, t, h]) => `<a href="${h}${q}"${k === current ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav></header>`;
}
const swatch = (k, cls = "") =>
	k == null
		? `<span class="swatch none ${cls}"></span>`
		: `<span class="swatch ${cls}" style="background:${kelvinRGB(k)}"></span>`;
const pct = (b) => `${Math.round(b)}%`;
const K = (k) => `${fmtK(k)} K`;

// Mode is one value per room, mapped onto the two MQTT switches:
// following = adapt on + sleep off, sleep = sleep on, paused = adapt off.
const MODES = {
	following: { icon: "following", word: "Following" },
	sleep: { icon: "sleep", word: "Sleep" },
	paused: { icon: "paused", word: "Paused" },
};
function modeButton(scope, mode, label, open) {
	const m = MODES[mode];
	return `<button class="mode" data-s="${mode}" aria-haspopup="menu" aria-expanded="${open}" data-menu="${scope}" aria-label="${esc(label)}: ${m.word}">${icon(m.icon)}<span>${m.word}</span>${icon("chev")}</button>`;
}
function modeMenu(scope, mode, items, extra = "", open = false) {
	return `<div class="menu" role="menu" id="menu-${scope}"${open ? "" : " hidden"}>${items
		.map(
			([k, title, desc]) =>
				`<button role="menuitemradio" aria-checked="${k === mode}" data-s="${k}">${icon(MODES[k].icon)}<span class="mi"><b>${title}</b><span>${desc}</span></span>${k === mode ? icon("check") : ""}</button>`,
		)
		.join("")}${extra}</div>`;
}

// One row per light. Phone: two lines. Desktop: one table line.
// Columns: swatch | name | status | detail | brightness | colour | calibration.
function lightRow(l, room, m) {
	const pausedAll = m.switches.pause || room.mode === "paused";
	const sleeping = m.switches.sleep || room.mode === "sleep";
	const hb = l.held?.brightness;
	const hc = l.held?.colour;
	let s = l.state;
	let word = "";
	let more = "";
	let b = "—";
	let k = "—";
	let sw = l.kelvin;
	let dim = false;
	switch (l.state) {
		case "following":
			if (pausedAll) {
				s = "paused";
				word = "Paused";
				more = "left as it is";
			} else if (sleeping) {
				s = "sleep";
				word = "Sleep";
				more = "sleep target";
			} else {
				word = "Following";
				more = l.why ?? "";
			}
			b = pct(l.brightnessPct);
			k = K(l.kelvin);
			break;
		case "held": {
			word = "Held";
			const axes = [hb && "brightness", hc && "colour"].filter(Boolean);
			const h = hb ?? hc;
			more = `${axes.join(" + ")} · ${h.since} · ${esc(h.by)}`;
			b = hb ? `<em>${pct(l.brightnessPct)}</em>` : pct(l.brightnessPct);
			k = hc ? `<em>${K(l.kelvin)}</em>` : K(l.kelvin);
			break;
		}
		case "staged":
			word = "Staged";
			more = "off · colour set for power-on";
			b = "Off";
			k = K(l.kelvin);
			dim = true;
			break;
		case "off":
			word = "Off";
			more = l.note ?? "adapts when turned on";
			b = "Off";
			sw = null;
			dim = true;
			break;
		case "offline":
			word = "Offline";
			more = `since ${l.since}${l.keeps ? ` · ${l.keeps} hold kept` : ""}`;
			sw = null;
			dim = true;
			break;
		case "waiting":
			word = "Waiting";
			more = "no report yet";
			sw = null;
			dim = true;
			break;
	}
	const cal = l.cctOffsetK
		? `<span class="cal" title="Calibrated ${signed(l.cctOffsetK)}">${icon("cal", `Calibrated ${signed(l.cctOffsetK)}`)}</span>`
		: '<span class="cal"></span>';
	return `<li><button class="light${dim ? " dim" : ""}${l.open ? " open" : ""}" data-light="${esc(l.name)}">${swatch(sw)}<span class="name">${esc(l.name)}</span><span class="line2">${st(s, word, more)}</span><span class="v b">${b}</span><span class="v k">${k}</span>${cal}</button></li>`;
}
function roomCard(room, m) {
	const on = room.lights.filter((l) =>
		["following", "held"].includes(l.state),
	).length;
	const held = room.lights.filter((l) => l.state === "held").length;
	const out = room.lights.filter((l) => l.state === "offline").length;
	const mode = room.mode ?? "following";
	const sub = [
		`${room.lights.length} light${room.lights.length === 1 ? "" : "s"}`,
		`${on} on`,
		held ? `${held} held` : "",
		out ? `${out} offline` : "",
		mode === "sleep" ? `sleep since ${room.since}` : "",
		mode === "paused" ? `paused since ${room.since}` : "",
	]
		.filter(Boolean)
		.join(" · ");
	const open = m.menu === room.id;
	const colourLights = room.lights.some((l) => l.colour !== false);
	const menu = modeMenu(
		room.id,
		mode,
		[
			["following", "Following", "Lights follow the curve"],
			["sleep", "Sleep", "Use the sleep target, 5% · 2,200 K"],
			["paused", "Paused", "Leave lights as they are"],
		],
		colourLights
			? `<hr><a role="menuitem" href="status-match.html${theme ? `?theme=${theme}` : ""}">${icon("tune")}<span class="mi"><b>Match colours…</b><span>Calibrate these lights side by side</span></span></a>`
			: "",
		open,
	);
	return `<section class="card room" aria-labelledby="r-${room.id}"><div class="room-head"><div><h2 id="r-${room.id}">${esc(room.name)}</h2><p class="room-sub">${sub}</p></div><div class="menu-wrap">${modeButton(room.id, mode, `${room.name} mode`, open)}${menu}</div></div><ul class="lights">${room.lights.map((l) => lightRow(l, room, m)).join("")}</ul></section>`;
}

// Light sheet: hold details and colour calibration.
function lightSheet(l, room, m) {
	const _p = m.profile ?? defaults;
	const caps = l.caps ?? [2200, 6500];
	const curveK = l.curveKelvin ?? l.kelvin;
	const curveB = l.curveBrightness ?? l.brightnessPct;
	const hc = l.held?.colour;
	const hb = l.held?.brightness;
	const off = l.cctOffsetK ?? 0;
	const sentK = hc ? l.kelvin : calibrated(curveK, off, caps);
	const want = shifted(curveK, off);
	const limited = !hc && Math.abs(want - sentK) > 5;
	const lightB =
		l.state === "off" || l.state === "staged" ? "Off" : pct(l.brightnessPct);
	const rows = [
		["Brightness", pct(curveB), hb ? `<em>${lightB}</em>` : lightB],
		[
			"Colour",
			K(curveK),
			hc
				? `<em>${K(sentK)}</em>`
				: `${K(sentK)}${off ? ` ${icon("cal", "calibrated")}` : ""}`,
		],
	];
	const vt = `<div class="vt" role="table" aria-label="Curve and light values"><span role="columnheader"></span><span role="columnheader">Curve</span><span role="columnheader">${l.state === "off" || l.state === "staged" ? "Staged" : "Light"}</span>${rows.map((r) => r.map((c, i) => `<span role="cell"${i ? ' class="v"' : ""}>${c}</span>`).join("")).join("")}</div>`;
	const holds = [hb && ["Brightness", hb], hc && ["Colour", hc]].filter(
		Boolean,
	);
	const holdSec = holds.length
		? `<section class="sec"><h3>Hold</h3><dl class="kv">${holds.map(([a, h]) => `<dt>${a}</dt><dd>Held at ${a === "Brightness" ? pct(l.brightnessPct) : K(l.kelvin)} <span class="faint">since ${h.since} · ${esc(h.by)}</span></dd>`).join("")}<dt>Releases</dt><dd>When the light is turned off</dd></dl></section>`
		: "";
	// Calibration
	const live = l.live;
	const liveLine = {
		sent: `${icon("ok")}<span>Sent · the light now gets ${K(sentK)}</span>`,
		sending: `<span class="spin" aria-hidden="true"></span><span>Sending ${K(sentK)}…</span>`,
		off: `${icon("off")}<span>Off · saved, and staged for when it turns on</span>`,
		held: `${icon("hold")}<span>Colour is held at ${K(l.kelvin)}, so you won’t see a change until the hold ends</span>`,
	}[hc ? "held" : live];
	const peers = room.lights.filter((x) => x.colour !== false).length > 1;
	const limitLine = limited
		? `<p class="note warn">${icon("late")}<span>At this bulb’s ${want < sentK ? "warmest" : "coolest"}, ${K(sentK)}. The full correction returns once the target is above ${K(1e6 / (1e6 / caps[0] - (1e6 / (REF_K + off) - 1e6 / REF_K)))}.</span></p>`
		: "";
	const cfg = l.configOffsetK ?? 0;
	const pos = ((clamp(off, -500, 500) + 500) / 1000) * 100;
	const calSec =
		l.colour === false
			? `<section class="sec"><h3>Colour calibration</h3><p class="faint">Brightness-only light. Nothing to calibrate.</p></section>`
			: `<section class="sec cal-sec" id="cal"><div class="sec-head"><h3>Colour calibration</h3><span class="faint">${offsetWord(off)}</span></div>
<div class="split" role="img" aria-label="Curve ${K(curveK)}, light gets ${K(sentK)}"><span style="background:${kelvinRGB(curveK)}"></span><span style="background:${kelvinRGB(sentK)}"></span></div>
<div class="split-lbl"><span>Curve <b>${K(curveK)}</b></span><span>Light gets <b>${K(sentK)}</b></span></div>
<div class="stepper"><button class="btn" aria-label="Warmer by 25 K">${icon("minus")}Warmer</button><output aria-live="polite"><b>${signed(off)}</b><span>at ${K(REF_K)}</span></output><button class="btn" aria-label="Cooler by 25 K">Cooler${icon("plus")}</button></div>
<input class="cal-range" type="range" min="-500" max="500" step="25" value="${off}" aria-label="Colour offset at ${K(REF_K)}" aria-valuetext="${signed(off)}" style="--pos:${pos}%">
<div class="range-ends"><span>Warmer</span><span>0</span><span>Cooler</span></div>
<p class="live" aria-live="polite">${liveLine ?? ""}</p>${limitLine}
<div class="cfg"><span>Config <code>cctOffsetK</code> <b>${signed(cfg)}</b>${off !== cfg ? " · saved value in use" : ""}</span><button class="btn quiet"${off === cfg ? " disabled" : ""}>Reset to ${signed(cfg)}</button></div>
${peers ? `<a class="more-link" href="status-match.html${theme ? `?theme=${theme}` : ""}">${icon("tune")}Match with the other ${esc(room.name)} lights</a>` : ""}</section>`;
	const head = `<div class="sheet-head">${swatch(l.state === "off" ? null : sentK, "lg")}<div><h2 id="sheet-h">${esc(l.name)}</h2><p class="faint">${esc(room.name)} · ${esc(l.model ?? "Colour temperature bulb")} · ${fmtK(caps[0])}–${fmtK(caps[1])} K</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>`;
	const stl = `<p class="sheet-st">${l._st}</p>`;
	return `<div class="scrim"></div><aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h">${head}${stl}${vt}${holdSec}${calSec}<p class="faint foot">Last report ${l.lastReport ?? "21:14:52"} · <a href="timeline.html${theme ? `?theme=${theme}` : ""}">today’s timeline</a></p></aside>`;
}

// Room calibration: every colour light in the room side by side.
function matchSheet(room, _m) {
	const rows = room.lights
		.map((l) => {
			const caps = l.caps ?? [2200, 6500];
			if (l.colour === false)
				return `<li class="mrow dim">${swatch(null)}<span class="name">${esc(l.name)}</span><span class="st-more">brightness only</span></li>`;
			if (l.state === "off" || l.state === "staged")
				return `<li class="mrow dim">${swatch(null)}<span class="name">${esc(l.name)}<small>Off · turn on to compare</small></span><span class="v">${signed(l.cctOffsetK ?? 0)}</span><span class="mini-step"><button class="btn sq" disabled aria-label="Warmer">${icon("minus")}</button><button class="btn sq" disabled aria-label="Cooler">${icon("plus")}</button></span></li>`;
			const sent = calibrated(room.matchK, l.cctOffsetK ?? 0, caps);
			return `<li class="mrow">${swatch(sent, "md")}<span class="name">${esc(l.name)}<small>Gets ${K(sent)}</small></span><span class="v${l.cctOffsetK ? " on" : ""}">${signed(l.cctOffsetK ?? 0)}</span><span class="mini-step"><button class="btn sq" aria-label="${esc(l.name)} warmer">${icon("minus")}</button><button class="btn sq" aria-label="${esc(l.name)} cooler">${icon("plus")}</button></span></li>`;
		})
		.join("");
	return `<div class="scrim"></div><aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg">${icon("tune")}</span><div><h2 id="sheet-h">Match colours</h2><p class="faint">${esc(room.name)} · all lights asked for ${K(room.matchK)}</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
<p class="help">Look at the lights together. Nudge any that look off until they match. Each step is 25 K and is sent straight away.</p>
<ul class="match">${rows}</ul>
<p class="live">${icon("ok")}<span>Saved as you go · Floor lamp sent 2 s ago</span></p>
<p class="faint foot">Offsets are measured at ${K(REF_K)} and shift the whole curve by the same mired step. Colour holds are left alone.</p></aside>`;
}

export function status(m) {
	const p = m.profile ?? defaults;
	const now = target(p, m.minute, m.sun, m.switches.sleep);
	const ms = moments(p, m.sun);
	const upcoming = ms.filter((x) => x.at > m.minute);
	const momentRows = (
		upcoming.length ? upcoming : [{ ...ms[0], label: "Sunrise tomorrow" }]
	)
		.map(
			(x, i) =>
				`<li${i ? "" : ' class="next"'}><span>${x.label}</span><span class="in">${upcoming.length ? `in ${span(x.at - m.minute)}` : ""}</span><time>${hhmm(x.at)}</time></li>`,
		)
		.join("");
	const banners = (m.banners ?? [])
		.map(
			(b) =>
				`<div class="banner ${b.kind}">${b.icon ? icon(b.icon) : ""}<div>${b.html}</div></div>`,
		)
		.join("");
	const gmode = m.switches.pause
		? "paused"
		: m.switches.sleep
			? "sleep"
			: "following";
	const gopen = m.menu === "all";
	const gmenu = modeMenu(
		"all",
		gmode,
		[
			["following", "Following", "Each room uses its own mode"],
			["sleep", "Sleep everywhere", "Every room uses the sleep target"],
			["paused", "Pause everything", "Gnomon sends nothing"],
		],
		"",
		gopen,
	);
	const nowCard = `<section class="card now" aria-labelledby="now-h"><h2 id="now-h" class="sr">Curve now</h2><div class="now-time"><span>${m.dateLabel}</span><time>${hhmm(m.minute)}</time><span>${phase(p, m.sun, m.minute)}</span></div><div class="now-values">${swatch(now.kelvin, "lg")}<span class="big">${Math.round(now.brightnessPct)}<small>%</small></span><span class="big">${fmtK(now.kelvin)}<small>K</small></span></div><p class="phase">Curve target for the <b>${esc(m.profileName ?? "day")}</b> profile</p><div class="daystrip"><div class="chart" id="strip"></div><div class="kstrip" id="kstrip"></div></div><ul class="moments" aria-label="Coming up">${momentRows}</ul><div class="global"><span>All rooms</span><div class="menu-wrap">${modeButton("all", gmode, "All rooms", gopen)}${gmenu}</div></div></section>`;
	const events = `<section class="card" aria-labelledby="ev-h"><div class="card-head"><h2 id="ev-h">Recent</h2><a href="timeline.html${theme ? `?theme=${theme}` : ""}">Today’s timeline</a></div>${m.events.length ? `<ul class="events">${m.events.map((e) => `<li><time>${e.at}</time>${icon(e.icon, e.icon)}<span>${e.text}${e.why ? `<small>${e.why}</small>` : ""}</span></li>`).join("")}</ul>` : '<p class="faint">Nothing yet.</p>'}</section>`;
	// Pre-compute each light's status line for the sheet.
	let sheet = "";
	for (const r of m.rooms)
		for (const l of r.lights) {
			if (m.sheet === `${r.id}/${l.name}`) {
				const tmp = document.createElement("div");
				tmp.innerHTML = lightRow(l, r, m);
				l._st = [...tmp.querySelectorAll(".st, .st-more")]
					.map((e) => e.outerHTML)
					.join("");
				sheet = lightSheet(l, r, m);
			}
		}
	if (m.match)
		sheet = matchSheet(
			m.rooms.find((r) => r.id === m.match),
			m,
		);
	const rooms = m.rooms.length
		? m.rooms.map((r) => roomCard(r, m)).join("")
		: m.emptyRooms;
	document.body.innerHTML = `${appbar("status", m.conn)}<main class="status"><div class="side-now stack">${banners}${nowCard}</div><div class="rooms stack">${rooms}</div><div class="side-events">${events}</div></main>${sheet}`;
	if (sheet) document.body.classList.add("has-sheet");
	const strip = document.getElementById("strip");
	const pts = [];
	for (let t = 0; t <= 1440; t += 10)
		pts.push([t, target(p, t, m.sun).brightnessPct]);
	chart(strip, {
		height: 64,
		yMin: 0,
		yMax: 100,
		yTicks: [0, 100],
		fmtY: (v) => `${v}%`,
		series: [{ cls: "s-curve", pts, area: true }],
		vlines: ms.map((x) => ({ at: x.at })),
		now: m.minute,
		label: "Brightness through the day",
		tip: (t) => {
			const v = target(p, t, m.sun);
			return `<b>${hhmm(t)}</b> · ${Math.round(v.brightnessPct)}% · ${fmtK(v.kelvin)} K`;
		},
	});
	kstrip(document.getElementById("kstrip"), (t) => target(p, t, m.sun).kelvin);
	// Mock interactions: open and close menus, pick a mode, step calibration.
	document.addEventListener("click", (ev) => {
		// Real build: picking a mode POSTs the switch change; the button shows
		// busy until the retained state echoes back.
		const b = ev.target.closest(".mode");
		if (ev.target.closest(".menu")) return;
		for (const w of document.querySelectorAll(".menu-wrap")) {
			const open =
				b && w === b.parentElement && w.querySelector(".menu").hidden;
			w.querySelector(".menu").hidden = !open;
			w.querySelector(".mode").setAttribute(
				"aria-expanded",
				String(Boolean(open)),
			);
		}
	});
	const range = document.querySelector(".cal-range");
	if (range) {
		const step = (d) => {
			range.value = Number(range.value) + d;
			range.dispatchEvent(new Event("input"));
		};
		const [w, c] = document.querySelectorAll(".stepper .btn");
		w.onclick = () => step(-25);
		c.onclick = () => step(25);
		range.addEventListener("input", () => {
			const v = Number(range.value);
			range.style.setProperty("--pos", `${((v + 500) / 1000) * 100}%`);
			range.setAttribute("aria-valuetext", signed(v));
			document.querySelector(".stepper output b").textContent = signed(v);
		});
	}
}

// ---------- Timeline report ----------
// Simulates a recorded day per light from a small spec, the way the
// renderer would read Decision rows: target, reported, overrides, sleep.
export function simulate(spec, sun, p = defaults) {
	const pts = { tb: [], rb: [], tk: [], rk: [] };
	const markers = [];
	const log = [];
	let lastB = null;
	let lastK = null;
	const inAny = (list, t) => (list ?? []).some(([a, b]) => t >= a && t < b);
	for (let t = 0; t <= 1440; t += 2) {
		const sleep = inAny(spec.sleep, t);
		const ov = {};
		for (const h of spec.holds ?? [])
			if (t >= h.from && t < h.to) ov[h.axis] = h.value;
		const want = target(p, t, sun, sleep, ov);
		pts.tb.push([t, want.brightnessPct]);
		// Calibrated lights are judged against the calibrated target, as the
		// reducer's desired.kelvin is. Colour holds stay absolute.
		const off = ov.kelvin == null ? (spec.cctOffsetAt?.(t) ?? 0) : 0;
		want.kelvin = calibrated(want.kelvin, off, spec.range ?? [2200, 6500]);
		pts.tk.push([t, want.kelvin]);
		const on = inAny(spec.on, t);
		if (!on) {
			pts.rb.push([t, null]);
			pts.rk.push([t, null]);
			lastB = null;
			continue;
		}
		const div = (spec.diverge ?? []).find((d) => t >= d.from && t < d.to);
		if (
			lastB == null ||
			Math.abs(want.brightnessPct - lastB) > 1.5 ||
			Math.abs(1e6 / want.kelvin - 1e6 / lastK) > 6
		) {
			if (!ov.brightnessPct || lastB == null) {
				if (lastB != null && !div) markers.push({ at: t, kind: "command" });
			}
			lastB = want.brightnessPct;
			lastK = want.kelvin;
		}
		pts.rb.push([t, div?.b ?? lastB]);
		pts.rk.push([t, spec.noColour ? null : (div?.k ?? lastK)]);
	}
	for (const e of spec.events ?? []) {
		markers.push(e);
		log.push(e);
	}
	log.sort((a, b) => a.at - b.at);
	return { pts, markers, log };
}
export function timeline(model, mode) {
	const problemsOnly = mode === "problems";
	const all = model.rooms.flatMap((r) => r.lights);
	const isProblem = (e) =>
		["late", "bad", "diff"].includes(e.kind) || e.problem;
	const total = all.reduce(
		(n, l) =>
			n + (l.events ?? []).filter(isProblem).length + (l.diverge?.length ?? 0),
		0,
	);
	const head = `<div class="report-head"><div><div class="meta"><span>Capture <code>${esc(model.file)}</code></span><span>${model.date} · local time</span><span>${model.frames} frames</span>${model.replay ? `<span>Replayed with <code>${esc(model.replay)}</code></span>` : ""}</div><h1>Day timeline</h1></div>${model.summary}</div>`;
	const tools = `<div class="toolbar"><div class="seg" role="group" aria-label="Show"><a href="timeline.html${theme ? `?theme=${theme}` : ""}" aria-current="${!problemsOnly}">All events</a><a href="timeline-problems.html${theme ? `?theme=${theme}` : ""}" aria-current="${problemsOnly}">Only problems <span class="count">${total}</span></a></div><nav class="jump" aria-label="Rooms">${model.rooms.map((r) => `<a href="#room-${r.id}">${esc(r.name)}</a>`).join("")}${model.diffs ? '<a href="#replay">Replay</a>' : ""}</nav></div>`;
	const legend = `<div class="legend"><span><i class="target"></i>Target</span><span><i class="reported"></i>Reported</span><span><i class="band hold"></i>Held</span><span><i class="band sleep"></i>Sleep</span>${problemsOnly ? '<span><i class="band bad"></i>Diverged</span>' : ""}<span>${icon("command")}Command</span><span>${icon("switch")}Switch</span><span>${icon("late")}Late report</span><span>${icon("bad")}Violation</span><span>${icon("diff")}Replay diff</span><span>${icon("cal")}Calibration</span></div>`;
	let body = "";
	const jobs = [];
	for (const r of model.rooms) {
		const cards = r.lights.map((l) => {
			const probs = (l.events ?? []).filter(isProblem);
			const nProb = probs.length + (l.diverge?.length ?? 0);
			const id = `${r.id}-${l.id}`;
			if (problemsOnly && !nProb)
				return `<div class="card ok-row"><b>${esc(l.name)}</b>${st("ok", "No problems", esc(l.summary))}</div>`;
			// Same status component as the status page, one per fact.
			const chips = [
				st("command", `${l.commands} commands`),
				l.holds?.length
					? st("hold", `${l.holds.length} hold${l.holds.length > 1 ? "s" : ""}`)
					: "",
				l.sleep?.length ? st("sleep", "Sleep") : "",
				l.cctOffsetK ? st("cal", `Calibrated ${signed(l.cctOffsetK)}`) : "",
				nProb
					? st("bad", `${nProb} problem${nProb > 1 ? "s" : ""}`)
					: st("ok", "No problems"),
			]
				.filter(Boolean)
				.map((c) => `<li>${c}</li>`)
				.join("");
			const evs = (
				problemsOnly ? (l.events ?? []).filter(isProblem) : (l.events ?? [])
			).concat(
				problemsOnly
					? (l.diverge ?? []).map((d) => ({
							at: d.from,
							kind: "bad",
							label: d.label,
							problem: true,
						}))
					: [],
			);
			evs.sort((a, b) => a.at - b.at);
			const logHtml = `<ul class="elog">${evs.map((e) => `<li class="${isProblem(e) ? "problem" : ""}"><time>${hhmm(e.at)}${e.sec ?? ""}</time>${icon(e.kind, e.kind)}<span>${e.label}</span></li>`).join("")}</ul>`;
			jobs.push({ id, l });
			return `<article class="card lightcard" id="l-${id}"><div class="lc-head"><div><h2>${esc(l.name)}</h2><p class="faint">${esc(l.caps)}</p></div><ul class="facts">${chips}</ul></div><div class="lc-charts"><h3>Brightness <span>%</span></h3><div class="chart" id="b-${id}"></div><h3>Colour temperature <span>K</span></h3><div class="chart" id="k-${id}"></div><div class="kstrip" id="s-${id}"></div><div id="r-${id}" style="margin-top:6px"></div></div><div class="lc-log">${problemsOnly ? logHtml : `<details open><summary>Events · ${evs.length}</summary>${logHtml}</details>`}</div></article>`;
		});
		body += `<section id="room-${r.id}"><div class="room-title"><h2>${esc(r.name)}</h2><span class="faint">${r.lights.length} lights</span></div>${cards.join("")}</section>`;
	}
	if (model.diffs)
		body += `<section id="replay"><div class="room-title"><h2>Replay differences</h2><span class="faint">${model.diffs.length} of ${model.frames} frames · ${model.violations} invariant violation</span></div><div class="diffs">${model.diffs.map((d) => `<article class="card${d.violation ? " violation" : ""}"><div class="card-head">${icon(d.violation ? "bad" : "diff")}<b>${hhmm(d.at)}${d.sec}</b><span>${esc(d.light)}</span><span class="spacer"></span><code class="faint">line ${d.line}</code></div><p class="diff-sum">${d.summary}</p><div class="diff-grid"><div class="was"><span class="lbl">Recorded</span>${d.was}</div><div class="now"><span class="lbl">Replay</span>${d.now}</div></div></article>`).join("")}</div></section>`;
	document.body.innerHTML = `${appbar("timeline", null)}${head}${tools}${legend}<main>${body}</main>`;
	for (const { id, l } of jobs) {
		const sim = simulate(l, model.sun);
		const bands = [
			...(l.holds ?? []).map((h) => ({
				from: h.from,
				to: h.to,
				cls: "b-hold",
			})),
			...(l.sleep ?? []).map(([a, b]) => ({ from: a, to: b, cls: "b-sleep" })),
			...(problemsOnly
				? (l.diverge ?? []).map((d) => ({
						from: d.from - 6,
						to: d.to + 6,
						cls: "b-bad",
					}))
				: []),
		];
		const tip = (t) => {
			const i = Math.round(t / 2);
			const tb = sim.pts.tb[i]?.[1];
			const rb = sim.pts.rb[i]?.[1];
			const tk = sim.pts.tk[i]?.[1];
			const rk = sim.pts.rk[i]?.[1];
			return `<b>${hhmm(t)}</b><br>Target ${Math.round(tb)}% · ${fmtK(tk)} K<br>Reported ${rb == null ? "off" : `${Math.round(rb)}% · ${fmtK(rk)} K`}`;
		};
		// In problems mode the reported line is dimmed except inside problem windows.
		const inProblem = (t) =>
			(l.diverge ?? []).some((d) => t >= d.from - 2 && t <= d.to + 2);
		const focus = (pts) => pts.map(([t, v]) => [t, inProblem(t) ? v : null]);
		const extra = (pts) =>
			problemsOnly ? [{ cls: "s-reported", pts: focus(pts) }] : [];
		const problemLines = problemsOnly
			? (l.events ?? [])
					.filter(isProblem)
					.map((e) => ({ at: e.at, cls: "vline-bad" }))
			: [];
		const pair = [];
		const sync = (t) => {
			for (const c of pair) hover(c.el, t, t == null ? null : tip(t));
		};
		pair.push(
			chart(document.getElementById(`b-${id}`), {
				height: 120,
				yMin: 0,
				yMax: 100,
				yTicks: [0, 50, 100],
				axis: false,
				bands,
				vlines: problemLines,
				series: [
					{
						cls: "s-target",
						pts: sim.pts.tb,
						label: "Target",
						dim: problemsOnly,
					},
					{
						cls: "s-reported",
						pts: sim.pts.rb,
						label: "Reported",
						labelDy: 14,
						dim: problemsOnly,
					},
					...extra(sim.pts.rb),
				],
				label: `${l.name} brightness`,
				tip,
				onHover: sync,
			}),
		);
		pair.push(
			chart(document.getElementById(`k-${id}`), {
				height: 120,
				yMin: 2000,
				yMax: 6000,
				yTicks: [2000, 4000, 6000],
				fmtY: (v) => `${v / 1000}k`,
				bands,
				vlines: problemLines,
				series: [
					{ cls: "s-target", pts: sim.pts.tk, dim: problemsOnly },
					{ cls: "s-reported", pts: sim.pts.rk, dim: problemsOnly },
					...extra(sim.pts.rk),
				],
				label: `${l.name} colour temperature`,
				tip,
				onHover: sync,
			}),
		);
		kstrip(
			document.getElementById(`s-${id}`),
			(t) => sim.pts.tk[Math.round(t / 2)]?.[1] ?? 2700,
		);
		rail(
			document.getElementById(`r-${id}`),
			sim.markers
				.map((k) => ({
					...k,
					dim: problemsOnly && !isProblem(k),
				}))
				.concat(
					problemsOnly
						? (l.diverge ?? []).map((d) => ({
								at: d.from,
								kind: "bad",
								label: d.label,
							}))
						: [],
				),
		);
	}
}
