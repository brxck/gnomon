// Writes. A bearer token is sent if one is stored; the page asks for it
// only after the service answers 401.
import type { Events } from "../status";
import type { Mode } from "./format";

const KEY = "gnomon-token";
export type Issue = { path: string; message: string };
// A refused write, with the service's reasons by field when it gave them.
export class WriteError extends Error {
	constructor(
		readonly status: number,
		readonly issues: Issue[] = [],
	) {
		super(issues[0]?.message ?? `Write failed (${status})`);
	}
}
function issuesIn(body: unknown): Issue[] {
	if (!body || typeof body !== "object" || !("errors" in body)) return [];
	const list = body.errors;
	return Array.isArray(list)
		? list.flatMap((i) =>
				i && typeof i.path === "string" && typeof i.message === "string"
					? [{ path: i.path, message: i.message }]
					: [],
			)
		: [];
}
function token() {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null;
	}
}
// A request with the access token, asking for it once if refused.
export async function authorized(method: string, path: string, body?: unknown) {
	const request = () => {
		const t = token();
		const init: RequestInit = {
			method,
			headers: {
				"content-type": "application/json",
				...(t ? { authorization: `Bearer ${t}` } : {}),
			},
		};
		if (body !== undefined) init.body = JSON.stringify(body);
		return fetch(path, init);
	};
	let res = await request();
	if (res.status === 401) {
		const t = prompt("This Gnomon needs its access token to make changes.");
		if (t?.trim()) {
			localStorage.setItem(KEY, t.trim());
			res = await request();
		}
	}
	return res;
}
export async function send(method: string, path: string, body?: unknown) {
	const res = await authorized(method, path, body);
	if (!res.ok)
		throw new WriteError(
			res.status,
			issuesIn(await res.json().catch(() => null)),
		);
	return res.json();
}
export const setMode = (
	mode: Mode,
	room?: string,
): Promise<Events["room"] | Events["house"]> =>
	send("PUT", "/api/mode", room ? { room, mode } : { mode });
// One anchor's correction; the service fills in the light's other anchors.
export const setCalibration = (
	light: string,
	point: {
		atK: number;
		warmthK?: number | undefined;
		tint?: number | undefined;
		levelPct?: number | undefined;
	},
): Promise<Events["light"]> =>
	send("PUT", "/api/calibration", { light, ...point });
// Show a colour on a room's lights or one light, or stop showing it. The
// answer has the lights it reached.
export type PreviewTarget = { room: string } | { light: string };
export const setPreview = (
	target: PreviewTarget,
	kelvin: number,
): Promise<{ lights: Events["light"][] }> =>
	send("PUT", "/api/preview", { ...target, kelvin });
export const stopPreview = (
	target: PreviewTarget,
): Promise<{ lights: Events["light"][] }> =>
	send("PUT", "/api/preview", { ...target, stop: true });
export const resetCalibration = (light: string): Promise<Events["light"]> =>
	send("DELETE", `/api/calibration/${encodeURIComponent(light)}`);
export const setWhiteVia = (
	light: string,
	ctVia: "ct" | "xy",
	options?: import("../../core/config").WhiteOptions,
): Promise<Events["light"]> =>
	send("PUT", "/api/white", { light, ctVia, ...options });
