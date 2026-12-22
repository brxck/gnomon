import {
	appendFileSync,
	existsSync,
	readFileSync,
	renameSync,
	writeFileSync,
} from "node:fs";
import { z } from "zod";
import type { Command, State } from "../core";
import { type Config, offsetK } from "../core/config";
import type { Sun, Values } from "../curve";
import { Controller } from "./controller";
import { privacy } from "./privacy";

const hold = z.object({ value: z.number(), until: z.number().nullable() });
const snapshot = z.object({
	offsets: z.record(z.string(), offsetK).optional(),
	switches: z.record(z.string(), z.boolean()),
	lights: z.record(
		z.string(),
		z.object({ brightnessPct: hold.optional(), kelvin: hold.optional() }),
	),
});
export type Snapshot = z.infer<typeof snapshot>;
export function loadState(path: string): Snapshot {
	return existsSync(path)
		? snapshot.parse(JSON.parse(readFileSync(path, "utf8")))
		: { switches: {}, lights: {} };
}
export function saveState(path: string, body: string) {
	const tmp = `${path}.${crypto.randomUUID()}`;
	writeFileSync(tmp, body, { mode: 0o600, flag: "wx" });
	renameSync(tmp, path);
}
export function restore(c: Controller, saved: Snapshot) {
	for (const [key, on] of Object.entries(saved.switches))
		if (c.switches.has(key)) c.switches.set(key, on);
	for (const [id, s] of c.states) {
		const offset = saved.offsets?.[id];
		if (typeof offset === "number") {
			c.offsets.set(id, offset);
			s.cctOffsetK = offset;
		}
		for (const axis of ["brightnessPct", "kelvin"] as const) {
			const h = saved.lights[id]?.[axis];
			if (h)
				s.overrides[axis] = {
					value: h.value,
					until: Math.min(h.until ?? Infinity, c.now() + s.holdTtlMs),
				};
		}
		const room = c.config.lights[id]?.room;
		c.pass(id, {
			type: "sleep",
			sleep: Boolean(
				c.switches.get("sleep") || c.switches.get(`sleep_${room}`),
			),
		});
	}
}
export function serialize(c: Controller) {
	return JSON.stringify({
		offsets: c.offsets.size ? Object.fromEntries(c.offsets) : undefined,
		switches: Object.fromEntries(c.switches),
		lights: Object.fromEntries(
			Array.from(c.states, ([id, s]) => [id, s.overrides]),
		),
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
	| { type: "calibrate"; light: string; cctOffsetK: number }
	| { type: "mqtt"; topic: string; value: unknown; retained: boolean }
	| { type: "tick"; minute: number }
	| { type: "flush" };
export type Decision = {
	id: string;
	event: string;
	reasons: string[];
	command?: Command;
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
	output: Controller["output"] = () => {},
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
	return {
		c,
		run(at: number, input: Input): Frame {
			now = at;
			decisions = [];
			if (input.type === "mqtt")
				c.receive(input.topic, input.value, input.retained);
			else if (input.type === "tick") c.tick(input.minute);
			else if (input.type === "calibrate") {
				if (c.states.has(input.light)) {
					c.offsets.set(input.light, input.cctOffsetK);
					c.pass(input.light, input);
				}
			} else c.flush();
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
			console.warn("Capture full");
			return;
		}
		appendFileSync(options.path, row);
	};
}
