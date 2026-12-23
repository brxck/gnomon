// Port of src/curve for the mocks, plus the sun's azimuth (not in src yet).
export const defaults = {
	kelvin: [2200, 5500],
	sunrise: { offset: 0, earliest: 180, latest: 600 },
	sunset: { offset: 0, earliest: 840, latest: 1320 },
	bedtime: 1380,
	dimMinutes: 180,
	eveningPct: 20,
	sleep: { kelvin: 2200, brightnessPct: 5 },
	warmOnDim: false,
	fullDayElevation: 45,
};
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = (x) => {
	const u = clamp(x, 0, 1);
	return u * u * (3 - 2 * u);
};
const event = (t, w) => clamp(t + w.offset, w.earliest, w.latest);
// Sample sun geometry: latitude 40° and declination −1.2°, solar noon 12:08.
// sin(elevation) = base + amplitude · cos(hour angle), as in src/curve/solar.ts.
const LAT = 40;
const DEC = -1.2;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
export function geometry(sun) {
	return {
		noon: (sun.sunrise + sun.sunset) / 2,
		base: Math.sin(rad(LAT)) * Math.sin(rad(DEC)),
		amplitude: Math.cos(rad(LAT)) * Math.cos(rad(DEC)),
	};
}
export function elevation(minute, g) {
	const sine =
		g.base + g.amplitude * Math.cos(((minute - g.noon) * Math.PI) / 720);
	return deg(Math.asin(clamp(sine, -1, 1)));
}
// Azimuth in degrees clockwise from north. Not in src yet: the UI needs it
// for the mark's shadow (see NOTES.md, "Data the UI needs").
export function solar(minute, sun) {
	const g = geometry(sun);
	const el = elevation(minute, g);
	const h = rad((minute - g.noon) / 4);
	const az =
		deg(
			Math.atan2(
				Math.sin(h),
				Math.cos(h) * Math.sin(rad(LAT)) -
					Math.tan(rad(DEC)) * Math.cos(rad(LAT)),
			),
		) + 180;
	return { elevation: el, azimuth: (az + 360) % 360 };
}
// Port of target() in src/curve/solar.ts.
export function target(p, time, sun, sleep = false, overrides = {}) {
	if (sleep) return { ...p.sleep, ...overrides };
	const t = ((time % 1440) + 1440) % 1440;
	const rise = event(sun.sunrise, p.sunrise);
	const set = event(sun.sunset, p.sunset);
	const daylight = ease((t - rise) / 90) * ease((p.bedtime - t) / p.dimMinutes);
	const brightnessPct =
		overrides.brightnessPct ?? p.eveningPct + (100 - p.eveningPct) * daylight;
	const [low, high] = p.kelvin;
	const g = geometry(sun);
	const distance = ((t - g.noon + 2160) % 1440) - 720;
	const morning = distance < 0;
	const horizon = Math.abs((morning ? sun.sunrise : sun.sunset) - g.noon);
	const adjusted = clamp(morning ? g.noon - rise : set - g.noon, 1, 719);
	const elapsed = Math.abs(distance);
	const solarMinutes =
		elapsed <= adjusted
			? (elapsed * horizon) / adjusted
			: horizon + ((elapsed - adjusted) * (720 - horizon)) / (720 - adjusted);
	const degrees = elevation(g.noon + solarMinutes, g);
	const cool = ease((degrees + 6) / ((p.fullDayElevation ?? 45) + 6));
	const warmth = p.warmOnDim ? brightnessPct / 100 : 1;
	return {
		brightnessPct,
		kelvin: overrides.kelvin ?? Math.round(low + (high - low) * cool * warmth),
	};
}
