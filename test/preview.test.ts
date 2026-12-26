import { expect, test } from "bun:test";
import type { Calibration } from "../src/core/calibration";
import { serve } from "../src/service/http";
import { read } from "../src/service/offline";
import { type Header, type Input, session } from "../src/service/session";

const sample = read(await Bun.file("examples/day.jsonl").text());
const minute = 60000;
function setup(calibration?: Calibration) {
	const h: Header = structuredClone(sample.header);
	const lamp = h.config.lights["Lamp"];
	if (!lamp) throw Error("missing Lamp");
	if (calibration) lamp.calibration = calibration;
	const sent: Record<string, unknown>[] = [];
	const s = session(h, (topic, value) => {
		if (topic === "zigbee2mqtt/Lamp/set" && value && typeof value === "object")
			sent.push({ ...value });
	});
	let at = h.at + 12 * 60 * minute;
	const step = (i: Input, ms = 100) => {
		at += ms;
		s.run(at, i);
	};
	const flush = () => {
		for (let i = 0; i < 5; i++) step({ type: "flush" });
	};
	step({ type: "tick", minute: 720 });
	step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", brightness: 254, color_temp: 200 },
		retained: false,
	});
	flush();
	return {
		...s,
		sent,
		step,
		flush,
		now: () => at,
		state: () => s.c.states.get("Lamp"),
	};
}

test("a preview shows the anchor at its brightness over a hold, then the hold comes back", () => {
	const h = setup({ 2200: { warmthK: -100, levelPct: 80 } });
	// A brightness hold set outside Gnomon.
	h.step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp/set",
		value: { brightness: 76 },
		retained: false,
	});
	h.flush();
	expect(h.state()?.overrides.brightnessPct?.value).toBeCloseTo(30, 0);
	h.sent.length = 0;
	h.step({
		type: "preview",
		lights: ["Lamp"],
		kelvin: 2200,
		brightnessPct: 60,
		until: h.now() + 10 * minute,
	});
	h.flush();
	// Calibrated: 2,200 K less 100 K, at 60% of an 80% level.
	expect(h.sent.at(-1)).toMatchObject({
		brightness: Math.round(60 * 0.8 * 2.54),
		color_temp: Math.round(1e6 / 2100),
	});
	expect(h.state()?.overrides.brightnessPct).toBeDefined();
	// Ticks inside the ten minutes keep it.
	h.step({ type: "tick", minute: 725 }, 5 * minute);
	h.flush();
	expect(h.state()?.preview).toBeDefined();
	h.sent.length = 0;
	h.step({ type: "tick", minute: 731 }, 6 * minute);
	h.flush();
	expect(h.state()?.preview).toBeUndefined();
	const back = h.sent.at(-1);
	expect(back?.["brightness"]).toBe(Math.round(30 * 0.8 * 2.54));
	expect(Number(back?.["color_temp"])).toBeCloseTo(
		1e6 / (h.state()?.desired.kelvin ?? 1),
		0,
	);
	expect(h.state()?.overrides.brightnessPct?.value).toBeCloseTo(30, 0);
});

test("a stop ends it at once, and a stop without one sends nothing", () => {
	const h = setup();
	h.sent.length = 0;
	h.step({ type: "preview", lights: ["Lamp"], stop: true });
	h.flush();
	expect(h.sent).toEqual([]);
	h.step({
		type: "preview",
		lights: ["Lamp"],
		kelvin: 5000,
		brightnessPct: 60,
		until: h.now() + 10 * minute,
	});
	h.flush();
	expect(h.sent.at(-1)).toMatchObject({ color_temp: 200, brightness: 152 });
	h.step({ type: "preview", lights: ["Lamp"], stop: true });
	h.flush();
	expect(h.state()?.preview).toBeUndefined();
	expect(h.sent.at(-1)?.["brightness"]).toBe(
		Math.round((h.state()?.desired.brightnessPct ?? 0) * 2.54),
	);
});

test("turning the light off or changing it by hand ends a preview", () => {
	const h = setup();
	const start = () =>
		h.step({
			type: "preview",
			lights: ["Lamp"],
			kelvin: 2200,
			brightnessPct: 60,
			until: h.now() + 10 * minute,
		});
	start();
	h.step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "OFF" },
		retained: false,
	});
	expect(h.state()?.preview).toBeUndefined();
	h.step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", brightness: 152, color_temp: 455 },
		retained: false,
	});
	start();
	h.step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp/set",
		value: { brightness: 20 },
		retained: false,
	});
	expect(h.state()?.preview).toBeUndefined();
});

test("a preview shows in a paused room", () => {
	const h = setup();
	h.step({ type: "mode", mode: "paused" });
	h.sent.length = 0;
	h.step({
		type: "preview",
		lights: ["Lamp"],
		kelvin: 2200,
		brightnessPct: 60,
		until: h.now() + 10 * minute,
	});
	h.flush();
	expect(h.sent.at(-1)).toMatchObject({ color_temp: 455, brightness: 152 });
});

test("/api/preview starts on colour lights that are on, with config's values", async () => {
	const h: Header = structuredClone(sample.header);
	h.config.calibration = {
		anchorsK: [2200, 5000],
		previewPct: 50,
		previewMinutes: 5,
	};
	const { c, run } = session(h, () => undefined);
	let at = h.at;
	const dispatch = (input: Input) => {
		at += 100;
		api.update(input, run(at, input).decisions);
	};
	const api = await serve(c, dispatch, h.minute, { port: 0 });
	const put = (body: unknown) =>
		fetch(new URL("/api/preview", api.server.url), {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	try {
		expect((await put({ room: "zone", kelvin: 2200.5 })).status).toBe(400);
		expect((await put({ room: "nowhere", kelvin: 2200 })).status).toBe(404);
		// Off: nothing to show.
		expect(
			(await (await put({ room: "zone", kelvin: 2200 })).json()).lights,
		).toEqual([]);
		dispatch({
			type: "mqtt",
			topic: "zigbee2mqtt/Lamp",
			value: { state: "ON", brightness: 254, color_temp: 300 },
			retained: false,
		});
		// The service's clock when the request came in, plus five minutes.
		const asked = c.now();
		const started = await (await put({ room: "zone", kelvin: 2200 })).json();
		expect(started.lights[0].preview).toEqual({
			kelvin: 2200,
			until: asked + 5 * minute,
		});
		expect(c.states.get("Lamp")?.desired.brightnessPct).toBe(50);
		const status = await (
			await fetch(new URL("/api/status", api.server.url))
		).json();
		expect(status.house.calibration.anchorsK).toEqual([2200, 5000]);
		const stopped = await (await put({ light: "Lamp", stop: true })).json();
		expect(stopped.lights[0].preview).toBeNull();
	} finally {
		await api.stop();
	}
});
