// Settings saved from the web UI, as an overlay over config.json. The
// overlay holds only what changed. Merged over the file, the result must
// pass the same `config` schema as the file itself. Pure: no I/O.
import { z } from "zod";
import { type Profile, profile } from "../curve";
import {
	type Binding,
	binding,
	type Config,
	config,
	fade,
	fadeKey,
	followers,
	schedules,
} from "./config";

const id = z.string().min(1);
// A name given to a profile in the UI. It's the key in config.json.
export const profileName = z
	.string()
	.max(40, "Use at most 40 characters")
	.regex(/^[a-z0-9][a-z0-9-]*$/, "Use lower case letters, numbers and dashes");
export const overlay = z.strictObject({
	followers: followers.optional(),
	schedules: schedules.optional(),
	remoteFades: z.partialRecord(fadeKey, fade).optional(),
	// Changed fields by profile name, and whole profiles made in the UI.
	profiles: z.record(id, z.record(z.string(), z.unknown())).optional(),
	// config.json profile name -> its name now.
	renamed: z.record(id, id).optional(),
	// config.json profiles deleted in the UI.
	deleted: z.array(id).optional(),
	rooms: z.record(id, z.strictObject({ profile: id })).optional(),
	holdTtlMs: z.number().positive().optional(),
	// null removes a button that config.json binds.
	remotes: z.record(id, z.record(id, binding.nullable())).optional(),
});
export type Overlay = z.infer<typeof overlay>;
type Raw = Record<string, unknown>;
// config.json as read, and as parsed with the schema's defaults.
export type Base = { raw: Raw; config: Config };
export type Issue = { path: string; message: string };

// An edit that can't be made, with why, field by field.
export class Refused extends Error {
	constructor(
		readonly issues: Issue[],
		readonly status = 400,
	) {
		super(issues.map((i) => i.message).join("; "));
	}
}
export const isRecord = (v: unknown): v is Raw =>
	typeof v === "object" && v !== null && !Array.isArray(v);
const record = (v: unknown): Raw => (isRecord(v) ? v : {});
export function equal(a: unknown, b: unknown): boolean {
	if (Array.isArray(a) && Array.isArray(b))
		return a.length === b.length && a.every((x, i) => equal(x, b[i]));
	if (isRecord(a) && isRecord(b)) {
		const keys = Object.keys(a);
		return (
			keys.length === Object.keys(b).length &&
			keys.every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
		);
	}
	return a === b;
}
export function issuesOf(error: z.ZodError, prefix: string[] = []): Issue[] {
	return error.issues.map((i) => ({
		path: [...prefix, ...i.path.map(String)].join("."),
		message: i.message,
	}));
}
export const defaults = (): Profile => profile.parse({});

// The overlay over config.json, in the file's own shape: keys the file
// leaves to schema defaults stay out unless the overlay sets them.
export function merge(file: Raw, o: Overlay): Raw {
	const out = structuredClone(file);
	if (o.followers) out["followers"] = o.followers;
	if (o.schedules) out["schedules"] = o.schedules;
	const profiles = { ...record(out["profiles"]) };
	const rooms = copies(out["rooms"]);
	for (const name of o.deleted ?? []) delete profiles[name];
	const renamed = rename(profiles, o.renamed ?? {});
	for (const r of Object.values(rooms)) {
		const p = r["profile"];
		if (typeof p === "string") r["profile"] = renamed.get(p) ?? p;
	}
	for (const [name, patch] of Object.entries(o.profiles ?? {}))
		profiles[name] = patched(record(profiles[name]), patch);
	// Rooms come from config.json; the overlay only picks their profile.
	for (const [k, r] of Object.entries(o.rooms ?? {}))
		if (rooms[k]) rooms[k] = { ...rooms[k], profile: r.profile };
	out["profiles"] = profiles;
	out["rooms"] = rooms;
	if (o.holdTtlMs !== undefined) out["holdTtlMs"] = o.holdTtlMs;
	if (o.remoteFades)
		out["remoteFades"] = { ...record(out["remoteFades"]), ...o.remoteFades };
	if (o.remotes) out["remotes"] = rebind(out["remotes"], o.remotes);
	return out;
}
// A map of objects, each copied one level deep.
const copies = (v: unknown) =>
	Object.fromEntries(
		Object.entries(record(v)).map(([k, x]): [string, Raw] => [
			k,
			{ ...record(x) },
		]),
	);
