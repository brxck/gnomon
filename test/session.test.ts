import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { read, replay } from "../src/service/offline";
import {
	loadState,
	recorder,
	saveState,
	serialize,
	session,
} from "../src/service/session";
import { House } from "../src/sim/house";

const sample = read(await Bun.file("examples/day.jsonl").text());
test("restart reads power from a quiet light without retained state", () => {
	const h = new House();
	h.light("Lamp", { mode: "xy" });
	h.run(500);
	const now = () => sample.header.at + h.clock.now;
	const next = session(sample.header, (topic, value) =>
		h.mqtt.publish(topic, value),
	);
	h.mqtt.subscribe("zigbee2mqtt/+", (p) =>
		next.run(now(), {
			type: "mqtt",
			topic: p.topic,
			value: p.payload,
			retained: p.retain,
		}),
	);
	const tick = () =>
		next
			.run(now(), { type: "tick", minute: 0 })
			.decisions.flatMap((d) => d.reasons);
	expect(tick()).toContain("waiting for power report");
	next.run(now(), { type: "flush" });
	h.run(1500);
	expect(next.c.states.get("Lamp")?.confirmed?.on).toBe(true);
	expect(tick()).not.toContain("waiting for power report");
});
function temporary(fn: (path: string) => void) {
	const dir = mkdtempSync(".session-");
	try {
		fn(`${dir}/file`);
	} finally {
		rmSync(dir, { recursive: true });
	}
}
test("restart restores holds and switches before retained reconciliation", () =>
	temporary((path) => {
		const h = new House();
		h.light("Lamp");
		const { c } = session(sample.header, () => undefined);
		c.receive("zigbee2mqtt/Lamp/set", { brightness: 127 });
		c.toggle("sleep_zone", true);
		c.toggle("pause", true);
		saveState(path, serialize(c));
		h.mqtt.publish(
			"zigbee2mqtt/Lamp",
			{ state: "ON", brightness: 20 },
			{ retain: true },
		);
		const next = session(
			{ ...sample.header, saved: loadState(path) },
			() => undefined,
		);
		h.mqtt.subscribe("#", (p) =>
			next.run(sample.header.at + h.clock.now, {
				type: "mqtt",
				topic: p.topic,
				value: p.payload,
				retained: p.retain,
			}),
		);
		h.run(10, () => undefined);
		const state = next.c.states.get("Lamp");
		expect(state?.confirmed?.on).toBe(true);
		expect(state?.overrides.brightnessPct).toEqual({
			value: 50,
			since: sample.header.at,
			source: "external",
			until: sample.header.at + 43200000,
		});
		expect(state?.sleep).toBe(true);
		expect(next.c.switches.get("pause")).toBe(true);
		next.c.receive("zigbee2mqtt/Lamp", {
			state: "OFF",
			last_seen: sample.header.at + 100,
		});
		expect(next.c.states.get("Lamp")?.overrides).toEqual({});
	}));
test("sample replays and catches a changed profile", () => {
	const result = replay(sample);
	expect(result.differences).toEqual([]);
	expect(result.violations).toEqual([]);
	const other = structuredClone(sample.header.config);
	for (const p of Object.values(other.profiles)) p.eveningPct = 12;
	expect(replay(sample, other).differences.length).toBeGreaterThan(0);
});
test("redaction preserves bindings and cap stops at a complete frame", () =>
	temporary((path) => {
		const maxBytes = 45000;
		const write = recorder(sample.header, { path, maxBytes, redact: true });
		for (const f of sample.frames) write(f);
		write({
			at: sample.header.at + 86400000,
			input: {
				type: "mqtt",
				topic: "zigbee2mqtt/bridge/devices",
				value: [
					{ friendly_name: "Lamp", model_id: "generic", description: "Lamp" },
				],
				retained: true,
			},
			decisions: [],
		});
		for (let i = 0; i < 4; i++)
			for (const f of sample.frames)
				write({ ...f, at: f.at + (i + 1) * 86400000 });
		const file = readFileSync(path, "utf8");
		expect(Buffer.byteLength(file)).toBeLessThanOrEqual(maxBytes);
		expect(file).not.toContain("Lamp");
		expect(file).not.toContain("zone");
		const data = read(file);
		expect(data.frames.length).toBeGreaterThanOrEqual(sample.frames.length);
		expect(
			replay({ ...data, frames: data.frames.slice(0, sample.frames.length) })
				.differences,
		).toEqual([]);
	}));
