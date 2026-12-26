import { z } from "zod";
import {
	anchorsFor,
	calibration,
	edit as editCalibration,
	LEVEL_MIN_PCT,
	legacy,
	TINT_LIMIT,
	WARMTH_LIMIT_K,
} from "../core/calibration";
import { configCalibration, ctVia, whiteOptions } from "../core/config";
import { edit } from "../core/wake";
import { whiteRange } from "../core/xy";
import { configApi } from "./config-api";
import type { Controller } from "./controller";
import type { Decision, Input } from "./session";
import type { Settings } from "./settings";
import { type Events, entry, mode, snapshot } from "./status";
import index from "./ui/index.html";

const setMode = z.strictObject({ room: z.string().min(1).optional(), mode });
const limit = (k: number) =>
	Math.round(Math.max(-WARMTH_LIMIT_K, Math.min(WARMTH_LIMIT_K, k)));
const calibrationWrite = z.union([
	// One anchor's correction. Axes left out keep their value.
	z.strictObject({
		light: z.string().min(1),
		atK: z.number().int().min(1000).max(10000),
		warmthK: z.number().transform(limit).optional(),
		tint: z.number().int().min(-TINT_LIMIT).max(TINT_LIMIT).optional(),
		// Brightness only comes down.
		levelPct: z.number().min(LEVEL_MIN_PCT).max(100).optional(),
	}),
	// The single offset older pages sent: the one-point form.
	z.strictObject({
		light: z.string().min(1),
		cctOffsetK: z.number().multipleOf(25).transform(limit),
	}),
]);
const name = z.string().min(1);
const shown = { kelvin: z.number().int().min(1000).max(10000) };
const stop = { stop: z.literal(true) };
const previewWrite = z.union([
	z.strictObject({ room: name, ...shown }),
	z.strictObject({ light: name, ...shown }),
	z.strictObject({ room: name, ...stop }),
	z.strictObject({ light: name, ...stop }),
]);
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
	// Show a colour on a room's lights, or one light, for comparing them:
	// each colour light that's on, at config's preview brightness and for
	// its preview minutes. A stop ends it where it's showing.
	function putPreview(body: unknown) {
		const result = previewWrite.safeParse(body);
		if (!result.success) return error(400);
		const w = result.data;
		const room = "room" in w ? w.room : undefined;
		const one = "light" in w ? w.light : undefined;
		if (room !== undefined && !Object.hasOwn(c.config.rooms, room))
			return error(404);
		if (one !== undefined && !c.states.has(one)) return error(404);
		const ids = [...c.states].flatMap(([id, s]) => {
			if (one !== undefined ? id !== one : c.config.lights[id]?.room !== room)
				return [];
			if ("stop" in w) return s.preview ? [id] : [];
			const colour = s.caps.ctVia === "xy" || s.caps.colourModes.includes("ct");
			return colour && s.available && s.confirmed?.on ? [id] : [];
		});
		if (ids.length) {
			const { previewPct, previewMinutes } = c.config.calibration;
			dispatch(
				"stop" in w
					? { type: "preview", lights: ids, stop: true }
					: {
							type: "preview",
							lights: ids,
							kelvin: w.kelvin,
							brightnessPct: previewPct,
							until: c.now() + previewMinutes * 60000,
						},
			);
		}
		const lights = read().lights;
		return Response.json({ lights: ids.flatMap((id) => lights[id] ?? []) });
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
		["/api/preview", putPreview],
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
				calibration: configCalibration(c.config.lights[resetLight]),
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
		return putCalibration(body, path === "/calibration");
	}
	// A correction at one of the light's anchors, or a legacy single offset.
	// A result that would reverse the curve is refused with the reason.
	function putCalibration(body: unknown, legacyPath: boolean) {
		const result = calibrationWrite.safeParse(body);
		if (!result.success) return error(400);
		const { light } = result.data;
		const state = c.states.get(light);
		if (!state) return error(404);
		let next = legacy(
			"cctOffsetK" in result.data ? result.data.cctOffsetK : undefined,
		);
		if ("atK" in result.data) {
			const { atK, light: _, ...patch } = result.data;
			const anchors = anchorsFor(
				c.config.calibration.anchorsK,
				whiteRange(state.caps),
			);
			if (!anchors.includes(atK)) return error(400);
			next = editCalibration(state.calibration, atK, patch, anchors);
		}
		const checked = calibration.safeParse(next);
		if (!checked.success)
			return Response.json(
				{
					error: 422,
					errors: checked.error.issues.map((i) => ({
						path: i.path.join("."),
						message: i.message,
					})),
				},
				{ status: 422 },
			);
		dispatch({ type: "calibrate", light, calibration: checked.data });
		return Response.json(
			legacyPath ? c.states.get(light) : read().lights[light],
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
