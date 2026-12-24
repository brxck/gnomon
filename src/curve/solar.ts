// Curve maths without schemas, so the browser bundle can import it.
import type { Profile, Values } from "./index";

export type Sun = {
	sunrise: number;
	sunset: number;
	geometry?: {
		noon: number;
		base: number;
		amplitude: number;
		// Degrees, for the azimuth. Older captures lack them.
		latitude?: number | undefined;
		declination?: number | undefined;
	};
};
export const clamp = (x: number, min: number, max: number) =>
	Math.max(min, Math.min(max, x));

function ease(x: number) {
	const u = clamp(x, 0, 1);
	return u * u * (3 - 2 * u);
}
function event(time: number, w: Profile["sunrise"]) {
	return clamp(time + w.offset, w.earliest, w.latest);
}

const rad = Math.PI / 180;
// A sun that is the same every day: it crosses the horizon at the given
// times, peaks at `peak` degrees halfway between them and is symmetric
// about that noon. No date or place, so no azimuth geometry either.
export function fixedSun(
	d: { sunrise: number; sunset: number },
	peak: number,
): Sun {
	const half = Math.max(1, (d.sunset - d.sunrise) / 2);
	const c = Math.cos((half * Math.PI) / 720);
	const amplitude = Math.sin(peak * rad) / (1 - c);
	return {
		sunrise: d.sunrise,
		sunset: d.sunset,
		geometry: { noon: d.sunrise + half, base: -amplitude * c, amplitude },
	};
}
const isFixed = (p: Profile) => p.day?.mode === "fixed";
// The sun a profile follows: today's, or its fixed day.
export function daySun(p: Profile, sun: Sun): Sun {
	return isFixed(p) ? fixedSun(p.day, p.fullDayElevation ?? 45) : sun;
}
// A profile's sunrise and sunset: the real ones moved by its windows, or
// its fixed times.
export function times(p: Profile, sun: Pick<Sun, "sunrise" | "sunset">) {
	if (isFixed(p)) return { sunrise: p.day.sunrise, sunset: p.day.sunset };
	return {
		sunrise: event(sun.sunrise, p.sunrise),
		sunset: event(sun.sunset, p.sunset),
	};
}

// Sine of elevation = sin(latitude) sin(declination) +
// cos(latitude) cos(declination) cos(hour angle).
export function elevation(minute: number, g: NonNullable<Sun["geometry"]>) {
	const sine =
		g.base + g.amplitude * Math.cos(((minute - g.noon) * Math.PI) / 720);
	return (Math.asin(clamp(sine, -1, 1)) * 180) / Math.PI;
}

export function target(
	p: Profile,
	time: number,
	today: Sun,
	sleep = false,
	overrides: Partial<Values> = {},
): Values {
	if (sleep) return { ...p.sleep, ...overrides };
	const t = ((time % 1440) + 1440) % 1440;
	const sun = daySun(p, today);
	const { sunrise: rise, sunset: set } = times(p, today);
	const daylight = ease((t - rise) / 90) * ease((p.bedtime - t) / p.dimMinutes);
	const brightnessPct =
		overrides.brightnessPct ?? p.eveningPct + (100 - p.eveningPct) * daylight;
	const [low, high] = p.kelvin;
	const g = sun.geometry;
	// Shift each horizon crossing to its configured time, fading the
	// correction away at noon and midnight. Polar days have no crossings.
	let degrees: number;
	if (g) {
		const distance = ((t - g.noon + 2160) % 1440) - 720;
		const morning = distance < 0;
		const horizon = Math.abs((morning ? sun.sunrise : sun.sunset) - g.noon);
		const adjusted = clamp(morning ? g.noon - rise : set - g.noon, 1, 719);
		const elapsed = Math.abs(distance);
		// Interpolate on either side of the horizon so even large offsets
		// cannot reverse the solar clock.
		const solarMinutes =
			sun.sunset - sun.sunrise >= 1440 || sun.sunset === sun.sunrise
				? elapsed
				: elapsed <= adjusted
					? (elapsed * horizon) / adjusted
					: horizon +
						((elapsed - adjusted) * (720 - horizon)) / (720 - adjusted);
		degrees = elevation(g.noon + solarMinutes, g);
	} else {
		// Fixed schedules and older recordings lack geographic information.
		degrees =
			45 * Math.sin(Math.PI * clamp((t - rise) / (set - rise), -0.5, 1.5));
	}
	const cool = ease((degrees + 6) / ((p.fullDayElevation ?? 45) + 6));
	const warmth = p.warmOnDim ? brightnessPct / 100 : 1;
	return {
		brightnessPct,
		kelvin: overrides.kelvin ?? Math.round(low + (high - low) * cool * warmth),
	};
}

// Where the sun is at a local minute: elevation above the horizon and
// azimuth clockwise from north, both in degrees. Azimuth needs the latitude
// and declination; without them, or without geometry at all, the sun is
// assumed to rise due east, set due west and cross the south at noon.
export function position(minute: number, sun: Sun) {
	const g = sun.geometry;
	if (g?.latitude !== undefined && g.declination !== undefined) {
		const h = ((minute - g.noon) / 4) * rad;
		const lat = g.latitude * rad,
			decl = g.declination * rad;
		const azimuth =
			Math.atan2(
				Math.sin(h),
				Math.cos(h) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat),
			) /
				rad +
			180;
		return { elevation: elevation(minute, g), azimuth: (azimuth + 360) % 360 };
	}
	const noon = g ? g.noon : (sun.sunrise + sun.sunset) / 2;
	const half = Math.max(1, (sun.sunset - sun.sunrise) / 2);
	const u = (minute - noon) / half;
	return {
		elevation: g
			? elevation(minute, g)
			: 45 * Math.sin((Math.PI / 2) * clamp(1 - Math.abs(u), -1, 1)),
		azimuth: (((180 + 90 * u) % 360) + 360) % 360,
	};
}
