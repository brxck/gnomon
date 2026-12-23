import type { Config } from "../core/config";
import type { Sun } from "../curve";
import { logger } from "./logger";

// NOAA fractional year approximation at solar noon. Longitude is east-positive.
function solar(
	day: number,
	latitude: number,
	longitude: number,
	offset: (at: number) => number,
): Sun {
	const year = new Date(day).getUTCFullYear();
	const start = Date.UTC(year, 0, 1);
	const g = (2 * Math.PI * (day - start)) / (Date.UTC(year + 1, 0, 1) - start);
	const { sin, cos, acos, tan } = Math;
	const equation =
		229.18 *
		(0.000075 +
			0.001868 * cos(g) -
			0.032077 * sin(g) -
			0.014615 * cos(2 * g) -
			0.040849 * sin(2 * g));
	const decl =
		0.006918 -
		0.399912 * cos(g) +
		0.070257 * sin(g) -
		0.006758 * cos(2 * g) +
		0.000907 * sin(2 * g) -
		0.002697 * cos(3 * g) +
		0.00148 * sin(3 * g);
	const rad = Math.PI / 180,
		lat = latitude * rad;
	const angle =
		cos(90.833 * rad) / (cos(lat) * cos(decl)) - tan(lat) * tan(decl);
	const noon = 720 - 4 * longitude - equation,
		half = (4 * acos(Math.max(-1, Math.min(1, angle)))) / rad;
	function local(minutes: number) {
		const utc = day + minutes * 60000;
		// Pick the solar cycle on this civil date across the date line.
		const shift = Math.round((720 - noon - offset(utc)) / 1440);
		return Math.round(minutes + shift * 1440 + offset(utc + shift * 86400000));
	}
	const geometry = {
		noon: local(noon),
		base: sin(lat) * sin(decl),
		amplitude: cos(lat) * cos(decl),
		latitude,
		declination: decl / rad,
	};
	if (angle <= -1) return { sunrise: 0, sunset: 1440, geometry };
	if (angle >= 1) return { sunrise: 720, sunset: 720, geometry };
	return { sunrise: local(noon - half), sunset: local(noon + half), geometry };
}

export function clock(
	{
		latitude,
		longitude,
		timezone,
	}: Pick<Config, "latitude" | "longitude" | "timezone">,
	env: Record<string, string | undefined> = process.env,
) {
	const timeZone = timezone ?? env["TZ"];
	if (!timeZone) throw Error("Set timezone or TZ");
	const format = new Intl.DateTimeFormat("en-US", {
		timeZone,
		year: "numeric",
		month: "numeric",
		day: "numeric",
		hour: "numeric",
		minute: "numeric",
		hourCycle: "h23",
	});
	function offset(at: number) {
		const p = Object.fromEntries(
			format.formatToParts(at).map((x) => [x.type, Number(x.value)]),
		);
		return (
			Date.UTC(
				Number(p["year"]),
				Number(p["month"]) - 1,
				Number(p["day"]),
				Number(p["hour"]),
				Number(p["minute"]),
			) /
				60000 -
			Math.floor(at / 60000)
		);
	}
	let fixed: Sun | undefined;
	if (env["SUNRISE"] !== undefined || env["SUNSET"] !== undefined) {
		const sunrise = Number(env["SUNRISE"]),
			sunset = Number(env["SUNSET"]);
		if (
			!env["SUNRISE"]?.trim() ||
			!(0 <= sunrise && sunrise < sunset && sunset <= 1440)
		)
			throw Error("Set both SUNRISE and SUNSET in local minutes");
		fixed = { sunrise, sunset };
	} else if (latitude === undefined || longitude === undefined)
		throw Error("Set latitude and longitude");
	let previous: number | undefined, date: number | undefined, sun: Sun;
	return (at: number) => {
		const delta = offset(at);
		if (delta !== previous)
			logger.info(timeZone, "UTC offset (minutes)", delta);
		previous = delta;
		const local = (Math.floor(at / 60000) + delta) * 60000;
		const day = Math.floor(local / 86400000) * 86400000;
		if (date !== day) {
			sun = fixed ?? solar(day, Number(latitude), Number(longitude), offset);
			date = day;
		}
		return { minute: (local - day) / 60000, sun };
	};
}
