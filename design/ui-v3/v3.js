// v3 flourishes shared by the mocks: day strips, the sun-following mark,
// the horizon band, glowing swatches, ticking values and the page warmth.
// Everything renders from plain values, so the build can port it to the
// server-rendered HTML in src/ui/ and keep only the scrubber in the browser.
import { solar } from "./curve.js";

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pad = (n) => String(n).padStart(2, "0");

// Colour temperature → strip fill on the warm palette: deep orange when warm,
// pale peach when cool. This is an encoding, not the light's real colour.
export const kfill = (k) =>
	`color-mix(in oklab, var(--k-warm), var(--k-cool) ${Math.round(clamp((k - 2200) / 3300, 0, 1) * 100)}%)`;

// The light's actual colour, unblended, for the swatch glow.
export function kelvinGlow(k) {
	const t = k / 100;
	const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
	const g =
		t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755;
	const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
	const c = (x) => Math.round(clamp(x, 0, 255));
	return `rgb(${c(r)} ${c(g)} ${c(b)})`;
}

// Bucket a simulated day (2-minute samples from simulate()) into 24 hours.
// Past hours carry what the light reported; future hours carry the curve.
export function hours(sim, now = 1440, { colour = true } = {}) {
	const out = [];
	for (let h = 0; h < 24; h++) {
		const from = h * 30;
		const rows = [];
		for (let i = from; i < from + 30; i++) rows.push(i);
		const avg = (key, pick = (v) => v) => {
			const vs = rows
				.map((i) => sim.pts[key][i]?.[1])
				.filter((v) => v != null)
				.map(pick);
			return vs.length ? vs.reduce((a, b) => a + b, 0) / vs.length : null;
		};
		const onShare =
			rows.filter((i) => sim.pts.rb[i]?.[1] != null).length / rows.length;
		const end = (h + 1) * 60;
		const past = end <= now;
		const partNow = !past && h * 60 < now;
		out.push({
			h,
			past,
			partNow,
			// Mired average keeps the colour mean perceptual.
			b: onShare >= 0.25 ? avg("rb") : null,
			k: colour && onShare >= 0.25 ? 1e6 / avg("rk", (k) => 1e6 / k) : null,
			tb: avg("tb"),
			tk: colour ? 1e6 / avg("tk", (k) => 1e6 / k) : null,
		});
	}
	return out;
}

// One day strip: 24 hourly bars, height = brightness, fill = colour
// temperature. Bands (held, paused, sleep, offline, problem) sit behind the
// bars; ticks mark events; the now line and the preview line run through.
// x is in minutes (0–1440), so every strip on a page lines up on one axis.
export function dayStrip(o) {
	const H = 100;
	const top = 6;
	const y = (b) => H - Math.max(b > 0 ? 3 : 0, (b / 100) * (H - top));
	let s = "";
	for (const band of o.bands ?? [])
		s += `<rect class="bd ${band.cls}" x="${band.from}" y="0" width="${Math.max(4, band.to - band.from)}" height="${H}"/>`;
	s += `<line class="base" x1="0" x2="1440" y1="${H - 0.5}" y2="${H - 0.5}"/>`;
	for (const v of o.hours) {
		const x = v.h * 60 + 5;
		const future = !v.past && !v.partNow;
		const b = future ? v.tb : v.b;
		const k = future ? v.tk : v.k;
		if (b != null) {
			const fill = k == null ? "var(--k-none)" : kfill(k);
			s += `<rect class="hb${future ? " fut" : ""}${v.bad ? " badbar" : ""}" x="${x}" y="${y(b)}" width="50" height="${H - y(b)}" style="fill:${fill}"/>`;
		}
		if (o.target !== false && v.tb != null && !future && v.b != null)
			s += `<rect class="tgt" x="${x}" y="${y(v.tb)}" width="50" height="${H - y(v.tb)}"/>`;
	}
	for (const t of o.ticks ?? [])
		s += `<line class="tick t-${t.kind}" x1="${t.at}" x2="${t.at}" y1="0" y2="16"/>`;
	if (o.now != null)
		s += `<line class="nowline" x1="${o.now}" x2="${o.now}" y1="0" y2="${H}"/>`;
	if (o.preview != null)
		s += `<line class="pvline" x1="${o.preview}" x2="${o.preview}" y1="0" y2="${H}"/>`;
	return `<svg class="dstrip${o.cls ? ` ${o.cls}` : ""}" viewBox="0 0 1440 ${H}" preserveAspectRatio="none" role="img" aria-label="${o.label ?? "Today"}">${s}</svg>`;
}

// Sun row: bar height is elevation above the horizon, fill the curve colour.
export function sunStrip(sun, kelvinAt, o = {}) {
	const hs = [];
	for (let h = 0; h < 24; h++) {
		const el = solar(h * 60 + 30, sun).elevation;
		const b = el > 0 ? (el / 50) * 100 : null;
		hs.push({ h, past: true, b, k: kelvinAt(h * 60 + 30), tb: null });
	}
	return dayStrip({ ...o, hours: hs, target: false, label: "Sun elevation" });
}

export function axis(labels = "all") {
	const hs = Array.from({ length: 24 }, (_, h) => h);
	return `<div class="hours ${labels}" aria-hidden="true">${hs.map((h) => `<span>${pad(h)}</span>`).join("")}</div>`;
}

