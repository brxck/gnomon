import { expect, test } from "bun:test";
import { serve } from "../src/service/http";
import { privacy } from "../src/service/privacy";
import {
	type Header,
	type Input,
	serialize,
	session,
} from "../src/service/session";
import { type ConfigView, Settings } from "../src/service/settings";
import { entry, statusSchema } from "../src/service/status";
import { recent } from "../src/service/ui/format";
import { file } from "./house-config";

const sun = { sunrise: 360, sunset: 1080 };
test("schedule edits apply live, export and reset", async () => {
	const { api, c, write, get } = await setup();
	try {
		const rule = { devices: ["Plug"], on: "19:00", off: "23:00" };
		expect((await write("PUT", "/api/config/schedules", [rule])).status).toBe(
			200,
		);
		expect(c.config.schedules[0]).toMatchObject(rule);
		expect((await get("/api/config/export")).body.schedules[0]).toMatchObject(
			rule,
		);
		expect(
			(await write("DELETE", "/api/config/overlay/schedules")).status,
		).toBe(200);
		expect(c.config.schedules).toEqual([]);
	} finally {
		await api.stop();
	}
});
test("the view offers Zigbee2MQTT devices that aren't lights or remotes", async () => {
	const { api, dispatch, write, view } = await setup();
	try {
		dispatch({
			type: "mqtt",
			topic: "zigbee2mqtt/bridge/devices",
			value: [
				{
					friendly_name: "Coordinator",
					ieee_address: "0x0",
					type: "Coordinator",
				},
				{ friendly_name: "Den lamp", ieee_address: "0x1", type: "Router" },
				{ friendly_name: "den_remote", ieee_address: "0x2", type: "EndDevice" },
				{ friendly_name: "Kettle", ieee_address: "0x3", type: "Router" },
			],
			retained: true,
		});
		expect((await view()).house.devices).toEqual(["Kettle"]);
		await write("PUT", "/api/config/schedules", [
			{ devices: ["Away plug"], on: "sunset", off: "23:00" },
		]);
		expect((await view()).house.devices).toEqual(["Away plug", "Kettle"]);
	} finally {
		await api.stop();
	}
});
async function setup(saved?: unknown) {
	const settings = new Settings(file, saved);
	const header: Header = {
		version: 1,
		config: settings.config,
		saved: { version: 1, switches: {}, lights: {} },
		at: 1_000_000,
		minute: 1200,
		sun,
	};
	const published: [string, unknown][] = [];
	const { c, run } = session(header, (topic, value) => {
		published.push([topic, value]);
	});
	const clock = { now: header.at };
	const inputs: Input[] = [];
	function dispatch(input: Input) {
		inputs.push(input);
		api.update(input, run(clock.now, input).decisions);
	}
	const api = await serve(c, dispatch, header.minute, {
		port: 0,
		token: "test",
		settings,
	});
	const url = (path: string) => new URL(path, api.server.url);
	const auth = { authorization: "Bearer test" };
	const get = async (path: string) => {
		const res = await fetch(url(path), { headers: auth });
		return { status: res.status, body: await res.json() };
	};
	const write = async (method: string, path: string, data?: unknown) => {
		const res = await fetch(url(path), {
			method,
			headers: { ...auth, "content-type": "application/json" },
			...(data === undefined ? {} : { body: JSON.stringify(data) }),
		});
		return { status: res.status, body: await res.json() };
	};
	const view = async (): Promise<ConfigView> => (await get("/api/config")).body;
	// Turn a lamp on, so it reports and can be held.
	function on(id: string) {
		dispatch({
			type: "mqtt",
			topic: `zigbee2mqtt/${id}`,
			value: { state: "ON", brightness: 200, color_temp: 400 },
			retained: false,
		});
	}
	return {
		api,
		c,
		settings,
		clock,
		dispatch,
		get,
		write,
		view,
		on,
		published,
		inputs,
	};
}

