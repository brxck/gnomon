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
const esc = (s) =>
	String(s).replace(
		/[&<>"]/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
	);

// Small icon set; each event kind has a shape as well as a colour.
const icons = {
	switch:
		'<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2"/>',
	command: '<path d="M8 3v10" stroke="currentColor" stroke-width="2"/>',
	hold: '<path d="M8 2l6 6-6 6-6-6z" fill="var(--hold)"/>',
	release:
		'<path d="M8 2l6 6-6 6-6-6z" fill="none" stroke="var(--hold)" stroke-width="1.6"/>',
	sleep:
		'<path d="M11.5 10.8A5.5 5.5 0 0 1 6 2.6a5.5 5.5 0 1 0 7.4 7.4 5.4 5.4 0 0 1-1.9.8z" fill="var(--sleep)"/>',
	late: '<path d="M8 2l6.5 11.5h-13z" fill="var(--warn)"/><path d="M8 6.5v3.5M8 11.6v.4" stroke="#1c1d1b" stroke-width="1.6"/>',
	bad: '<circle cx="8" cy="8" r="6.5" fill="var(--bad)"/><path d="M5.5 5.5l5 5m0-5l-5 5" stroke="#fff" stroke-width="1.7"/>',
	diff: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="var(--bad)" stroke-width="1.6"/><path d="M8 4.5l3.5 7h-7z" fill="none" stroke="var(--bad)" stroke-width="1.4"/>',
	power:
		'<path d="M8 2v6M4.6 4.4a5 5 0 1 0 6.8 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	off: '<circle cx="8" cy="8" r="5" fill="var(--line-strong)"/>',
	pause: '<path d="M5 3v10M11 3v10" stroke="currentColor" stroke-width="2.4"/>',
	stage:
		'<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2"/>',
	unavailable:
		'<path d="M3 3l10 10M2 6.5a9 9 0 0 1 12 0M4.5 9a5.5 5.5 0 0 1 7 0" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
};
export const icon = (k, label = "") =>
	`<svg class="ico" viewBox="0 0 16 16" ${label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"'}>${icons[k] ?? ""}</svg>`;

const NS = "http://www.w3.org/2000/svg";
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
				s += `<g transform="translate(${x(k.at) - 6} 5) scale(0.75)"${k.dim ? ' opacity="0.3"' : ""} style="color:var(--ink-2)"><title>${esc(`${hhmm(k.at)} ${k.label ?? ""}`)}</title>${icons[k.kind] ?? ""}</g>`;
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
	return `<header class="bar"><a class="brand" href="index.html">${mark}Gnomon</a>${conn ? `<span class="conn"><span class="dot${conn.ok ? "" : " off"}"></span>${esc(conn.text)}</span>` : ""}<nav aria-label="Screens">${nav.map(([k, t, h]) => `<a href="${h}"${k === current ? ' aria-current="page"' : ""}>${t}</a>`).join("")}</nav></header>`;
}
const sw = (label, on, kind = "", key = "") =>
	`<button class="switch" role="switch" aria-checked="${on}"${kind ? ` data-kind="${kind}"` : ""}${key ? ` data-key="${key}"` : ""}><span class="track"></span>${esc(label)}</button>`;

