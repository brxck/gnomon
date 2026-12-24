// Pure helpers for the day views: curve and sun at any minute from the
// served samples, hourly strip bars from a light's history, and what the
// house scrubber previews. No DOM here, so tests can call them directly.
import type { Profile } from "../../curve";
import { fixedSun, position } from "../../curve/solar";
import type { LightHistory } from "../history";
import type { Events, Status } from "../status";
import { hasColour, type Light, type Mode } from "./format";

export type Day = Status["day"];
export type Curve = Day["curves"][string];
const CURVE_STEP = 5;
const SUN_STEP = 10;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));

function lerp(list: number[], step: number, minute: number) {
	const x = clamp(minute, 0, 1440) / step;
	const i = Math.floor(x);
	const a = list[i] ?? list.at(-1) ?? 0;
	const b = list[i + 1] ?? a;
	return a + (b - a) * (x - i);
}
const miredCache = new WeakMap<Curve, number[]>();
// The curve at a minute, interpolated between samples. Colour interpolates
// in mireds, as the light does.
export function curveAt(c: Curve, minute: number) {
	let mireds = miredCache.get(c);
	if (!mireds) {
		mireds = c.kelvin.map((k) => 1e6 / k);
		miredCache.set(c, mireds);
	}
	return {
		brightnessPct: lerp(c.brightnessPct, CURVE_STEP, minute),
		kelvin: 1e6 / lerp(mireds, CURVE_STEP, minute),
	};
}
// The sun at a minute: elevation, and azimuth unwrapped across north.
export function sunAt(d: Day, minute: number) {
	const elevation = lerp(d.sun.elevation, SUN_STEP, minute);
	const x = clamp(minute, 0, 1440) / SUN_STEP;
	const i = Math.floor(x);
	const a = d.sun.azimuth[i] ?? 0;
	let b = d.sun.azimuth[i + 1] ?? a;
	if (b - a > 180) b -= 360;
	if (a - b > 180) b += 360;
	return { elevation, azimuth: (a + (b - a) * (x - i) + 360) % 360 };
}

// The day's sun as a profile sees it: today's, or its fixed day sampled
// like the service samples the real one.
const fixedDays = new WeakMap<Day, Map<string, Day>>();
export function sunDay(d: Day, p: Profile | undefined): Day {
	if (p?.day.mode !== "fixed") return d;
	const key = `${p.day.sunrise},${p.day.sunset},${p.fullDayElevation}`;
	const cache = fixedDays.get(d) ?? new Map<string, Day>();
	fixedDays.set(d, cache);
	const hit = cache.get(key);
	if (hit) return hit;
	const sun = fixedSun(p.day, p.fullDayElevation);
	const path = Array.from({ length: 1440 / SUN_STEP + 1 }, (_, i) =>
		position(i * SUN_STEP, sun),
	);
	const one = (x: number) => Math.round(x * 10) / 10;
	const next: Day = {
		...d,
		sunrise: sun.sunrise,
		sunset: sun.sunset,
		sun: {
			elevation: path.map((x) => one(x.elevation)),
			azimuth: path.map((x) => one(x.azimuth)),
		},
	};
	cache.set(key, next);
	return next;
}

// Colour temperature as a strip fill on the warm ramp: deep orange when
// warm, pale peach when cool. An encoding, not the light's real colour.
export const kfill = (k: number) =>
	`color-mix(in oklab, var(--k-warm), var(--k-cool) ${Math.round(clamp((k - 2200) / 3300, 0, 1) * 100)}%)`;
// The light's actual colour, unblended, for the swatch glow.
export function kelvinGlow(k: number) {
	const t = k / 100;
	const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
	const g =
		t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755;
	const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
	const c = (x: number) => Math.round(clamp(x, 0, 255));
	return `rgb(${c(r)} ${c(g)} ${c(b)})`;
}
// 0 when the curve is at its coolest, 1 at its warmest.
export const warmth = (k: number, [low, high]: readonly [number, number]) =>
	high > low ? clamp((high - k) / (high - low), 0, 1) : 0;

