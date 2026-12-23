// Hash routes: #/status, #/timeline, #/curve, #/settings. A sheet on the status page
// is part of the hash, so it can be linked to and survives a reload:
// #/status/light/<id> and #/status/match/<room>.
import { signal } from "@preact/signals";

export const routes = [
	["status", "Status"],
	["timeline", "Timeline"],
	["curve", "Curve"],
] as const;
// #/settings is reached from the Display menu, not the nav.
export type Route = (typeof routes)[number][0] | "settings";
export type Sheet =
	| { kind: "light"; id: string }
	| { kind: "match"; room: string }
	| null;

function decode(s: string | undefined) {
	if (!s) return null;
	try {
		return decodeURIComponent(s);
	} catch {
		return null;
	}
}
export function parse(hash: string): { route: Route; sheet: Sheet } {
	const [head, kind, arg] = hash.replace(/^#\/?/, "").split("/");
	const route: Route =
		head === "settings"
			? "settings"
			: (routes.find(([k]) => k === head)?.[0] ?? "status");
	const id = decode(arg);
	const sheet: Sheet =
		route !== "status" || !id
			? null
			: kind === "light"
				? { kind: "light", id }
				: kind === "match"
					? { kind: "match", room: id }
					: null;
	return { route, sheet };
}
export const href = (s: Sheet) =>
	s === null
		? "#/status"
		: `#/status/${s.kind}/${encodeURIComponent(s.kind === "light" ? s.id : s.room)}`;

const start = parse(typeof location === "undefined" ? "" : location.hash);
export const route = signal<Route>(start.route);
export const sheet = signal<Sheet>(start.sheet);
if (typeof window !== "undefined")
	window.addEventListener("hashchange", () => {
		const next = parse(location.hash);
		route.value = next.route;
		sheet.value = next.sheet;
	});

// Opening a sheet adds a history entry; closing replaces it, so Back after
// closing doesn't reopen it.
export function openSheet(next: Sheet) {
	location.hash = href(next);
}
export function closeSheet() {
	history.replaceState(history.state, "", href(null));
	sheet.value = null;
}
