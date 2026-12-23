import { expect, test } from "bun:test";
import { config } from "../src/core/config";
import { minute, ramp, wake } from "../src/core/wake";
import { serve } from "../src/service/http";
import { schedule } from "../src/service/schedule";
import { migrate, serialize, session } from "../src/service/session";
import { Settings } from "../src/service/settings";

const w = wake.parse({
	at: "07:00",
	lights: { lamp: { brightnessPct: 61, kelvin: 4000 }, strip: {} },
});
const sun = { sunrise: 360, sunset: 1080 };
const start = Date.parse("2026-04-06T06:30Z");
const caps = {
	kelvin: [2000, 6500],
	colourModes: ["xy"],
	ctVia: "xy",
	miredStep: 1,
	brightnessStep: 1,
	reportLatencyMs: 100,
};
const light = { room: "studio", coordinator: "radio", capabilities: caps };
const settings = config.parse({
	timezone: "UTC",
	profiles: { day: {} },
	rooms: { studio: { profile: "day", wake: w } },
	lights: {
		lamp: light,
		strip: {
			...light,
			capabilities: { ...caps, ctVia: undefined, colourModes: ["brightness"] },
		},
	},
	groups: {},
	remotes: {},
});
function setup(at = start, saved = migrate({ lights: {}, switches: {} })) {
	const sent = new Map<string, unknown>();
	const app = session(
		{ version: 1, at, config: settings, sun, minute: 390, saved },
		(topic, value) => sent.set(topic, value),
	);
	const tick = (t = at) =>
		app.run(t, { type: "tick", minute: 390 + (t - start) / minute });
	return { ...app, tick, sent };
}
test("live profile change updates the wake blend before the next tick", () => {
	const { c, tick, run } = setup();
	c.setWake("studio", { at: "07:01" });
	tick(start + minute);
	const t = start + 36 * minute;
	tick(t);
	const before = c.states.get("lamp")?.desired.kelvin;
	const edits = new Settings(settings, {
		profiles: { warm: { kelvin: [2000, 2400] } },
		rooms: { studio: { profile: "warm" } },
	});
	run(t, { type: "config", config: edits.config });
	expect(c.wake("studio")?.at).toBe("07:01");
	expect(c.wakes.get("studio")?.run?.status).toBe("waking");
	const applied = c.states.get("lamp")?.desired.kelvin;
	expect(applied).not.toBe(before);
	tick(t);
	expect(c.states.get("lamp")?.desired.kelvin).toBe(applied);
});
test("wake edits are authenticated, validated and persisted", async () => {
	const { c, run } = setup();
	const api = await serve(c, (i) => run(start, i), 390, {
		port: 0,
		token: "test",
	});
	const put = (changes: unknown, token = "test") =>
		fetch(new URL("/api/wake", api.server.url), {
			method: "PUT",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${token}`,
			},
			body: JSON.stringify({ room: "studio", changes }),
		});
	try {
		expect((await put({ enabled: false }, "bad")).status).toBe(401);
		for (const invalid of [
			{ at: "24:00" },
			{ days: [] },
			{ selected: ["other"] },
			{ rampMinutes: 5 },
		])
			expect((await put(invalid)).status).toBe(400);
		const changes = { at: "08:30", days: [3], selected: ["lamp"] };
		expect((await put(changes)).status).toBe(200);
		expect(
			setup(start, migrate(JSON.parse(serialize(c)))).c.wake("studio"),
		).toMatchObject(changes);
	} finally {
		await api.stop();
	}
});
test("weekday, midnight, DST gap and fold", () => {
	expect(schedule({ ...w, days: [2] }, start, "UTC").due).toBeUndefined();
	expect(
		schedule(
			{ ...w, at: "00:10", days: [2] },
			Date.parse("2026-04-06T23:40Z"),
			"UTC",
		).due,
	).toBe(Date.parse("2026-04-07T00:10Z"));
	for (const [at, t] of [
		["02:30", "2026-03-08T07:30Z"],
		["01:30", "2026-11-01T05:30Z"],
	] as const)
		expect(schedule({ ...w, at }, Date.parse(t), "America/New_York").due).toBe(
			Date.parse(t),
		);
});
test("quadratic brightness and reciprocal colour blend", () => {
	const curve = { brightnessPct: 31, kelvin: 2000 };
	const value = (t: number) => ramp(w, "lamp", t, 3000, curve);
	expect(value(-30).brightnessPct).toBe(1);
	expect(value(-15).brightnessPct).toBe(16);
	expect(value(-15).kelvin).toBeCloseTo(2666.67);
	expect(value(0)).toEqual({ brightnessPct: 61, kelvin: 4000 });
	expect(value(15)).toEqual(curve);
});
test("catch up with xy and dimmer, hold one axis, stop today across restart", () => {
	const t = start + 15 * minute;
	const { c, tick, run, sent } = setup(t);
	tick();
	run(t, { type: "flush" });
	run(t + 110, { type: "flush" });
	expect(sent.get("zigbee2mqtt/lamp/set")).toMatchObject({
		state: "ON",
		color: expect.anything(),
	});
	expect(sent.get("zigbee2mqtt/strip/set")).not.toHaveProperty("color_temp");
	c.pass("lamp", { type: "external", set: { brightnessPct: 37 } });
	tick(t + minute);
	expect(c.states.get("lamp")?.desired.brightnessPct).toBe(37);
	expect(c.states.get("lamp")?.desired.kelvin).toBeGreaterThan(2666);
	c.setWake("studio", { enabled: false });
	expect(c.wake("studio")?.enabled).toBe(true);
	const restart = setup(t + minute, migrate(JSON.parse(serialize(c))));
	restart.tick();
	expect(restart.c.wakes.get("studio")?.run?.status).toBe("stopped");
});
test("sleep yields to wake, manual off is respected and blend disable persists", () => {
	const { c, tick, run, sent } = setup();
	c.mode("sleep", "studio");
	tick();
	expect(c.modeOf("studio")).toBe("following");
	run(start, { type: "flush" });
	c.pass("lamp", { type: "report", at: start, value: { on: true } });
	c.pass("lamp", { type: "report", at: start + 1, value: { on: false } });
	sent.clear();
	tick(start + minute);
	run(start + minute, { type: "flush" });
	run(start + minute + 101, { type: "flush" });
	expect(sent.has("zigbee2mqtt/lamp/set")).toBe(false);
	tick(start + 31 * minute);
	c.setWake("studio", { enabled: false });
	expect(c.wake("studio")?.enabled).toBe(false);
});
test("missed restart, already lit, pause and ordinary disable", () => {
	const late = setup(start + 16 * minute);
	late.tick();
	expect(late.c.wakes.get("studio")?.run?.status).toBe("missed");
	const lit = setup();
	lit.c.pass("lamp", { type: "report", at: start, value: { on: true } });
	lit.tick();
	expect(lit.c.wakes.get("studio")?.run?.status).toBe("skipped");
	const { c, tick } = setup();
	tick();
	c.mode("paused", "studio");
	c.mode("following", "studio");
	tick();
	expect(c.wakes.get("studio")?.run?.status).toBe("stopped");
	c.setWake("studio", { enabled: false });
	expect(c.wake("studio")?.enabled).toBe(false);
});
