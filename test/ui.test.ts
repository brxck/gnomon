import { expect, test } from "bun:test";
import { effect } from "@preact/signals";
import { read } from "../src/service/offline";
import { session } from "../src/service/session";
import { type Status, snapshot } from "../src/service/status";
import { offsetMinutes, recent, row } from "../src/service/ui/format";
import { createStore } from "../src/service/ui/store";

const sample = read(await Bun.file("examples/day.jsonl").text());
function first<T>(xs: (T | undefined)[]): T {
	const x = xs[0];
	if (x === undefined) throw Error("empty");
	return x;
}
function status(): Status {
	const { c, run } = session(sample.header, () => undefined);
	for (const { at, input } of sample.frames.slice(0, 200)) run(at, input);
	return snapshot(c, { connected: true, ready: true }, sample.header.minute);
}

test("a snapshot fills one signal per light and room", () => {
	const store = createStore();
	const s = status();
	store.apply("snapshot", s);
	expect([...store.lights.keys()]).toEqual(Object.keys(s.lights));
	expect(store.layout.value.map((r) => r.id)).toEqual(Object.keys(s.rooms));
	expect(store.house.value?.minute).toBe(s.house.minute);
	expect(store.offline.value).toBe(false);
});

test("a light delta notifies only that light", () => {
	const store = createStore();
	const s = status();
	const extra = { ...first(Object.values(s.lights)), id: "Second" };
	s.lights["Second"] = extra;
	store.apply("snapshot", s);
	const seen: string[] = [];
	for (const [id, l] of store.lights)
		effect(() => {
			l.value;
			seen.push(id);
		});
	let layouts = 0;
	effect(() => {
		store.layout.value;
		layouts++;
	});
	seen.length = 0;
	store.apply("light", { ...extra, status: "held" });
	expect(seen).toEqual(["Second"]);
	expect(store.lights.get("Second")?.value.status).toBe("held");
	expect(layouts).toBe(1);
	// A new light changes the layout.
	store.apply("light", { ...extra, id: "Third" });
	expect(layouts).toBe(2);
	expect(store.layout.value[0]?.lights).toContain("Third");
});

test("a fresh snapshot replaces state and drops removed lights", () => {
	const store = createStore();
	const s = status();
	store.apply("snapshot", s);
	store.apply("light", { ...first(Object.values(s.lights)), id: "Gone" });
	store.apply("log", {
		at: 1,
		id: "Gone",
		event: "sent",
		reasons: [],
		sleep: false,
	});
	store.apply("snapshot", s);
	expect(store.lights.has("Gone")).toBe(false);
	expect(store.log.value).toEqual(s.log);
});

test("broker and stream loss mark the page offline", () => {
	const store = createStore();
	store.apply("snapshot", status());
	store.apply("broker", { connected: false, ready: false }, 1000);
	expect(store.offline.value).toBe(true);
	expect(store.lost.value.broker).toBe(1000);
	store.apply("broker", { connected: true, ready: true });
	expect(store.offline.value).toBe(false);
	store.streamState("down", 2000);
	expect(store.offline.value).toBe(true);
	expect(store.lost.value.stream).toBe(2000);
	store.streamState("live");
	expect(store.offline.value).toBe(false);
});

test("optimistic writes apply at once and roll back on failure", async () => {
	const store = createStore();
	const s = status();
	store.apply("snapshot", s);
	const id = first(Object.keys(s.rooms));
	const room = first([store.rooms.get(id)]);
	room.value = { ...room.value, mode: "following" };
	let fail!: (e: Error) => void;
	const pending = store.optimistic(
		room,
		{ mode: "sleep" },
		() =>
			new Promise((_, reject) => {
				fail = reject;
			}),
	);
	expect(room.value.mode).toBe("sleep");
	fail(Error("401"));
	await expect(pending).rejects.toThrow("401");
	expect(room.value.mode).toBe("following");
	await store.optimistic(room, { mode: "paused" }, async () => ({
		...room.peek(),
		mode: "paused" as const,
	}));
	expect(room.value.mode).toBe("paused");
});

test("rows and recent events read as the design describes", () => {
	const s = status();
	const lamp = first(Object.values(s.lights));
	const held = row(
		{
			...lamp,
			status: "held",
			holds: [
				{
					axis: "brightnessPct",
					value: 40,
					since: 0,
					source: "remote",
					by: null,
					until: null,
					release: "",
				},
			],
		},
		60,
	);
	expect(held).toMatchObject({
		word: "Held",
		b: "40%",
		heldB: true,
		more: "brightness · 01:00 · remote",
	});
	expect(row({ ...lamp, status: "off" }, 0)).toMatchObject({
		b: "Off",
		k: "—",
		swatch: null,
	});
	expect(offsetMinutes(Date.UTC(2026, 0, 1, 12, 0), 13 * 60 + 2)).toBe(60);
	const items = recent(
		[
			{
				at: 0,
				id: "A",
				event: "sent",
				reasons: [],
				sleep: false,
				command: { brightnessPct: 50, user: false },
			},
			{
				at: 0,
				id: "B",
				event: "sent",
				reasons: [],
				sleep: false,
				command: { brightnessPct: 50, user: false },
			},
			{
				at: 1000,
				id: "A",
				event: "sent",
				reasons: [],
				sleep: false,
				command: { brightnessPct: 30, user: false },
			},
			{
				at: 1000,
				id: "B",
				event: "sent",
				reasons: [],
				sleep: false,
				command: { brightnessPct: 30, user: false },
			},
			{
				at: 2000,
				id: "A",
				event: "calibrate",
				reasons: [],
				sleep: false,
				calibration: { 2700: { warmthK: -150 } },
			},
		],
		() => "living_room",
	);
	expect(items.map((i) => i.text)).toEqual([
		"A calibrated to −150 K",
		"Living room: 2 lights dimmed to 30%",
		"Living room: 2 lights set to 50%",
	]);
});
