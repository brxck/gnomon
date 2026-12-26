#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { connect } from "mqtt";
import { config } from "../core/config";
import { clock } from "./clock";
import { serve } from "./http";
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
import { Settings } from "./settings";

if (["report", "replay"].includes(Bun.argv[2] ?? ""))
	process.exit(await offline(Bun.argv.slice(2)));

const file: unknown = await Bun.file(Bun.argv[2] ?? "config.json").json();
const seed = config.parse(file);
const path = seed.stateFile ?? "gnomon-state.json";
// Settings saved from the UI ride in the state file, over config.json.
const { overlay: saved, migrated, ...state } = loadState(path);
const edits = new Settings(file, saved);
const settings = edits.config;
const readClock = clock(settings);
const at = Date.now();
const initial = readClock(at);
const connectClient = () =>
	connect(process.env["MQTT_URL"] ?? "mqtt://localhost", {
		protocolVersion: 5,
		queueQoSZero: false,
		resubscribe: false,
	});
const header: Header = {
	version: 1,
	config: settings,
	saved: state,
	at,
	...initial,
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
// Modes, holds and offsets are saved as they change. The day-strip history
// changes on every report, so it is saved with them or every 5 minutes.
const save = (history: boolean) => serialize(service, history, edits.stored);
let previous = save(false);
let historySaved = Date.now();
// An older state file is written back in this version's shape at once.
if (migrated) saveState(path, save(true));
function dispatch(input: Input) {
	const frame = run(Date.now(), input);
	if (input.type !== "flush" || frame.decisions.length) {
		const core = save(false);
		if (previous !== core || frame.at - historySaved > 300000) {
			saveState(path, save(true));
			previous = core;
			historySaved = frame.at;
		}
	}
	record?.(frame);
	if (input.type !== "flush" || frame.decisions.length)
		api.update(input, frame.decisions);
}
let ready = false;
const token =
	process.env["GNOMON_TOKEN"] ??
	(process.env["GNOMON_TOKEN_FILE"]
		? (await Bun.file(process.env["GNOMON_TOKEN_FILE"]).text()).trim()
		: undefined);
if (token === "") throw Error("Empty GNOMON_TOKEN");
const api = await serve(service, dispatch, initial.minute, {
	hostname: process.env["GNOMON_HOST"],
	hosts: process.env["GNOMON_ALLOWED_HOSTS"]
		?.toLowerCase()
		.split(",")
		.map((h) => h.trim()),
	port: Number(process.env["PORT"] ?? 8080),
	token,
	settings: edits,
});
let generation = 0;
const client = connectClient();
client.on("error", (e) => console.error(e.message));
client.on("close", () => {
	ready = false;
	api.connection(false, false);
	generation++;
});
client.on("connect", () => {
	const connection = generation;
	api.connection(true, false);
	const current = service;
	client.subscribe(
		[
			"zigbee2mqtt/+",
			"zigbee2mqtt/bridge/devices",
			"zigbee2mqtt/bridge/groups",
			"zigbee2mqtt/+/availability",
			"zigbee2mqtt/+/set",
			"gnomon/+/set",
		],
		{ nl: true, qos: 0 },
		(err, grants) => {
			if (err || grants?.some((g) => Number(g.qos) >= 128))
				throw err ?? Error("MQTT subscription refused");
			current.discover();
			setTimeout(() => {
				if (generation !== connection) return;
				current.announce();
				dispatch({ type: "tick", ...readClock(Date.now()) });
				ready = true;
				api.connection(true, true);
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
	if (ready) dispatch({ type: "tick", ...readClock(Date.now()) });
}, 10000);
