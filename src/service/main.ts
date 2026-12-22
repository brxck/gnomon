#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { connect } from "mqtt";
import { z } from "zod";
import { config, offsetK } from "../core/config";
import { offline } from "./offline";
import {
	type Header,
	type Input,
	loadState,
	recorder,
	saveState,
	serialize,
	session,
} from "./session";

if (["report", "replay"].includes(Bun.argv[2] ?? ""))
	process.exit(await offline(Bun.argv.slice(2)));

const settings = config.parse(
	await Bun.file(Bun.argv[2] ?? "config.json").json(),
);
const minute = () => {
	const d = new Date();
	return d.getHours() * 60 + d.getMinutes();
};
const client = connect(process.env.MQTT_URL ?? "mqtt://localhost", {
	protocolVersion: 5,
	queueQoSZero: false,
	resubscribe: false,
});
const path = settings.stateFile ?? "gnomon-state.json";
const header: Header = {
	version: 1,
	config: settings,
	saved: loadState(path),
	at: Date.now(),
	minute: minute(),
	sun: {
		sunrise: Number(process.env.SUNRISE ?? 360),
		sunset: Number(process.env.SUNSET ?? 1080),
	},
};
const options = settings.recording;
if (options?.path === path) throw Error("Use separate capture and state paths");
const record =
	options &&
	recorder(header, {
		...options,
		path: existsSync(options.path)
			? `${options.path}.${header.at}`
			: options.path,
	});
const { c: service, run } = session(
	header,
	(topic, value, retain = false) =>
		client.publish(
			topic,
			typeof value === "string" ? value : JSON.stringify(value),
			{ retain },
		),
	(e) => console.log(JSON.stringify(e)),
);
let previous = JSON.stringify(header.saved);
function dispatch(input: Input) {
	const frame = run(Date.now(), input);
	if (input.type !== "flush" || frame.decisions.length) {
		const body = serialize(service);
		if (previous !== body) {
			saveState(path, body);
			previous = body;
		}
	}
	record?.(frame);
}
let ready = false;
let generation = 0;
client.on("error", (e) => console.error(e.message));
client.on("close", () => {
	ready = false;
	generation++;
});
client.on("connect", () => {
	const connection = generation;
	const current = service;
	client.subscribe(
		[
			"zigbee2mqtt/+",
			"zigbee2mqtt/bridge/devices",
			"zigbee2mqtt/bridge/groups",
			"zigbee2mqtt/+/availability",
			"zigbee2mqtt/+/set",
			"gnomon/+/set",
			"gnomon/+/state",
		],
		{ nl: true, qos: 0 },
		(err, grants) => {
			if (err || grants?.some((g) => Number(g.qos) >= 128))
				throw err ?? Error("MQTT subscription refused");
			current.discover();
			setTimeout(() => {
				if (generation !== connection) return;
				current.announce();
				dispatch({ type: "tick", minute: minute() });
				ready = true;
			}, 1000);
		},
	);
});
client.on("message", (topic, bytes, packet) => {
	const raw = bytes.toString();
	let value: unknown = raw;
	try {
		value = JSON.parse(raw);
	} catch {
		/* Plain MQTT switch payload */
	}
	dispatch({ type: "mqtt", topic, value, retained: packet.retain });
});
setInterval(() => {
	if (ready) dispatch({ type: "flush" });
}, 25);
setInterval(() => {
	if (ready) dispatch({ type: "tick", minute: minute() });
}, 10000);
const calibration = z.strictObject({ light: z.string(), cctOffsetK: offsetK });
Bun.serve({
	hostname: "127.0.0.1",
	port: Number(process.env.PORT ?? 8080),
	async fetch(req) {
		const url = new URL(req.url);
		if (req.method === "PUT" && url.pathname === "/calibration") {
			if (
				!["localhost", "127.0.0.1"].includes(url.hostname) ||
				(req.headers.has("origin") && req.headers.get("origin") !== url.origin)
			)
				return new Response(null, { status: 403 });
			if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
				return new Response(null, { status: 415 });
			const result = calibration.safeParse(await req.json().catch(() => null));
			if (!result.success) return new Response(null, { status: 400 });
			if (!service.states.has(result.data.light))
				return new Response(null, { status: 404 });
			dispatch({ type: "calibrate", ...result.data });
			return Response.json(service.states.get(result.data.light));
		}
		if (req.method !== "GET") return new Response(null, { status: 405 });
		return Response.json({
			ready,
			lights: Object.fromEntries(service?.states ?? []),
			log: service?.log,
		});
	},
});
