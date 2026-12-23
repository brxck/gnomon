import { expect, test } from "bun:test";
import { config } from "../src/core/config";
import {
	type Base,
	changes,
	createProfile,
	deleteProfile,
	deleteRemote,
	merge,
	type Overlay,
	putProfile,
	putRemote,
	Refused,
	renameProfile,
	reset,
	resolve,
	setHoldTtl,
	setRoom,
} from "../src/core/overlay";
import { profile } from "../src/curve";
import { Settings } from "../src/service/settings";
import { file } from "./house-config";

const base: Base = { raw: file, config: config.parse(file) };
// Apply an edit and check the result as the service would.
function apply(
	o: Overlay,
	edit: (merged: ReturnType<typeof current>) => Overlay,
) {
	const next = edit(current(o));
	const r = resolve(file, next);
	if (!r.ok) throw new Refused(r.issues);
	return next;
}
function current(o: Overlay) {
	const r = resolve(file, o);
	if (!r.ok) throw Error(JSON.stringify(r.issues));
	return r.config;
}
const refused = (fn: () => unknown) => {
	try {
		fn();
	} catch (e) {
		if (e instanceof Refused) return { status: e.status, issues: e.issues };
		throw e;
	}
	throw Error("not refused");
};

test("a profile saves only what differs from config.json", () => {
	const day = current({}).profiles["day"];
	if (!day) throw Error("no day");
	let o = apply({}, (m) =>
		putProfile(base, {}, m, "day", {
			...day,
			bedtime: 1350,
			sunset: { ...day.sunset, offset: -30 },
		}),
	);
	expect(o).toEqual({
		profiles: { day: { bedtime: 1350, sunset: { offset: -30 } } },
	});
	expect(current(o).profiles["day"]?.sunset).toEqual({
		offset: -30,
		earliest: 840,
		latest: 1320,
	});
	// Back to config.json's values: nothing left in the overlay.
	o = apply(o, (m) => putProfile(base, o, m, "day", day));
	expect(o).toEqual({});
});

test("export keeps the file's shape, with only the overlay added", () => {
	const o: Overlay = {
		profiles: { day: { bedtime: 1350 } },
		holdTtlMs: 14400000,
		remotes: {
			den_remote: { off: null, hold: { light: "Den lamp", step: 10 } },
		},
	};
	const out = merge(file, o);
	expect(out["profiles"]).toEqual({
		day: { bedtime: 1350 },
		nursery: { kelvin: [2000, 4500] },
	});
	expect(out["holdTtlMs"]).toBe(14400000);
	expect(out["remotes"]).toEqual({
		den_remote: {
			on: { light: "Den lamp", set: { brightnessPct: 80 } },
			hold: { light: "Den lamp", step: 10 },
		},
	});
	expect("verifiedModels" in out).toBe(false);
	expect(config.safeParse(out).success).toBe(true);
});

test("new profiles start from the schema defaults or copy another", () => {
	let o = apply({}, (m) => createProfile({}, m, "reading"));
	expect(current(o).profiles["reading"]).toEqual(profile.parse({}));
	expect(o.profiles?.["reading"]).toEqual({});
	o = apply(o, (m) => createProfile(o, m, "nursery-copy", "nursery"));
	expect(current(o).profiles["nursery-copy"]).toEqual(
		current(o).profiles["nursery"],
	);
	expect(refused(() => createProfile(o, current(o), "day")).status).toBe(409);
	const bad = refused(() => createProfile(o, current(o), "Reading Room"));
	expect(bad.status).toBe(400);
	expect(bad.issues[0]?.path).toBe("name");
	// A profile made here compares with the defaults; it stays when equal.
	o = apply(o, (m) => putProfile(base, o, m, "reading", profile.parse({})));
	expect(o.profiles?.["reading"]).toEqual({});
});

