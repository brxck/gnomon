import { expect, test } from "bun:test";
import type { CtVia } from "../src/core/config";
import { kelvinToXy, xyToKelvin } from "../src/core/xy";
import { serve } from "../src/service/http";
import { read } from "../src/service/offline";
import {
	type Header,
	type Input,
	migrate,
	serialize,
	session,
} from "../src/service/session";
import { snapshot } from "../src/service/status";
import { createCalibrator } from "../src/service/ui/calibrate";
import { canWhiteViaColour, type Light } from "../src/service/ui/format";
import { WhiteVia } from "../src/service/ui/sheet";
import { createStore } from "../src/service/ui/store";

test("Kim xy and red bias below 3000 K", () => {
	for (const [k, x, y, shift] of [
		[1667, 0.564638305, 0.402887143, 0.03],
		[2000, 0.526902588, 0.413264885, 0.03],
		[2700, 0.459313952, 0.410660249, 0.009],
		[4000, 0.380528283, 0.376733531, 0],
		[6500, 0.313494108, 0.323662539, 0],
	] as const) {
		const plain = kelvinToXy(k, false);
		expect(plain.x).toBeCloseTo(x, 8);
		expect(plain.y).toBeCloseTo(y, 8);
		const biased = kelvinToXy(k);
		expect(biased.x).toBeCloseTo(x + shift, 8);
		expect(biased.y).toBeCloseTo(y - shift, 8);
		expect(xyToKelvin(biased)).toBeCloseTo(k, 1);
		expect(xyToKelvin(plain, false)).toBeCloseTo(k, 1);
	}
});

const sample = read(await Bun.file("examples/day.jsonl").text());
// The sample lamp as a colour bulb, with config's white mode given.
function header(
	modes: ("ct" | "xy")[] = ["ct", "xy"],
	via?: CtVia,
	saved?: Header["saved"],
): Header {
	const h = structuredClone(sample.header);
	const lamp = h.config.lights["Lamp"];
	if (!lamp) throw Error("missing Lamp");
	lamp.capabilities.colourModes = [...modes];
	if (via) lamp.capabilities.ctVia = via;
	if (saved) h.saved = saved;
	return h;
}
// The lamp turned on, then the colour sent for one input.
function sent(h: Header, input?: Input) {
	const out: Record<string, unknown>[] = [];
	const { c, run } = session(h, (topic, value) => {
		if (topic === "zigbee2mqtt/Lamp/set" && value && typeof value === "object")
			out.push({ ...value });
	});
	let at = h.at;
	const step = (i: Input) => {
		at += 100;
		run(at, i);
	};
	const settle = () => {
		for (let i = 0; i < 20; i++) step({ type: "flush" });
	};
	step({
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", color_mode: "ct", color_temp: 250 },
		retained: false,
	});
	settle();
	out.length = 0;
	if (input) step(input);
	settle();
	return { c, out };
}

test("extended whites cross both limits with hysteresis and wait for fades", () => {
	const h = header();
	const lamp = h.config.lights["Lamp"];
	if (!lamp) throw Error("missing Lamp");
	lamp.capabilities.kelvin = [2300, 4500];
	lamp.capabilities.extendWhite = true;
	const out: unknown[] = [];
	const { c, run } = session(h, (topic, value) => {
		if (topic === "zigbee2mqtt/Lamp/set") out.push(value);
	});
	let at = h.at;
	run(at, {
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", color_mode: "ct", color_temp: 250 },
		retained: false,
	});
	const send = (k: number, delay = 1000) => {
		at += delay;
		run(at, { type: "flush" });
		const state = c.states.get("Lamp");
		if (!state) throw Error("missing Lamp");
		out.length = 0;
		c.pass("Lamp", {
			type: "config",
			profile: { ...state.profile, kelvin: [k, k] },
			holdTtlMs: state.holdTtlMs,
		});
		at += 100;
		run(at, { type: "flush" });
		return out.at(-1);
	};
	at += 100;
	run(at, { type: "flush" });
	expect(send(2000)).toMatchObject({ color: kelvinToXy(2000) });
	expect(send(2700, 100)).toBeUndefined();
	expect(send(2320)).toMatchObject({ color: kelvinToXy(2320) });
	expect(send(2400)).toMatchObject({ color_temp: 417 });
	expect(send(4600)).toMatchObject({ color: kelvinToXy(4600) });
	expect(send(4480)).toMatchObject({ color: kelvinToXy(4480) });
	expect(send(4300)).toMatchObject({ color_temp: 233 });
});
test("ct-only lights keep their native limits", () => {
	const h = header(["ct"]);
	const lamp = h.config.lights["Lamp"];
	if (!lamp) throw Error("missing Lamp");
	lamp.capabilities.kelvin = [2700, 4500];
	lamp.capabilities.extendWhite = true;
	expect(sent(h).c.states.get("Lamp")?.desired.kelvin).toBe(2700);
});

