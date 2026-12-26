import { expect, test } from "bun:test";
import fc from "fast-check";
import { type Calibration, deviceAt, TINT_DUV } from "../src/core/calibration";
import { kelvinToXy, tintedXy, xyToKelvin } from "../src/core/xy";
import { read } from "../src/service/offline";
import { type Header, type Input, session } from "../src/service/session";

const mired = (a: number, b: number) => Math.abs(1e6 / a - 1e6 / b);
// Duv of a point from the plain locus point at k, signed, in CIE 1960 uv.
function uv({ x, y }: { x: number; y: number }) {
	const d = -2 * x + 12 * y + 3;
	return { u: (4 * x) / d, v: (6 * y) / d };
}

test("tint moves white across the locus by its Duv, greener when positive", () => {
	for (const k of [1800, 2200, 3500, 5000, 6500]) {
		const base = uv(kelvinToXy(k, false));
		const green = uv(tintedXy(k, false, 0.005));
		const magenta = uv(tintedXy(k, false, -0.005));
		expect(Math.hypot(green.u - base.u, green.v - base.v)).toBeCloseTo(
			0.005,
			6,
		);
		expect(green.v).toBeGreaterThan(base.v);
		expect(magenta.v).toBeLessThan(base.v);
	}
	expect(tintedXy(2700, true, 0)).toEqual(kelvinToXy(2700, true));
});

test("a tint as small as 0.006 Duv already fails the plain locus check", () => {
	expect(xyToKelvin(tintedXy(2200, true, 0.02))).toBeUndefined();
	// Read against the tinted curve, it is white at its own kelvin.
	const echo = xyToKelvin(tintedXy(2200, true, 0.02), true, () => 0.02);
	expect(mired(echo ?? 0, 2200)).toBeLessThan(0.5);
});

test("tinted whites round-trip within half a mired step", () => {
	fc.assert(
		fc.property(
			fc.integer({ min: 1800, max: 6500 }),
			fc.integer({ min: -20, max: 20 }),
			fc.boolean(),
			(k, tint, redder) => {
				const duv = tint * TINT_DUV;
				const back = xyToKelvin(tintedXy(k, redder, duv), redder, () => duv);
				expect(back).toBeDefined();
				expect(mired(back ?? 0, k)).toBeLessThan(0.5);
			},
		),
		{ seed: 1488117701, examples: [[2931, -17, true]] },
	);
});

const sample = read(await Bun.file("examples/day.jsonl").text());
// The sample lamp as a colour strip with a calibration.
function header(
	calibration: Calibration,
	caps: Partial<Header["config"]["lights"][string]["capabilities"]> = {},
): Header {
	const h = structuredClone(sample.header);
	const lamp = h.config.lights["Lamp"];
	if (!lamp) throw Error("missing Lamp");
	lamp.capabilities = {
		...lamp.capabilities,
		colourModes: ["ct", "xy"],
		ctVia: "xy",
		...caps,
	};
	lamp.calibration = calibration;
	return h;
}
// The lamp on, with its own commands echoed back as its reports.
function echoing(h: Header) {
	const sent: Record<string, unknown>[] = [];
	let echo = true;
	let at = h.at;
	const s = session(h, (topic, value) => {
		if (topic !== "zigbee2mqtt/Lamp/set" || !value || typeof value !== "object")
			return;
		sent.push({ ...value });
		if (!echo) return;
		const v: Record<string, unknown> = { ...value };
		const report: Record<string, unknown> = { state: "ON" };
		if (typeof v["brightness"] === "number")
			report["brightness"] = v["brightness"];
		if (v["color"]) {
			report["color_mode"] = "xy";
			report["color"] = v["color"];
		}
		if (typeof v["color_temp"] === "number") {
			report["color_mode"] = "color_temp";
			report["color_temp"] = v["color_temp"];
		}
		queue.push(report);
	});
	const queue: Record<string, unknown>[] = [];
	function step(i: Input) {
		at += 100;
		s.run(at, i);
	}
	function settle(n = 40) {
		for (let i = 0; i < n; i++) {
			step({ type: "flush" });
			const r = queue.shift();
			if (r)
				step({
					type: "mqtt",
					topic: "zigbee2mqtt/Lamp",
					value: r,
					retained: false,
				});
		}
	}
	step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: {
			state: "ON",
			brightness: 100,
			color_mode: "xy",
			color: kelvinToXy(3000),
		},
		retained: false,
	});
	settle();
	return {
		c: s.c,
		sent,
		step,
		settle,
		at: () => at,
		wait(ms: number) {
			at += ms;
		},
		quiet() {
			echo = false;
		},
	};
}

