import { expect, test } from "bun:test";
import { config } from "../src/core/config";
import { Controller } from "../src/service/controller";
import { file } from "./house-config";

const base = {
	...file,
	timezone: "UTC",
	groups: { pair: { topic: "Pair", lights: ["Den lamp", "Loft lamp"] } },
	remotes: {
		button: {
			off: { group: "pair", power: false },
			on: { group: "pair", power: true },
		},
	},
};
function setup(options: object) {
	let now = Date.UTC(2026, 0, 5);
	const sent: unknown[] = [];
	const c = new Controller(
		config.parse({ ...base, ...options }),
		(topic, v) => {
			if (topic === "zigbee2mqtt/Plug/set") sent.push(v);
		},
		() => now,
		0,
		{ sunrise: 360, sunset: 1080 },
		() => undefined,
	);
	const report = (id: string, state: string) =>
		c.receive(`zigbee2mqtt/${id}`, { state });
	return {
		c,
		sent,
		report,
		advance: (ms: number) => {
			now += ms;
			c.flush();
		},
	};
}
const follower = { device: "Plug", group: "pair" };
test("a hand change cancels a pending delayed follower", () => {
	const { c, report, advance, sent } = setup({
		followers: [{ ...follower, onDelayMs: 1000 }],
	});
	report("Den lamp", "ON");
	c.receive("zigbee2mqtt/Plug/set", { state: "OFF" });
	advance(1100);
	expect(sent).toEqual([]);
});
test("any on, all off, manual power survives partial reports and remote acts before reports", () => {
	const { c, sent, report } = setup({ followers: [follower] });
	report("Den lamp", "ON");
	report("Plug", "OFF");
	report("Loft lamp", "ON");
	report("Den lamp", "OFF");
	expect(sent).toEqual([{ state: "ON" }]);
	report("Loft lamp", "OFF");
	expect(sent.at(-1)).toEqual({ state: "OFF" });
	c.action("button", "on");
	expect(sent.at(-1)).toEqual({ state: "ON" });
	report("Den lamp", "ON");
	report("Loft lamp", "ON");
	c.action("button", "off");
	expect(sent.at(-1)).toEqual({ state: "OFF" });
	report("Den lamp", "OFF");
	report("Loft lamp", "OFF");
	expect(sent).toHaveLength(4);
});
test("delayed one-way power and follower curve claims", () => {
	const { c, sent, report, advance } = setup({
		followers: [
			{ ...follower, onDelayMs: 200, mode: "onOnly" },
			{ ...follower, device: "Nook lamp" },
		],
	});
	report("Den lamp", "ON");
	const s = c.states.get("Nook lamp");
	expect(s?.profile).toEqual(c.states.get("Den lamp")?.profile);
	expect(s?.claims.brightnessPct?.asked).toBe(s?.desired.brightnessPct);
	c.receive("zigbee2mqtt/Nook lamp", {
		state: "ON",
		brightness: Math.round((s?.desired.brightnessPct ?? 0) * 2.54),
	});
	expect(c.states.get("Nook lamp")?.overrides).toEqual({});
	advance(199);
	expect(sent).toHaveLength(0);
	advance(1);
	c.action("button", "off");
	expect(sent).toEqual([{ state: "ON" }]);
});
test("Monday sunset to Tuesday sunrise, startup, manual change, blocking and reconnect", () => {
	const { c, sent, report, advance } = setup({
		schedules: [
			{
				devices: ["Plug"],
				on: "sunset-30m",
				off: "sunrise+15m",
				days: [1],
				offWhile: { group: "pair" },
			},
		],
	});
	c.tick(1050);
	expect(sent).toEqual([{ state: "ON" }]);
	report("Plug", "OFF");
	c.tick(1100);
	expect(sent).toHaveLength(1);
	report("Den lamp", "ON");
	expect(sent.at(-1)).toEqual({ state: "OFF" });
	report("Den lamp", "OFF");
	report("Loft lamp", "OFF");
	expect(sent.at(-1)).toEqual({ state: "ON" });
	report("Plug/availability", "offline");
	report("Plug/availability", "online");
	expect(sent).toHaveLength(4);
	advance(86400000);
	c.tick(374);
	expect(sent).toHaveLength(4);
	c.tick(375);
	expect(sent.at(-1)).toEqual({ state: "OFF" });
	c.tick(1100);
	expect(sent).toHaveLength(5);
});
test("reject invalid edges and circular sources", () => {
	expect(() =>
		config.parse({
			...base,
			schedules: [{ devices: ["Plug"], on: "24:01", off: "sunset" }],
		}),
	).toThrow("HH:MM");
	expect(() =>
		config.parse({ ...base, followers: [{ ...follower, device: "Den lamp" }] }),
	).toThrow("own source");
});