// Move renamed profiles in place. They move together, so a chain (b to c,
// then a to b) works. Returns each move, old name to new.
function rename(profiles: Raw, renames: Record<string, string>) {
	const moves = Object.entries(renames).filter(([from]) =>
		Object.hasOwn(profiles, from),
	);
	const moved = new Map(moves.map(([from]) => [from, profiles[from]]));
	for (const [from] of moves) delete profiles[from];
	for (const [from, to] of moves) {
		if (Object.hasOwn(profiles, to))
			throw new Refused(
				[
					{
						path: `profiles.${to}`,
						message: `config.json has a profile called ${to}, and ${from} was renamed to it`,
					},
				],
				409,
			);
		profiles[to] = moved.get(from);
	}
	return new Map(moves);
}
// A profile with a patch over it; groups such as sunrise merge by field.
function patched(into: Raw, patch: Raw): Raw {
	const next: Raw = { ...into };
	for (const [k, v] of Object.entries(patch))
		next[k] =
			isRecord(v) && isRecord(into[k])
				? { ...record(into[k]), ...v }
				: structuredClone(v);
	return next;
}
function rebind(file: unknown, edits: NonNullable<Overlay["remotes"]>) {
	const remotes = copies(file);
	for (const [r, buttons] of Object.entries(edits)) {
		const into = remotes[r] ?? {};
		remotes[r] = into;
		for (const [b, action] of Object.entries(buttons))
			if (action === null) delete into[b];
			else into[b] = structuredClone(action);
	}
	return remotes;
}
export type Resolved =
	| { ok: true; config: Config; raw: Raw }
	| { ok: false; issues: Issue[] };
// Merge and check against the full schema, "Unknown binding" included.
export function resolve(file: Raw, o: Overlay): Resolved {
	let raw: Raw;
	try {
		raw = merge(file, o);
	} catch (error) {
		if (error instanceof Refused) return { ok: false, issues: error.issues };
		throw error;
	}
	const result = config.safeParse(raw);
	return result.success
		? { ok: true, config: result.data, raw }
		: { ok: false, issues: issuesOf(result.error) };
}

// The config.json profile a profile came from, or null if made in the UI.
export function origin(base: Base, o: Overlay, name: string) {
	for (const [from, to] of Object.entries(o.renamed ?? {}))
		if (to === name && Object.hasOwn(base.config.profiles, from)) return from;
	return Object.hasOwn(base.config.profiles, name) &&
		!Object.hasOwn(o.renamed ?? {}, name) &&
		!(o.deleted ?? []).includes(name)
		? name
		: null;
}
// What a profile's values are compared with: config.json's, or the schema
// defaults for a profile made in the UI.
export function baseline(base: Base, o: Overlay, name: string): Profile {
	const from = origin(base, o, name);
	return (from && base.config.profiles[from]) || defaults();
}
// The profile config.json gives a room, under its name now.
export function configured(base: Base, o: Overlay, room: string) {
	const p = base.config.rooms[room]?.profile;
	if (!p || (o.deleted ?? []).includes(p)) return null;
	return o.renamed?.[p] ?? p;
}
// Leaf by leaf, what `next` changes from `prev`. Arrays are leaves.
function diff(next: Raw, prev: Raw): Raw {
	const out: Raw = {};
	for (const [k, v] of Object.entries(next)) {
		const p = prev[k];
		if (isRecord(v) && isRecord(p)) {
			const d = diff(v, p);
			if (Object.keys(d).length) out[k] = d;
		} else if (!equal(v, p)) out[k] = v;
	}
	return out;
}
export function leaves(patch: Raw, prefix = ""): string[] {
	return Object.entries(patch).flatMap(([k, v]) =>
		isRecord(v) ? leaves(v, `${prefix}${k}.`) : [`${prefix}${k}`],
	);
}
const notFound = (path: string, what: string) =>
	new Refused(
		[{ path, message: `No ${what} called ${path.split(".").at(-1)}` }],
		404,
	);