test("runtime calibration queues immediately and survives restart", () =>
	temporary((path) => {
		const { c, run } = session(sample.header, () => undefined);
		c.receive("zigbee2mqtt/Lamp", { state: "ON", color_temp: 400 });
		const frame = run(sample.header.at + 100, {
			type: "calibrate",
			light: "Lamp",
			cctOffsetK: 150,
		});
		expect(frame.decisions[0]?.command?.kelvin).toBeDefined();
		saveState(path, serialize(c));
		const next = session(
			{ ...sample.header, saved: loadState(path) },
			() => undefined,
		);
		expect(next.c.states.get("Lamp")?.calibration).toEqual({
			2700: { warmthK: 150 },
		});
		expect(next.c.states.get("Lamp")?.desired).toEqual(
			c.states.get("Lamp")?.desired,
		);
	}));

test("invalid JSON is quarantined", () =>
	temporary((path) => {
		saveState(path, "{");
		expect(loadState(path)).toEqual({ version: 1, switches: {}, lights: {} });
		expect(
			Array.from(new Bun.Glob(`${path}.bad-*`).scanSync({ dot: true })),
		).toHaveLength(1);
	}));
test("legacy names migrate to IEEE and survive a rename before discovery", () =>
	temporary((path) => {
		saveState(
			path,
			JSON.stringify({
				switches: { pause: true },
				lights: { Lamp: { kelvin: { value: 2700, until: null } } },
				offsets: { Lamp: 100 },
			}),
		);
		const saved = loadState(path);
		expect(saved.version).toBe(1);
		const first = session({ ...sample.header, saved }, () => undefined).c;
		const devices = "zigbee2mqtt/bridge/devices";
		first.receive(devices, [{ friendly_name: "Lamp", ieee_address: "addr" }]);
		const h = structuredClone(sample.header);
		h.saved = JSON.parse(serialize(first));
		expect(h.saved.offsets).toBeUndefined();
		expect(h.saved.calibrations).toEqual({ addr: { 2700: { warmthK: 100 } } });
		h.config.lights = {
			New: h.config.lights["Lamp"] as NonNullable<typeof h.config.lights.Lamp>,
		};
		const sent: unknown[] = [];
		const next = session(h, (...args) => sent.push(args)).c;
		next.receive("gnomon/pause/state", "OFF", true);
		next.announce();
		expect(sent).toContainEqual(["gnomon/pause/state", "ON", true]);
		expect(JSON.parse(serialize(next)).calibrations.addr).toEqual({
			2700: { warmthK: 100 },
		});
		next.receive(devices, [{ friendly_name: "New", ieee_address: "addr" }]);
		expect(next.states.get("New")).toMatchObject({
			calibration: { 2700: { warmthK: 100 } },
			overrides: { kelvin: { value: 2700 } },
		});
	}));
test("saved offsets load as one-point calibrations, once", () =>
	temporary((path) => {
		saveState(
			path,
			JSON.stringify({
				switches: {},
				lights: {},
				offsets: { Lamp: -150, Other: 50 },
				calibrations: { Other: { 3500: { warmthK: 25 } } },
			}),
		);
		const first = loadState(path);
		expect(first.migrated).toBe(true);
		expect(first.offsets).toBeUndefined();
		// A light with both keeps its calibration.
		expect(first.calibrations).toEqual({
			Lamp: { 2700: { warmthK: -150 } },
			Other: { 3500: { warmthK: 25 } },
		});
		const { c } = session({ ...sample.header, saved: first }, () => undefined);
		expect(c.states.get("Lamp")?.calibration).toEqual({
			2700: { warmthK: -150 },
		});
		saveState(path, serialize(c));
		const second = loadState(path);
		expect(second.migrated).toBeUndefined();
		expect(second.calibrations).toEqual(first.calibrations);
		expect(JSON.parse(readFileSync(path, "utf8")).offsets).toBeUndefined();
	}));
test("a capture header with offsets still restores them", () => {
	const { c } = session(
		{
			...sample.header,
			saved: { switches: {}, lights: {}, offsets: { Lamp: 100 } },
		},
		() => undefined,
	);
	expect(c.states.get("Lamp")?.calibration).toEqual({ 2700: { warmthK: 100 } });
	expect(JSON.parse(serialize(c)).calibrations).toEqual({
		Lamp: { 2700: { warmthK: 100 } },
	});
});
