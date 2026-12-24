import type { Caps } from "../core/config";
import { Clock, SimBulb, SimCoordinator } from "./index";

export function seeded(initialSeed: number) {
	let seed = initialSeed;
	return () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 2 ** 32;
	};
}
type QoS = 0 | 1;
type Packet = {
	topic: string;
	payload: unknown;
	qos: QoS;
	retain: boolean;
	local?: boolean | undefined;
};
export class Broker {
	private retained = new Map<string, Packet>();
	private listeners = new Set<(p: Packet) => void>();
	constructor(
		readonly clock: Clock,
		readonly delay = 1,
		public lose: (p: Packet) => boolean = () => false,
	) {}
	subscribe(filter: string, receive: (p: Packet) => void, qos: QoS = 0) {
		const listen = (p: Packet) => {
			const levels = p.topic.split("/");
			const parts = filter.split("/");
			if (
				!parts.every(
					(part, i) =>
						part === "#" ||
						(levels[i] !== undefined && (part === "+" || part === levels[i])),
				) ||
				(parts.at(-1) !== "#" && parts.length !== levels.length)
			)
				return;
			const packet = structuredClone({
				...p,
				qos: Math.min(qos, p.qos) as QoS,
			});
			const lost = this.lose(packet);
			if (lost && !packet.qos) return;
			this.clock.at(this.clock.now + this.delay * (lost ? 2 : 1), () =>
				receive(packet),
			);
		};
		this.listeners.add(listen);
		for (const p of this.retained.values()) listen(p);
		return () => this.listeners.delete(listen);
	}
	publish(
		topic: string,
		payload: unknown,
		{
			qos = 0,
			retain = false,
			local,
		}: Partial<Pick<Packet, "qos" | "retain" | "local">> = {},
	) {
		const p = { topic, payload, qos, retain, local };
		if (retain) {
			if (payload === "" || payload === null) this.retained.delete(topic);
			else this.retained.set(topic, structuredClone(p));
		}
		for (const listen of this.listeners) listen({ ...p, retain: false });
	}
}
export type Model = Caps & {
	jitter: number;
	drop: number;
	midpoint: boolean;
	fadeOn: boolean;
	ignoreBusy: boolean;
	mode: "ct" | "xy" | "hs";
};
export const white: Model = {
	kelvin: [2200, 6500],
	colourModes: ["ct"],
	miredStep: 1,
	brightnessStep: 1,
	execute_if_off: false,
	reportLatencyMs: 100,
	jitter: 20,
	drop: 0,
	midpoint: false,
	fadeOn: true,
	ignoreBusy: false,
	mode: "ct",
};
export const color: Model = {
	...white,
	kelvin: [2000, 6500],
	colourModes: ["ct", "xy", "hs"],
};