function profileOf(merged: Config, name: string) {
	if (!Object.hasOwn(merged.profiles, name))
		throw notFound(`profiles.${name}`, "profile");
	return merged.profiles[name] ?? defaults();
}
function freeName(merged: Config, name: string, path = "name") {
	const result = profileName.safeParse(name);
	if (!result.success) throw new Refused(issuesOf(result.error, [path]));
	taken(merged, name);
}
const without = <T>(map: Record<string, T> | undefined, key: string) => {
	const out = { ...map };
	delete out[key];
	return Object.keys(out).length ? out : undefined;
};
// Drop empty parts, so an overlay with nothing in it is {}.
function tidy(o: Overlay): Overlay {
	const out: Overlay = {};
	if (o.followers) out.followers = o.followers;
	if (o.schedules) out.schedules = o.schedules;
	if (o.remoteFades && Object.keys(o.remoteFades).length)
		out.remoteFades = o.remoteFades;
	if (o.profiles && Object.keys(o.profiles).length) out.profiles = o.profiles;
	if (o.renamed && Object.keys(o.renamed).length) out.renamed = o.renamed;
	if (o.deleted?.length) out.deleted = o.deleted;
	if (o.rooms && Object.keys(o.rooms).length) out.rooms = o.rooms;
	if (o.holdTtlMs !== undefined) out.holdTtlMs = o.holdTtlMs;
	const remotes = Object.entries(o.remotes ?? {}).filter(
		([, b]) => Object.keys(b).length,
	);
	if (remotes.length) out.remotes = Object.fromEntries(remotes);
	return out;
}
function setProfiles(o: Overlay, profiles: Overlay["profiles"]): Overlay {
	return tidy({ ...o, profiles: profiles ?? {} });
}

// The edits. Each takes the overlay and returns the next one, or throws
// Refused. The caller checks the result with resolve().

