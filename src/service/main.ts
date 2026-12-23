import { connect } from "mqtt";
import { config } from "../core/config";
import { Controller } from "./controller";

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
let service: Controller | undefined;
let ready = false;
let generation = 0;
client.on("error", (e) => console.error(e.message));
client.on("close", () => {
	ready = false;
	generation++;
});
client.on("connect", () => {
	const connection = generation;
	const current =
		service ??
		new Controller(
			settings,
			(topic, value, retain = false) => {
				client.publish(
					topic,
					typeof value === "string" ? value : JSON.stringify(value),
					{ retain },
				);
			},
			Date.now,
			minute(),
			{
				sunrise: Number(process.env.SUNRISE ?? 360),
				sunset: Number(process.env.SUNSET ?? 1080),
			},
			(entry) => console.log(JSON.stringify(entry)),
		);
	service = current;
	client.subscribe(
		[
			"zigbee2mqtt/+",
			"zigbee2mqtt/bridge/devices",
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
				current.tick(minute());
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
	service?.receive(topic, value, packet.retain);
});
setInterval(() => {
	if (ready) service?.flush();
}, 25);
setInterval(() => {
	if (ready) service?.tick(minute());
}, 10000);
Bun.serve({
	hostname: "127.0.0.1",
	port: Number(process.env.PORT ?? 8080),
	fetch: () =>
		Response.json({
			ready,
			lights: Object.fromEntries(service?.states ?? []),
			log: service?.log,
		}),
});
