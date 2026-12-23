// /api/config: read and edit the settings saved from the UI.
//
//   GET    /api/config                          merged settings with sources
//   GET    /api/config/export                   config.json with edits merged
//   POST   /api/config/profiles                 {name, from?} new or copy
//   PUT    /api/config/profiles/<name>          a whole profile's values
//   POST   /api/config/profiles/<name>/rename   {name}
//   DELETE /api/config/profiles/<name>
//   PUT    /api/config/rooms/<room>             {profile}
//   PUT    /api/config/hold                     {holdTtlMs}
//   PUT    /api/config/remotes/<remote>/<button>  a binding
//   DELETE /api/config/remotes/<remote>/<button>
//   DELETE /api/config/overlay[/<key>...]       reset one change, or all
//
// A refused edit answers 400, 404 or 409 with {errors: [{path, message}]}.
import { z } from "zod";
import { binding } from "../core/config";
import {
	createProfile,
	deleteProfile,
	deleteRemote,
	issues,
	putProfile,
	putRemote,
	Refused,
	renameProfile,
	reset,
	setHoldTtl,
	setRoom,
} from "../core/overlay";
import { profile } from "../curve";
import type { Controller } from "./controller";
import type { Input } from "./session";
import type { Settings } from "./settings";

const id = z.string().min(1);
const create = z.strictObject({ name: id, from: id.nullable().optional() });
const rename = z.strictObject({ name: id });
const room = z.strictObject({ profile: id });
// From a minute to 30 days.
const hold = z.strictObject({
	holdTtlMs: z.number().int().min(60000).max(2592000000),
});
function parse<T>(schema: z.ZodType<T>, body: unknown): T {
	const result = schema.safeParse(body);
	if (!result.success) throw new Refused(issues(result.error));
	return result.data;
}
export function configApi(
	settings: Settings,
	c: Controller,
	dispatch: (input: Input) => void,
) {
	const view = () => Response.json(settings.view(c.seen));
	// Edit, apply the merged config live, and answer with the new view.
	function edit(change: Parameters<Settings["edit"]>[0]) {
		const next = settings.edit(change);
		dispatch({ type: "config", config: next });
		return view();
	}
	function route(method: string, parts: string[], body: unknown): Response {
		const [kind, a, b, ...rest] = parts;
		if (method === "DELETE" && kind === "overlay")
			return edit((base, o, merged) => reset(base, o, merged, parts.slice(1)));
		if (kind === "profiles" && rest.length === 0) {
			if (method === "POST" && a === undefined) {
				const { name, from } = parse(create, body);
				return edit((_, o, merged) =>
					createProfile(o, merged, name, from ?? null),
				);
			}
			if (a !== undefined && b === undefined) {
				if (method === "PUT") {
					const values = parse(profile, body);
					return edit((base, o, merged) =>
						putProfile(base, o, merged, a, values),
					);
				}
				if (method === "DELETE")
					return edit((base, o, merged) => deleteProfile(base, o, merged, a));
			}
			if (method === "POST" && a !== undefined && b === "rename") {
				const { name } = parse(rename, body);
				return edit((base, o, merged) =>
					renameProfile(base, o, merged, a, name),
				);
			}
		}
		if (method === "PUT" && kind === "rooms" && a !== undefined && !b) {
			const { profile: name } = parse(room, body);
			return edit((base, o, merged) => setRoom(base, o, merged, a, name));
		}
		if (method === "PUT" && kind === "hold" && a === undefined) {
			const { holdTtlMs } = parse(hold, body);
			return edit((base, o) => setHoldTtl(base, o, holdTtlMs));
		}
		if (
			kind === "remotes" &&
			a !== undefined &&
			b !== undefined &&
			!rest.length
		) {
			if (method === "PUT") {
				const action = parse(binding, body);
				return edit((base, o) => putRemote(base, o, a, b, action));
			}
			if (method === "DELETE")
				return edit((base, o, merged) => deleteRemote(base, o, merged, a, b));
		}
		return Response.json({ error: 404 }, { status: 404 });
	}
	return {
		view,
		export() {
			return new Response(
				`${JSON.stringify(settings.export(), null, "\t")}\n`,
				{
					headers: {
						"Content-Type": "application/json",
						"Content-Disposition": 'attachment; filename="config.json"',
					},
				},
			);
		},
		// parts: the path after /api/config/, decoded.
		write(method: string, parts: string[], body: unknown) {
			try {
				return route(method, parts, body);
			} catch (error) {
				if (error instanceof Refused)
					return Response.json(
						{ error: error.status, errors: error.issues },
						{ status: error.status },
					);
				throw error;
			}
		},
	};
}
