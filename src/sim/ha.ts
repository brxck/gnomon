import type { House, Reading } from "./house";

type State = {
	entity_id: string;
	state: "on" | "off";
	attributes: {
		brightness?: number;
		color_temp_kelvin?: number;
		color_mode: string;
	};
	context: { id: string };
};
type Change = {
	type: "event";
	id: number;
	event: {
		event_type: "state_changed";
		context: { id: string };
		data: { entity_id: string; old_state?: State; new_state: State };
	};
};
type Request =
	| { type: "auth"; access_token: string }
	| { type: "subscribe_events"; id: number; event_type: "state_changed" }
	| {
			type: "call_service";
			id: number;
			domain: "light";
			service: "turn_on";
			service_data: {
				entity_id: string;
				brightness?: number;
				color_temp_kelvin?: number;
			};
	  };
type Frame =
	| Change
	| { type: "auth_required" | "auth_ok" | "auth_invalid" }
	| {
			type: "result";
			id: number;
			success: true;
			result?: { context: { id: string } };
	  };
export function socket(h: House, receive: (frame: Frame) => void) {
	let authenticated = false,
		subscription: number | undefined,
		seq = 0;
	const states = new Map<string, State>();
	const reply = (frame: Frame) =>
		h.clock.at(h.clock.now + 1, () => receive(frame));
	reply({ type: "auth_required" });
	h.mqtt.subscribe("zigbee2mqtt/+", ({ topic, payload, context }) => {
		const name = topic.slice("zigbee2mqtt/".length);
		if (!h.bulbs.has(name) || subscription === undefined) return;
		const r = payload as Reading;
		const entity_id = `light.${name}`;
		const ctx = { id: context ?? `external-${++seq}` };
		const new_state: State = {
			entity_id,
			state: r.state === "ON" ? "on" : "off",
			context: ctx,
			attributes: {
				brightness: r.brightness,
				color_mode: r.color_mode,
				color_temp_kelvin: r.color_temp
					? Math.round(1e6 / r.color_temp)
					: undefined,
			},
		};
		reply({
			type: "event",
			id: subscription,
			event: {
				event_type: "state_changed",
				context: ctx,
				data: { entity_id, old_state: states.get(name), new_state },
			},
		});
		states.set(name, new_state);
	});
	return (request: Request) => {
		if (request.type === "auth") authenticated = request.access_token === "sim";
		if (!authenticated) return reply({ type: "auth_invalid" });
		if (request.type === "auth") return reply({ type: "auth_ok" });
		if (request.type === "subscribe_events") {
			subscription = request.id;
			return reply({ type: "result", success: true, id: request.id });
		}
		const context = { id: `service-${++seq}` };
		const { entity_id, brightness, color_temp_kelvin } = request.service_data;
		h.mqtt.publish(
			`zigbee2mqtt/${entity_id.slice(6)}/set`,
			{
				state: "ON",
				brightness,
				color_temp: color_temp_kelvin
					? Math.round(1e6 / color_temp_kelvin)
					: undefined,
			},
			{ context: context.id },
		);
		reply({
			type: "result",
			id: request.id,
			success: true,
			result: { context },
		});
	};
}

// Intentionally brittle baseline. Each tick blindly trusts the last HA state.
export function naive(h: House, period = 1000) {
	if (period <= 0) throw Error("Invalid period");
	const on = new Set<string>(),
		manual = new Set<string>(),
		pending = new Map<number, number>(),
		own = new Map<string, number>();
	let id = 1;
	const send = socket(h, (frame) => {
		if (frame.type === "result" && frame.result) {
			own.set(frame.result.context.id, pending.get(frame.id) ?? 0);
			pending.delete(frame.id);
		}
		if (frame.type !== "event") return;
		const { new_state: s, old_state } = frame.event.data;
		const key = s.entity_id;
		if (s.state === "off") {
			on.delete(key);
			manual.delete(key);
			return;
		}
		on.add(key);
		if (old_state?.state !== "on") return;
		const issued = own.get(s.context.id);
		const diff =
			Math.abs((s.attributes.brightness ?? 0) - 51) > 15 ||
			Math.abs((s.attributes.color_temp_kelvin ?? 0) - 2500) > 200;
		if ((issued !== undefined && h.clock.now - issued > 5000) || diff)
			manual.add(key);
	});
	send({ type: "auth", access_token: "sim" });
	send({ type: "subscribe_events", id, event_type: "state_changed" });
	function tick() {
		for (const entity_id of on)
			if (!manual.has(entity_id)) {
				pending.set(++id, h.clock.now);
				send({
					type: "call_service",
					id,
					domain: "light",
					service: "turn_on",
					service_data: { entity_id, brightness: 51, color_temp_kelvin: 2500 },
				});
			}
		h.clock.at(h.clock.now + period, tick);
	}
	h.clock.at(h.clock.now + period, tick);
	return manual;
}