test("GET /api/config gives each value and where it comes from", async () => {
	const { api, view } = await setup({
		profiles: { day: { bedtime: 1350 } },
		rooms: { nook: { profile: "day" } },
	});
	try {
		const v = await view();
		expect(v.fallback).toBeNull();
		expect(v.profiles["day"]).toMatchObject({
			from: "day",
			changed: ["bedtime"],
			rooms: ["den", "loft", "nook"],
		});
		expect(v.profiles["day"]?.value.bedtime).toBe(1350);
		expect(v.profiles["day"]?.base.bedtime).toBe(1380);
		expect(v.rooms["nook"]).toEqual({
			profile: "day",
			config: "nursery",
			source: "overlay",
		});
		expect(v.rooms["den"]?.source).toBe("config");
		expect(v.holdTtlMs).toEqual({
			value: 43200000,
			config: 43200000,
			source: "config",
		});
		expect(v.remotes["den_remote"]?.["on"]?.source).toBe("config");
		expect(v.changes).toHaveLength(2);
	} finally {
		await api.stop();
	}
});

test("a saved profile applies at once to its rooms and the HA mirror", async () => {
	const { api, c, write, view, published, on } = await setup();
	try {
		on("Den lamp");
		const before = c.states.get("Den lamp")?.desired;
		const day = (await view()).profiles["day"]?.value;
		published.length = 0;
		const res = await write("PUT", "/api/config/profiles/day", {
			...day,
			kelvin: [2700, 4000],
			bedtime: 1260,
		});
		expect(res.status).toBe(200);
		expect(res.body.profiles.day.changed).toEqual(["kelvin", "bedtime"]);
		const after = c.states.get("Den lamp");
		expect(after?.profile.bedtime).toBe(1260);
		expect(after?.desired).not.toEqual(before);
		expect(c.states.get("Nook lamp")?.profile.bedtime).toBe(1380);
		expect(published).toContainEqual([
			"gnomon/target_Den lamp/state",
			after?.desired,
		]);
		// The lamp is sent its new target.
		c.flush();
		expect(
			published.some(([topic]) => topic === "zigbee2mqtt/Den lamp/set"),
		).toBe(true);
		const status = statusSchema.parse(
			await (await fetch(new URL("/api/status", api.server.url))).json(),
		);
		expect(status.profiles["day"]?.bedtime).toBe(1260);
		expect(status.settings.changes).toBe(1);
	} finally {
		await api.stop();
	}
});

test("invalid values are refused with field-level errors", async () => {
	const { api, write, view, c } = await setup();
	try {
		const day = (await view()).profiles["day"]?.value;
		const bad = await write("PUT", "/api/config/profiles/day", {
			...day,
			sunset: { offset: 0, earliest: 1200, latest: 1000 },
		});
		expect(bad.status).toBe(400);
		expect(bad.body.errors).toEqual([
			{
				path: "profiles.day.sunset.earliest",
				message: "Not before must be at or before Not after",
			},
		]);
		const ghost = await write("PUT", "/api/config/remotes/den_remote/up", {
			light: "Attic lamp",
			step: 10,
		});
		expect(ghost.body.errors).toEqual([
			{ path: "remotes.den_remote.up.light", message: "Unknown binding" },
		]);
		const shape = await write("PUT", "/api/config/remotes/den_remote/up", {
			light: "Den lamp",
			step: 500,
		});
		expect(shape.status).toBe(400);
		expect(shape.body.errors[0].path).toStartWith("remotes.den_remote.up");
		expect(
			(await write("PUT", "/api/config/hold", { holdTtlMs: 5 })).status,
		).toBe(400);
		expect((await write("PUT", "/api/config/nothing", {})).status).toBe(404);
		expect(c.config.profiles["day"]?.sunset.earliest).toBe(840);
		expect((await view()).changes).toEqual([]);
	} finally {
		await api.stop();
	}
});

