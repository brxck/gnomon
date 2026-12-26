import { type Command, type Event, initial, reduce, type State } from "../core";
import {
	type Calibration,
	deviceAt,
	same,
	TINT_DUV,
} from "../core/calibration";
import {
	type Config,
	type CtVia,
	configCalibration,
	type WhiteOptions,
	xyWhite,
} from "../core/config";
import { Bucket, Queue } from "../core/queue";
import { minute as ms, ramp, type Settings, time } from "../core/wake";
import { extendsWhite, tintedXy, useXy, xyToKelvin } from "../core/xy";
import { clamp, type Sun, target, type Values } from "../curve";
import { History } from "./history";
import { logger } from "./logger";
import { Power } from "./power";
import { schedule } from "./schedule";

const root = "zigbee2mqtt/";
type Publish = (topic: string, value: unknown, retain?: boolean) => void;
function decode(p: Record<string, unknown>) {
	const v: Partial<Values> = {};
	if (typeof p["brightness"] === "number" && p["brightness"] > 0)
		v.brightnessPct = clamp(p["brightness"] / 2.54, 1, 100);
	if (typeof p["color_temp"] === "number" && p["color_temp"] > 0)
		v.kelvin = 1e6 / p["color_temp"];
	return v;
}
// The white a report shows. With White via colour, the xy is read against
// the tinted curve Gnomon sends, so its own tint isn't a manual colour.
function white(p: Record<string, unknown>, state?: State) {
	const caps = state?.caps,
		color = p["color"];
	if (
		!caps ||
		(caps.ctVia !== "xy" && !extendsWhite(caps)) ||
		p["color_mode"] !== "xy"
	)
		return { kelvin: decode(p).kelvin };
	if (
		color &&
		typeof color === "object" &&
		"x" in color &&
		"y" in color &&
		typeof color.x === "number" &&
		typeof color.y === "number"
	) {
		const c = state.calibration;
		const kelvin = xyToKelvin(
			{ x: color.x, y: color.y },
			caps.redderWhites,
			Object.keys(c).length ? (k) => deviceAt(k, c).tint * TINT_DUV : undefined,
		);
		return { kelvin, offLocus: kelvin === undefined };
	}
	return { kelvin: undefined };
}
// A report in curve terms: tint and brightness level taken back out.
function reading(p: Record<string, unknown>, state?: State) {
	const { kelvin, offLocus } = white(p, state);
	const v: Partial<Values> & { offLocus?: boolean } = {};
	const b = p["brightness"];
	if (typeof b === "number" && b > 0) {
		const k = kelvin ?? state?.confirmed?.kelvin ?? state?.desired.kelvin;
		const level =
			state && k !== undefined ? deviceAt(k, state.calibration).levelPct : 100;
		v.brightnessPct = clamp(b / 2.54 / (level / 100), 1, 100);
	}
	if (offLocus !== undefined) {
		// A colour clears the white it replaces.
		const read: { kelvin: number | undefined; offLocus: boolean } = {
			kelvin,
			offLocus,
		};
		return { ...v, ...read };
	}
	if (kelvin !== undefined) v.kelvin = kelvin;
	return v;
}
function encode(c: Command, state?: State) {
	const caps = state?.caps;
	const cal = state?.calibration ?? {};
	const xy = !!c.kelvin && !!caps && useXy(caps, c.kelvin, state?.sentXy);
	// The colour as sent: limited to the native band unless extended.
	const k =
		c.kelvin && caps && xy && !extendsWhite(caps)
			? clamp(c.kelvin, ...caps.kelvin)
			: c.kelvin;
	const device = deviceAt(k ?? state?.desired.kelvin ?? 2700, cal);
	return {
		...(c.power !== undefined
			? { state: c.power ? "ON" : "OFF" }
			: c.brightnessPct
				? { state: null }
				: {}),
		...(c.brightnessPct
			? {
					brightness: Math.max(
						1,
						Math.round(c.brightnessPct * (device.levelPct / 100) * 2.54),
					),
				}
			: {}),
		...(c.stage ? { color_options: { execute_if_off: true } } : {}),
		...(k
			? xy
				? {
						color: tintedXy(k, caps?.redderWhites, device.tint * TINT_DUV),
					}
				: { color_temp: Math.round(1e6 / k) }
			: {}),
		transition: c.transition / 1000,
	};
}
export type Mode = "following" | "paused" | "sleep";
export class Controller {
	private power: Power;
	private minute: number;
	private profileOf(id: string, c: Config) {
		const source = c.followers.find((f) => f.device === id);
		const leader = source ? c.groups[source.group]?.lights[0] : undefined;
		return c.rooms[c.lights[leader ?? id]?.room ?? ""]?.profile;
	}
	private makePower() {
		return new Power(this.config, this.now, (id, { on, reason, at }) => {
			const s = this.states.get(id);
			const command: Command = { power: on, transition: 0, user: true };
			if (s) {
				this.pass(id, { type: "remote", power: on, set: {} }, [reason]);
				this.queues.get(this.config.lights[id]?.coordinator ?? "")?.update(id);
				const values = this.states.get(id)?.desired;
				if (on && values) {
					command.brightnessPct = values.brightnessPct;
					if (s.caps.ctVia === "xy" || s.caps.colourModes.includes("ct"))
						command.kelvin = values.kelvin;
				}
				this.pass(id, { type: "sent", command }, [reason]);
			} else {
				const entry = {
					at,
					id,
					event: "sent",
					command,
					reasons: [reason],
					target: { brightnessPct: 0, kelvin: 0 },
					sleep: false,
					overrides: [],
				};
				this.log.push(entry);
				if (this.log.length > 512) this.log.shift();
				this.output(entry);
			}
			this.publish(
				`${root + id}/set`,
				s ? encode(command, s) : { state: on ? "ON" : "OFF" },
			);
		});
	}
	private projected = new Map<string, boolean>();
	private observe(ids: string[], power?: boolean) {
		if (!this.config.followers.length && !this.config.schedules.length) return;
		for (const id of ids) {
			if (power === undefined) this.projected.delete(id);
			else this.projected.set(id, power);
		}
		for (const [name, g] of Object.entries(this.config.groups)) {
			if (!g.lights.some((l) => ids.includes(l))) continue;
			const values = g.lights.map(
				(l) => this.projected.get(l) ?? this.states.get(l)?.confirmed?.on,
			);
			if (values.some(Boolean) || values.every((v) => v === false))
				this.power.group(name, values.some(Boolean));
		}
		this.power.schedule(this.minute, this.sun);
	}
	addresses = new Map<string, string>();
	onAddress?: (id: string, address: string) => void;
	private live = new Map<string, number>();
	private verifiedGroups = new Set<string>();
	private devices?: Map<string, string>;
	private inventory?: {
		friendly_name: string;
		members: { ieee_address: string }[];
	}[];
	private members = new Map<string, string[]>();
	private reconcile() {
		const devices = this.devices;
		if (!devices || !this.inventory) return;
		this.members.clear();
		this.verifiedGroups.clear();
		for (const group of this.inventory) {
			this.members.set(
				group.friendly_name,
				group.members.flatMap((m) => devices.get(m.ieee_address) ?? []),
			);
		}
		for (const g of Object.values(this.config.groups)) {
			const actual = this.members.get(g.topic);
			if (
				!actual ||
				this.inventory.find((group) => group.friendly_name === g.topic)?.members
					.length !== actual.length ||
				actual.length !== g.lights.length ||
				!g.lights.every((id) => actual.includes(id))
			)
				logger.warn(`Z2M group mismatch: ${g.topic}`);
			else this.verifiedGroups.add(g.topic);
		}
	}
	states = new Map<string, State>();
	// Calibrations the page saved, over config's.
	calibrations = new Map<string, Calibration>();
	// White via colour, where the page set it apart from config.
	whiteOverrides = new Map<string, WhiteOptions>();
	vias = new Map<string, CtVia>();
	queues = new Map<string, Queue>();
	switches = new Map<string, boolean>([
		["pause", false],
		["sleep", false],
	]);
	log: import("./session").Decision[] = [];
	holds = new Map<
		string,
		{
			by: string;
			step: number;
			next: number;
			period: number;
			end: number;
			transition: number;
		}
	>();
	// Bridge model per light, for the status page.
	models = new Map<string, string>();
	// Each room's mode and the house's (key ""), with when it last changed.
	modes = new Map<string, { mode: Mode; since: number | null }>();
	// Today's per-light history for the day strips.
	history: History;
	// Recent button actions per Zigbee2MQTT device, newest first, so the
	// Settings page can pair a button by its press.
	seen = new Map<string, { action: string; at: number }[]>();
	// Every Zigbee2MQTT device but the coordinator, by name, so the Settings
	// page can offer them to followers and schedules.
	known: string[] = [];
	constructor(
		public config: Config,
		readonly publish: Publish,
		readonly now: () => number,
		minute: number,
		public sun: Sun,
		readonly output: (entry: unknown) => void = logger.log,
		slot = 100,
	) {
		this.minute = minute;
		this.power = this.makePower();
		for (const room of Object.keys(config.rooms)) {
			if (config.rooms[room]?.wake) this.wakes.set(room, { changes: {} });
			this.switches.set(`sleep_${room}`, false);
			this.switches.set(`adapt_${room}`, true);
		}
		this.syncModes();
		this.history = new History(History.midnight(now(), minute));
		for (const [id, l] of Object.entries(config.lights)) {
			const profile = config.profiles[this.profileOf(id, config) ?? ""];
			if (!profile) throw Error("Unknown profile");
			this.states.set(
				id,
				initial(
					profile,
					{ ...l.capabilities, execute_if_off: false },
					minute,
					sun,
					configCalibration(l),
					config.holdTtlMs,
				),
			);
			if (!this.queues.has(l.coordinator))
				this.queues.set(l.coordinator, new Queue(new Bucket(slot)));
		}
	}

