import { expect, test } from "bun:test";
import { serve } from "../src/service/http";
import { read } from "../src/service/offline";
import { type Input, serialize, session } from "../src/service/session";
import { snapshot, statusSchema } from "../src/service/status";

const sample = read(await Bun.file("examples/day.jsonl").text());
test("simulated day produces valid snapshots", () => {
	const { c, run } = session(sample.header, () => undefined);
	let minute = sample.header.minute;
	for (const { at, input } of sample.frames) {
		run(at, input);
		if (input.type === "tick") minute = input.minute;
		const status = statusSchema.parse(
			snapshot(c, { connected: true, ready: true }, minute),
		);
		expect(status.lights["Lamp"]?.room).toBe("zone");
	}
});
async function setup() {
	const header = structuredClone(sample.header);
	const lamp = header.config.lights["Lamp"];
	if (lamp) lamp.cctOffsetK = 125;
	const { c, run } = session(header, () => undefined);
	function dispatch(input: Input) {
		api.update(input, run(header.at + 1, input).decisions);
	}
	const api = await serve(c, dispatch, header.minute, {
		port: 0,
		token: "test",
	});
	const get = (path: string, headers?: Record<string, string>) =>
		fetch(new URL(path, api.server.url), { headers: headers ?? {} });
	const write = (path: string, data?: unknown, token = "test") =>
		fetch(new URL(path, api.server.url), {
			method: data ? "PUT" : "DELETE",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${token}`,
			},
			body: JSON.stringify(data),
		});
	return { api, get, write, c, dispatch };
}
test("guards reads and writes, validates offsets and removes saved values", async () => {
	const { api, get, write, c } = await setup();
	try {
		for (const path of ["/", "/api/events", "/api/status"]) {
			expect((await get(path, { host: "example.org" })).status).toBe(403);
			expect((await get(path, { origin: "https://example.org" })).status).toBe(
				403,
			);
		}
		const path = "/api/calibration";
		expect(
			(await write(path, { light: "Lamp", cctOffsetK: 25 }, "bad")).status,
		).toBe(401);
		expect((await write(path, { light: "Lamp", cctOffsetK: 26 })).status).toBe(
			400,
		);
		expect((await write("/api/mode", { mode: "unknown" })).status).toBe(400);
		expect(
			(await write("/calibration", { light: "Lamp", cctOffsetK: 2000 })).status,
		).toBe(200);
		expect(c.calibrations.get("Lamp")).toEqual({ 2700: { warmthK: 1000 } });
		expect(await (await write(`${path}/Lamp`)).json()).toMatchObject({
			saved: false,
			calibration: { 2700: { warmthK: 125 } },
			calibrationConfig: { 2700: { warmthK: 125 } },
		});
		expect(JSON.parse(serialize(c)).calibrations).toBeUndefined();
	} finally {
		await api.stop();
	}
});
test("writes at an anchor fill the others and refuse a reversal", async () => {
	const { api, write, c } = await setup();
	try {
		const path = "/api/calibration";
		// Not one of this light's anchors.
		expect((await write(path, { light: "Lamp", atK: 2700 })).status).toBe(400);
		expect(
			(await write(path, { light: "Lamp", atK: 2200, cctOffsetK: 25 })).status,
		).toBe(400);
		const res = await write(path, { light: "Lamp", atK: 2200, warmthK: -75 });
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(Object.keys(body.calibration).sort()).toEqual([
			"2200",
			"3500",
			"5000",
		]);
		expect(body.calibration["2200"]).toEqual({ warmthK: -75 });
		// The others keep what config's +125 K at 2,700 K gave there.
		expect(body.calibration["5000"].warmthK).toBeGreaterThan(125);
		expect(body.saved).toBe(true);
		expect(body.anchorsK).toEqual([2200, 3500, 5000]);
		for (const bad of [
			{ tint: 21 },
			{ tint: 1.5 },
			{ levelPct: 45 },
			{ levelPct: 105 },
		])
			expect(
				(await write(path, { light: "Lamp", atK: 2200, ...bad })).status,
			).toBe(400);
		const device = await (
			await write(path, { light: "Lamp", atK: 2200, tint: -3, levelPct: 90 })
		).json();
		expect(device.calibration["2200"]).toEqual({
			warmthK: -75,
			tint: -3,
			levelPct: 90,
		});
		expect(device.calibration["5000"]).toEqual(body.calibration["5000"]);
		const steep = await write(path, {
			light: "Lamp",
			atK: 3500,
			warmthK: -1000,
		});
		expect(steep.status).toBe(422);
		expect((await steep.json()).errors[0].message).toBe(
			"Too far from the neighbouring anchor",
		);
		expect(c.calibrations.get("Lamp")?.["3500"]).toEqual(
			device.calibration["3500"],
		);
		expect(JSON.parse(serialize(c)).calibrations.Lamp).toEqual(
			device.calibration,
		);
	} finally {
		await api.stop();
	}
});
test("events follow reports, writes and broker loss", async () => {
	const { api, get, dispatch, write } = await setup();
	try {
		api.connection(true, true);
		const reader = (await get("/api/events")).body?.getReader();
		if (!reader) throw Error("missing stream");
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
		expect(
			statusSchema.parse(await next("snapshot")).lights["Lamp"]?.status,
		).toBe("waiting");
		dispatch({
			type: "mqtt",
			topic: "zigbee2mqtt/Lamp",
			value: { state: "ON" },
			retained: false,
		});
		expect((await next("light")).reported.on).toBe(true);
		await write("/api/calibration", { light: "Lamp", cctOffsetK: -50 });
		expect((await next("light")).calibration).toEqual({
			2700: { warmthK: -50 },
		});
		await write("/api/mode", { mode: "paused" });
		expect((await next("house")).mode).toBe("paused");
		expect((await next("room")).mode).toBe("paused");
		api.connection(false, false);
		expect((await next("broker")).connected).toBe(false);
		expect(
			statusSchema.parse(await (await get("/api/status")).json()).lights["Lamp"]
				?.reported?.on,
		).toBe(true);
		await reader.cancel();
	} finally {
		await api.stop();
	}
});

test("sleep without a brightness hold supplies a complete target", () => {
	const { c, run } = session(sample.header, () => undefined);
	run(sample.header.at + 1, { type: "mode", mode: "sleep" });
	const status = statusSchema.parse(
		snapshot(c, { connected: true, ready: true }, sample.header.minute),
	);
	expect(status.lights["Lamp"]?.target).toEqual(
		c.states.get("Lamp")?.profile.sleep,
	);
});

for (const [id, status] of [
	["%FF", 400],
	["unknown", 404],
] as const) {
	test(`calibration reset rejects ${id} without changing the lamp`, async () => {
		const { api, write, c } = await setup();
		try {
			const before = serialize(c);
			expect((await write(`/api/calibration/${id}`)).status).toBe(status);
			expect(serialize(c)).toEqual(before);
		} finally {
			await api.stop();
		}
	});
}