test("renaming a config.json profile moves its rooms and shows in export", () => {
	let o = apply({}, (m) => setRoom(base, {}, m, "nook", "day"));
	o = apply(o, (m) => renameProfile(base, o, m, "day", "evening"));
	const merged = current(o);
	expect(Object.keys(merged.profiles).sort()).toEqual(["evening", "nursery"]);
	expect(merged.rooms["den"]?.profile).toBe("evening");
	expect(merged.rooms["nook"]?.profile).toBe("evening");
	expect(o.renamed).toEqual({ day: "evening" });
	expect(Object.keys(merge(file, o)["profiles"] ?? {})).toContain("evening");
	// Its edits follow the new name, and the old name is free again.
	const evening = merged.profiles["evening"];
	if (!evening) throw Error("no evening");
	o = apply(o, (m) =>
		putProfile(base, o, m, "evening", { ...evening, eveningPct: 30 }),
	);
	expect(o.profiles).toEqual({ evening: { eveningPct: 30 } });
	o = apply(o, (m) => createProfile(o, m, "day"));
	expect(current(o).profiles["day"]).toEqual(profile.parse({}));
	expect(current(o).profiles["evening"]?.bedtime).toBe(1380);
});

test("renames can swap through each other", () => {
	let o = apply({}, (m) => renameProfile(base, {}, m, "nursery", "small"));
	o = apply(o, (m) => renameProfile(base, o, m, "day", "nursery"));
	const merged = current(o);
	expect(merged.profiles["nursery"]?.bedtime).toBe(1380);
	expect(merged.profiles["small"]?.kelvin).toEqual([2000, 4500]);
	expect(merged.rooms["nook"]?.profile).toBe("small");
	// Renamed back to its config.json name, the rename goes.
	o = apply(o, (m) => renameProfile(base, o, m, "small", "tiny"));
	o = apply(o, (m) => renameProfile(base, o, m, "nursery", "day"));
	expect(o.renamed).toEqual({ nursery: "tiny" });
});

test("a profile in use can't be deleted", () => {
	const r = refused(() => deleteProfile(base, {}, current({}), "day"));
	expect(r.status).toBe(409);
	expect(r.issues[0]?.message).toBe("Used by den, loft");
	let o = apply({}, (m) => setRoom(base, {}, m, "nook", "day"));
	o = apply(o, (m) => deleteProfile(base, o, m, "nursery"));
	expect(o).toEqual({
		rooms: { nook: { profile: "day" } },
		deleted: ["nursery"],
	});
	expect(Object.keys(current(o).profiles)).toEqual(["day"]);
	// A new profile under a deleted name is a new one: the room on it is
	// still a change from config.json.
	o = apply(o, (m) => createProfile(o, m, "nursery"));
	o = apply(o, (m) => setRoom(base, o, m, "nook", "nursery"));
	expect(o.rooms).toEqual({ nook: { profile: "nursery" } });
	expect(current(o).profiles["nursery"]).toEqual(profile.parse({}));
	// Back on its config.json profile, a room drops out of the overlay.
	o = apply(o, (m) => setRoom(base, o, m, "den", "nursery"));
	o = apply(o, (m) => setRoom(base, o, m, "den", "day"));
	expect(o.rooms).toEqual({ nook: { profile: "nursery" } });
});

test("invalid edits are refused with the field that's wrong", () => {
	const day = current({}).profiles["day"];
	if (!day) throw Error("no day");
	const late = putProfile(base, {}, current({}), "day", {
		...day,
		sunrise: { offset: 0, earliest: 500, latest: 400 },
	});
	const r = resolve(file, late);
	expect(r.ok).toBe(false);
	if (!r.ok)
		expect(r.issues).toEqual([
			{
				path: "profiles.day.sunrise.earliest",
				message: "Not before must be at or before Not after",
			},
		]);
	const ghost = putRemote(base, {}, "den_remote", "up", {
		light: "Attic lamp",
		step: 10,
	});
	const g = resolve(file, ghost);
	expect(g.ok).toBe(false);
	if (!g.ok)
		expect(g.issues).toEqual([
			{ path: "remotes.den_remote.up.light", message: "Unknown binding" },
		]);
	expect(
		refused(() => setRoom(base, {}, current({}), "attic", "day")).status,
	).toBe(404);
	expect(
		refused(() => setRoom(base, {}, current({}), "den", "missing")).issues,
	).toEqual([
		{ path: "rooms.den.profile", message: "No profile called missing" },
	]);
});

