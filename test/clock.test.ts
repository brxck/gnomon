import { expect, spyOn, test } from "bun:test";
import { clock } from "../src/service/clock";

test("NOAA sunrise and sunset within five minutes of reference times", () => {
	for (const [latitude, timezone, date, rise, set] of [
		[0, "UTC", "2025-03-20", 364, 1091],
		[51.5, "Europe/London", "2025-06-21", 283, 1281],
	] as const) {
		const { sun } = clock(
			{ latitude, longitude: 0, timezone },
			{},
		)(Date.parse(date));
		expect(Math.abs(sun.sunrise - rise)).toBeLessThan(5);
		expect(Math.abs(sun.sunset - set)).toBeLessThan(5);
	}
});
test("local midnight updates sun using event offsets before the DST jump", () => {
	const read = clock(
		{ latitude: 40, longitude: -75 },
		{ TZ: "America/New_York" },
	);
	const log = spyOn(console, "info");
	try {
		const yesterday = read(Date.parse("2025-03-09T04:59Z"));
		const today = read(Date.parse("2025-03-09T05:00Z"));
		expect(today.minute).toBe(0);
		expect(today.sun.sunrise - yesterday.sun.sunrise).toBeGreaterThan(55);
		expect(read(Date.parse("2025-03-09T06:59Z")).minute).toBe(119);
		expect(read(Date.parse("2025-03-09T07:00Z"))).toEqual({
			...today,
			minute: 180,
		});
		expect(log.mock.calls.map((x) => x[2])).toEqual([-300, -240]);
	} finally {
		log.mockRestore();
	}
});
test("explicit zone and paired fixed override", () => {
	const fixed = { SUNRISE: "370", SUNSET: "1020" };
	expect(() => clock({}, fixed)).toThrow();
	expect(() => clock({ timezone: "UTC" }, {})).toThrow();
	expect(clock({ timezone: "UTC" }, fixed)(0).sun).toEqual({
		sunrise: 370,
		sunset: 1020,
	});
});