test("profiles are created, renamed and deleted, and rooms follow", async () => {
	const { api, write, view, c } = await setup();
	try {
		expect(
			(await write("POST", "/api/config/profiles", { name: "reading" })).status,
		).toBe(200);
		const taken = await write("POST", "/api/config/profiles", {
			name: "reading",
		});
		expect(taken.status).toBe(409);
		expect(taken.body.errors).toEqual([
			{ path: "name", message: "reading is taken" },
		]);
		const copy = await write("POST", "/api/config/profiles", {
			name: "nursery-2",
			from: "nursery",
		});
		expect(copy.body.profiles["nursery-2"].value.kelvin).toEqual([2000, 4500]);
		expect(copy.body.profiles["nursery-2"].from).toBeNull();
		expect(
			(await write("PUT", "/api/config/rooms/loft", { profile: "reading" }))
				.status,
		).toBe(200);
		expect(c.states.get("Loft lamp")?.profile).toEqual(
			c.config.profiles["reading"],
		);
		const renamed = await write("POST", "/api/config/profiles/day/rename", {
			name: "evening",
		});
		expect(renamed.body.rooms.den).toEqual({
			profile: "evening",
			config: "evening",
			source: "config",
		});
		expect(renamed.body.profiles.evening.from).toBe("day");
		const inUse = await write("DELETE", "/api/config/profiles/evening");
		expect(inUse.status).toBe(409);
		expect(inUse.body.errors[0].message).toBe("Used by den");
		expect(
			(await write("DELETE", "/api/config/profiles/nursery-2")).status,
		).toBe(200);
		expect((await write("DELETE", "/api/config/profiles/missing")).status).toBe(
			404,
		);
		expect(Object.keys((await view()).profiles).sort()).toEqual([
			"evening",
			"nursery",
			"reading",
		]);
	} finally {
		await api.stop();
	}
});

test("running holds keep their end time when the hold length changes", async () => {
	const { api, write, dispatch, clock, c, on } = await setup();
	try {
		on("Den lamp");
		on("Loft lamp");
		const press = (action: string) =>
			dispatch({
				type: "mqtt",
				topic: "zigbee2mqtt/den_remote",
				value: { action },
				retained: false,
			});
		press("on");
		const held = c.states.get("Den lamp")?.overrides.brightnessPct;
		expect(held?.until).toBe(clock.now + 43200000);
		clock.now += 60000;
		const res = await write("PUT", "/api/config/hold", { holdTtlMs: 3600000 });
		expect(res.body.holdTtlMs).toEqual({
			value: 3600000,
			config: 43200000,
			source: "overlay",
		});
		expect(c.states.get("Den lamp")?.overrides.brightnessPct?.until).toBe(
			held?.until ?? 0,
		);
		// New holds use the new length.
		dispatch({
			type: "mqtt",
			topic: "zigbee2mqtt/Loft lamp/set",
			value: { brightness_step: 20 },
			retained: false,
		});
		expect(c.states.get("Loft lamp")?.overrides.brightnessPct?.until).toBe(
			clock.now + 3600000,
		);
	} finally {
		await api.stop();
	}
});

test("remote buttons are bound, removed and paired by pressing", async () => {
	const { api, write, view, dispatch, c, get } = await setup();
	try {
		const reader = (
			await fetch(new URL("/api/events", api.server.url))
		).body?.getReader();
		if (!reader) throw Error("no stream");
		let buffer = "";
		async function next(name: string) {
			for (;;) {
				while (!buffer.includes("\n\n")) {
					const chunk = await reader?.read();
					if (!chunk?.value) throw Error("closed");
					buffer += new TextDecoder().decode(chunk.value);
				}
				const line = buffer.slice(0, buffer.indexOf("\n\n"));
				buffer = buffer.slice(line.length + 2);
				if (line.startsWith(`event: ${name}\n`))
					return JSON.parse(line.split("data: ")[1] ?? "");
			}
		}
		await next("snapshot");
		dispatch({
			type: "mqtt",
			topic: "zigbee2mqtt/loft_switch",
			value: { action: "single" },
			retained: false,
		});
		expect(await next("action")).toMatchObject({
			device: "loft_switch",
			action: "single",
		});
		expect((await view()).seen["loft_switch"]?.[0]?.action).toBe("single");
		const bound = await write("PUT", "/api/config/remotes/loft_switch/single", {
			room: "loft",
			sleep: "toggle",
		});
		expect(bound.body.remotes.loft_switch.single.source).toBe("overlay");
		expect((await next("settings")).changes).toBe(1);
		dispatch({
			type: "mqtt",
			topic: "zigbee2mqtt/loft_switch",
			value: { action: "single" },
			retained: false,
		});
		expect(c.switches.get("sleep_loft")).toBe(true);
		const removed = await write("DELETE", "/api/config/remotes/den_remote/off");
		expect(removed.body.remotes.den_remote.off).toEqual({
			action: null,
			config: { room: "den", sleep: "toggle" },
			source: "overlay",
		});
		expect(c.config.remotes["den_remote"]?.["off"]).toBeUndefined();
		// Reset one change, then everything.
		await write("DELETE", "/api/config/overlay/remotes/den_remote/off");
		expect(c.config.remotes["den_remote"]?.["off"]).toBeDefined();
		const all = await write("DELETE", "/api/config/overlay");
		expect(all.body.changes).toEqual([]);
		expect((await get("/api/config")).body.remotes.loft_switch).toBeUndefined();
		await reader.cancel();
	} finally {
		await api.stop();
	}
});