export type Bar = {
	h: number;
	// Past and current hours show what was reported; future ones the curve.
	future: boolean;
	b: number | null;
	k: number | null;
	tb: number | null;
	bad: boolean;
};
// Mean of an hour of the curve, colour in mireds.
function curveHour(c: Curve, h: number) {
	let b = 0,
		m = 0;
	for (let i = 0; i < 12; i++) {
		const v = curveAt(c, h * 60 + i * 5 + 2.5);
		b += v.brightnessPct;
		m += 1e6 / v.kelvin;
	}
	return { b: b / 12, k: 1e6 / (m / 12) };
}
// 24 bars for one light. Without a curve (the Timeline), future hours stay
// empty. Sleep uses the sleep target for the rest of the day.
export function bars(
	history: LightHistory | undefined,
	minute: number | null,
	o: {
		curve?: Curve | undefined;
		sleep?: Profile["sleep"] | undefined;
		colour: boolean;
	},
): Bar[] {
	const now = minute ?? 1440;
	const hours = new Map((history?.hours ?? []).map((x) => [x.h, x]));
	return Array.from({ length: 24 }, (_, h): Bar => {
		const future = h * 60 >= now;
		if (!future) {
			const x = hours.get(h);
			return {
				h,
				future,
				b: x?.b ?? null,
				k: o.colour ? (x?.k ?? null) : null,
				tb: x?.b != null ? x.tb : null,
				bad: x?.bad ?? false,
			};
		}
		const c = o.sleep
			? { b: o.sleep.brightnessPct, k: o.sleep.kelvin }
			: o.curve
				? curveHour(o.curve, h)
				: null;
		return {
			h,
			future,
			b: c?.b ?? null,
			k: c && o.colour ? c.k : null,
			tb: null,
			bad: false,
		};
	});
}
export type Band = { from: number; to: number; cls: string };
export type Tick = { at: number; kind: string };
const bandClass = {
	held: "held",
	paused: "held",
	sleep: "sl",
	offline: "gone",
} as const;
// A light's periods and events in minutes since its local midnight.
export function marks(history: LightHistory | undefined, minute: number) {
	if (!history) return { bands: [] as Band[], ticks: [] as Tick[] };
	const m = (at: number) => (at - history.day) / 60000;
	return {
		bands: history.periods.map((p) => ({
			from: Math.max(0, m(p.from)),
			to: p.to === null ? minute : Math.min(1440, m(p.to)),
			cls: bandClass[p.kind],
		})),
		ticks: history.events.map((e) => ({ at: m(e.at), kind: e.kind })),
	};
}

// What a light would show at a previewed time. Paused rooms and lights that
// are off, offline or waiting stay put; held axes keep their hold; staged
// lights show the colour they'd be staged at.
export type Preview = { b: number | null; k: number | null; same: boolean };
export function previewOf(
	l: Light,
	mode: Mode,
	at: { brightnessPct: number; kelvin: number },
): Preview {
	const hb = l.holds.find((h) => h.axis === "brightnessPct")?.value;
	const hk = l.holds.find((h) => h.axis === "kelvin")?.value;
	const colour = hasColour(l);
	if (
		mode === "paused" ||
		["paused", "off", "offline", "waiting"].includes(l.status)
	)
		return { b: null, k: null, same: true };
	if (l.status === "staged")
		return { b: null, k: colour ? at.kelvin : null, same: false };
	return {
		b: hb ?? at.brightnessPct,
		k: colour ? (hk ?? at.kelvin) : null,
		same: false,
	};
}
// The curve a room's lights get at a minute: its profile's, or the sleep
// target in sleep.
export function roomCurveAt(
	day: Day | null,
	profiles: Status["profiles"],
	room: Events["room"] | undefined,
	minute: number,
) {
	const p = room ? profiles[room.profile] : undefined;
	const c = room ? day?.curves[room.profile] : undefined;
	if (!p || !c) return null;
	return room?.mode === "sleep" ? p.sleep : curveAt(c, minute);
}
