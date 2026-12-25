import { z } from "zod";
import { ctVia, whiteOptions } from "../core/config";
import { edit } from "../core/wake";
import { configApi } from "./config-api";
import type { Controller } from "./controller";
import type { Decision, Input } from "./session";
import type { Settings } from "./settings";
import { type Events, entry, mode, snapshot } from "./status";
import index from "./ui/index.html";

const setMode = z.strictObject({ room: z.string().min(1).optional(), mode });
const calibration = z.strictObject({
	light: z.string().min(1),
	cctOffsetK: z
		.number()
		.multipleOf(25)
		.transform((k) => Math.max(-1000, Math.min(1000, k))),
});
const whiteVia = whiteOptions.extend({ light: z.string().min(1), ctVia });
const encode = new TextEncoder();
function encodeEvent<K extends keyof Events>(key: K, data: Events[K]) {
	return encode.encode(`event: ${key}\ndata: ${JSON.stringify(data)}\n\n`);
}
export async function serve(
	c: Controller,
	dispatch: (input: Input) => void,
	initialMinute: number,
	options: {
		hostname?: string | undefined;
		port?: number;
		hosts?: string[] | undefined;
		token?: string | undefined;
		// Serve the page through Bun's dev server with hot reload.
		hot?: boolean;
		// Settings editing from the UI. Without it, /api/config is 404.
		settings?: Settings | undefined;
	} = {},
) {
	let minute = initialMinute;
	const clients = new Set<ReadableStreamDefaultController<Uint8Array>>();
	let broker = { connected: false, ready: false };
	const settings = options.settings;
	const config = settings && configApi(settings, c, dispatch);
	const read = () => snapshot(c, broker, minute, settings?.status());
	let previous = read();
	function send(bytes: Uint8Array) {
		for (const client of clients) {
			if ((client.desiredSize ?? 0) <= 0) {
				clients.delete(client);
				client.close();
			} else client.enqueue(bytes);
		}
	}
	let dirty = false;
	const pending: Events["log"][] = [];
	function flush() {
		if (!dirty || !clients.size) return;
		dirty = false;
		const next = read();
		const changed = (a: unknown, b: unknown) =>
			JSON.stringify(a) !== JSON.stringify(b);
		if (changed(previous.house, next.house))
			send(encodeEvent("house", next.house));
		for (const r of Object.values(next.rooms))
			if (changed(previous.rooms[r.id], r)) send(encodeEvent("room", r));
		for (const l of Object.values(next.lights))
			if (changed(previous.lights[l.id], l)) send(encodeEvent("light", l));
		if (changed(previous.day, next.day)) send(encodeEvent("day", next.day));
		if (changed(previous.profiles, next.profiles))
			send(encodeEvent("profiles", next.profiles));
		if (changed(previous.settings, next.settings))
			send(encodeEvent("settings", next.settings));
		for (const [id, h] of Object.entries(next.history))
			if (changed(previous.history[id], h))
				send(encodeEvent("history", { id, ...h }));
		for (const item of pending) send(encodeEvent("log", item));
		pending.length = 0;
		previous = next;
	}
	const timer = setInterval(flush, 100);
	const heartbeat = setInterval(
		() => send(encode.encode(": heartbeat\n\n")),
		15000,
	);
	function stream() {
		flush();
		const initial = read();
		previous = initial;
		pending.length = 0;
		let client: ReadableStreamDefaultController<Uint8Array>;
		const body = new ReadableStream<Uint8Array>(
			{
				start(controller) {
					client = controller;
					clients.add(client);
					client.enqueue(encodeEvent("snapshot", initial));
				},
				cancel() {
					clients.delete(client);
				},
			},
			new ByteLengthQueuingStrategy({ highWaterMark: 1024 * 1024 }),
		);
		return new Response(body, {
			headers: {
				"Content-Type": "text/event-stream",
				"Cache-Control": "no-cache, no-transform",
				"X-Accel-Buffering": "no",
			},
		});
	}
	const authorized = (req: Request) =>
		!options.token ||
		req.headers.get("authorization") === `Bearer ${options.token}`;
	function readConfig(req: Request, path: string) {
		if (config && path === "/api/config") return config.view();
		// The export has the location in it, so it takes the token.
		if (config && path === "/api/config/export")
			return authorized(req) ? config.export() : error(401);
		return error(404);
	}
	async function writeConfig(req: Request, path: string) {
		if (!config) return error(404);
		let parts: string[];
		try {
			parts = path
				.slice("/api/config/".length)
				.split("/")
				.filter(Boolean)
				.map(decodeURIComponent);
		} catch {
			return error(400);
		}
		if (req.method === "DELETE") return config.write("DELETE", parts, null);
		if (req.method !== "PUT" && req.method !== "POST") return error(405);
		if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
			return error(415);
		return config.write(req.method, parts, await req.json().catch(() => null));
	}
	const hosts = options.hosts ?? ["127.0.0.1", "localhost"];
	const error = (status: number) =>
		Response.json({ error: status }, { status });
	// White via colour for one light; xy only where the light can take it.
	function white(body: unknown) {
		const result = whiteVia.safeParse(body);
		if (!result.success) return error(400);
		const { light: id, ctVia: via, ...choices } = result.data;
		if (!c.states.has(id)) return error(404);
		if (!c.canVia(id, via)) return error(400);
		if (Object.keys(choices).length && !c.canVia(id, "xy")) return error(400);
		dispatch({ type: "via", light: id, ctVia: via, options: choices });
		return Response.json(read().lights[id]);
	}
	function putMode(body: unknown) {
		const result = setMode.safeParse(body);
		if (!result.success) return error(400);
		const { room } = result.data;
		if (room && !Object.hasOwn(c.config.rooms, room)) return error(404);
		dispatch({ type: "mode", ...result.data });
		const status = read();
		return Response.json(room ? status.rooms[room] : status.house);
	}
	const puts = new Map([
		[
			"/api/wake",
			(body: unknown) => {
				const result = z
					.strictObject({ room: z.string(), changes: edit })
					.safeParse(body);
				if (!result.success) return error(400);
				const { room, changes } = result.data;
				if (!c.wakes.has(room)) return error(404);
				if (
					!Object.keys(changes).length ||
					changes.selected?.some((id) => c.config.lights[id]?.room !== room)
				)
					return error(400);
				dispatch({ type: "wake", room, changes });
				return Response.json(read().rooms[room]);
			},
		],
		["/api/mode", putMode],
		["/api/white", white],
	]);
	async function handle(req: Request, requestServer: Bun.Server<undefined>) {
		const host = req.headers.get("host")?.toLowerCase();
		const origin = req.headers.get("origin");
		if (
			!host ||
			!hosts.includes(host.replace(/:\d+$/, "")) ||
			(origin !== null &&
				origin !== `http://${host}` &&
				origin !== `https://${host}`)
		)
			return error(403);
		const path = new URL(req.url).pathname;
		if (req.method === "GET") {
			if (
				path === "/api/status" ||
				(path === "/" &&
					req.headers.get("accept")?.includes("application/json"))
			)
				return Response.json(read());
			if (path === "/api/events") {
				requestServer.timeout(req, 0);
				return stream();
			}
			if (path.startsWith("/api/config")) return readConfig(req, path);
			const asset = assets.get(path);
			return asset ? new Response(asset) : error(404);
		}
		if (!authorized(req)) return error(401);
		if (path.startsWith("/api/config/")) return writeConfig(req, path);
		if (req.method === "DELETE" && path.startsWith("/api/calibration/")) {
			let resetLight: string;
			try {
				resetLight = decodeURIComponent(path.slice("/api/calibration/".length));
			} catch {
				return error(400);
			}
			if (!c.states.has(resetLight)) return error(404);
			dispatch({
				type: "calibrate",
				light: resetLight,
				cctOffsetK: c.config.lights[resetLight]?.cctOffsetK ?? 0,
				reset: true,
			});
			return Response.json(read().lights[resetLight]);
		}
		if (req.method !== "PUT") return error(405);
		if (req.headers.get("content-type")?.split(";")[0] !== "application/json")
			return error(415);
		const body = await req.json().catch(() => null);
		const put = puts.get(path);
		if (put) return put(body);
		if (path !== "/calibration" && path !== "/api/calibration")
			return error(404);
		const result = calibration.safeParse(body);
		if (!result.success) return error(400);
		const { light } = result.data;
		if (!c.states.has(light)) return error(404);
		dispatch({ type: "calibrate", ...result.data });
		return Response.json(
			path === "/calibration" ? c.states.get(light) : read().lights[light],
		);
	}
	const hostname = options.hostname ?? "127.0.0.1";
	const port = options.port ?? 8080;
	// Hot reload serves the page as a direct HTMLBundle route, which bypasses
	// the request guard, so it is for development on loopback only.
	if (options.hot && hostname !== "127.0.0.1")
		throw Error("Hot reload only binds to 127.0.0.1");
	// Otherwise bundle once and put the same guard in front of every asset.
	const build = options.hot
		? undefined
		: await Bun.build({ entrypoints: [index.index], minify: true });
	const assets = new Map(
		(build?.outputs ?? []).map((file) => [
			file.path === "./index.html" ? "/" : file.path.slice(1),
			file,
		]),
	);
	const server = options.hot
		? Bun.serve<undefined>({
				hostname,
				port,
				development: { hmr: true, console: false },
				maxRequestBodySize: 16384,
				routes: { "/": index },
				fetch: handle,
			})
		: Bun.serve<undefined>({
				hostname,
				port,
				development: false,
				maxRequestBodySize: 16384,
				routes: { "/": handle },
				fetch: handle,
			});
	return {
		server,
		connection(connected: boolean, ready: boolean) {
			broker = { connected, ready };
			send(encodeEvent("broker", broker));
		},
		update(input: Input, decisions: Decision[]) {
			if (input.type === "tick") minute = input.minute;
			if (!clients.size) return;
			dirty = true;
			// A press goes out at once, for pairing a button by pressing it.
			if (input.type === "mqtt" && !input.retained) {
				const [prefix, device, op] = input.topic.split("/");
				const latest = device ? c.seen.get(device)?.[0] : undefined;
				if (prefix === "zigbee2mqtt" && device && op === undefined && latest)
					if (
						typeof input.value === "object" &&
						input.value !== null &&
						"action" in input.value &&
						input.value.action === latest.action
					)
						send(encodeEvent("action", { device, ...latest }));
			}
			for (const d of decisions) {
				const item = entry(d);
				if (item) pending.push(item);
			}
		},
		stop() {
			clearInterval(timer);
			clearInterval(heartbeat);
			return server.stop(true);
		},
	};
}