test("the hold length and remotes keep only what differs", () => {
	let o = apply({}, () => setHoldTtl(base, {}, 4 * 3600000));
	expect(o).toEqual({ holdTtlMs: 14400000 });
	o = apply(o, () => setHoldTtl(base, o, 43200000));
	expect(o).toEqual({});
	o = apply(o, (m) => deleteRemote(base, o, m, "den_remote", "off"));
	expect(o).toEqual({ remotes: { den_remote: { off: null } } });
	expect(current(o).remotes["den_remote"]?.["off"]).toBeUndefined();
	o = apply(o, () =>
		putRemote(base, o, "den_remote", "off", { room: "den", sleep: "toggle" }),
	);
	expect(o).toEqual({});
	o = apply(o, () =>
		putRemote(base, o, "loft_switch", "single", {
			room: "loft",
			sleep: "toggle",
		}),
	);
	o = apply(o, (m) => deleteRemote(base, o, m, "loft_switch", "single"));
	expect(o).toEqual({});
});

test("each change is listed and can be reset alone or all at once", () => {
	let o: Overlay = {
		profiles: { day: { bedtime: 1350, sunset: { offset: -30 } }, reading: {} },
		renamed: { nursery: "small" },
		rooms: { loft: { profile: "reading" } },
		holdTtlMs: 14400000,
	};
	expect(changes(base, o).map((c) => c.key.join("/"))).toEqual([
		"renamed/nursery",
		"profiles/day",
		"profiles/reading",
		"rooms/loft",
		"holdTtlMs",
	]);
	expect(changes(base, o)[1]).toMatchObject({
		fields: ["bedtime", "sunset.offset"],
		made: false,
	});
	o = apply(o, (m) =>
		reset(base, o, m, ["profiles", "day", "sunset", "offset"]),
	);
	expect(o.profiles?.["day"]).toEqual({ bedtime: 1350 });
	o = apply(o, (m) => reset(base, o, m, ["profiles", "day", "bedtime"]));
	expect(o.profiles?.["day"]).toBeUndefined();
	o = apply(o, (m) => reset(base, o, m, ["renamed", "nursery"]));
	expect(current(o).rooms["nook"]?.profile).toBe("nursery");
	o = apply(o, (m) => reset(base, o, m, ["holdTtlMs"]));
	expect(o.holdTtlMs).toBeUndefined();
	expect(
		refused(() => reset(base, o, current(o), ["holdTtlMs", "x"])).status,
	).toBe(404);
	expect(reset(base, o, current(o), [])).toEqual({});
});

test("a saved overlay that no longer fits config.json is set aside", () => {
	const ok = new Settings(file, { holdTtlMs: 3600000 });
	expect(ok.fallback).toBeNull();
	expect(ok.config.holdTtlMs).toBe(3600000);
	// config.json gained a room on a profile the overlay deleted.
	const saved = { deleted: ["nursery"], rooms: { nook: { profile: "day" } } };
	const later = {
		...file,
		rooms: { ...file.rooms, porch: { profile: "nursery" } },
	};
	const s = new Settings(later, saved);
	expect(s.fallback).toEqual([
		{ path: "rooms.porch.profile", message: "Unknown binding" },
	]);
	expect(s.config).toEqual(config.parse(later));
	expect(s.stored).toBe(saved);
	expect(s.status()).toEqual({
		fallback: s.fallback,
		changes: 2,
		rooms: {},
	});
	// Not an overlay at all.
	const junk = new Settings(file, { profiles: 3 });
	expect(junk.fallback?.[0]?.path).toBe("overlay.profiles");
	// Reset everything clears it.
	s.edit(() => ({}));
	expect(s.fallback).toBeNull();
	expect(s.stored).toBeUndefined();
});

test("a rename into a name config.json later uses is set aside", () => {
	const s = new Settings(
		{ ...file, profiles: { ...file.profiles, evening: {} } },
		{ renamed: { day: "evening" } },
	);
	expect(s.fallback?.[0]).toEqual({
		path: "profiles.evening",
		message:
			"config.json has a profile called evening, and day was renamed to it",
	});
});
