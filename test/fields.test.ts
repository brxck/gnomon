import { expect, test } from "bun:test";
import { profile, target } from "../src/curve";
import {
	curveOf,
	differing,
	FIELDS,
	momentsOf,
	type NumberField,
	problems,
	stepped,
} from "../src/service/ui/fields";

const base = profile.parse({});
const sun = { sunrise: 480, sunset: 960 };
function field(key: string): NumberField {
	const f = FIELDS.find((x) => x.key === key);
	if (!f || f.kind === "bool") throw new Error(`no number field ${key}`);
	return f;
}

test("every field reads what it writes", () => {
	for (const f of FIELDS) {
		const next =
			f.kind === "bool" ? f.set(base, !f.get(base)) : stepped(f, base, 1);
		const back =
			f.kind === "bool" ? f.set(next, f.get(base)) : f.set(next, f.get(base));
		expect(back).toEqual(base);
	}
});

test("steppers stop at the schema's limits and at each other", () => {
	const warmest = field("kelvin.0");
	let p = { ...base, kelvin: [5400, 5500] as [number, number] };
	p = stepped(warmest, p, 1);
	p = stepped(warmest, p, 1);
	expect(p.kelvin).toEqual([5500, 5500]);
	const bedtime = field("bedtime");
	let q = { ...base, bedtime: 1425 };
	q = stepped(bedtime, q, 1);
	q = stepped(bedtime, q, 1);
	expect(q.bedtime).toBe(1440);
	expect(profile.safeParse(q).success).toBe(true);
});

test("a window whose Not before passes its Not after is flagged like the schema", () => {
	const p = { ...base, sunset: { offset: 0, earliest: 1000, latest: 900 } };
	expect(Object.keys(problems(p))).toEqual(["sunset.earliest"]);
	expect(profile.safeParse(p).success).toBe(false);
	expect(problems(base)).toEqual({});
});

test("differing lists only the fields that changed", () => {
	const p = { ...base, bedtime: 1350, warmOnDim: true };
	expect(differing(p, base).map((f) => f.key)).toEqual([
		"warmOnDim",
		"bedtime",
	]);
});

test("the preview matches the service's curve and moments", () => {
	const p = { ...base, sunset: { ...base.sunset, offset: -30 } };
	const curve = curveOf(p, sun);
	expect(curve.brightnessPct).toHaveLength(289);
	const at = target(p, 600, sun);
	expect(curve.kelvin[120]).toBe(Math.round(at.kelvin));
	expect(momentsOf(p, sun)).toEqual({
		sunrise: 480,
		sunset: 930,
		eveningDim: 1200,
		bedtime: 1380,
	});
	const early = { ...sun, sunrise: 120 };
	expect(momentsOf(base, early).sunrise).toBe(180);
});