import { kelvinToXy, xyToKelvin } from "../core/xy";
export type SetLight = {
	color?: { x: number; y: number } | { hue: number; saturation: number };
	state?: "ON" | "OFF";
	brightness?: number;
	color_temp?: number;
	transition?: number;
	color_options?: { execute_if_off: boolean };
};
function setKelvin(set: SetLight) {
	if (set.color && "x" in set.color) return xyToKelvin(set.color);
	return set.color_temp ? 1e6 / set.color_temp : undefined;
}
export type Reading = SetLight & {
	color_mode: Model["mode"];
};
const root = "zigbee2mqtt/";
export class House {
	clock = new Clock();
	mqtt = new Broker(this.clock);
	bulbs = new Map<string, SimBulb>();
	groups = new Map<string, string[]>();
	private devices: string[] = [];
	coordinator: SimCoordinator;
	random: () => number;
	attempts: {
		at: number;
		name: string;
		result: string;
		set: SetLight;
	}[] = [];
	constructor(seed = 1, slot = 100) {
		this.random = seeded(seed);
		this.coordinator = new SimCoordinator(slot);
		for (const op of ["set", "get"])
			this.mqtt.subscribe(
				`${root}+/${op}`,
				({ topic, payload }) => {
					this.dispatch(
						topic.split("/")[1] ?? "",
						op === "get" ? undefined : (payload as SetLight),
					);
				},
				1,
			);
	}
	private inventory() {
		this.mqtt.publish(
			`${root}bridge/devices`,
			this.devices.map((friendly_name) => ({
				friendly_name,
				ieee_address: friendly_name,
				model_id: this.bulbs.get(friendly_name)?.caps.colourModes.includes("xy")
					? "Hue Color"
					: this.bulbs.has(friendly_name)
						? "Hue White Ambiance"
						: "Remote",
			})),
			{ retain: true, qos: 1 },
		);
		this.mqtt.publish(
			`${root}bridge/groups`,
			Array.from(this.groups, ([friendly_name, names], id) => ({
				friendly_name,
				id: id + 1,
				members: names.map((ieee_address) => ({ ieee_address, endpoint: 1 })),
			})),
			{ retain: true, qos: 1 },
		);
	}
	light(name: string, options: Partial<Model> = {}, on = true) {
		const m = { ...white, ...options };
		const bulb = new SimBulb(
			this.clock,
			m,
			{ on, brightnessPct: 80, kelvin: 3000 },
			({ value }) => {
				const k = value.kelvin ?? 3000;
				const reading: Reading = {
					state: value.on ? "ON" : "OFF",
					brightness: Math.round((value.brightnessPct ?? 80) * 2.54),
					color_mode: m.mode,
					color_options: { execute_if_off: m.execute_if_off },
				};
				// Approximate warm-to-cool coordinates for mode-switch tests.
				const t = (k - 2000) / 4500;
				if (m.mode === "ct") reading.color_temp = Math.round(1e6 / k);
				else
					reading.color =
						m.mode === "xy"
							? kelvinToXy(k)
							: { hue: 30 + 15 * t, saturation: 75 * (1 - t) };
				this.mqtt.publish(root + name, reading);
			},
			m.drop,
			this.random,
			m,
		);
		this.bulbs.set(name, bulb);
		this.devices.push(name);
		this.inventory();
		bulb.publish();
		return bulb;
	}
	// A device that only switches, such as a smart plug: listed, no state.
	plug(name: string) {
		this.devices.push(name);
		this.inventory();
	}
	group(name: string, ...members: string[]) {
		this.groups.set(name, members);
		this.inventory();
	}
	private dispatch(name: string, set?: SetLight, bound = false) {
		if (!bound && !this.reserveSlot(name, set)) return;
		this.deliver(name, set, bound);
	}
	private reserveSlot(name: string, set?: SetLight) {
		const at = this.clock.now;
		const result = this.coordinator.send(at);
		this.attempts.push({ at, name, result, set: set ?? {} });
		if (result === "BUFFER_FULL") {
			this.mqtt.publish(`${root}bridge/logging`, {
				level: "error",
				message: result,
				name,
			});
			return false;
		}
		return true;
	}
	private deliver(name: string, set: SetLight | undefined, bound: boolean) {
		for (const id of this.groups.get(name) ?? [name]) {
			const bulb = this.bulbs.get(id);
			if (!bulb) continue;
			if (!set) {
				bulb.publish();
				continue;
			}
			if (set.color_options)
				bulb.caps.execute_if_off = set.color_options.execute_if_off;
			bulb.send({
				user: bound,
				stage: !set.state,
				power: set.state ? set.state === "ON" : undefined,
				brightnessPct: set.brightness ? set.brightness / 2.54 : undefined,
				kelvin: setKelvin(set),
				transition: 1000 * (set.transition ?? 0),
			});
		}
		if (this.groups.has(name) && set) this.mqtt.publish(root + name, set);
	}
	remote(name: string, group?: string) {
		this.devices.push(name);
		this.inventory();
		const press = (action: string, set: SetLight) => {
			this.mqtt.publish(root + name, { action });
			if (group) this.dispatch(group, set, true);
		};
		return {
			switch: (on: boolean) =>
				press(on ? "on" : "off", { state: on ? "ON" : "OFF" }),
			dimmer: (button: "on" | "off" | "up" | "down") => {
				if (button === "on" || button === "off")
					press(`${button}_press`, { state: button === "on" ? "ON" : "OFF" });
				else {
					const first = this.bulbs.get(this.groups.get(group ?? "")?.[0] ?? "");
					press(`${button}_press`, {
						brightness: Math.max(
							1,
							Math.min(
								254,
								((first?.value.brightnessPct ?? 50) +
									(button === "up" ? 10 : -10)) *
									2.54,
							),
						),
					});
				}
			},
		};
	}
	at(ms: number, action: (house: House) => void) {
		this.clock.at(ms, () => action(this));
		return this;
	}
	run(end: number, check: (house: House) => void = () => undefined) {
		this.clock.until(end, () => check(this));
		return this;
	}
}
