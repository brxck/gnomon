// Pure formatting and view-model helpers for the status page. No DOM here,
// so tests can call them directly.
import {
	type Calibration,
	calibrated,
	shifted,
	summary,
	uncalibrated,
} from "../../core/calibration";
import type { Profile } from "../../curve";
import type { Events, Status } from "../status";

export type Light = Events["light"];
export type Room = Events["room"];
export type House = Events["house"];
export type Log = Events["log"];
export type Mode = Room["mode"];
export type Moments = House["curves"][string]["moments"];

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const thousands = (n: number) => String(n).replace(/\B(?=(\d{3})+$)/, ",");
export const hhmm = (m: number) => {
	const t = ((Math.round(m) % 1440) + 1440) % 1440;
	return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
export const span = (mins: number) => {
	const h = Math.floor(mins / 60);
	const m = Math.round(mins % 60);
	return h ? `${h} h ${m} min` : `${m} min`;
};
export const fmtK = (k: number) => thousands(Math.round(k / 10) * 10);
export const pct = (b: number) => `${Math.round(b)}%`;
export const K = (k: number) => `${fmtK(k)} K`;
export const signed = (n: number, unit = " K") =>
	n === 0
		? `0${unit}`
		: `${n < 0 ? "−" : "+"}${thousands(Math.abs(Math.round(n)))}${unit}`;

// Approximate sRGB of a black-body colour, blended toward white so swatches
// read as light rather than paint.
export function kelvinRGB(k: number) {
	const t = k / 100;
	const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
	const g =
		t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * (t - 60) ** -0.0755;
	const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
	const c = (x: number) => Math.round(clamp(x, 0, 255) * 0.62 + 97);
	return `rgb(${c(r)} ${c(g)} ${c(b)})`;
}

// The house's UTC offset in minutes, from its local minute and epoch time.
// Rounded to 15 minutes, which covers every real zone.
export function offsetMinutes(now: number, minute: number) {
	const utc = (now / 60000) % 1440;
	const diff = ((((minute - utc) % 1440) + 2160) % 1440) - 720;
	return Math.round(diff / 15) * 15;
}
export const clockSeconds = (at: number, offset: number) => {
	const s = Math.floor(at / 1000) + offset * 60;
	return `${clockTime(at, offset)}:${String(((s % 60) + 60) % 60).padStart(2, "0")}`;
};
export const localMinute = (at: number, offset: number) =>
	(((Math.floor(at / 60000) + offset) % 1440) + 1440) % 1440;
export const clockTime = (at: number, offset: number) =>
	hhmm(localMinute(at, offset));
export function dateLabel(at: number, offset: number) {
	return new Date(at + offset * 60000)
		.toLocaleDateString("en-GB", {
			timeZone: "UTC",
			weekday: "short",
			day: "numeric",
			month: "short",
		})
		.replace(",", "");
}

export function moments(m: Moments) {
	return [
		{ at: m.sunrise, label: "Sunrise" },
		{ at: m.sunset, label: "Sunset" },
		{ at: m.eveningDim, label: "Evening dim" },
		{ at: m.bedtime, label: "Bedtime" },
	].sort((a, b) => a.at - b.at);
}
export function phase(m: Moments, t: number) {
	if (t < m.sunrise - 15) return "Night";
	if (t < m.sunrise + 60) return "Sunrise ramp";
	if (t < m.sunset - 60) return "Daylight";
	if (t < m.eveningDim) return "Sunset ramp";
	if (t < m.bedtime) return "Evening dim";
	return "Night";
}

// A config id as words: "living_room_remote" or "livingRoomRemote" reads
// "Living room remote".
export const roomName = (id: string) => {
	const words = id
		.replace(/([a-z\d])([A-Z])/g, "$1 $2")
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ")
		.trim()
		.toLowerCase();
	return words.charAt(0).toUpperCase() + words.slice(1);
};
export const hasColour = (l: Light) =>
	l.caps.colourModes.some((m) => m !== "brightness");
// Lights that can take white as xy, as xyWhite in src/core/config.
export const canWhiteViaColour = (l: Light) =>
	l.caps.colourModes.includes("xy") && l.caps.kelvin[0] >= 1667;

const axisWord = { brightnessPct: "brightness", kelvin: "colour" } as const;
const sourceWord: Record<string, string> = {
	remote: "remote",
	external: "set outside Gnomon",
	report: "changed at the light",
	restored: "restored",
};
// Who set a hold: the remote or switch's config name where Gnomon knows it,
// otherwise the kind of change.
export const holdSource = (h: Pick<Light["holds"][number], "by" | "source">) =>
	h.by ? roomName(h.by) : (sourceWord[h.source] ?? h.source);
const words: Record<Light["status"], string> = {
	following: "Following",
	held: "Held",
	staged: "Staged",
	off: "Off",
	offline: "Offline",
	waiting: "Waiting",
	sleep: "Sleep",
	paused: "Paused",
};
export type Row = {
	status: Light["status"];
	word: string;
	more: string;
	b: string;
	k: string;
	heldB: boolean;
	heldK: boolean;
	swatch: number | null;
	dim: boolean;
	cal: string;
};
// One light row: what it is, what it's doing, then its values. The colour
// column shows the curve target, not the calibrated output.
export function row(l: Light, offset: number): Row {
	const hold = (a: "brightnessPct" | "kelvin") =>
		l.holds.find((h) => h.axis === a);
	const hb = hold("brightnessPct");
	const hk = hold("kelvin");
	const colour = hasColour(l);
	const b = pct(hb?.value ?? l.target.brightnessPct);
	const k = colour ? K(hk?.value ?? l.target.kelvin) : "—";
	const out: Row = {
		status: l.status,
		word: words[l.status],
		more: "",
		b,
		k,
		heldB: !!hb,
		heldK: !!hk,
		swatch: colour ? (hk?.value ?? l.target.kelvin) : l.target.kelvin,
		dim: false,
		cal: isCalibrated(l) ? `Calibrated ${signed(l.correctionNow.warmthK)}` : "",
	};
	const gone = { b: "—", k: "—", swatch: null, dim: true, heldB: false };
	switch (l.status) {
		case "following":
			break;
		case "sleep":
			out.more = "sleep target";
			break;
		case "paused":
			out.more = "left as it is";
			break;
		case "held": {
			const h = hb ?? hk;
			out.more = [
				l.holds.map((x) => axisWord[x.axis]).join(" + "),
				h?.since != null ? clockTime(h.since, offset) : "",
				h ? holdSource(h) : "",
			]
				.filter(Boolean)
				.join(" · ");
			break;
		}
		case "staged":
			Object.assign(out, { more: "off · colour set for power-on", b: "Off" });
			out.dim = true;
			out.heldB = false;
			break;
		case "off":
			Object.assign(out, gone, {
				more: colour ? "adapts when turned on" : "brightness only",
				b: "Off",
			});
			break;
		case "offline":
			Object.assign(out, gone, {
				more: [
					l.offlineAt != null ? `since ${clockTime(l.offlineAt, offset)}` : "",
					l.holds.length
						? `${l.holds.map((x) => axisWord[x.axis]).join(" + ")} hold kept`
						: "",
				]
					.filter(Boolean)
					.join(" · "),
			});
			break;
		case "waiting":
			Object.assign(out, gone, { more: "no report yet" });
			break;
	}
	if (out.dim) out.heldK = false;
	return out;
}

// "sleep since 22:30", or just the mode when the time isn't known.
export function modeSince(
	m: { mode: Mode; since: number | null },
	offset: number,
) {
	const word = m.mode === "sleep" ? "sleep" : "paused";
	return m.since == null ? word : `${word} since ${clockTime(m.since, offset)}`;
}
export function roomSummary(room: Room, lights: Light[], offset = 0) {
	const on = lights.filter((l) => l.available && l.reported?.on).length;
	const held = lights.filter((l) => l.status === "held").length;
	const out = lights.filter((l) => l.status === "offline").length;
	return [
		`${lights.length} light${lights.length === 1 ? "" : "s"}`,
		`${on} on`,
		held ? `${held} held` : "",
		out ? `${out} offline` : "",
		room.mode === "following" ? "" : modeSince(room, offset),
	]
		.filter(Boolean)
		.join(" · ");
}

// The profile most rooms use, for the Now card.
export function mainProfile(s: Pick<Status, "rooms" | "profiles">) {
	const count = new Map<string, number>();
	for (const r of Object.values(s.rooms))
		count.set(r.profile, (count.get(r.profile) ?? 0) + 1);
	const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
	return best ?? Object.keys(s.profiles)[0];
}
export const sleepTarget = (p: Profile | undefined) =>
	p ? `${pct(p.sleep.brightnessPct)} · ${K(p.sleep.kelvin)}` : "";

export type Item = {
	key: string;
	at: number;
	icon: string;
	text: string;
	why?: string | undefined;
};
type Last = { b?: number | undefined; k?: number | undefined };
type Command = NonNullable<Log["command"]>;
const names = (ids: string[]) =>
	ids.length === 1 ? ids[0] : `${ids.length} lights`;

// How an adaptive change moved a light: the first axis that changed wins.
function change(c: Command, prev: Last) {
	const db =
		c.brightnessPct !== undefined && prev.b !== undefined
			? Math.round(c.brightnessPct) - Math.round(prev.b)
			: 0;
	const dk =
		c.kelvin !== undefined && prev.k !== undefined
			? Math.round(c.kelvin / 10) - Math.round(prev.k / 10)
			: 0;
	const b = pct(c.brightnessPct ?? 0);
	const k = K(c.kelvin ?? 0);
	if (db) return db < 0 ? `dimmed to ${b}` : `brightened to ${b}`;
	if (dk) return dk < 0 ? `warmed to ${k}` : `cooled to ${k}`;
	return undefined;
}
function sentence(c: Command, prev: Last): { icon: string; verb: string } {
	const icon = c.user ? "switch" : "command";
	if (c.power === false) return { icon: "power", verb: "turned off" };
	if (c.stage)
		return {
			icon,
			verb: c.kelvin ? `staged at ${K(c.kelvin)} for power-on` : "staged",
		};
	const value = [
		c.brightnessPct !== undefined ? pct(c.brightnessPct) : "",
		c.kelvin !== undefined ? K(c.kelvin) : "",
	]
		.filter(Boolean)
		.join(" · ");
	if (c.power === true)
		return { icon, verb: `turned on${value ? ` at ${value}` : ""}` };
	return { icon, verb: change(c, prev) ?? `set to ${value}` };
}
const axisName = (r: string) =>
	r.startsWith("kelvin") ? "colour" : r.startsWith("bright") ? "brightness" : r;
const holdWhy: Record<string, string> = {
	remote: "From a remote",
	external: "Set outside Gnomon",
};

// Plain sentences for the Recent list, newest first. The same change in one
// room and minute becomes one line naming the room.
export function recent(
	log: Log[],
	roomOf: (id: string) => string | undefined,
	limit = 8,
): Item[] {
	const last = new Map<string, Last>();
	const sleeping = new Map<string, boolean>();
	const items: (Item & { group?: string; ids?: string[] })[] = [];
	const keyOf = (e: Log) => `${e.at}-${e.id}-${e.event}`;
	function grouped(e: Log, icon: string, verb: string, why?: string) {
		const room = roomOf(e.id);
		const group = `${Math.floor(e.at / 60000)}|${room}|${icon}|${verb}`;
		const top = items.at(-1);
		if (room && top?.group === group && top.ids) {
			top.ids.push(e.id);
			top.at = e.at;
			top.text = `${roomName(room)}: ${names(top.ids)} ${verb}`;
			return;
		}
		items.push({
			key: keyOf(e),
			at: e.at,
			icon,
			text: `${e.id} ${verb}`,
			why,
			group,
			ids: [e.id],
		});
	}
	function sent(e: Log, c: Command) {
		const prev = last.get(e.id) ?? {};
		last.set(e.id, { b: c.brightnessPct ?? prev.b, k: c.kelvin ?? prev.k });
		const { icon, verb } = sentence(c, prev);
		if (c.user)
			items.push({
				key: keyOf(e),
				at: e.at,
				icon,
				text: `Remote: ${e.id} ${verb}`,
			});
		else grouped(e, icon, verb, e.sleep ? "Sleep target" : undefined);
	}
	// A room moved to another profile: one line per room, from its first
	// light's entry.
	function moved(e: Log) {
		const profile = e.reasons.find((r) => r.startsWith("profile "));
		if (!profile) return;
		const room = roomOf(e.id);
		const group = `${Math.floor(e.at / 60000)}|${room}|profile`;
		if (items.at(-1)?.group === group) return;
		const was = e.reasons.find((r) => r.startsWith("was "));
		const c = e.command;
		const to = [
			c?.brightnessPct !== undefined ? pct(c.brightnessPct) : "",
			c?.kelvin !== undefined ? K(c.kelvin) : "",
		]
			.filter(Boolean)
			.join(" · ");
		items.push({
			key: keyOf(e),
			at: e.at,
			icon: "following",
			text: `${room ? roomName(room) : e.id} now uses the ${profile.slice(8)} profile`,
			why: [was, to && `lights moving to ${to}`].filter(Boolean).join(" · "),
			group,
		});
	}
	function other(e: Log, wasAsleep: boolean | undefined) {
		const held = e.reasons
			.filter((r) => r.endsWith(" manual") || r.endsWith(" inferred"))
			.map(axisName);
		if (e.event === "calibrate")
			items.push({
				key: keyOf(e),
				at: e.at,
				icon: "cal",
				text: `${e.id} calibrated to ${summary(e.calibration ?? {}, (n) => signed(n))}`,
				why: "Re-sent with the new calibration",
			});
		else if (e.event === "availability") {
			if (e.reasons.includes("unavailable"))
				grouped(e, "unavailable", "went offline");
			else grouped(e, "ok", "came back online");
		} else if (e.event === "sleep") {
			// Only actual changes; leaving sleep needs a known earlier sleep.
			if (e.sleep ? wasAsleep !== true : wasAsleep === true)
				grouped(e, "sleep", e.sleep ? "switched to sleep" : "left sleep");
		} else if (held.length)
			items.push({
				key: keyOf(e),
				at: e.at,
				icon: "hold",
				text: `${e.id} held on ${[...new Set(held)].join(" + ")}`,
				why: holdWhy[e.event] ?? "Changed at the light",
			});
	}
	for (const e of log) {
		const wasAsleep = sleeping.get(e.id);
		sleeping.set(e.id, e.sleep);
		if (e.event === "sent" && e.command) sent(e, e.command);
		else if (e.event === "config") moved(e);
		else other(e, wasAsleep);
	}
	return items
		.slice(-limit)
		.reverse()
		.map(({ key, at, icon, text, why }) => ({ key, at, icon, text, why }));
}

// Calibration is src/core's, so the page shows what the reducer sends.
export { calibrated, shifted };
export const isCalibrated = (l: Light) => Object.keys(l.calibration).length > 0;
export const offsetWord = (o: number) =>
	o === 0 ? "Not calibrated" : o < 0 ? "Runs cool" : "Runs warm";
// Tint in words: positive is greener, negative more magenta.
export const tintWord = (t: number) => {
	const n = Math.round(t);
	return n === 0 ? "Neutral" : n > 0 ? `Green ${n}` : `Magenta ${-n}`;
};
// "−50 K · magenta 3 · 90%": warmth, then tint and level where set.
export function pointText(p: {
	warmthK?: number | undefined;
	tint?: number | undefined;
	levelPct?: number | undefined;
}) {
	return [
		signed(p.warmthK ?? 0),
		Math.round(p.tint ?? 0) ? tintWord(p.tint ?? 0).toLowerCase() : "",
		Math.round(p.levelPct ?? 100) !== 100 ? pct(p.levelPct ?? 100) : "",
	]
		.filter(Boolean)
		.join(" · ");
}
// When the bulb's range cuts the correction short: which end, what it gets
// and the curve target where the full correction returns.
export function calibrationLimit(
	k: number,
	c: Calibration,
	range: readonly [number, number],
) {
	const want = shifted(k, c);
	const gets = calibrated(k, c, range);
	if (Math.abs(1e6 / want - 1e6 / gets) < 0.5) return null;
	const warm = want < gets;
	const edge = warm ? range[0] : range[1];
	return {
		end: warm ? ("warmest" as const) : ("coolest" as const),
		gets,
		returns: uncalibrated(edge, c),
	};
}
