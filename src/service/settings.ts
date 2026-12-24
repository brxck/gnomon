// The settings in use: config.json with the UI's overlay merged over it.
// Holds the overlay between edits; the HTTP API edits it and the session
// applies the merged config. config.json itself is never written.
import type { Binding, Config } from "../core/config";
import { config } from "../core/config";
import {
	type Base,
	baseline,
	type Change,
	changes,
	configured,
	type Issue,
	isRecord,
	issuesOf,
	merge,
	type Overlay,
	origin,
	overlay,
	Refused,
	resolve,
} from "../core/overlay";
import type { Profile } from "../curve";
import { logger } from "./logger";

export type Source = "config" | "overlay";
// GET /api/config: the merged settings, and where each value comes from.
export type ConfigView = {
	followers: Config["followers"];
	schedules: Config["schedules"];
	remoteFades: Config["remoteFades"];
	// Why the saved overlay was set aside at start-up, if it was.
	fallback: Issue[] | null;
	holdTtlMs: { value: number; config: number; source: Source };
	profiles: Record<
		string,
		{
			value: Profile;
			// What the value is compared with: config.json's profile, or the
			// schema defaults for a profile made in the UI.
			base: Profile;
			// Its name in config.json, or null if made in the UI.
			from: string | null;
			// Fields saved in the overlay, as dotted paths.
			changed: string[];
			rooms: string[];
		}
	>;
	rooms: Record<
		string,
		{ profile: string; config: string | null; source: Source }
	>;
	remotes: Record<
		string,
		Record<
			string,
			{ action: Binding | null; config: Binding | null; source: Source }
		>
	>;
	// Recent button presses per device, newest first.
	seen: Record<string, { action: string; at: number }[]>;
	changes: Change[];
	// What stays in config.json, in brief. No location: the view needs no
	// token, and the export, which has it, does.
	house: {
		located: boolean;
		zoned: boolean;
		lights: string[];
		groups: string[];
		// Devices a follower or schedule can switch: Zigbee2MQTT's, and those
		// already in a rule, less lights, group topics and remotes.
		devices: string[];
		recording: boolean;
		verifiedModels: number;
	};
};

export class Settings {
	readonly base: Base;
	// The overlay edits build on. Empty when the saved one isn't an overlay.
	overlay: Overlay = {};
	// What's saved in the state file, kept as it was until the next edit.
	stored: unknown;
	config: Config;
	fallback: Issue[] | null = null;
	constructor(raw: unknown, saved: unknown) {
		if (!isRecord(raw)) throw Error("config.json must be a JSON object");
		this.base = { raw, config: config.parse(raw) };
		this.stored = saved;
		this.config = this.base.config;
		if (saved === undefined) return;
		const shape = overlay.safeParse(saved);
		if (shape.success) this.overlay = shape.data;
		const result = shape.success
			? resolve(raw, shape.data)
			: { ok: false as const, issues: issuesOf(shape.error, ["overlay"]) };
		if (result.ok) this.config = result.config;
		else {
			this.fallback = result.issues;
			logger.error(
				"Saved settings don't fit config.json; using config.json alone:",
				result.issues.map((i) => `${i.path}: ${i.message}`).join("; "),
			);
		}
	}
	// Apply one edit. Throws Refused, with field-level issues, if the
	// merged result doesn't pass the schema; nothing changes then.
	edit(change: (base: Base, o: Overlay, merged: Config) => Overlay): Config {
		const next = change(this.base, structuredClone(this.overlay), this.config);
		const result = resolve(this.base.raw, next);
		if (!result.ok) throw new Refused(result.issues);
		this.overlay = next;
		this.stored = Object.keys(next).length ? next : undefined;
		this.config = result.config;
		this.fallback = null;
		return result.config;
	}
	// config.json with the overlay applied, in the file's own shape.
	export() {
		return this.fallback ? this.base.raw : merge(this.base.raw, this.overlay);
	}
	// What the status stream carries: enough for the dots and the banner.
	status() {
		const o = this.fallback ? {} : this.overlay;
		return {
			fallback: this.fallback,
			changes: changes(this.base, this.overlay).length,
			rooms: Object.fromEntries(
				Object.keys(o.rooms ?? {}).map((r) => [r, configured(this.base, o, r)]),
			),
		};
	}
	view(
		seen: Map<string, { action: string; at: number }[]>,
		known: string[] = [],
	): ConfigView {
		const o = this.fallback ? {} : this.overlay;
		const c = this.config;
		const taken = new Set([
			...Object.keys(c.lights),
			...Object.values(c.groups).map((g) => g.topic),
			...Object.keys(c.remotes),
			...seen.keys(),
		]);
		const devices = [
			...new Set([
				...known.filter((d) => !taken.has(d)),
				...c.followers.map((f) => f.device),
				...c.schedules.flatMap((s) => s.devices),
			]),
		].sort((a, b) => a.localeCompare(b));
		const base = this.base;
		const rooms = (name: string) =>
			Object.entries(c.rooms)
				.filter(([, r]) => r.profile === name)
				.map(([k]) => k);
		// Every bound button, plus config.json's buttons removed here.
		const remotes: ConfigView["remotes"] = {};
		const put = (remote: string, button: string, action: Binding | null) => {
			const buttons = remotes[remote] ?? {};
			remotes[remote] = buttons;
			buttons[button] = {
				action,
				config: base.config.remotes[remote]?.[button] ?? null,
				source:
					o.remotes?.[remote]?.[button] === undefined ? "config" : "overlay",
			};
		};
		for (const [remote, buttons] of Object.entries(c.remotes))
			for (const [button, action] of Object.entries(buttons))
				put(remote, button, action);
		for (const [remote, buttons] of Object.entries(o.remotes ?? {}))
			for (const [button, action] of Object.entries(buttons))
				if (action === null) put(remote, button, null);
		return {
			fallback: this.fallback,
			remoteFades: c.remoteFades,
			followers: c.followers,
			schedules: c.schedules,
			holdTtlMs: {
				value: c.holdTtlMs,
				config: base.config.holdTtlMs,
				source: o.holdTtlMs === undefined ? "config" : "overlay",
			},
			profiles: Object.fromEntries(
				Object.entries(c.profiles).map(([name, value]) => [
					name,
					{
						value,
						base: baseline(base, o, name),
						from: origin(base, o, name),
						changed: changes(base, o).flatMap((ch) =>
							ch.kind === "profile" && ch.profile === name ? ch.fields : [],
						),
						rooms: rooms(name),
					},
				]),
			),
			rooms: Object.fromEntries(
				Object.entries(c.rooms).map(([room, r]) => [
					room,
					{
						profile: r.profile,
						config: configured(base, o, room),
						source: o.rooms?.[room] ? "overlay" : "config",
					},
				]),
			),
			remotes,
			seen: Object.fromEntries(seen),
			// Listed even when set aside, so each can be reset on its own.
			changes: changes(base, this.overlay),
			house: {
				located: c.latitude !== undefined && c.longitude !== undefined,
				zoned: c.timezone !== undefined,
				lights: Object.keys(c.lights),
				groups: Object.keys(c.groups),
				devices,
				recording: c.recording !== undefined,
				verifiedModels: c.verifiedModels.length,
			},
		};
	}
}
