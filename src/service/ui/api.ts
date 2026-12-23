// Writes. A bearer token is sent if one is stored; the page asks for it
// only after the service answers 401.
import type { Events } from "../status";
import type { Mode } from "./format";

const KEY = "gnomon-token";
export class WriteError extends Error {
	constructor(readonly status: number) {
		super(`Write failed (${status})`);
	}
}
function token() {
	try {
		return localStorage.getItem(KEY);
	} catch {
		return null;
	}
}
export async function send(method: string, path: string, body?: unknown) {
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
	if (!res.ok) throw new WriteError(res.status);
	return res.json();
}
export const setMode = (
	mode: Mode,
	room?: string,
): Promise<Events["room"] | Events["house"]> =>
	send("PUT", "/api/mode", room ? { room, mode } : { mode });
export const setCalibration = (
	light: string,
	cctOffsetK: number,
): Promise<Events["light"]> =>
	send("PUT", "/api/calibration", { light, cctOffsetK });
export const resetCalibration = (light: string): Promise<Events["light"]> =>
	send("DELETE", `/api/calibration/${encodeURIComponent(light)}`);
export const setWhiteVia = (
	light: string,
	ctVia: "ct" | "xy",
): Promise<Events["light"]> => send("PUT", "/api/white", { light, ctVia });
