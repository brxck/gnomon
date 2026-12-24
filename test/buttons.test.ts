import { expect, test } from "bun:test";
import { type Action, binding } from "../src/core/config";
import {
	bindingOf,
	changeLine,
	describe,
	draftOf,
	hours,
	KINDS,
	kindOf,
} from "../src/service/ui/buttons";

const first = { room: "den", light: "Den lamp", group: "den_lights" };
const shapes: Action[] = [
	{ group: "den_lights", power: "toggle" },
	{ group: "den_lights", step: 10, repeatMs: 300 },
	{ group: "den_lights", stop: true },
	{ light: "Den lamp", power: "toggle" },
	{ light: "Den lamp", power: true },
	{ light: "Den lamp", power: false },
	{ room: "den", sleep: "toggle" },
	{ light: "Den lamp", step: -10, repeatMs: 400 },
	{ light: "Den lamp", step: 10 },
	{ light: "Den lamp", stop: true },
	{ group: "den_lights", power: false },
	{ light: "Den lamp", set: { brightnessPct: 70 } },
	{ light: "Den lamp", set: { brightnessPct: 30, kelvin: 2200 } },
];

test("every binding shape goes through the sheet's draft unchanged", () => {
	for (const b of shapes) {
		expect(bindingOf(draftOf(b, first))).toEqual(b);
		expect(binding.safeParse(b).success).toBe(true);
	}
	expect(bindingOf(draftOf(null, first))).toBeNull();
});

test("a new draft of each kind is a valid binding", () => {
	for (const [kind] of KINDS) {
		const b = bindingOf({ ...draftOf(null, first), kind });
		expect(kindOf(b)).toBe(kind);
		if (b) expect(binding.safeParse(b).success).toBe(true);
	}
});

test("buttons and changes read as words", () => {
	expect(describe({ light: "Den lamp", step: -10, repeatMs: 400 })).toEqual([
		"minus",
		"Den lamp −10%",
		"every 400 ms while held",
	]);
	expect(describe({ light: "Den lamp", set: { brightnessPct: 70 } })[1]).toBe(
		"Den lamp to 70%",
	);
	expect(describe(null)[1]).toBe("Nothing");
	expect(hours(4 * 3_600_000)).toBe("4 h");
	expect(
		changeLine({
			key: ["profiles", "day"],
			kind: "profile",
			profile: "day",
			made: false,
			fields: ["bedtime", "sunset.offset"],
		}),
	).toEqual({ what: "Profile day", how: "bedtime, sunset shift" });
	expect(
		changeLine({
			key: ["holdTtlMs"],
			kind: "holdTtlMs",
			value: 4 * 3_600_000,
			was: 12 * 3_600_000,
		}).how,
	).toBe("4 h, was 12 h");
	expect(
		changeLine({
			key: ["remotes", "den_remote", "hold"],
			kind: "remote",
			remote: "den_remote",
			button: "hold",
			action: { light: "Den lamp", stop: true },
			was: null,
		}).how,
	).toBe("new button");
});