test("export is config.json with the edits, and needs the token", async () => {
	const { api, write } = await setup();
	try {
		await write("PUT", "/api/config/hold", { holdTtlMs: 7200000 });
		await write("POST", "/api/config/profiles/nursery/rename", {
			name: "little",
		});
		const url = new URL("/api/config/export", api.server.url);
		expect((await fetch(url)).status).toBe(401);
		const res = await fetch(url, { headers: { authorization: "Bearer test" } });
		expect(res.headers.get("content-disposition")).toContain("config.json");
		const out = await res.json();
		expect(out.holdTtlMs).toBe(7200000);
		expect(out.profiles).toEqual({
			day: { bedtime: 1380 },
			little: { kelvin: [2000, 4500] },
		});
		expect(out.rooms.nook).toEqual({ profile: "little" });
		expect(out.verifiedModels).toBeUndefined();
		const unauthorised = await fetch(
			new URL("/api/config/hold", api.server.url),
			{
				method: "PUT",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ holdTtlMs: 3600000 }),
			},
		);
		expect(unauthorised.status).toBe(401);
	} finally {
		await api.stop();
	}
});

test("the overlay is saved with the state and survives a restart", async () => {
	const { api, write, c, settings, inputs } = await setup();
	try {
		await write("PUT", "/api/config/rooms/nook", { profile: "day" });
		const state = JSON.parse(serialize(c, false, settings.stored));
		expect(state.overlay).toEqual({ rooms: { nook: { profile: "day" } } });
		const again = new Settings(file, state.overlay);
		expect(again.config.rooms["nook"]?.profile).toBe("day");
		expect(again.status()).toEqual({
			fallback: null,
			changes: 1,
			rooms: { nook: "nursery" },
		});
		// A redacted capture hashes the names in a config change too.
		const frame = privacy().frame({
			at: 0,
			input: inputs.find((i) => i.type === "config") ?? { type: "flush" },
			decisions: [],
		});
		expect(frame.input.type).toBe("config");
		if (frame.input.type === "config") {
			expect(Object.keys(frame.input.config.rooms)).not.toContain("nook");
			expect(JSON.stringify(frame.input.config)).not.toContain("Den lamp");
		}
	} finally {
		await api.stop();
	}
});

test("a set-aside overlay is reported in status", async () => {
	const { api, view } = await setup({ deleted: ["nursery"] });
	try {
		const status = statusSchema.parse(
			await (await fetch(new URL("/api/status", api.server.url))).json(),
		);
		expect(status.settings.fallback).toEqual([
			{ path: "rooms.nook.profile", message: "Unknown binding" },
		]);
		expect(status.profiles["nursery"]).toBeDefined();
		const v = await view();
		expect(v.changes).toEqual([
			{ key: ["deleted", "nursery"], kind: "deleted", profile: "nursery" },
		]);
	} finally {
		await api.stop();
	}
});

test("a room's new profile shows in Recent, but a rename doesn't", async () => {
	const { api, write, c } = await setup();
	try {
		await write("PUT", "/api/config/rooms/loft", { profile: "nursery" });
		const logged = c.log.flatMap((d) => entry(d) ?? []);
		const moved = logged.filter((e) => e.event === "config");
		expect(moved.map((e) => e.id)).toEqual(["Loft lamp"]);
		expect(moved[0]?.reasons).toContain("profile nursery");
		expect(moved[0]?.reasons).toContain("was day");
		const items = recent(logged, (id) => c.config.lights[id]?.room);
		expect(items[0]?.text).toBe("Loft now uses the nursery profile");
		expect(items[0]?.why).toStartWith("was day");
		const before = c.log.length;
		await write("POST", "/api/config/profiles/day/rename", { name: "evening" });
		expect(
			c.log
				.slice(before)
				.filter((d) => d.reasons.some((r) => r.startsWith("profile "))),
		).toEqual([]);
	} finally {
		await api.stop();
	}
});
