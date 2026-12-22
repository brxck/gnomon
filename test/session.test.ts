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
		const { c } = session(sample.header, () => {});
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
			() => {},
		);
		h.mqtt.subscribe("#", (p) =>
			next.run(sample.header.at + h.clock.now, {
				type: "mqtt",
				topic: p.topic,
				value: p.payload,
				retained: p.retain,
			}),
		);
		h.run(10, () => {});
		const state = next.c.states.get("Lamp");
		expect(state?.confirmed?.on).toBe(true);
		expect(state?.overrides.brightnessPct).toEqual({
			value: 50,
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
		const { c, run } = session(sample.header, () => {});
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
			() => {},
		);
		expect(next.c.states.get("Lamp")?.cctOffsetK).toBe(150);
		expect(next.c.states.get("Lamp")?.desired).toEqual(
			c.states.get("Lamp")?.desired,
		);
	}));