	wakes = new Map<string, Settings>();
	wake(room: string) {
		const base = this.config.rooms[room]?.wake;
		const saved = this.wakes.get(room);
		if (!base || !saved) return;
		return {
			...base,
			...saved.changes,
			enabled: saved.changes.enabled ?? base.enabled,
			days: saved.changes.days ?? base.days,
			selected: saved.changes.selected ?? Object.keys(base.lights),
		};
	}
	setWake(room: string, changes: Settings["changes"]) {
		const saved = this.wakes.get(room);
		if (
			!saved ||
			changes.selected?.some((id) => this.config.lights[id]?.room !== room)
		)
			return;
		const stop =
			saved.run?.status === "waking" &&
			this.now() < saved.run.at &&
			changes.enabled === false;
		if (
			saved.run?.status === "waking" &&
			(changes.enabled === false ||
				changes.at ||
				changes.days ||
				changes.selected)
		) {
			saved.run.status = "stopped";
		}
		saved.changes = {
			...saved.changes,
			...changes,
			...(stop ? { enabled: true } : {}),
		};
		this.announceWake(room);
		this.applyModes();
	}
	private announceWake(room: string) {
		const w = this.wake(room);
		if (!w) return;
		this.publish(`gnomon/wake_${room}/state`, w.enabled ? "ON" : "OFF", true);
		this.publish(`gnomon/time_${room}/state`, w.at ?? "", true);
	}
	private checkWakes() {
		const now = this.now();
		for (const [room, saved] of this.wakes) {
			const w = this.wake(room);
			if (!w) continue;
			const old = saved.run;
			if (old?.status === "waking" && now >= old.at + w.blendMinutes * ms)
				old.status = "done";
			const { due } = schedule(w, now, this.config.timezone);
			if (due === undefined || (old && old.at >= due)) continue;
			const lit = w.selected.find((id) => this.states.get(id)?.confirmed?.on);
			const late =
				now >= due || now >= due + (w.lateMinutes - w.rampMinutes + 1) * ms;
			const status = late
				? "missed"
				: lit
					? "skipped"
					: this.modeOf(room) === "paused"
						? "stopped"
						: "waking";
			saved.run = { at: due, status, lit, started: [] };
			if (status === "waking" && this.modeOf(room) === "sleep")
				this.mode("following", room);
		}
	}
	private wakeTarget(
		id: string,
		room: string,
		s: State,
		event: Event,
		now: number,
	) {
		const run = this.wakes.get(room)?.run;
		if (run?.status !== "waking") return;
		const w = this.wake(room);
		if (!w?.enabled || !w.at || !w.selected.includes(id)) return;
		const started = run.started.includes(id);
		if (
			!started &&
			((event.type === "sent" && event.command.power) ||
				(event.type === "report" && event.value.on) ||
				("power" in event && event.power === false))
		)
			run.started.push(id);
		const elapsed = (now - run.at) / ms;
		if (elapsed >= w.blendMinutes || elapsed < -w.rampMinutes) return;
		const at = Number(w.at.slice(0, 2)) * 60 + Number(w.at.slice(3));
		const profile = event.type === "config" ? event.profile : s.profile;
		const curve = target(
			profile,
			event.type === "tick" ? event.minute : s.minute,
			this.sun,
		);
		return {
			values: ramp(w, id, elapsed, target(profile, at, this.sun).kelvin, curve),
			start:
				!run.started.includes(id) &&
				elapsed < 0 &&
				elapsed < w.lateMinutes - w.rampMinutes + 1,
		};
	}
	discover() {
		const entity = (kind: string, id: string, extra: object) => {
			const key = `gnomon_${id}`;
			this.publish(
				`homeassistant/${kind}/${key}/config`,
				{
					name: `Gnomon ${id}`,
					unique_id: key,
					state_topic: `gnomon/${id}/state`,
					...extra,
				},
				true,
			);
		};
		for (const room of this.wakes.keys()) {
			entity("switch", `wake_${room}`, {
				command_topic: `gnomon/wake_${room}/set`,
			});
			entity("text", `time_${room}`, {
				command_topic: `gnomon/time_${room}/set`,
				pattern: "([01][0-9]|2[0-3]):[0-5][0-9]",
			});
		}
		for (const key of this.switches.keys())
			entity("switch", key, { command_topic: `gnomon/${key}/set` });
		for (const id of this.states.keys())
			entity("sensor", `target_${id}`, {
				value_template: "{{ value_json.kelvin | round }}",
				unit_of_measurement: "K",
				json_attributes_topic: `gnomon/target_${id}/state`,
			});
	}
	announce() {
		for (const room of this.wakes.keys()) this.announceWake(room);
		for (const [key, on] of this.switches)
			this.publish(`gnomon/${key}/state`, on ? "ON" : "OFF", true);
	}
	// note: reasons to add to the log entry, from outside the reducer.
	pass(id: string, event: Event, note: string[] = []) {
		const s = this.states.get(id),
			l = this.config.lights[id];
		if (!s || !l) return;
		const now = this.now();
		const { state, commands, reasons } = reduce(
			s,
			event,
			now,
			this.wakeTarget(id, l.room, s, event, now),
		);
		reasons.push(...note);
		this.states.set(id, state);
		let command = commands[0];
		if (event.type !== "sent") {
			// A preview was asked for on the page, so it shows, and is
			// undone, even in a paused room.
			const paused =
				(this.switches.get("pause") || !this.switches.get(`adapt_${l.room}`)) &&
				!reasons.some((r) => r === "preview" || r === "restore");
			if (!command?.user && paused) {
				command = undefined;
				reasons.push("paused");
			} else if (!paused && event.type === "remote" && command?.power) {
				// An already-lit bulb may never report a bare ON. Send and claim
				// the reset targets together, before any remembered levels arrive.
				command = { ...command, brightnessPct: state.desired.brightnessPct };
				if (state.caps.ctVia === "xy" || state.caps.colourModes.includes("ct"))
					command.kelvin = state.desired.kelvin;
			}
			this.queues.get(l.coordinator)?.update(id, command);
		}
		const entry = {
			at: now,
			id,
			event: event.type,
			calibration: event.type === "calibrate" ? event.calibration : undefined,
			reasons,
			target: state.desired,
			reported: state.confirmed,
			sleep: state.sleep,
			overrides: Object.keys(state.overrides),
			command: event.type === "sent" ? event.command : command,
		};
		this.log.push(entry);
		if (this.log.length > 512) this.log.shift();
		this.history.note(
			entry,
			{
				held: entry.overrides.length > 0,
				paused: this.modeOf(l.room) === "paused",
				sleep: state.sleep,
				offline: !state.available,
			},
			state.caps.colourModes.some((m) => m !== "brightness"),
		);
		this.output(entry);
		if (event.type === "report" && state.confirmed !== s.confirmed)
			this.observe([id]);
	}
	// Whether a light may send white this way.
	canVia(id: string, via: CtVia) {
		const s = this.states.get(id);
		return !!s && (via === "ct" || xyWhite(s.caps));
	}
	// White via colour from the page. Config's choice is the default, and
	// only a different one is saved. The colour target is re-sent at once.
	whiteVia(id: string, via: CtVia, options: WhiteOptions = {}) {
		const l = this.config.lights[id];
		if (!l || !this.canVia(id, via)) return;
		if (via === (l.capabilities.ctVia ?? "ct")) this.vias.delete(id);
		else this.vias.set(id, via);
		const overrides = { ...this.whiteOverrides.get(id), ...options };
		if (overrides.redderWhites === (l.capabilities.redderWhites ?? true))
			delete overrides.redderWhites;
		if (overrides.extendWhite === (l.capabilities.extendWhite ?? false))
			delete overrides.extendWhite;
		if (Object.keys(overrides).length) this.whiteOverrides.set(id, overrides);
		else this.whiteOverrides.delete(id);
		this.pass(id, { type: "via", ctVia: via, options });
	}
	// A settings change from the UI, like a reload. Lights, rooms and groups
	// come from config.json alone, so only profiles, the hold length and
	// remotes change. Each light moves to its room's curve at once, and the
	// HA mirror gets the new target.
	// A room that moves to another profile notes it in each light's log
	// entry, as "profile <new>" and "was <old>", for Recent. A rename isn't a
	// move: the old name is gone and the new one wasn't there before.
	reconfigure(next: Config) {
		const prev = this.config;
		this.config = next;
		for (const id of Object.keys(next.lights)) {
			const name = this.profileOf(id, next) ?? "";
			const profile = next.profiles[name];
			if (!profile || !this.states.has(id)) continue;
			const was = this.profileOf(id, prev);
			const renamed =
				was !== undefined &&
				!Object.hasOwn(next.profiles, was) &&
				!Object.hasOwn(prev.profiles, name);
			const moved =
				was !== undefined && was !== name && !renamed
					? [`profile ${name}`, `was ${was}`]
					: [];
			this.pass(
				id,
				{ type: "config", profile, holdTtlMs: next.holdTtlMs },
				moved,
			);
			this.publish(
				`gnomon/target_${id}/state`,
				this.states.get(id)?.desired,
				true,
			);
		}
		if (
			JSON.stringify([prev.followers, prev.schedules]) !==
			JSON.stringify([next.followers, next.schedules])
		) {
			this.power.reconfigure(next);
			this.observe([...this.states.keys()]);
		}
	}
	private noteAction(device: string, action: string) {
		const list = (this.seen.get(device) ?? []).filter(
			(a) => a.action !== action,
		);
		this.seen.delete(device);
		this.seen.set(device, [{ action, at: this.now() }, ...list].slice(0, 8));
		const oldest = this.seen.keys().next().value;
		if (this.seen.size > 64 && oldest !== undefined) this.seen.delete(oldest);
	}
	private readonly reads = new Map<Queue, Set<string>>();
	private readonly retryAt = new Map<string, number>();
	tick(minute: number, sun = this.sun) {
		this.minute = minute;
		this.sun = sun;
		this.checkWakes();
		this.history.clock(this.now(), minute);
		for (const id of this.states.keys()) {
			this.pass(id, { type: "tick", minute, sun: this.sun });
			const state = this.states.get(id);
			const queue = this.queues.get(this.config.lights[id]?.coordinator ?? "");
			if (
				queue &&
				state?.available &&
				!state.confirmed &&
				this.now() >= (this.retryAt.get(id) ?? 0)
			) {
				const pending = this.reads.get(queue) ?? new Set<string>();
				pending.add(id);
				this.reads.set(queue, pending);
			}
			this.publish(
				`gnomon/target_${id}/state`,
				this.states.get(id)?.desired,
				true,
			);
		}
		this.power.schedule(minute, sun);
	}
	// A room's mode over its switches, or the house's without a room.
	modeOf(room?: string): Mode {
		const on = (key: string) => !!this.switches.get(key);
		if (on("pause") || (room !== undefined && !on(`adapt_${room}`)))
			return "paused";
		return on("sleep") || (room !== undefined && on(`sleep_${room}`))
			? "sleep"
			: "following";
	}
	// Note when each mode changed. Unchanged modes keep their time.
	syncModes(at = this.now()) {
		for (const key of ["", ...Object.keys(this.config.rooms)]) {
			const mode = this.modeOf(key || undefined);
			if (this.modes.get(key)?.mode !== mode)
				this.modes.set(key, {
					mode,
					since: this.modes.has(key) ? at : null,
				});
		}
	}
	mode(mode: Mode, room?: string) {
		// Split a global override into room switches before changing one room.
		const updates = new Map<string, boolean>();
		for (const id of Object.keys(this.config.rooms)) {
			const selected = room === id;
			updates.set(
				`adapt_${id}`,
				selected
					? mode !== "paused"
					: !room ||
							(!this.switches.get("pause") &&
								!!this.switches.get(`adapt_${id}`)),
			);
			updates.set(
				`sleep_${id}`,
				selected
					? mode === "sleep"
					: !!room &&
							!!(
								this.switches.get("sleep") || this.switches.get(`sleep_${id}`)
							),
			);
		}
		updates.set("pause", !room && mode === "paused");
		updates.set("sleep", !room && mode === "sleep");
		for (const [key, on] of updates)
			if (this.switches.get(key) !== on) {
				this.switches.set(key, on);
				this.publish(`gnomon/${key}/state`, on ? "ON" : "OFF", true);
			}
		this.applyModes();
	}
	toggle(key: string, on: boolean) {
		if (!this.switches.has(key)) return;
		this.switches.set(key, on);
		this.publish(`gnomon/${key}/state`, on ? "ON" : "OFF", true);
		this.applyModes();
	}
	private applyModes() {
		for (const [room, saved] of this.wakes)
			if (saved.run?.status === "waking" && this.modeOf(room) !== "following")
				saved.run.status = "stopped";
		this.syncModes();
		for (const [id, l] of Object.entries(this.config.lights))
			this.pass(id, {
				type: "sleep",
				sleep: Boolean(
					this.switches.get("sleep") || this.switches.get(`sleep_${l.room}`),
				),
			});
	}
	step(id: string, delta: number, by?: string, transition = 0) {
		const s = this.states.get(id);
		if (!s?.confirmed?.on) return;
		const base =
			s.overrides.brightnessPct?.value ??
			s.confirmed.brightnessPct ??
			s.desired.brightnessPct;
		this.pass(id, {
			type: "remote",
			set: { brightnessPct: clamp(base + delta, 1, 100) },
			transition,
			by,
		});
	}
	action(remote: string, key: string) {
		const value = this.config.remotes[remote]?.[key];
		const defaults = this.config.remoteFades;
		const override = defaults.byRemote?.[remote];
		const fade = (field: "on" | "off" | "change") =>
			override?.[field] ?? defaults[field];
		if (!value) return;
		for (const a of Array.isArray(value) ? value : [value]) {
			if ("room" in a) {
				this.toggle(`sleep_${a.room}`, !this.switches.get(`sleep_${a.room}`));
				continue;
			}
			const lights =
				"group" in a ? (this.config.groups[a.group]?.lights ?? []) : [a.light];
			if ("power" in a) {
				const power =
					a.power === "toggle"
						? !lights.some((id) => this.states.get(id)?.confirmed?.on)
						: a.power;
				this.observe(lights, power);
				for (const id of lights) {
					this.power.manual(id);
					this.holds.delete(id);
					this.pass(id, {
						type: "remote",
						power,
						set: {},
						by: remote,
						transition: a.fadeMs ?? fade(power ? "on" : "off"),
					});
				}
			} else {
				for (const id of lights) {
					const hold = this.holds.get(id);
					const now = this.now();
					if (
						"step" in a &&
						a.repeatMs &&
						hold?.by === remote &&
						now < hold.end &&
						Math.sign(hold.step) === Math.sign(a.step)
					) {
						// The remote sends updates, so silence can stand in for release.
						hold.end = now + Math.min(10000, 2 * hold.period);
						continue;
					}
					this.holds.delete(id);
					if ("set" in a)
						this.pass(id, {
							type: "remote",
							set: a.set,
							by: remote,
							transition: a.fadeMs ?? fade("change"),
						});
					if ("step" in a) {
						const transition = Math.min(
							a.fadeMs ?? fade("change"),
							a.repeatMs ?? Infinity,
						);
						this.step(id, a.step, remote, transition);
						if (a.repeatMs)
							this.holds.set(id, {
								by: remote,
								step: a.step,
								next: now + a.repeatMs,
								period: a.repeatMs,
								transition,
								end: now + 10000,
							});
					}
				}
			}
		}
	}
	private learnModels(devices: unknown[]) {
		for (const d of devices)
			if (
				d &&
				typeof d === "object" &&
				"friendly_name" in d &&
				"model_id" in d &&
				typeof d.friendly_name === "string" &&
				typeof d.model_id === "string"
			)
				this.models.set(d.friendly_name, d.model_id);
	}
	private receiveWake(
		id: string,
		op: string | undefined,
		value: unknown,
		retained: boolean,
	) {
		if (op === "set" && !retained) {
			if (id.startsWith("wake_") && (value === "ON" || value === "OFF"))
				this.setWake(id.slice(5), { enabled: value === "ON" });
			const parsed = time.safeParse(value);
			if (id.startsWith("time_") && parsed.success)
				this.setWake(id.slice(5), { at: parsed.data });
		}
	}
	private availability(id: string, status: unknown) {
		if (status !== "online" && status !== "offline") return;
		this.pass(id, { type: "availability", available: status === "online" });
		this.power.availability(id, status === "online");
		if (status === "online") this.power.schedule(this.minute, this.sun);
	}
	receive(topic: string, value: unknown, retained = false) {
		const [prefix, id, op, extra] = topic.split("/");
		if (!id || extra !== undefined) return;
		if (prefix === "gnomon") {
			this.receiveWake(id, op, value, retained);
			if (op === "set" && !retained && (value === "ON" || value === "OFF"))
				this.toggle(id, value === "ON");
			return;
		}
		if (prefix !== "zigbee2mqtt") return;
		if (topic === "zigbee2mqtt/bridge/groups" && Array.isArray(value)) {
			this.inventory = value;
			this.reconcile();
			return;
		}
		if (topic === "zigbee2mqtt/bridge/devices" && Array.isArray(value)) {
			this.devices = new Map(
				value
					.filter((d) => d?.ieee_address)
					.map((d) => [d.ieee_address, d.friendly_name]),
			);
			this.known = value.flatMap((d) =>
				typeof d?.friendly_name === "string" && d.type !== "Coordinator"
					? [d.friendly_name]
					: [],
			);
			this.learnModels(value);
			this.reconcile();
			for (const [address, name] of this.devices) {
				if (this.states.has(name) && this.addresses.get(name) !== address) {
					this.addresses.set(name, address);
					this.onAddress?.(name, address);
				}
			}
			const verified = new Set(
				value
					.filter((d) => this.config.verifiedModels.includes(d?.model_id))
					.map((d) => d.friendly_name),
			);
			for (const [name, state] of this.states) {
				state.caps.execute_if_off =
					verified.has(name) &&
					Boolean(this.config.lights[name]?.capabilities.execute_if_off);
				this.pass(name, { type: "tick", minute: state.minute, sun: this.sun });
			}
			return;
		}
		const p = (value && typeof value === "object" ? value : {}) as Record<
			string,
			unknown
		>;
		if (op === "availability") {
			this.availability(id, p["state"] ?? value);
		} else if (op === "set" && !retained) {
			const group = Object.values(this.config.groups).find(
				(g) => g.topic === id,
			);
			for (const member of this.members.get(id) ?? group?.lights ?? [id]) {
				this.power.manual(member);
				this.pass(member, {
					type: "external",
					power:
						p["state"] === "ON"
							? true
							: p["state"] === "OFF"
								? false
								: undefined,
					set: decode(p),
					transition:
						typeof p["transition"] === "number"
							? Math.max(0, p["transition"] * 1000)
							: 0,
					hold: [
						...(["brightness_step", "brightness_move"].some((k) => k in p)
							? ["brightnessPct" as const]
							: []),
						...("color" in p ||
						typeof p["color_temp"] === "string" ||
						"color_temp_step" in p ||
						"color_temp_move" in p ||
						"effect" in p
							? ["kelvin" as const]
							: []),
					],
				});
			}
		} else if (!op) {
			if (!retained && typeof p["action"] === "string" && p["action"]) {
				this.noteAction(id, p["action"]);
				this.action(id, p["action"]);
			}
			if (p["state"] === "ON" || p["state"] === "OFF") {
				const at =
					typeof p["last_seen"] === "number"
						? p["last_seen"]
						: typeof p["last_seen"] === "string"
							? Date.parse(p["last_seen"])
							: NaN;
				const last = this.live.get(id);
				if (
					retained &&
					last !== undefined &&
					(!Number.isFinite(at) || !Number.isFinite(last) || at <= last)
				)
					return;
				if (!retained && this.states.get(id)?.available) this.live.set(id, at);
				this.power.report(id, p["state"] === "ON");
				this.pass(id, {
					type: "report",
					at: this.now(),
					value: {
						on: p["state"] === "ON",
						...(typeof p["color_mode"] === "string"
							? { mode: p["color_mode"] }
							: {}),
						...reading(p, this.states.get(id)),
					},
				});
			}
		}
	}
	flush() {
		this.power.flush();
		const now = this.now();
		for (const [id, h] of this.holds) {
			if (now >= h.end) this.holds.delete(id);
			else if (now >= h.next) {
				this.step(id, h.step, h.by, h.transition);
				h.next = now + h.period;
			}
		}
		for (const q of this.queues.values()) {
			const item = q.pop(now);
			if (!item) {
				// Reads share the radio budget, behind writes. A retained or
				// live report arriving while queued makes the read unnecessary.
				const pending = this.reads.get(q);
				if (!pending) continue;
				for (const light of pending) {
					const state = this.states.get(light);
					if (!state?.available || state.confirmed) {
						pending.delete(light);
						continue;
					}
					if (!q.bucket.take(now)) break;
					pending.delete(light);
					this.retryAt.set(light, now + 60000);
					this.publish(`${root + light}/get`, { state: "" });
					break;
				}
				continue;
			}
			const { id, command } = item;
			const sender = this.states.get(id);
			const compatible = (member: string) =>
				JSON.stringify(encode(command, sender)) ===
				JSON.stringify(encode(command, this.states.get(member)));
			let topic = id,
				members = [id];
			if (command.user && command.power !== undefined) {
				const group = Object.values(this.config.groups).find(
					(g) =>
						g.lights[0] === id &&
						(!this.inventory || this.verifiedGroups.has(g.topic)) &&
						g.lights.every(compatible) &&
						q.takeMatchingUsers(g.lights.slice(1), command),
				);
				if (group) {
					topic = group.topic;
					members = group.lights;
				}
			} else if (!command.user) {
				const group = Object.values(this.config.groups).find(
					(g) =>
						this.verifiedGroups.has(g.topic) &&
						g.lights.includes(id) &&
						g.lights.every(compatible) &&
						g.lights.every((m) => {
							const state = this.states.get(m);
							return (
								state &&
								same(state.calibration, sender?.calibration ?? {}) &&
								JSON.stringify(state.desired) ===
									JSON.stringify(this.states.get(id)?.desired) &&
								!Object.keys(state.overrides).length &&
								(m === id ||
									JSON.stringify(q.pending(m)) === JSON.stringify(command))
							);
						}),
				);
				if (group) {
					topic = group.topic;
					members = group.lights;
				}
			}
			this.publish(`${root + topic}/set`, encode(command, sender));
			for (const member of members) {
				q.update(member);
				this.pass(member, { type: "sent", command });
			}
		}
	}
}
