import { expect, test } from "bun:test";
import { calibrated as core } from "../src/core";
import { legacy } from "../src/core/calibration";
import { coalesce } from "../src/service/ui/coalesce";
import {
	calibrated,
	calibrationLimit,
	holdSource,
	kelvinRGB,
	modeSince,
	offsetWord,
	roomName,
} from "../src/service/ui/format";
import { href, parse } from "../src/service/ui/route";
import { Clock } from "../src/sim";

function rgb(k: number) {
	const m = kelvinRGB(k).match(/^rgb\((\d+) (\d+) (\d+)\)$/);
	if (!m) throw Error(`not rgb: ${kelvinRGB(k)}`);
	return [Number(m[1]), Number(m[2]), Number(m[3])] as const;
}

test("kelvin swatches run warm to cool and stay light", () => {
	let last = rgb(1000);
	for (let k = 1100; k <= 10000; k += 100) {
		const [r, g, b] = rgb(k);
		// Blue never falls and red never rises as the colour cools.
		expect(b).toBeGreaterThanOrEqual(last[2]);
		expect(r).toBeLessThanOrEqual(last[0]);
		// Blended toward white: never darker than the blend floor.
		for (const c of [r, g, b]) {
			expect(c).toBeGreaterThanOrEqual(97);
			expect(c).toBeLessThanOrEqual(255);
		}
		last = [r, g, b];
	}
	const warm = rgb(2200);
	expect(warm[0]).toBeGreaterThan(warm[2]);
	const cool = rgb(9000);
	expect(cool[2]).toBeGreaterThan(cool[0]);
});

test("the page's calibration is the reducer's", () => {
	expect(calibrated).toBe(core);
	expect(calibrated(2700, legacy(-150), [2000, 6500])).toBeCloseTo(2550, 6);
});

test("the bulb limit says which end and where the correction returns", () => {
	expect(calibrationLimit(2700, legacy(-150), [2000, 6500])).toBeNull();
	const warm = calibrationLimit(2200, legacy(-100), [2200, 4000]);
	expect(warm?.end).toBe("warmest");
	expect(warm?.gets).toBeCloseTo(2200, 6);
	// At the return point the full correction just fits.
	const back = warm?.returns ?? 0;
	expect(calibrated(back, legacy(-100), [2200, 4000])).toBeCloseTo(2200, 3);
	expect(Math.round(back / 10) * 10).toBe(2270);
	const cool = calibrationLimit(6000, legacy(300), [2200, 6500]);
	expect(cool?.end).toBe("coolest");
	expect(calibrated(cool?.returns ?? 0, legacy(300), [2200, 6500])).toBeCloseTo(
		6500,
		3,
	);
	// Across anchors, the return point is where the blend just fits.
	const blend = { 2200: { warmthK: -100 }, 3500: { warmthK: -300 } };
	const multi = calibrationLimit(2300, blend, [2200, 4000]);
	expect(multi?.end).toBe("warmest");
	expect(calibrated(multi?.returns ?? 0, blend, [2200, 4000])).toBeCloseTo(
		2200,
		3,
	);
	expect(offsetWord(-150)).toBe("Runs cool");
	expect(offsetWord(25)).toBe("Runs warm");
	expect(offsetWord(0)).toBe("Not calibrated");
});

test("hold sources use the config name, else the kind", () => {
	expect(holdSource({ by: "living_room_remote", source: "remote" })).toBe(
		"Living room remote",
	);
	expect(holdSource({ by: "deskSwitch", source: "remote" })).toBe(
		"Desk switch",
	);
	expect(holdSource({ by: null, source: "remote" })).toBe("remote");
	expect(holdSource({ by: null, source: "external" })).toBe(
		"set outside Gnomon",
	);
	expect(roomName("living-room")).toBe("Living room");
});

test("mode since-times read in local time", () => {
	const at = Date.UTC(2026, 11, 22, 22, 30);
	expect(modeSince({ mode: "sleep", since: at }, 0)).toBe("sleep since 22:30");
	expect(modeSince({ mode: "paused", since: at }, -300)).toBe(
		"paused since 17:30",
	);
	expect(modeSince({ mode: "sleep", since: null }, 0)).toBe("sleep");
});

test("writes coalesce to the newest value, a few per second", async () => {
	const clock = new Clock();
	const sent: [number, number][] = [];
	let answer: (() => void) | undefined;
	const w = coalesce<number>(
		(v) => {
			sent.push([clock.now, v]);
			return new Promise<void>((ok) => {
				answer = ok;
			});
		},
		250,
		(run, ms) => clock.at(clock.now + ms, run),
	);
	// A slider dragged through 40 steps over two seconds.
	for (let i = 1; i <= 40; i++) clock.at(i * 50, () => w.push(i * -25));
	for (let t = 0; t <= 2000; t += 50) {
		clock.until(t);
		// Each write is answered 100 ms after it goes out.
		const last = sent.at(-1);
		if (answer && last && clock.now - last[0] >= 100) {
			const done = answer;
			answer = undefined;
			done();
			await Promise.resolve();
			await Promise.resolve();
		}
	}
	clock.until(3000);
	answer?.();
	await Promise.resolve();
	await Promise.resolve();
	clock.until(4000);
	expect(sent.length).toBeLessThanOrEqual(2000 / 250 + 1);
	expect(sent.length).toBeGreaterThan(2);
	expect(sent.at(-1)?.[1]).toBe(-1000);
	// Never closer together than the gap.
	for (let i = 1; i < sent.length; i++)
		expect(
			(sent[i]?.[0] ?? 0) - (sent[i - 1]?.[0] ?? 0),
		).toBeGreaterThanOrEqual(250);
	expect(w.pending).toBe(false);
});

test("a single step waits the gap, then sends once", () => {
	const clock = new Clock();
	const sent: number[] = [];
	const w = coalesce<number>(
		(v) => {
			sent.push(v);
			return Promise.resolve();
		},
		250,
		(run, ms) => clock.at(clock.now + ms, run),
	);
	w.push(-25);
	clock.until(200);
	expect(sent).toEqual([]);
	clock.until(250);
	expect(sent).toEqual([-25]);
});

test("sheets are part of the hash", () => {
	expect(parse("#/status/light/Ceiling%20light")).toEqual({
		route: "status",
		sheet: { kind: "light", id: "Ceiling light" },
	});
	expect(parse("#/status/match/living_room").sheet).toEqual({
		kind: "match",
		room: "living_room",
	});
	expect(parse("#/timeline/light/x")).toEqual({
		route: "timeline",
		sheet: null,
	});
	expect(parse("#/status/light/%E0")).toEqual({ route: "status", sheet: null });
	expect(href({ kind: "light", id: "A/B" })).toBe("#/status/light/A%2FB");
	expect(parse(href({ kind: "light", id: "A/B" })).sheet).toEqual({
		kind: "light",
		id: "A/B",
	});
});
