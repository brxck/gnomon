import { createHmac, randomBytes } from "node:crypto";
import type { Config } from "../core/config";
import type { Frame, Header, Input } from "./session";
export function privacy() {
	const salt = randomBytes(32);
	const hash = (id: string) =>
		`d-${createHmac("sha256", salt).update(id).digest("hex").slice(0, 16)}`;
	const keys = <T>(map: Record<string, T>, rename = hash) =>
		Object.fromEntries(Object.entries(map).map(([k, v]) => [rename(k), v]));
	function toggle(k: string) {
		if (k === "sleep" || k === "pause") return k;
		if (!/^(sleep_|adapt_|target_).+/.test(k)) return hash(k);
		return k.replace(
			/^(sleep_|adapt_|target_)(.+)$/,
			(_, prefix, id) => prefix + hash(id),
		);
	}
	// Masks a config in place: the header's, and any changed from the UI.
	function config(c: Config) {
		delete c.recording;
		delete c.stateFile;
		delete c.latitude;
		delete c.longitude;
		delete c.timezone;
		c.lights = keys(c.lights);
		c.rooms = keys(c.rooms);
		c.profiles = keys(c.profiles);
		c.groups = keys(c.groups);
		for (const f of c.followers) {
			f.device = hash(f.device);
			f.group = hash(f.group);
		}
		for (const s of c.schedules) {
			s.devices = s.devices.map(hash);
			if (s.offWhile) s.offWhile.group = hash(s.offWhile.group);
		}
		c.remotes = keys(c.remotes);
		if (c.remoteFades.byRemote)
			c.remoteFades.byRemote = keys(c.remoteFades.byRemote);
		for (const l of Object.values(c.lights)) {
			l.room = hash(l.room);
			l.coordinator = hash(l.coordinator);
		}
		for (const r of Object.values(c.rooms)) {
			if (r.wake) r.wake.lights = keys(r.wake.lights);
			r.profile = hash(r.profile);
		}
		for (const g of Object.values(c.groups)) {
			g.topic = hash(g.topic);
			g.lights = g.lights.map(hash);
		}
		for (const actions of Object.values(c.remotes))
			for (const a of Object.values(actions).flat()) {
				if ("room" in a) a.room = hash(a.room);
				if ("light" in a) a.light = hash(a.light);
				if ("group" in a) a.group = hash(a.group);
			}
	}
	// The names an input carries outside MQTT.
	function names(i: Input) {
		if (i.type === "wake") {
			i.room = hash(i.room);
			if (i.changes.selected) i.changes.selected = i.changes.selected.map(hash);
		}
		if (i.type === "mode" && i.room) i.room = hash(i.room);
		if (i.type === "config") config(i.config);
		if ("light" in i) i.light = hash(i.light);
		if (i.type === "preview") i.lights = i.lights.map(hash);
	}
	return {
		header(source: Header) {
			const h = structuredClone(source);
			config(h.config);
			if (h.saved.wakes) {
				h.saved.wakes = keys(h.saved.wakes);
				for (const w of Object.values(h.saved.wakes)) {
					if (w.changes.selected)
						w.changes.selected = w.changes.selected.map(hash);
					if (w.run) {
						w.run.started = w.run.started.map(hash);
						if (w.run.lit) w.run.lit = hash(w.run.lit);
					}
				}
			}
			// The config above is already merged with it.
			delete h.saved.overlay;
			delete h.saved.history;
			if (h.saved.offsets) h.saved.offsets = keys(h.saved.offsets);
			if (h.saved.calibrations)
				h.saved.calibrations = keys(h.saved.calibrations);
			if (h.saved.vias) h.saved.vias = keys(h.saved.vias);
			if (h.saved.whiteOverrides)
				h.saved.whiteOverrides = keys(h.saved.whiteOverrides);
			h.saved.lights = keys(h.saved.lights);
			for (const l of Object.values(h.saved.lights))
				for (const hold of [l.brightnessPct, l.kelvin])
					if (hold?.by) hold.by = hash(hold.by);
			if (h.saved.modes)
				h.saved.modes = keys(h.saved.modes, (k) => (k ? hash(k) : k));
			h.saved.switches = keys(h.saved.switches, toggle);
			return h;
		},
		frame(source: Frame) {
			const f = structuredClone(source),
				i = f.input;
			names(i);
			for (const d of f.decisions) {
				d.id = hash(d.id);
				d.reasons = d.reasons.map((r) => {
					if (r.startsWith("followed ")) return `followed ${hash(r.slice(9))}`;
					if (r.startsWith("off while "))
						return `off while ${hash(r.slice(10, -3))} on`;
					return r;
				});
			}
			if (i.type === "mqtt") {
				const [prefix, id = "", op] = i.topic.split("/");
				if (
					i.topic === "zigbee2mqtt/bridge/devices" &&
					Array.isArray(i.value)
				) {
					i.value = i.value.map((d) => ({
						friendly_name: hash(String(d?.friendly_name)),
						ieee_address: d?.ieee_address
							? hash(String(d.ieee_address))
							: undefined,
						model_id: d?.model_id,
					}));
				} else if (
					i.topic === "zigbee2mqtt/bridge/groups" &&
					Array.isArray(i.value)
				) {
					i.value = i.value.map((g) => ({
						friendly_name: hash(String(g.friendly_name)),
						members: g.members.map((m: { ieee_address: string }) => ({
							ieee_address: hash(m.ieee_address),
						})),
					}));
				} else {
					i.topic = [prefix, prefix === "gnomon" ? toggle(id) : hash(id), op]
						.filter((x) => x !== undefined)
						.join("/");
					if (i.value && typeof i.value === "object") {
						const {
							state,
							brightness,
							color_temp,
							last_seen,
							action,
							color_mode,
							brightness_step,
							brightness_move,
							color_temp_step,
							color_temp_move,
							transition,
							color,
							effect,
						} = i.value as Record<string, unknown>;
						i.value = {
							state,
							brightness,
							color_temp,
							last_seen,
							action,
							color_mode,
							brightness_step,
							brightness_move,
							color_temp_step,
							color_temp_move,
							transition,
							color: color !== undefined ? true : undefined,
							effect: effect !== undefined ? true : undefined,
						};
					} else if (
						!["ON", "OFF", "online", "offline"].includes(String(i.value))
					)
						i.value = null;
				}
			}
			return f;
		},
	};
}
