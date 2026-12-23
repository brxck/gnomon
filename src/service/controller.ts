import { type Command, type Event, initial, reduce, type State } from "../core";
import { type Caps, type Config, type CtVia, xyWhite } from "../core/config";
import { Bucket, Queue } from "../core/queue";
import { kelvinToXy, xyToKelvin } from "../core/xy";
import { clamp, type Sun, type Values } from "../curve";
import { History } from "./history";
import { logger } from "./logger";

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
function reading(p: Record<string, unknown>, caps?: Caps) {
	const v = decode(p),
		color = p["color"];
	if (caps?.ctVia !== "xy" || p["color_mode"] !== "xy") return v;
	delete v.kelvin;
	if (
		color &&
		typeof color === "object" &&
		"x" in color &&
		"y" in color &&
		typeof color.x === "number" &&
		typeof color.y === "number"
	) {
		const kelvin = xyToKelvin({ x: color.x, y: color.y });
		return { ...v, kelvin, offLocus: kelvin === undefined };
	}
	return v;
}
function encode(c: Command, caps?: Caps) {
	return {
		...(c.power !== undefined
			? { state: c.power ? "ON" : "OFF" }
			: c.brightnessPct
				? { state: null }
				: {}),
		...(c.brightnessPct
			? { brightness: Math.round(c.brightnessPct * 2.54) }
			: {}),
		...(c.stage ? { color_options: { execute_if_off: true } } : {}),
		...(c.kelvin
			? caps?.ctVia === "xy"
				? { color: kelvinToXy(clamp(c.kelvin, ...caps.kelvin)) }
				: { color_temp: Math.round(1e6 / c.kelvin) }
			: {}),
		transition: c.transition / 1000,
	};
}
export type Mode = "following" | "paused" | "sleep";
export class Controller {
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
	offsets = new Map<string, number>();
	// White via colour, where the page set it apart from config.
	vias = new Map<string, CtVia>();
	queues = new Map<string, Queue>();
	switches = new Map<string, boolean>([
		["pause", false],
		["sleep", false],
	]);
	log: import("./session").Decision[] = [];
	holds = new Map<
		string,
		{ by: string; step: number; next: number; period: number; end: number }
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
	constructor(
		public config: Config,
		readonly publish: Publish,
		readonly now: () => number,
		minute: number,
		public sun: Sun,
		readonly output: (entry: unknown) => void = logger.log,
		slot = 100,
	) {
		for (const room of Object.keys(config.rooms)) {
			this.switches.set(`sleep_${room}`, false);
			this.switches.set(`adapt_${room}`, true);
		}
		this.syncModes();
		this.history = new History(History.midnight(now(), minute));
		for (const [id, l] of Object.entries(config.lights)) {
			const profile = config.profiles[config.rooms[l.room]?.profile ?? ""];
			if (!profile) throw Error("Unknown profile");
			this.states.set(
				id,
				initial(
					profile,
					{ ...l.capabilities, execute_if_off: false },
					minute,
					sun,
					l.cctOffsetK,
					config.holdTtlMs,
				),
			);
			if (!this.queues.has(l.coordinator))
				this.queues.set(l.coordinator, new Queue(new Bucket(slot)));
		}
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
		for (const [key, on] of this.switches)
			this.publish(`gnomon/${key}/state`, on ? "ON" : "OFF", true);
	}
	// note: reasons to add to the log entry, from outside the reducer.
	pass(id: string, event: Event, note: string[] = []) {
		const s = this.states.get(id),
			l = this.config.lights[id];
		if (!s || !l) return;
		const now = this.now();
		const { state, commands, reasons } = reduce(s, event, now);
		reasons.push(...note);
		this.states.set(id, state);
		let command = commands[0];
		if (event.type !== "sent") {
			if (
				!command?.user &&
				(this.switches.get("pause") || !this.switches.get(`adapt_${l.room}`))
			) {
				command = undefined;
				reasons.push("paused");
			}
			this.queues.get(l.coordinator)?.update(id, command);
		}
		const entry = {
			at: now,
			id,
			event: event.type,
			offsetK: event.type === "calibrate" ? event.cctOffsetK : undefined,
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
	}
	// Whether a light may send white this way.
	canVia(id: string, via: CtVia) {
		const s = this.states.get(id);
		return !!s && (via === "ct" || xyWhite(s.caps));
	}
	// White via colour from the page. Config's choice is the default, and
	// only a different one is saved. The colour target is re-sent at once.
	whiteVia(id: string, via: CtVia) {
		const l = this.config.lights[id];
		if (!l || !this.canVia(id, via)) return;
		if (via === (l.capabilities.ctVia ?? "ct")) this.vias.delete(id);
		else this.vias.set(id, via);
		this.pass(id, { type: "via", ctVia: via });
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
		for (const [id, l] of Object.entries(next.lights)) {
			const name = next.rooms[l.room]?.profile ?? "";
			const profile = next.profiles[name];
			if (!profile || !this.states.has(id)) continue;
			const was = prev.rooms[l.room]?.profile;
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
	tick(minute: number, sun = this.sun) {
		this.sun = sun;
		this.history.clock(this.now(), minute);
		for (const id of this.states.keys()) {
			this.pass(id, { type: "tick", minute, sun: this.sun });
			this.publish(
				`gnomon/target_${id}/state`,
				this.states.get(id)?.desired,
				true,
			);
		}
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
		this.syncModes();
		for (const [id, l] of Object.entries(this.config.lights))
			this.pass(id, {
				type: "sleep",
				sleep: Boolean(
					this.switches.get("sleep") || this.switches.get(`sleep_${l.room}`),
				),
			});
	}
	step(id: string, delta: number, by?: string) {
		const s = this.states.get(id);
		if (!s?.confirmed?.on) return;
		const base =
			s.overrides.brightnessPct?.value ??
			s.confirmed.brightnessPct ??
			s.desired.brightnessPct;
		this.pass(id, {
			type: "remote",
			set: { brightnessPct: clamp(base + delta, 1, 100) },
			by,
		});
	}
	action(remote: string, key: string) {
		const a = this.config.remotes[remote]?.[key];
		if (!a) return;
		if ("room" in a)
			this.toggle(`sleep_${a.room}`, !this.switches.get(`sleep_${a.room}`));
		else if ("group" in a) {
			for (const id of this.config.groups[a.group]?.lights ?? []) {
				this.holds.delete(id);
				this.pass(id, { type: "remote", power: a.power, set: {}, by: remote });
			}
		} else {
			this.holds.delete(a.light);
			if ("set" in a)
				this.pass(a.light, { type: "remote", set: a.set, by: remote });
			if ("step" in a) {
				this.step(a.light, a.step, remote);
				if (a.repeatMs)
					this.holds.set(a.light, {
						by: remote,
						step: a.step,
						next: this.now() + a.repeatMs,
						period: a.repeatMs,
						end: this.now() + 10000,
					});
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
	receive(topic: string, value: unknown, retained = false) {
		const [prefix, id, op, extra] = topic.split("/");
		if (!id || extra !== undefined) return;
		if (prefix === "gnomon") {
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
			const status = p["state"] ?? value;
			if (status === "online" || status === "offline")
				this.pass(id, { type: "availability", available: status === "online" });
		} else if (op === "set" && !retained) {
			const group = Object.values(this.config.groups).find(
				(g) => g.topic === id,
			);
			for (const member of this.members.get(id) ?? group?.lights ?? [id]) {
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
				this.pass(id, {
					type: "report",
					at: this.now(),
					value: {
						on: p["state"] === "ON",
						...(typeof p["color_mode"] === "string"
							? { mode: p["color_mode"] }
							: {}),
						...reading(p, this.states.get(id)?.caps),
					},
				});
			}
		}
	}
	flush() {
		const now = this.now();
		for (const [id, h] of this.holds) {
			if (now >= h.end) this.holds.delete(id);
			else if (now >= h.next) {
				this.step(id, h.step, h.by);
				h.next = now + h.period;
			}
		}
		for (const q of this.queues.values()) {
			const item = q.pop(now);
			if (!item) continue;
			const { id, command } = item;
			const caps = this.states.get(id)?.caps;
			const compatible = (member: string) =>
				!command.kelvin ||
				JSON.stringify(encode(command, caps)) ===
					JSON.stringify(encode(command, this.states.get(member)?.caps));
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
								state.cctOffsetK === this.states.get(id)?.cctOffsetK &&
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
			this.publish(`${root + topic}/set`, encode(command, caps));
			for (const member of members) {
				q.update(member);
				this.pass(member, { type: "sent", command });
			}
		}
	}
}