function lightRow(l, room, m) {
	const vals = (b, k) => `${Math.round(b)}% · ${fmtK(k)} K`;
	let what = "";
	let tag = "";
	let colour = l.kelvin;
	const cls = l.state;
	switch (l.state) {
		case "following":
			what = room.sleep ? "Following sleep light" : "Following the curve";
			if (room.paused || m.switches.pause) what = "Paused · left as it is";
			break;
		case "held": {
			const axes = l.held.map((h) =>
				h.axis === "brightness" ? "brightness" : "colour",
			);
			tag = `<span class="tag hold">${icon("hold")}Held · ${axes.join(" + ")}</span>`;
			const free = ["brightness", "colour"].filter((a) => !axes.includes(a));
			what = `Since ${l.held[0].since} · ${esc(l.held[0].by)}${free.length ? ` · ${free[0]} still follows` : ""}`;
			break;
		}
		case "staged":
			tag = `<span class="tag">${icon("stage")}Off · pre-staged</span>`;
			what = `Will turn on at ${fmtK(l.kelvin)} K`;
			break;
		case "off":
			tag = '<span class="tag">Off</span>';
			what = l.note ?? "Adapts when it turns on";
			colour = null;
			break;
		case "unavailable":
			tag = `<span class="tag warn">${icon("unavailable")}Unavailable</span>`;
			what = `Since ${l.since}${l.keeps ? ` · ${l.keeps} hold kept` : ""} · last seen ${vals(l.brightnessPct, l.kelvin)}`;
			colour = null;
			break;
		case "waiting":
			tag = '<span class="tag">Waiting</span>';
			what = "No report from the light yet";
			colour = null;
			break;
	}
	const right =
		l.state === "following" || l.state === "held"
			? `<span class="vals">${vals(l.brightnessPct, l.kelvin)}</span>`
			: `<span class="vals">${tag}</span>`;
	const head =
		l.state === "held"
			? `<span class="name">${esc(l.name)} ${tag}</span>`
			: `<span class="name">${esc(l.name)}</span>`;
	const sw2 = colour
		? `<span class="swatch" style="background:${kelvinRGB(colour)}" title="${fmtK(colour)} K"></span>`
		: '<span class="swatch" style="background:transparent;border-style:dashed"></span>';
	let detail = "";
	if (l.detail)
		detail = `<dl class="detail">${l.detail.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${b}</dd>`).join("")}</dl>`;
	return `<li class="light ${cls}${l.focus ? " focus" : ""}">${sw2}${head}${right}<span class="what">${what}</span>${detail}</li>`;
}
function roomCard(room, m) {
	const counts = { on: 0, held: 0, issue: 0 };
	for (const l of room.lights) {
		if (l.state === "following" || l.state === "held") counts.on++;
		if (l.state === "held") counts.held++;
		if (l.state === "unavailable") counts.issue++;
	}
	const sub = [
		`${room.lights.length} light${room.lights.length === 1 ? "" : "s"}, ${counts.on} on`,
		counts.held ? `${counts.held} held` : "",
		counts.issue ? `${counts.issue} unavailable` : "",
		room.sleep ? `sleep since ${room.sleepSince}` : "",
		room.paused ? "paused" : "",
	]
		.filter(Boolean)
		.join(" · ");
	const tag = room.sleep
		? `<span class="tag sleep">${icon("sleep")}Sleep</span>`
		: room.paused
			? `<span class="tag">${icon("pause")}Paused</span>`
			: "";
	return `<section class="card room${room.sleep ? " is-sleep" : ""}${room.paused ? " is-paused" : ""}" aria-labelledby="r-${room.id}"><div class="card-head"><h2 id="r-${room.id}">${esc(room.name)}</h2>${tag}<span class="room-sub">${sub}</span></div><div class="room-toggles">${sw("Sleep", room.sleep, "sleep", `sleep_${room.id}`)}${sw("Pause", room.paused, "", `adapt_${room.id}`)}</div><ul class="lights">${room.lights.map((l) => lightRow(l, room, m)).join("")}</ul></section>`;
}
export function status(m) {
	const p = m.profile ?? defaults;
	const now = target(p, m.minute, m.sun, m.globalSleepShown);
	const upcoming = moments(p, m.sun).filter((x) => x.at > m.minute);
	const nextLine = upcoming.length
		? upcoming
				.map(
					(x, i) =>
						`<li class="${i ? "" : "next"}"><span>${x.label}</span><span class="muted num">in ${span(x.at - m.minute)}</span><time>${hhmm(x.at)}</time></li>`,
				)
				.join("")
		: `<li class="next"><span>Sunrise tomorrow</span><time>${hhmm(moments(p, m.sun)[0].at)}</time></li>`;
	const banners = (m.banners ?? [])
		.map(
			(b) =>
				`<div class="banner ${b.kind}">${b.icon ? icon(b.icon) : ""}<div>${b.html}</div></div>`,
		)
		.join("");
	const nowCard = `<section class="card" aria-labelledby="now-h"><h2 id="now-h" class="sr">Curve now</h2><div class="now-time">${m.dateLabel} · <time>${hhmm(m.minute)}</time> · ${phase(p, m.sun, m.minute)}</div><div class="now-values"><span class="swatch lg" style="background:${kelvinRGB(now.kelvin)}"></span><span class="big">${Math.round(now.brightnessPct)}<small>%</small></span><span class="big">${fmtK(now.kelvin)}<small>K</small></span></div><div class="phase">Target for rooms on the <b>${esc(m.profileName ?? "day")}</b> profile</div><div class="daystrip"><div class="chart" id="strip"></div><div class="kstrip" id="kstrip"></div></div><ul class="upcoming" aria-label="Coming up">${nextLine}</ul><div class="global">${sw("Pause everything", m.switches.pause, "", "pause")}${sw("Sleep everywhere", m.switches.sleep, "sleep", "sleep")}</div></section>`;
	const events = `<section class="card" aria-labelledby="ev-h"><div class="card-head"><h2 id="ev-h">Recent</h2><span class="spacer"></span><a href="timeline.html" style="font-size:14px">Today’s timeline</a></div>${m.events.length ? `<ul class="events">${m.events.map((e) => `<li><time>${e.at}</time>${icon(e.icon, e.icon)}<span>${e.text}</span>${e.why ? `<span class="why">${e.why}</span>` : ""}</li>`).join("")}</ul>` : '<p class="muted" style="font-size:14px">Nothing yet.</p>'}</section>`;
	const rooms = m.rooms.length
		? m.rooms.map((r) => roomCard(r, m)).join("")
		: m.emptyRooms;
	document.body.innerHTML = `${appbar("status", m.conn)}<main class="status"><div class="side-now stack">${banners}${nowCard}</div><div class="rooms stack">${rooms}</div><div class="side-events">${events}</div></main>`;
	const strip = document.getElementById("strip");
	const pts = [];
	for (let t = 0; t <= 1440; t += 10)
		pts.push([t, target(p, t, m.sun).brightnessPct]);
	chart(strip, {
		height: 74,
		yMin: 0,
		yMax: 100,
		yTicks: [0, 100],
		fmtY: (v) => `${v}%`,
		series: [{ cls: "s-curve", pts, area: true }],
		vlines: moments(p, m.sun).map((x) => ({ at: x.at })),
		now: m.minute,
		label: "Brightness through the day",
		tip: (t) => {
			const v = target(p, t, m.sun);
			return `<b>${hhmm(t)}</b> · ${Math.round(v.brightnessPct)}% · ${fmtK(v.kelvin)} K`;
		},
	});
	kstrip(document.getElementById("kstrip"), (t) => target(p, t, m.sun).kelvin);
	for (const b of document.querySelectorAll(".switch"))
		b.addEventListener("click", () => {
			// Real build: POST /switch/<key> {on}; busy until the retained state echoes.
			b.setAttribute("aria-busy", "true");
			setTimeout(() => {
				b.setAttribute(
					"aria-checked",
					String(b.getAttribute("aria-checked") !== "true"),
				);
				b.removeAttribute("aria-busy");
			}, 350);
		});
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
	const head = `<div class="report-head"><div><div class="meta"><span>Capture <code>${esc(model.file)}</code></span><span>${model.date} · local time</span><span>${model.frames} frames</span>${model.replay ? `<span>Replayed with <code>${esc(model.replay)}</code></span>` : ""}</div><h1 style="margin-top:6px">Day timeline</h1></div>${model.summary}</div>`;
	const tools = `<div class="toolbar"><div class="seg" role="group" aria-label="Show"><a href="timeline.html${theme ? `?theme=${theme}` : ""}" aria-current="${!problemsOnly}">All events</a><a href="timeline-problems.html${theme ? `?theme=${theme}` : ""}" aria-current="${problemsOnly}">Only problems <span class="count">${total}</span></a></div><nav class="jump" aria-label="Rooms">${model.rooms.map((r) => `<a href="#room-${r.id}">${esc(r.name)}</a>`).join("")}${model.diffs ? '<a href="#replay">Replay</a>' : ""}</nav></div>`;
	const legend = `<div class="legend" style="margin:12px 0 0"><span><i class="target"></i>Target</span><span><i class="reported"></i>Reported</span><span><i class="band hold"></i>Held</span><span><i class="band sleep"></i>Sleep</span>${problemsOnly ? '<span><i class="band bad"></i>Diverged</span>' : ""}<span>${icon("command")}Command</span><span>${icon("switch")}Switch</span><span>${icon("late")}Late report</span><span>${icon("bad")}Violation</span><span>${icon("diff")}Replay diff</span></div>`;
	let body = "";
	const jobs = [];
	for (const r of model.rooms) {
		const cards = r.lights.map((l) => {
			const probs = (l.events ?? []).filter(isProblem);
			const nProb = probs.length + (l.diverge?.length ?? 0);
			const id = `${r.id}-${l.id}`;
			if (problemsOnly && !nProb)
				return `<div class="card ok-row">${icon("off")}<b>${esc(l.name)}</b><span>No problems · ${l.summary}</span></div>`;
			const chips = [
				`<span class="tag">${l.commands} commands</span>`,
				l.holds?.length
					? `<span class="tag hold">${icon("hold")}${l.holds.length} hold${l.holds.length > 1 ? "s" : ""}</span>`
					: "",
				l.sleep?.length
					? `<span class="tag sleep">${icon("sleep")}Sleep</span>`
					: "",
				nProb
					? `<span class="tag bad">${nProb} problem${nProb > 1 ? "s" : ""}</span>`
					: '<span class="tag good">No problems</span>',
			].join("");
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
			return `<article class="card lightcard" id="l-${id}"><div class="card-head"><h2>${esc(l.name)}</h2><span class="faint" style="font-size:13px">${esc(l.caps)}</span><span class="spacer"></span><div class="chips">${chips}</div></div><div class="lc-charts"><h3>Brightness <span>%</span></h3><div class="chart" id="b-${id}"></div><h3>Colour temperature <span>K</span></h3><div class="chart" id="k-${id}"></div><div class="kstrip" id="s-${id}"></div><div id="r-${id}" style="margin-top:6px"></div></div><div class="lc-log">${problemsOnly ? logHtml : `<details open><summary>Events · ${evs.length}</summary>${logHtml}</details>`}</div></article>`;
		});
		body += `<section id="room-${r.id}"><div class="room-title"><h2>${esc(r.name)}</h2><span class="faint" style="font-size:13px">${r.lights.length} lights</span></div>${cards.join("")}</section>`;
	}
	if (model.diffs)
		body += `<section id="replay"><div class="room-title"><h2>Replay differences</h2><span class="faint" style="font-size:13px">${model.diffs.length} of ${model.frames} frames · ${model.violations} invariant violation</span></div><div class="diffs">${model.diffs.map((d) => `<article class="card${d.violation ? " violation" : ""}"><div class="card-head">${icon(d.violation ? "bad" : "diff")}<b>${hhmm(d.at)}${d.sec}</b><span>${esc(d.light)}</span><span class="spacer"></span><code class="faint">line ${d.line}</code></div><p style="margin:8px 0 0;font-size:14px">${d.summary}</p><div class="diff-grid"><div class="was"><span class="lbl">Recorded</span>${d.was}</div><div class="now"><span class="lbl">Replay</span>${d.now}</div></div></article>`).join("")}</div></section>`;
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
