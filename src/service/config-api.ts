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
import { binding, fade, fadeKey, followers, schedules } from "../core/config";
import {
	createProfile,
	deleteProfile,
	deleteRemote,
	equal,
	issuesOf,
	putProfile,
	putRemote,
	Refused,
	renameProfile,
	reset,
	setFade,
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
// prefix: where the body sits in the config, so issues name the field.
function parse<T>(schema: z.ZodType<T>, body: unknown, prefix: string[] = []) {
	const result = schema.safeParse(body);
	if (!result.success) throw new Refused(issuesOf(result.error, prefix));
	return result.data;
}
export function configApi(
	settings: Settings,
	c: Controller,
	dispatch: (input: Input) => void,
) {
	const view = () => Response.json(settings.view(c.seen, c.known));
	// Edit, apply the merged config live, and answer with the new view.
	function edit(change: Parameters<Settings["edit"]>[0]) {
		const next = settings.edit(change);
		dispatch({ type: "config", config: next });
		return view();
	}
	// Method, path with * for a name, and the handler, given the names.
	const routes: [
		string,
		string,
		(names: string[], body: unknown) => Response,
	][] = [
		[
			"PUT",
			"followers",
			(_, body) =>
				edit((base, o) => {
					const rules = parse(followers, body, ["followers"]);
					if (equal(rules, base.config.followers)) delete o.followers;
					else o.followers = rules;
					return o;
				}),
		],
		[
			"PUT",
			"schedules",
			(_, body) =>
				edit((base, o) => {
					const rules = parse(schedules, body, ["schedules"]);
					if (equal(rules, base.config.schedules)) delete o.schedules;
					else o.schedules = rules;
					return o;
				}),
		],
		[
			"POST",
			"profiles",
			(_, body) => {
				const { name, from } = parse(create, body);
				return edit((_b, o, merged) =>
					createProfile(o, merged, name, from ?? null),
				);
			},
		],
		[
			"PUT",
			"profiles/*",
			([name = ""], body) => {
				const values = parse(profile, body, ["profiles", name]);
				return edit((base, o, merged) =>
					putProfile(base, o, merged, name, values),
				);
			},
		],
		[
			"DELETE",
			"profiles/*",
			([name = ""]) =>
				edit((base, o, merged) => deleteProfile(base, o, merged, name)),
		],
		[
			"POST",
			"profiles/*/rename",
			([name = ""], body) => {
				const to = parse(rename, body).name;
				return edit((base, o, merged) =>
					renameProfile(base, o, merged, name, to),
				);
			},
		],
		[
			"PUT",
			"rooms/*",
			([key = ""], body) => {
				const name = parse(room, body).profile;
				return edit((base, o, merged) => setRoom(base, o, merged, key, name));
			},
		],
		[
			"PUT",
			"remoteFades",
			(_, body) => {
				const { field, ms } = parse(
					z.strictObject({ field: fadeKey, ms: fade }),
					body,
				);
				return edit((base, o) => setFade(base, o, field, ms));
			},
		],
		[
			"PUT",
			"hold",
			(_, body) => {
				const ms = parse(hold, body).holdTtlMs;
				return edit((base, o) => setHoldTtl(base, o, ms));
			},
		],
		[
			"PUT",
			"remotes/*/*",
			([remote = "", button = ""], body) => {
				const action = parse(binding, body, ["remotes", remote, button]);
				return edit((base, o) => putRemote(base, o, remote, button, action));
			},
		],
		[
			"DELETE",
			"remotes/*/*",
			([remote = "", button = ""]) =>
				edit((base, o, merged) =>
					deleteRemote(base, o, merged, remote, button),
				),
		],
	];
	function route(method: string, parts: string[], body: unknown): Response {
		if (method === "DELETE" && parts[0] === "overlay")
			return edit((base, o, merged) => reset(base, o, merged, parts.slice(1)));
		for (const [m, path, handle] of routes) {
			const pattern = path.split("/");
			if (
				m === method &&
				pattern.length === parts.length &&
				pattern.every((p, i) => p === "*" || p === parts[i])
			)
				return handle(
					parts.filter((_, i) => pattern[i] === "*"),
					body,
				);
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