// Save a profile's values. Only what differs from its baseline is kept.
export function putProfile(
	base: Base,
	o: Overlay,
	merged: Config,
	name: string,
	values: Profile,
): Overlay {
	profileOf(merged, name);
	const patch = diff(values, baseline(base, o, name));
	const profiles = { ...o.profiles };
	if (origin(base, o, name) && !Object.keys(patch).length)
		delete profiles[name];
	else profiles[name] = patch;
	return setProfiles(o, profiles);
}
// A new profile from the schema defaults, or a copy of another's values.
export function createProfile(
	o: Overlay,
	merged: Config,
	name: string,
	from: string | null = null,
): Overlay {
	freeName(merged, name);
	const values = from === null ? defaults() : profileOf(merged, from);
	// A free name has no config.json profile under it, so it starts from
	// the schema defaults.
	return setProfiles(o, { ...o.profiles, [name]: diff(values, defaults()) });
}
// Rooms on the profile move to the new name with it.
export function renameProfile(
	base: Base,
	o: Overlay,
	merged: Config,
	name: string,
	to: string,
): Overlay {
	profileOf(merged, name);
	freeName(merged, to);
	const from = origin(base, o, name);
	const renamed = { ...o.renamed };
	if (from !== null) {
		if (from === to) delete renamed[from];
		else renamed[from] = to;
	}
	const profiles = { ...o.profiles };
	const patch = profiles[name];
	delete profiles[name];
	if (patch) profiles[to] = patch;
	const rooms = Object.fromEntries(
		Object.entries(o.rooms ?? {}).map(([k, r]) => [
			k,
			r.profile === name ? { profile: to } : r,
		]),
	);
	return setProfiles({ ...o, renamed, rooms }, profiles);
}
// Refused while a room uses it: every room needs a profile.
export function deleteProfile(
	base: Base,
	o: Overlay,
	merged: Config,
	name: string,
): Overlay {
	profileOf(merged, name);
	const using = Object.entries(merged.rooms)
		.filter(([, r]) => r.profile === name)
		.map(([k]) => k);
	if (using.length)
		throw new Refused(
			[{ path: `profiles.${name}`, message: `Used by ${using.join(", ")}` }],
			409,
		);
	const from = origin(base, o, name);
	const next: Overlay = { ...o };
	if (from !== null) {
		next.renamed = without(o.renamed, from) ?? {};
		next.deleted = [...new Set([...(o.deleted ?? []), from])];
	}
	const profiles = { ...o.profiles };
	delete profiles[name];
	return setProfiles(next, profiles);
}
export function setRoom(
	base: Base,
	o: Overlay,
	merged: Config,
	room: string,
	name: string,
): Overlay {
	if (!Object.hasOwn(merged.rooms, room))
		throw notFound(`rooms.${room}`, "room");
	if (!Object.hasOwn(merged.profiles, name))
		throw new Refused([
			{ path: `rooms.${room}.profile`, message: `No profile called ${name}` },
		]);
	const rooms = { ...o.rooms };
	if (configured(base, o, room) === name) delete rooms[room];
	else rooms[room] = { profile: name };
	return tidy({ ...o, rooms });
}
export function setFade(
	base: Base,
	o: Overlay,
	key: z.infer<typeof fadeKey>,
	ms: number,
) {
	const remoteFades = { ...o.remoteFades, [key]: ms };
	if (ms === base.config.remoteFades[key]) delete remoteFades[key];
	return tidy({ ...o, remoteFades });
}
export function setHoldTtl(base: Base, o: Overlay, ms: number): Overlay {
	const next: Overlay = { ...o, holdTtlMs: ms };
	if (ms === base.config.holdTtlMs) delete next.holdTtlMs;
	return tidy(next);
}
export function putRemote(
	base: Base,
	o: Overlay,
	remote: string,
	button: string,
	action: Binding,
): Overlay {
	const buttons = { ...o.remotes?.[remote] };
	if (equal(base.config.remotes[remote]?.[button], action))
		delete buttons[button];
	else buttons[button] = action;
	return tidy({ ...o, remotes: { ...o.remotes, [remote]: buttons } });
}
export function deleteRemote(
	base: Base,
	o: Overlay,
	merged: Config,
	remote: string,
	button: string,
): Overlay {
	if (!merged.remotes[remote]?.[button])
		throw notFound(`remotes.${remote}.${button}`, "button");
	const buttons = { ...o.remotes?.[remote] };
	if (base.config.remotes[remote]?.[button]) buttons[button] = null;
	else delete buttons[button];
	return tidy({ ...o, remotes: { ...o.remotes, [remote]: buttons } });
}
// Undo one change, by its key as listed in changes(), or all of them.
export function reset(
	base: Base,
	o: Overlay,
	merged: Config,
	key: string[],
): Overlay {
	const [kind, a, ...rest] = key;
	if (kind === undefined) return {};
	if (
		(kind === "followers" || kind === "schedules") &&
		key.length === 1 &&
		o[kind]
	) {
		const next = { ...o };
		delete next[kind];
		return next;
	}
	const missing = () => notFound(key.join("."), "change");
	const plain = resetPlain(o, key);
	if (plain) return plain;
	if (a === undefined) throw missing();
	if (kind === "profiles") {
		if (!Object.hasOwn(merged.profiles, a)) throw missing();
		return resetProfile(o, a, origin(base, o, a) === null, rest);
	}
	if (rest.length) throw missing();
	if (kind === "renamed") return undoRename(o, merged, a, missing);
	if (kind === "deleted") {
		if (!(o.deleted ?? []).includes(a)) throw missing();
		taken(merged, a);
		return tidy({ ...o, deleted: (o.deleted ?? []).filter((d) => d !== a) });
	}
	throw missing();
}
// The hold length, a room's profile, and remotes: just drop the entry.
function resetPlain(o: Overlay, [kind, a, b, ...more]: string[]) {
	if (
		kind === "remoteFades" &&
		b === undefined &&
		fadeKey.safeParse(a).success &&
		a !== undefined
	)
		return tidy({ ...o, remoteFades: without(o.remoteFades, a) ?? {} });
	if (kind === "holdTtlMs" && a === undefined) {
		const next = { ...o };
		delete next.holdTtlMs;
		return tidy(next);
	}
	if (a === undefined || more.length) return;
	if (kind === "rooms" && b === undefined)
		return tidy({ ...o, rooms: without(o.rooms, a) ?? {} });
	if (kind !== "remotes") return;
	return tidy({
		...o,
		remotes:
			b === undefined
				? (without(o.remotes, a) ?? {})
				: { ...o.remotes, [a]: without(o.remotes?.[a], b) ?? {} },
	});
}
function taken(merged: Config, name: string) {
	if (Object.hasOwn(merged.profiles, name))
		throw new Refused([{ path: "name", message: `${name} is taken` }], 409);
}
// A whole profile back to its baseline, or one field, such as bedtime or
// sunrise.earliest.
function resetProfile(o: Overlay, name: string, made: boolean, path: string[]) {
	const profiles = { ...o.profiles };
	const patch = structuredClone(profiles[name] ?? {});
	const [field, inner] = path;
	if (field === undefined) for (const k of Object.keys(patch)) delete patch[k];
	else if (inner === undefined) delete patch[field];
	else {
		const group = { ...record(patch[field]) };
		delete group[inner];
		if (Object.keys(group).length) patch[field] = group;
		else delete patch[field];
	}
	if (!made && !Object.keys(patch).length) delete profiles[name];
	else profiles[name] = patch;
	return setProfiles(o, profiles);
}
// A config.json profile back under its own name, with its rooms.
function undoRename(
	o: Overlay,
	merged: Config,
	from: string,
	missing: () => Refused,
) {
	const to = o.renamed?.[from];
	if (to === undefined) throw missing();
	taken(merged, from);
	const profiles = { ...o.profiles };
	const patch = profiles[to];
	delete profiles[to];
	if (patch) profiles[from] = patch;
	const rooms = Object.fromEntries(
		Object.entries(o.rooms ?? {}).map(([k, r]) => [
			k,
			r.profile === to ? { profile: from } : r,
		]),
	);
	return setProfiles(
		{ ...o, renamed: without(o.renamed, from) ?? {}, rooms },
		profiles,
	);
}

