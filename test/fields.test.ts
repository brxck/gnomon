import { expect, test } from "bun:test";
import { type Profile, profile, target } from "../src/curve";
import {
	curveOf,
	differing,
	FIELDS,
	GROUPS,
	momentsOf,
	type NumberField,
	problems,
	show,
	stepped,
	visible,
} from "../src/service/ui/fields";

const base = profile.parse({});
const sun = { sunrise: 480, sunset: 960 };
function field(key: string): NumberField {
	const f = FIELDS.find((x) => x.key === key);
	if (!f || f.kind === "bool" || f.kind === "choice")
		throw new Error(`no number field ${key}`);
	return f;
}

test("every field reads what it writes", () => {
	for (const f of FIELDS) {
		let back: Profile;
		if (f.kind === "bool") back = f.set(f.set(base, !f.get(base)), f.get(base));
		else if (f.kind === "choice") {
			const other = f.options.find(([k]) => k !== f.get(base))?.[0] ?? "";
			const next = f.set(base, other);
			expect(f.get(next)).toBe(other);
			back = f.set(next, f.get(base));
		} else back = f.set(stepped(f, base, 1), f.get(base));
		expect(back).toEqual(base);
	}
});

test("fixed times show in place of the sunrise and sunset windows", () => {
	const mode = FIELDS.find((f) => f.key === "day.mode");
	if (mode?.kind !== "choice") throw new Error("no day mode");
	const fixed = mode.set(base, "fixed");
	const titles = (p: Profile) =>
		GROUPS.filter((g) => visible(g, p)).map((g) => g.title);
	expect(titles(base)).toContain("Sunrise");
	expect(titles(fixed)).not.toContain("Sunrise");
	expect(titles(fixed)).not.toContain("Sunset");
	const day = GROUPS.find((g) => g.title === "Day");
	const rows = (p: Profile) =>
		day?.fields.filter((f) => visible(f, p)).map((f) => f.key);
	expect(rows(base)).toEqual(["day.mode"]);
	expect(rows(fixed)).toEqual(["day.mode", "day.sunrise", "day.sunset"]);
	expect(show(mode, fixed)).toBe("Fixed times");
});

test("fixed times stay an hour apart, like the schema", () => {
	const sunset = field("day.sunset");
	let p: Profile = {
		...base,
		day: { mode: "fixed", sunrise: 600, sunset: 675 },
	};
	p = stepped(sunset, p, -1);
	p = stepped(sunset, p, -1);
	expect(p.day.sunset).toBe(660);
	expect(profile.safeParse(p).success).toBe(true);
	const tight = { ...p, day: { ...p.day, sunset: 630 } };
	expect(Object.keys(problems(tight))).toEqual(["day.sunset"]);
	expect(profile.safeParse(tight).success).toBe(false);
});

test("the preview follows fixed times whatever today's sun", () => {
	const p: Profile = {
		...base,
		day: { mode: "fixed", sunrise: 450, sunset: 1170 },
	};
	expect(momentsOf(p, sun)).toMatchObject({ sunrise: 450, sunset: 1170 });
	expect(curveOf(p, sun)).toEqual(curveOf(p, { sunrise: 300, sunset: 1300 }));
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