// Header mark: a sundial seen from above. The shadow is drawn away from the
// real solar azimuth (north up) and its length follows 1 / tan(elevation),
// so it is short at noon and long near sunrise and sunset. At night the dial
// rests with no shadow.
export function mark(minute, sun) {
	const { elevation, azimuth } = solar(minute, sun);
	const up = elevation > 0;
	const th = ((azimuth + 180) * Math.PI) / 180;
	const L = clamp(
		2.2 / Math.tan((Math.max(elevation, 1) * Math.PI) / 180),
		2.5,
		9.6,
	);
	const sx = 12 + L * Math.sin(th);
	const sy = 12 - L * Math.cos(th);
	const sa = (azimuth * Math.PI) / 180;
	const shadow = up
		? `<path class="m-shadow" d="M12 12L${sx.toFixed(2)} ${sy.toFixed(2)}" stroke-width="2.4" stroke-linecap="round"/><circle class="m-sun" cx="${(12 + 10 * Math.sin(sa)).toFixed(2)}" cy="${(12 - 10 * Math.cos(sa)).toFixed(2)}" r="1.9"/>`
		: "";
	const title = up
		? `Sun at ${Math.round(azimuth)}°, ${Math.round(elevation)}° up`
		: "Sun below the horizon";
	return `<svg class="mark${up ? "" : " night"}" viewBox="0 0 24 24" role="img" aria-label="${title}"><title>${title}</title><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M12 3.4v1.6M20.6 12h-1.6M12 20.6v-1.6M3.4 12h1.6" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" opacity=".55"/>${shadow}<path class="m-style" d="M12 12L12 6.2" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="1.5" class="m-hub"/></svg>`;
}

// Horizon band: the sky through the day, the sun's path above the horizon
// line, sunrise and sunset marked, and the sun where it is now.
export function horizon(minute, sun, o = {}) {
	const pts = [];
	for (let t = 0; t <= 1440; t += 10) {
		const el = solar(t, sun).elevation;
		pts.push(`${t},${clamp(36 - (el / 55) * 30, 3, 53).toFixed(1)}`);
	}
	const now = solar(minute, sun);
	const top = clamp(36 - (now.elevation / 55) * 30, 2, 54);
	const rise = sun.sunrise;
	const set = sun.sunset;
	const sky = `linear-gradient(90deg, var(--sky-night) 0%, var(--sky-night) ${((rise - 50) / 14.4).toFixed(1)}%, var(--sky-rise) ${(rise / 14.4).toFixed(1)}%, var(--sky-day) ${((rise + set) / 2 / 14.4).toFixed(1)}%, var(--sky-set) ${(set / 14.4).toFixed(1)}%, var(--sky-night) ${((set + 50) / 14.4).toFixed(1)}%, var(--sky-night) 100%)`;
	const hm = (m) => `${pad(Math.floor(m / 60))}:${pad(Math.round(m % 60))}`;
	const label = `${now.elevation > 0 ? `Sun ${Math.round(now.elevation)}° above the horizon` : `Sun ${Math.round(-now.elevation)}° below the horizon`}. Sunrise ${hm(rise)}, sunset ${hm(set)}.`;
	return `<div class="horizon${now.elevation > 0 ? " day" : ""}" role="img" aria-label="${label}"><div class="sky" style="background:${sky}"><svg viewBox="0 0 1440 56" preserveAspectRatio="none" aria-hidden="true"><line class="hz" x1="0" x2="1440" y1="36" y2="36"/><polyline class="path" points="${pts.join(" ")}"/><line class="hz-tick" x1="${rise}" x2="${rise}" y1="32" y2="40"/><line class="hz-tick" x1="${set}" x2="${set}" y1="32" y2="40"/></svg><span class="sun" style="left:${(minute / 14.4).toFixed(2)}%;top:${top.toFixed(1)}px"></span>${o.preview != null ? `<span class="sun ghost" style="left:${(o.preview / 14.4).toFixed(2)}%;top:${clamp(36 - (solar(o.preview, sun).elevation / 55) * 30, 2, 54).toFixed(1)}px"></span>` : ""}</div><div class="hz-lbl"><span style="left:${(rise / 14.4).toFixed(2)}%">↑ ${hm(rise)}</span><span style="left:${(set / 14.4).toFixed(2)}%">↓ ${hm(set)}</span></div></div>`;
}

// Page warmth: 0 when the curve is at its coolest, 1 at its warmest. Kept to
// a slight tint by the --bg-warm token; the CSS mixes at most 70 %.
export function warm(kelvin, [low, high] = [2200, 5500]) {
	document.documentElement.style.setProperty(
		"--warmth",
		clamp((high - kelvin) / (high - low), 0, 1).toFixed(2),
	);
}

// "Dark mode follows sunset": ?theme=sunset picks dark between sunset and
// sunrise. A real setting would store the choice; see NOTES.md.
export function sunsetTheme(minute, sun) {
	const p = new URLSearchParams(location.search).get("theme");
	if (p !== "sunset") return;
	const night = minute < sun.sunrise || minute >= sun.sunset;
	document.documentElement.dataset.theme = night ? "dark" : "light";
	document.documentElement.dataset.follows = "sunset";
}

// Values tick smoothly when they change. Honours prefers-reduced-motion.
const still = matchMedia("(prefers-reduced-motion: reduce)");
export function tick(el, to, fmt) {
	const from = Number(el.dataset.v ?? to);
	el.dataset.v = String(to);
	if (still.matches || from === to) {
		el.textContent = fmt(to);
		return;
	}
	const t0 = performance.now();
	const step = (t) => {
		const u = Math.min(1, (t - t0) / 320);
		const e = 1 - (1 - u) ** 3;
		el.textContent = fmt(from + (to - from) * e);
		if (u < 1 && el.dataset.v === String(to)) requestAnimationFrame(step);
	};
	requestAnimationFrame(step);
}