// Every change in the overlay, with the key that resets it.
export type Change =
	| {
			key: string[];
			kind: "profile";
			profile: string;
			made: boolean;
			fields: string[];
	  }
	| { key: string[]; kind: "renamed"; from: string; to: string }
	| { key: string[]; kind: "deleted"; profile: string }
	| {
			key: string[];
			kind: "room";
			room: string;
			profile: string;
			was: string | null;
	  }
	| { key: string[]; kind: "holdTtlMs"; value: number; was: number }
	| { key: string[]; kind: "followers" | "schedules"; count: number }
	| {
			key: string[];
			kind: "fade";
			field: z.infer<typeof fadeKey>;
			value: number;
			was: number;
	  }
	| {
			key: string[];
			kind: "remote";
			remote: string;
			button: string;
			action: Binding | null;
			was: Binding | null;
	  };
export function changes(base: Base, o: Overlay): Change[] {
	const out: Change[] = [];
	for (const kind of ["followers", "schedules"] as const)
		if (o[kind]) out.push({ key: [kind], kind, count: o[kind].length });
	for (const [from, to] of Object.entries(o.renamed ?? {}))
		out.push({ key: ["renamed", from], kind: "renamed", from, to });
	for (const name of o.deleted ?? [])
		out.push({ key: ["deleted", name], kind: "deleted", profile: name });
	for (const [name, patch] of Object.entries(o.profiles ?? {}))
		out.push({
			key: ["profiles", name],
			kind: "profile",
			profile: name,
			made: origin(base, o, name) === null,
			fields: leaves(patch),
		});
	for (const [room, r] of Object.entries(o.rooms ?? {}))
		out.push({
			key: ["rooms", room],
			kind: "room",
			room,
			profile: r.profile,
			was: configured(base, o, room),
		});
	for (const field of fadeKey.options) {
		const value = o.remoteFades?.[field];
		if (value !== undefined)
			out.push({
				key: ["remoteFades", field],
				kind: "fade",
				field,
				value,
				was: base.config.remoteFades[field],
			});
	}
	if (o.holdTtlMs !== undefined)
		out.push({
			key: ["holdTtlMs"],
			kind: "holdTtlMs",
			value: o.holdTtlMs,
			was: base.config.holdTtlMs,
		});
	for (const [remote, buttons] of Object.entries(o.remotes ?? {}))
		for (const [button, action] of Object.entries(buttons))
			out.push({
				key: ["remotes", remote, button],
				kind: "remote",
				remote,
				button,
				action,
				was: base.config.remotes[remote]?.[button] ?? null,
			});
	return out;
}