test("Gnomon doesn't read its own tint or level as a manual change", () => {
	for (const tint of [-20, -6, 6, 20])
		for (const redderWhites of [true, false]) {
			const h = echoing(
				header(
					{ 2200: { tint, levelPct: 80 }, 5000: { tint: -tint, levelPct: 90 } },
					{ redderWhites },
				),
			);
			for (const minute of [300, 480, 720, 1080, 1200]) {
				h.step({ type: "tick", minute });
				h.settle();
			}
			const s = h.c.states.get("Lamp");
			expect(s?.overrides).toEqual({});
			const k = s?.confirmed?.kelvin ?? 0;
			expect(mired(k, s?.desired.kelvin ?? 0)).toBeLessThanOrEqual(0.5);
			expect(
				Math.abs(
					(s?.confirmed?.brightnessPct ?? 0) - (s?.desired.brightnessPct ?? 0),
				),
			).toBeLessThanOrEqual(0.5);
		}
});

test("tint is sent as xy and level scales brightness", () => {
	const h = echoing(header({ 2200: { tint: -5, levelPct: 50 } }));
	h.step({ type: "tick", minute: 1200 });
	h.settle();
	const s = h.c.states.get("Lamp");
	const last = h.sent.findLast((v) => v["color"]);
	const k = s?.desired.kelvin ?? 0;
	expect(last?.["color"]).toEqual(
		tintedXy(k, true, deviceAt(k, s?.calibration ?? {}).tint * TINT_DUV),
	);
	const b = h.sent.findLast((v) => typeof v["brightness"] === "number");
	expect(b?.["brightness"]).toBe(
		Math.max(1, Math.round((s?.desired.brightnessPct ?? 0) * 0.5 * 2.54)),
	);
});

test("a real colour still holds, and a remote's 50% still reads 50%", () => {
	const h = echoing(header({ 2200: { tint: 8, levelPct: 80 } }));
	h.quiet();
	h.wait(60000);
	// A hue set at the light.
	h.step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: {
			state: "ON",
			brightness: 100,
			color_mode: "xy",
			color: { x: 0.68, y: 0.31 },
		},
		retained: false,
	});
	expect(h.c.states.get("Lamp")?.overrides.kelvin?.source).toBe("report");
	// Brightness reported at 40% of full, with the light at 80%, is 50%.
	h.step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", brightness: Math.round(50 * 0.8 * 2.54) },
		retained: false,
	});
	expect(h.c.states.get("Lamp")?.confirmed?.brightnessPct).toBeCloseTo(50, 0);
});

test("brightness keeps its 1% floor through the level", () => {
	const h0 = header({ 2200: { levelPct: 50 } }, { ctVia: "ct" });
	const day = h0.config.profiles["day"];
	if (day) day.sleep = { kelvin: 2200, brightnessPct: 1 };
	const h = echoing(h0);
	h.step({ type: "mode", mode: "sleep" });
	h.settle();
	// A 1% target at half level sends 1/254, never 0, and reads back as 1%.
	expect(
		h.sent.findLast((v) => v["brightness"] !== undefined)?.["brightness"],
	).toBe(1);
	expect(h.c.states.get("Lamp")?.confirmed?.brightnessPct).toBe(1);
	expect(h.c.states.get("Lamp")?.overrides).toEqual({});
});

test("tint isn't sent as colour temperature", () => {
	const h = echoing(header({ 2200: { tint: 10 } }, { ctVia: "ct" }));
	h.step({ type: "tick", minute: 1200 });
	h.settle();
	expect(h.sent.some((v) => v["color"])).toBe(false);
	expect(h.c.states.get("Lamp")?.overrides).toEqual({});
});
test("in the extended band, tint goes out as xy and round-trips", () => {
	const h = echoing(
		header(
			{ 2200: { tint: -12, levelPct: 85 } },
			{ ctVia: "ct", extendWhite: true, kelvin: [2700, 6500] },
		),
	);
	h.step({ type: "tick", minute: 1200 });
	h.settle();
	const s = h.c.states.get("Lamp");
	expect(s?.desired.kelvin).toBeLessThan(2700);
	expect(
		h.sent.findLast((v) => v["color"] || v["color_temp"])?.["color"],
	).toBeDefined();
	expect(s?.overrides).toEqual({});
	expect(
		mired(s?.confirmed?.kelvin ?? 0, s?.desired.kelvin ?? 0),
	).toBeLessThanOrEqual(0.5);
});
