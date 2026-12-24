// The settings saved from the page: GET /api/config and its edits. Every
// edit answers with the whole view, which replaces the one held here.
import { signal } from "@preact/signals";
import type { Binding } from "../../core/config";
import type { Profile } from "../../curve";
import type { ConfigView } from "../settings";
import { authorized, send, WriteError } from "./api";

export type { ConfigView };
export const configView = signal<ConfigView | null>(null);
let loading: Promise<void> | null = null;
// Fetch the view. Repeated calls while one is in flight share it.
export function loadConfig() {
	loading ??= fetch("/api/config")
		.then(async (res) => {
			if (res.ok) configView.value = await res.json();
		})
		.catch(() => undefined)
		.finally(() => {
			loading = null;
		});
	return loading;
}
const at = (...parts: string[]) =>
	`/api/config/${parts.map(encodeURIComponent).join("/")}`;
async function write(method: string, path: string, body?: unknown) {
	const view: ConfigView = await send(method, path, body);
	configView.value = view;
	return view;
}
export const saveRules = (kind: "followers" | "schedules", rules: unknown[]) =>
	write("PUT", at(kind), rules);
export const saveProfile = (name: string, values: Profile) =>
	write("PUT", at("profiles", name), values);
export const createProfile = (name: string, from: string | null) =>
	write("POST", at("profiles"), { name, from });
export const renameProfile = (name: string, to: string) =>
	write("POST", at("profiles", name, "rename"), { name: to });
export const deleteProfile = (name: string) =>
	write("DELETE", at("profiles", name));
export const setRoomProfile = (room: string, profile: string) =>
	write("PUT", at("rooms", room), { profile });
export const setFade = (field: "on" | "off" | "change", ms: number) =>
	write("PUT", at("remoteFades"), { field, ms });
export const setHoldTtl = (holdTtlMs: number) =>
	write("PUT", at("hold"), { holdTtlMs });
export const putButton = (remote: string, button: string, action: Binding) =>
	write("PUT", at("remotes", remote, button), action);
export const removeButton = (remote: string, button: string) =>
	write("DELETE", at("remotes", remote, button));
// Download config.json with the changes merged in. It has the location, so
// it takes the token.
export async function exportConfig() {
	const res = await authorized("GET", "/api/config/export");
	if (!res.ok) throw new WriteError(res.status);
	const url = URL.createObjectURL(await res.blob());
	const a = document.createElement("a");
	a.href = url;
	a.download = "config.json";
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// Undo one change by its key from the view's changes, or all of them.
export const resetChange = (key: string[] = []) =>
	write("DELETE", at("overlay", ...key));
