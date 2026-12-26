import {
	appendFileSync,
	closeSync,
	existsSync,
	fsyncSync,
	openSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { z } from "zod";
import type { Command, State } from "../core";
import { type Calibration, calibration, legacy } from "../core/calibration";
import {
	type Config,
	type CtVia,
	ctVia,
	offsetK,
	type WhiteOptions,
	whiteOptions,
} from "../core/config";
import { type Settings, settings } from "../core/wake";
import type { Sun, Values } from "../curve";
import { Controller } from "./controller";
import { savedHistory } from "./history";
import { logger } from "./logger";
import { privacy } from "./privacy";

const hold = z.object({
	value: z.number(),
	since: z.number().optional(),
	source: z.enum(["remote", "external", "ha", "report", "restored"]).optional(),
	by: z.string().optional(),
	until: z.number().nullable(),
});
const snapshot = z.object({
	wakes: z.record(z.string(), settings).optional(),
	version: z.literal(1).optional(),
	// Calibrations saved from the page, by device address.
	calibrations: z.record(z.string(), calibration).optional(),
	// The single offsets older versions saved; read as one-point
	// calibrations and not written again.
	offsets: z.record(z.string(), offsetK).optional(),
	// White via colour, where the page set it apart from config.
	whiteOverrides: z.record(z.string(), whiteOptions).optional(),
	vias: z.record(z.string(), ctVia).optional(),
	switches: z.record(z.string(), z.boolean()),
	// Room modes (house under "") and when each started.
	modes: z
		.record(
			z.string(),
			z.object({
				mode: z.enum(["following", "paused", "sleep"]),
				since: z.number().nullable(),
			}),
		)
		.optional(),
	lights: z.record(
		z.string(),
		z.object({ brightnessPct: hold.optional(), kelvin: hold.optional() }),
	),
	// Today's day-strip history. A bad one is dropped, not the whole state.
	history: savedHistory.optional().catch(undefined),
	// Settings saved from the UI over config.json. Kept as it is here and
	// checked by Settings, so a bad one is reported, not lost.
	overlay: z.unknown().optional(),
});
export type Snapshot = z.infer<typeof snapshot>;
// Offsets become one-point calibrations. A light with both keeps its
// calibration. Migrating again changes nothing.
export const migrate = (input: unknown): Snapshot =>
	upgrade(snapshot.parse(input));
function upgrade({ offsets, ...s }: Snapshot): Snapshot {
	const calibrations = { ...s.calibrations };
	for (const [key, offset] of Object.entries(offsets ?? {}))
		calibrations[key] ??= legacy(offset);
	return {
		...s,
		calibrations: Object.keys(calibrations).length ? calibrations : undefined,
		version: 1,
	};
}
// migrated: the file was in an older shape, so save it in this one.
export function loadState(path: string): Snapshot & { migrated?: boolean } {
	if (existsSync(path)) {
		const text = readFileSync(path, "utf8");
		try {
			const raw: unknown = JSON.parse(text);
			const migrated =
				typeof raw === "object" && raw !== null && "offsets" in raw;
			return { ...migrate(raw), ...(migrated ? { migrated } : {}) };
		} catch (error) {
			const bad = `${path}.bad-${Date.now()}`;
			renameSync(path, bad);
			logger.error("Invalid state moved to", bad, error);
		}
	}
	return { version: 1, switches: {}, lights: {} };
}
export function saveState(path: string, body: string) {
	const tmp = `${path}.${crypto.randomUUID()}`;
	const fd = openSync(tmp, "wx", 0o600);
	try {
		writeFileSync(fd, body);
		fsyncSync(fd);
	} finally {
		closeSync(fd);
	}
	renameSync(tmp, path);
}
// A saved White via colour, if the light can still take it.
function restoreVia(c: Controller, id: string, via: CtVia | undefined) {
	const s = c.states.get(id);
	if (!s || !via || !c.canVia(id, via)) return;
	c.vias.set(id, via);
	s.caps = { ...s.caps, ctVia: via };
}
// Preserve unresolved IEEE entries across saves before bridge discovery.
const pending = new WeakMap<Controller, Snapshot>();
export function restore(c: Controller, saved: Snapshot) {
	for (const [key, on] of Object.entries(saved.switches))
		if (c.switches.has(key)) c.switches.set(key, on);
	for (const [room, data] of Object.entries(saved.wakes ?? {})) {
		if (!c.wakes.has(room)) continue;
		const savedWake = structuredClone(data);
		if (
			savedWake.changes.selected?.some(
				(id) => c.config.lights[id]?.room !== room,
			)
		)
			delete savedWake.changes.selected;
		c.wakes.set(room, savedWake);
	}
	const started = c.now();
	c.syncModes(started);
	for (const [key, m] of Object.entries(saved.modes ?? {}))
		if (c.modes.get(key)?.mode === m.mode) c.modes.set(key, m);
	// A capture's header may predate calibrations.
	const remaining = structuredClone(upgrade(saved));
	pending.set(c, remaining);
	function apply(id: string, key: string) {
		const s = c.states.get(id);
		if (!s) return;
		const stored = remaining.calibrations?.[key];
		if (stored) {
			c.calibrations.set(id, stored);
			s.calibration = stored;
		}
		restoreVia(c, id, remaining.vias?.[key]);
		const options = remaining.whiteOverrides?.[key];
		if (options && s.caps.colourModes.includes("xy")) {
			c.whiteOverrides.set(id, options);
			s.caps = { ...s.caps, ...options };
		}
		delete remaining.whiteOverrides?.[key];
		for (const axis of ["brightnessPct", "kelvin"] as const) {
			const h = remaining.lights[key]?.[axis];
			if (h && s.confirmed?.on !== false && !s.overrides[axis])
				s.overrides[axis] = {
					value: h.value,
					since: h.since ?? started,
					source: h.source ?? "restored",
					...(h.by ? { by: h.by } : {}),
					until: Math.min(h.until ?? Infinity, started + s.holdTtlMs),
				};
		}
		delete remaining.lights[key];
		delete remaining.calibrations?.[key];
		delete remaining.vias?.[key];
	}
	c.history.load(saved.history, c.states.keys());
	c.onAddress = apply;
	for (const id of c.states.keys()) {
		apply(id, id);
		const room = c.config.lights[id]?.room;
		c.pass(id, {
			type: "sleep",
			sleep: Boolean(
				c.switches.get("sleep") || c.switches.get(`sleep_${room}`),
			),
		});
	}
}
// With history false, the parts that must be saved straight away. The
// overlay is the UI's settings, saved with the rest.
export function serialize(c: Controller, history = true, overlay?: unknown) {
	const unresolved = pending.get(c);
	const lights = new Map(Object.entries(unresolved?.lights ?? {}));
	const calibrations = new Map(Object.entries(unresolved?.calibrations ?? {}));
	const whiteOverrides = new Map(
		Object.entries(unresolved?.whiteOverrides ?? {}),
	);
	const vias = new Map(Object.entries(unresolved?.vias ?? {}));
	for (const [id, state] of c.states) {
		const key = c.addresses.get(id) ?? id;
		lights.set(key, state.overrides);
		const cal = c.calibrations.get(id);
		if (cal !== undefined) calibrations.set(key, cal);
		const options = c.whiteOverrides.get(id);
		if (options) whiteOverrides.set(key, options);
		const via = c.vias.get(id);
		if (via !== undefined) vias.set(key, via);
	}
	return JSON.stringify({
		version: 1,
		wakes: c.wakes.size ? Object.fromEntries(c.wakes) : undefined,
		calibrations: calibrations.size
			? Object.fromEntries(calibrations)
			: undefined,
		whiteOverrides: whiteOverrides.size
			? Object.fromEntries(whiteOverrides)
			: undefined,
		vias: vias.size ? Object.fromEntries(vias) : undefined,
		switches: Object.fromEntries(c.switches),
		modes: Object.fromEntries(c.modes),
		lights: Object.fromEntries(lights),
		history: history ? c.history.save() : undefined,
		overlay,
	});
}
export type Header = {
	version: 1;
	config: Config;
	sun: Sun;
	minute: number;
	at: number;
	saved: Snapshot;
};
export type Input =
	| { type: "wake"; room: string; changes: Settings["changes"] }
	| {
			type: "calibrate";
			light: string;
			calibration: Calibration;
			reset?: boolean;
	  }
	// A single offset, as older captures recorded it.
	| { type: "calibrate"; light: string; cctOffsetK: number; reset?: boolean }
	| { type: "via"; light: string; ctVia: CtVia; options?: WhiteOptions }
	// A colour shown on these lights for comparison, or its end. Not saved.
	| {
			type: "preview";
			lights: string[];
			kelvin: number;
			brightnessPct: number;
			until: number;
	  }
	| { type: "preview"; lights: string[]; stop: true }
	// Settings changed in the UI: the merged config to use from now on.
	| { type: "config"; config: Config }
	| {
			type: "mode";
			room?: string | undefined;
			mode: "following" | "paused" | "sleep";
	  }
	| { type: "mqtt"; topic: string; value: unknown; retained: boolean }
	| { type: "tick"; minute: number; sun?: Sun }
	| { type: "flush" };
export type Decision = {
	calibration?: Calibration | undefined;
	id: string;
	event: string;
	reasons: string[];
	command?: Command | undefined;
	target: Values;
	reported?: State["confirmed"];
	sleep: boolean;
	overrides: string[];
	at: number;
};
export type Frame = { at: number; input: Input; decisions: Decision[] };

export function session(
	header: Header,
	publish: Controller["publish"],
	output: Controller["output"] = () => undefined,
) {
	let now = header.at;
	let decisions: Decision[] = [];
	const c = new Controller(
		header.config,
		publish,
		() => now,
		header.minute,
		header.sun,
		(e) => {
			decisions.push(e as Decision);
			output(e);
		},
	);
	restore(c, header.saved);
	function calibrate(input: Extract<Input, { type: "calibrate" }>) {
		if (!c.states.has(input.light)) return;
		const next =
			"calibration" in input ? input.calibration : legacy(input.cctOffsetK);
		if (input.reset) c.calibrations.delete(input.light);
		else c.calibrations.set(input.light, next);
		c.pass(input.light, { type: "calibrate", calibration: next });
	}
	function preview(input: Extract<Input, { type: "preview" }>) {
		const { lights, type, ...rest } = input;
		for (const id of lights)
			if (c.states.has(id)) c.pass(id, { type, ...rest });
	}
	return {
		c,
		run(at: number, input: Input): Frame {
			now = at;
			decisions = [];
			if (input.type === "mqtt")
				c.receive(input.topic, input.value, input.retained);
			else if (input.type === "tick") c.tick(input.minute, input.sun);
			else if (input.type === "wake") c.setWake(input.room, input.changes);
			else if (input.type === "mode") c.mode(input.mode, input.room);
			else if (input.type === "calibrate") calibrate(input);
			else if (input.type === "preview") preview(input);
			else if (input.type === "via")
				c.whiteVia(input.light, input.ctVia, input.options);
			else if (input.type === "config") c.reconfigure(input.config);
			else c.flush();
			return { at, input, decisions };
		},
	};
}
export function recorder(
	header: Header,
	options: NonNullable<Config["recording"]>,
) {
	const mask = options.redact ? privacy() : undefined;
	const line = `${JSON.stringify(mask ? mask.header(header) : header)}\n`;
	let size = Buffer.byteLength(line);
	if (size > options.maxBytes) throw Error("Capture header exceeds maxBytes");
	writeFileSync(options.path, line, { flag: "wx", mode: 0o600 });
	let full = false;
	return (frame: Frame) => {
		if (full) return;
		const row = `${JSON.stringify(mask ? mask.frame(frame) : frame)}\n`;
		size += Buffer.byteLength(row);
		if (size > options.maxBytes) {
			full = true;
			logger.warn("Capture full");
			return;
		}
		appendFileSync(options.path, row);
	};
}
