import { expect, test } from "bun:test";
import { read } from "../src/service/offline";
import { privacy } from "../src/service/privacy";
import {
	type Header,
	migrate,
	serialize,
	session,
} from "../src/service/session";
import { snapshot } from "../src/service/status";

const sample = read(await Bun.file("examples/day.jsonl").text());
const header: Header = {
	...sample.header,
	config: {
		...sample.header.config,
		remotes: {
			living_room_remote: { up: { light: "Lamp", set: { brightnessPct: 40 } } },
		},
	},
};
const broker = { connected: true, ready: true };
const at = header.at;

test("room and house modes carry the time they started", () => {
	const { c, run } = session(header, () => undefined);
	let s = snapshot(c, broker, header.minute);
	expect(s.rooms["zone"]).toMatchObject({ mode: "following", since: null });
	expect(s.house).toMatchObject({ mode: "following", since: null });

	run(at + 60000, { type: "mode", room: "zone", mode: "sleep" });
	s = snapshot(c, broker, header.minute);
	expect(s.rooms["zone"]).toMatchObject({ mode: "sleep", since: at + 60000 });
	expect(s.house.since).toBeNull();

	// Pausing the house pauses the room too; both start now.
	run(at + 120000, { type: "mode", mode: "paused" });
	s = snapshot(c, broker, header.minute);
	expect(s.house).toMatchObject({ mode: "paused", since: at + 120000 });
	expect(s.rooms["zone"]).toMatchObject({ mode: "paused", since: at + 120000 });

	// An unrelated switch write leaves the time alone.
	run(at + 180000, { type: "mode", mode: "paused" });
	expect(snapshot(c, broker, header.minute).house.since).toBe(at + 120000);
});

test("mode since-times survive a restart and reset when the mode differs", () => {
	const { c, run } = session(header, () => undefined);
	run(at + 60000, { type: "mode", room: "zone", mode: "sleep" });
	const saved = migrate(JSON.parse(serialize(c)));
	expect(saved.modes?.["zone"]).toEqual({ mode: "sleep", since: at + 60000 });

	const later = at + 3600000;
	const next = session({ ...header, at: later, saved }, () => undefined);
	expect(snapshot(next.c, broker, header.minute).rooms["zone"]).toMatchObject({
		mode: "sleep",
		since: at + 60000,
	});

	// Saved switches say sleep, but the saved time belongs to another mode.
	const stale = {
		...saved,
		modes: { zone: { mode: "paused" as const, since: 5 } },
	};
	const other = session(
		{ ...header, at: later, saved: stale },
		() => undefined,
	);
	expect(snapshot(other.c, broker, header.minute).rooms["zone"]).toMatchObject({
		mode: "sleep",
		since: later,
	});
});

test("holds name the remote that set them, through a restart", () => {
	const { c, run } = session(header, () => undefined);
	run(at, {
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", brightness: 200, color_temp: 400 },
		retained: false,
	});
	run(at + 1000, {
		type: "mqtt",
		topic: "zigbee2mqtt/living_room_remote",
		value: { action: "up" },
		retained: false,
	});
	const hold = snapshot(c, broker, header.minute).lights["Lamp"]?.holds[0];
	expect(hold).toMatchObject({
		axis: "brightnessPct",
		value: 40,
		source: "remote",
		by: "living_room_remote",
		since: at + 1000,
	});

	const saved = migrate(JSON.parse(serialize(c)));
	const next = session({ ...header, saved }, () => undefined);
	expect(
		snapshot(next.c, broker, header.minute).lights["Lamp"]?.holds[0]?.by,
	).toBe("living_room_remote");

	// Redacted captures hash the remote's name like every other id.
	const masked = privacy().header({ ...header, saved });
	const by = Object.values(masked.saved.lights)[0]?.brightnessPct?.by;
	expect(by).toMatch(/^d-[0-9a-f]{16}$/);
	// Saved calibrations are keyed by device too.
	const calibrated = privacy().header({
		...header,
		saved: { ...saved, calibrations: { Lamp: { 2200: { warmthK: -50 } } } },
	});
	expect(JSON.stringify(calibrated.saved.calibrations)).not.toContain("Lamp");
});

test("captures hash white overrides with the same light id as vias", () => {
	const { saved } = privacy().header({
		...header,
		saved: {
			...header.saved,
			vias: { Lamp: "xy" },
			whiteOverrides: { Lamp: { redderWhites: false } },
		},
	});
	const [id] = Object.keys(saved.vias ?? {});
	if (!id) throw Error("missing via");
	expect(id).toMatch(/^d-[0-9a-f]{16}$/);
	expect(saved.whiteOverrides).toEqual({ [id]: { redderWhites: false } });
});

test("a set from outside Gnomon has no name", () => {
	const { c, run } = session(header, () => undefined);
	run(at, {
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp",
		value: { state: "ON", brightness: 200, color_temp: 400 },
		retained: false,
	});
	run(at + 1000, {
		type: "mqtt",
		topic: "zigbee2mqtt/Lamp/set",
		value: { brightness: 50 },
		retained: false,
	});
	const hold = snapshot(c, broker, header.minute).lights["Lamp"]?.holds[0];
	expect(hold).toMatchObject({ source: "external", by: null });
});