test("the saved white mode overrides config's and re-sends at once", () => {
	// Config says colour temperature; the saved choice says xy.
	const saved = migrate({ switches: {}, lights: {}, vias: { Lamp: "xy" } });
	const xy = sent(header(["ct", "xy"], "ct", saved));
	expect(xy.c.states.get("Lamp")?.caps.ctVia).toBe("xy");
	// Nothing is sent without a change.
	expect(sent(header(["ct", "xy"], "xy")).out).toHaveLength(0);
	// Config says xy; switching to colour temperature sends color_temp.
	const ct = sent(header(["ct", "xy"], "xy"), {
		type: "via",
		light: "Lamp",
		ctVia: "ct",
	});
	expect(ct.out).toHaveLength(1);
	expect(ct.out[0]).toHaveProperty("color_temp");
	expect(ct.out[0]).not.toHaveProperty("color");
	expect(ct.c.vias.get("Lamp")).toBe("ct");
	// And back again: xy on the locus, and nothing saved, as config has it.
	const back = sent(header(["ct", "xy"], "ct"), {
		type: "via",
		light: "Lamp",
		ctVia: "xy",
	});
	expect(back.out).toHaveLength(1);
	expect(back.out[0]).toHaveProperty("color.x");
	expect(back.out[0]).not.toHaveProperty("color_temp");
	expect(JSON.parse(serialize(back.c)).vias).toEqual({ Lamp: "xy" });
	const reset = session(header(["ct", "xy"], "xy"), () => undefined);
	reset.run(sample.header.at + 1, { type: "via", light: "Lamp", ctVia: "xy" });
	expect(JSON.parse(serialize(reset.c)).vias).toBeUndefined();
});

test("a saved xy white is dropped for a light that can't take it", () => {
	const saved = migrate({ switches: {}, lights: {}, vias: { Lamp: "xy" } });
	const { c } = session(header(["ct"], undefined, saved), () => undefined);
	expect(c.states.get("Lamp")?.caps.ctVia).toBeUndefined();
	expect(c.vias.size).toBe(0);
});

test("the white mode round-trips through the API and survives a restart", async () => {
	const h = header();
	const { c, run } = session(h, () => undefined);
	const api = await serve(
		c,
		(input) => api.update(input, run(h.at + 1, input).decisions),
		h.minute,
		{ port: 0, token: "test" },
	);
	const put = (data: unknown, token = "test") =>
		fetch(new URL("/api/white", api.server.url), {
			method: "PUT",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${token}`,
			},
			body: JSON.stringify(data),
		});
	try {
		expect((await put({ light: "Lamp", ctVia: "xy" }, "bad")).status).toBe(401);
		expect((await put({ light: "Lamp", ctVia: "rgb" })).status).toBe(400);
		expect((await put({ light: "Other", ctVia: "xy" })).status).toBe(404);
		const on = await put({
			light: "Lamp",
			ctVia: "xy",
			redderWhites: false,
			extendWhite: true,
		});
		expect(on.status).toBe(200);
		expect(await on.json()).toMatchObject({
			caps: { ctVia: "xy" },
			ctViaConfig: "ct",
		});
		const saved = migrate(JSON.parse(serialize(c)));
		expect(saved.vias).toEqual({ Lamp: "xy" });
		const next = session({ ...h, saved }, () => undefined);
		expect(
			snapshot(next.c, { connected: true, ready: true }, h.minute).lights[
				"Lamp"
			]?.caps.ctVia,
		).toBe("xy");
		expect(next.c.states.get("Lamp")?.caps).toMatchObject({
			redderWhites: false,
			extendWhite: true,
		});
		const off = await put({ light: "Lamp", ctVia: "ct" });
		expect((await off.json()).caps.ctVia).toBe("ct");
		expect(JSON.parse(serialize(c)).vias).toBeUndefined();
	} finally {
		await api.stop();
	}
	// A light without xy refuses it.
	const plain = header(["ct"]);
	const other = session(plain, () => undefined);
	const refusing = await serve(other.c, () => undefined, plain.minute, {
		port: 0,
	});
	try {
		const res = await fetch(new URL("/api/white", refusing.server.url), {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ light: "Lamp", ctVia: "xy" }),
		});
		expect(res.status).toBe(400);
	} finally {
		await refusing.stop();
	}
});

test("the switch shows only for lights that can take white as xy", () => {
	const store = createStore();
	const cal = createCalibrator(store);
	const light = (modes: Light["caps"]["colourModes"], low = 2000): Light => {
		const { c } = session(header(), () => undefined);
		const l = snapshot(c, { connected: true, ready: true }, 0).lights["Lamp"];
		if (!l) throw Error("missing Lamp");
		return {
			...l,
			caps: { ...l.caps, colourModes: modes, kelvin: [low, 6500] },
		};
	};
	const shown = (l: Light) => WhiteVia({ store, cal, l }) !== null;
	expect(shown(light(["ct", "xy"]))).toBeTrue();
	expect(shown(light(["xy"]))).toBeTrue();
	expect(shown(light(["ct"]))).toBeFalse();
	expect(shown(light(["ct", "hs"]))).toBeFalse();
	// Config refuses xy white below 1,667 K, so the switch does too.
	expect(canWhiteViaColour(light(["ct", "xy"], 1500))).toBeFalse();
	expect(cal.whiteOn(light(["ct", "xy"]))).toBeFalse();
});
