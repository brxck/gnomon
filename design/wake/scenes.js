// The wake states, one function per page. Fictional house; example times.
import { evening, house } from "../ui-v3/house.js";
import { defaults as p, target } from "../ui-v3/mock.js";
import {
	bedroom,
	curveAt,
	daysText,
	hhmm,
	morningRooms,
	sun,
	v3Light,
	wake,
	wakeAt,
	wakeStatus,
	wakeStrip,
} from "./wake.js";

const S = wake.at - wake.rampMinutes;
const E = wake.at + wake.blendMinutes;
const pct = (b) => `${Math.round(b)}%`;
const K = (k) =>
	`${String(Math.round(k / 10) * 10).replace(/\B(?=(\d{3})+$)/, ",")} K`;
const wakeLights = () => bedroom().filter((l) => l.wakes);
const lightCount = () => {
	const n = wakeLights().length;
	return `${n} light${n === 1 ? "" : "s"}`;
};
const base = (minute) => ({
	dateLabel: "Tue 22 Dec",
	minute,
	sun,
	conn: { ok: true, text: "Live" },
	switches: { pause: false, sleep: false },
});

// This morning's wake as it happened, for the evening strips: ramp, blend,
// then the curve until the lights went off at 07:40.
const offAt = 460;
const morningVal = (l) => (t) => {
	if (!l.wakes || t < S || t >= offAt) return null;
	return t <= E ? wakeAt(l, t) : curveAt(l, t);
};
const wakeBands = (to) => [{ from: S, to, cls: "wk" }];

// 1. At rest, the evening before: wake on or off.
export function rest({ on = true, editor = null } = {}) {
	wake.on = on;
	const rooms = house(evening);
	const t = target(p, evening, sun);
	const bed = rooms[3];
	bed.lights.push({
		name: "Wardrobe strip",
		state: "off",
		colour: false,
		day: { on: [] },
	});
	const ls = bedroom();
	const rows = [
		{
			...ls[0],
			state: "staged",
			k: t.kelvin,
			b: 0,
			more: "off · colour set for power-on",
		},
		{ ...ls[1], state: "off", more: "adapts when turned on" },
		{ ...ls[2], state: "off", more: "brightness only" },
	].map((l) => ({
		...l,
		strip: wakeStrip(l, {
			now: evening,
			val: morningVal(l),
			bands: l.wakes ? wakeBands(E) : [],
			ticks: l.wakes
				? [
						{ at: S, kind: "wake" },
						{ at: offAt, kind: "ev" },
					]
				: [],
			rampLine: l.wakes ? [S, wake.at] : null,
			label: `${l.name} today: woken 06:30 to 07:15, off at 07:40`,
		}),
	}));
	wakeStatus(
		{
			...base(evening),
			rooms: [bed, rooms[0], rooms[1], rooms[2]],
			events: [
				{
					at: "21:10",
					icon: "command",
					text: `Living room: 2 lights dimmed to ${pct(t.brightnessPct)}`,
					why: "Evening dim",
				},
				...(on
					? []
					: [
							{
								at: "20:52",
								icon: "sun",
								text: "Bedroom wake turned off from the status page",
								why: "No wake tomorrow until it’s turned back on",
							},
						]),
				{ at: "19:12", icon: "switch", text: "Desk switch: dimmed to 40%" },
			],
		},
		{
			line: on
				? { kind: "on", more: `${lightCount()} · ${daysText()}` }
				: { kind: "off", on: false, more: `${lightCount()} · ${daysText()}` },
			rows,
			coming: on
				? { label: "Bedroom wake", in: "tomorrow", at: hhmm(wake.at) }
				: null,
			editor,
		},
	);
}

// 3–5. The morning states.
export function morning(kind) {
	const M = {
		waking: 404,
		sheet: 404,
		held: 404,
		blend: 428,
		skipped: 425,
		missed: 460,
	}[kind];
	const ls = bedroom();
	const [ceil, bedside] = ls;
	const holdAt = 401;
	const heldB = 40;
	const skippedOn = 382;
	const backAt = 441;
	// What each light reported, minute by minute.
	const val = (l) => (t) => {
		if (t >= M) return null;
		if (kind === "skipped")
			return l === ceil && t >= skippedOn ? curveAt(l, t) : null;
		if (kind === "missed") return null;
		if (!l.wakes || t < S) return null;
		const v = wakeAt(l, t);
		if (kind === "held" && l === bedside && t >= holdAt)
			return { ...v, b: heldB, tb: v.b };
		return v;
	};
	const now = (l) => val(l)(M - 0.01);
	const ticks = (l) => {
		if (kind === "skipped")
			return l === ceil ? [{ at: skippedOn, kind: "ev" }] : [];
		if (kind === "missed" || !l.wakes) return [];
		const tk = [{ at: S, kind: "wake" }];
		if (kind === "held" && l === bedside) tk.push({ at: holdAt, kind: "hold" });
		return tk;
	};
	const bands = (l) => {
		if (kind === "missed") return [{ from: 358, to: backAt, cls: "gone" }];
		if (kind === "skipped" || !l.wakes) return [];
		const b = wakeBands(E); // the whole window, planned part included
		if (kind === "held" && l === bedside)
			b.push({ from: holdAt, to: M, cls: "held" });
		return b;
	};
	const strip = (l, cls) =>
		wakeStrip(l, {
			now: M,
			val: val(l),
			bands: bands(l),
			ticks: ticks(l),
			rampLine:
				l.wakes && !["skipped", "missed"].includes(kind) ? [S, M] : null,
			cls,
			label: `${l.name} today`,
		});
	const left = wake.at - M;
	const waking = ["waking", "sheet", "held", "blend"].includes(kind);
	const rows = ls.map((l) => {
		const v = now(l);
		let r = {
			...l,
			state: "off",
			more: l.wakes ? "adapts when turned on" : "not in wake",
		};
		if (l.colour === false) r.more = "brightness only · not in wake";
		if (v && waking) {
			r = {
				...l,
				state: kind === "blend" ? "blending" : "waking",
				b: v.b,
				k: v.k,
				more:
					kind === "blend"
						? `into the curve by ${hhmm(E)}`
						: `to ${l.endPct ?? 100}% by ${hhmm(wake.at)}`,
			};
			if (kind === "held" && l === bedside)
				r = {
					...r,
					state: "held",
					heldB: true,
					more: "brightness · 06:41 · Bedside remote",
				};
			if (kind === "sheet" && l === bedside) r.open = true;
		}
		if (v && kind === "skipped")
			r = { ...l, state: "following", b: v.b, k: v.k, more: "turned on 06:22" };
		r.strip = strip(l);
		return r;
	});
	const on = rows.filter((r) => !["off", "staged"].includes(r.state)).length;
	const line = {
		waking: {
			kind: "waking",
			more: `${left} min to ${hhmm(wake.at)}`,
			progress: (M - S) / wake.rampMinutes,
		},
		sheet: {
			kind: "waking",
			more: `${left} min to ${hhmm(wake.at)}`,
			progress: (M - S) / wake.rampMinutes,
		},
		held: {
			kind: "waking",
			more: `${left} min to ${hhmm(wake.at)} · 1 light held`,
			progress: (M - S) / wake.rampMinutes,
		},
		blend: { kind: "blend", more: `into the curve · ${E - M} min` },
		skipped: { kind: "skipped", more: "skipped · Ceiling on" },
		missed: { kind: "missed", more: "missed · Gnomon off" },
	}[kind];
	const kCeil0 = Math.max(wake.startKelvin, ceil.caps[0]);
	const kBed0 = Math.max(wake.startKelvin, bedside.caps[0]);
	const started = {
		at: "06:30",
		icon: "sun",
		text: "Bedroom wake started",
		why: `Ceiling and Bedside lamp from 1%: ${K(kCeil0)} and ${K(kBed0)}, the lamp’s warmest. Full at ${hhmm(wake.at)}`,
	};
	const events = {
		waking: [started],
		sheet: [started],
		held: [
			{
				at: "06:41",
				icon: "hold",
				text: "Bedside lamp held on brightness",
				why: "Colour keeps waking. Turning it off releases the hold",
			},
			{
				at: "06:41",
				icon: "switch",
				text: `Bedside remote: dimmed to ${heldB}%`,
			},
			started,
		],
		blend: [
			{
				at: "07:00",
				icon: "sun",
				text: "Bedroom at full wake brightness",
				why: `Ceiling 100%, Bedside lamp 60%. Blending into the curve until ${hhmm(E)}`,
			},
			started,
		],
		skipped: [
			{
				at: "06:30",
				icon: "sun",
				text: "Bedroom wake skipped",
				why: `Ceiling was already on (since 06:22). Next wake tomorrow at ${hhmm(wake.at)}`,
			},
			{ at: "06:22", icon: "switch", text: "Bedroom switch: Ceiling on" },
		],
		missed: [
			{
				at: "07:21",
				icon: "late",
				text: "Bedroom wake missed",
				why: `Gnomon started at 07:21, 21 min after the ${hhmm(wake.at)} wake time. Wakes more than ${wake.lateMinutes} min late are skipped`,
			},
			{
				at: "07:21",
				icon: "power",
				text: "Gnomon started",
				why: "Was stopped at 05:58",
			},
		],
	}[kind];
	if (M >= 410 && kind !== "missed")
		events.unshift({
			at: "06:50",
			icon: "switch",
			text: "Kitchen switch: Ceiling on",
		});
	// Recent is newest first.
	events.sort((a, b) => b.at.localeCompare(a.at));
	const sheetLight = kind === "sheet" ? bedside : null;
	const v3 = rows.map((r, i) =>
		v3Light(ls[i], now(ls[i]) ?? null, r.open ? { open: true } : {}),
	);
	let sheet = null;
	if (sheetLight) {
		const v = now(bedside);
		const full = wakeAt(bedside, wake.at);
		sheet = {
			b: v.b,
			k: v.k,
			more: `to ${bedside.endPct}% by ${hhmm(wake.at)} · ${left} min`,
			toLabel: `At ${hhmm(wake.at)}`,
			toB: full.b,
			toK: full.k,
			strip: strip(bedside, "tall"),
			kv: [
				["Started", `06:30 at 1% · ${K(kBed0)}, its warmest`],
				["At 07:00", `${pct(full.b)} · ${K(full.k)}`],
				["Then", `Into the curve by ${hhmm(E)}`],
				["Stops", "Change it by hand to hold it. Turn it off to end its wake"],
			],
			calNote: "Wake colours get this offset too, within the bulb’s range.",
			lastReport: "06:43:58",
		};
	}
	wakeStatus(
		{
			...base(M),
			rooms: morningRooms(M, v3),
			sheet: sheetLight ? "bedroom/Bedside lamp" : undefined,
			events,
		},
		{
			line,
			waking,
			rows,
			sub: `${ls.length} lights · ${on} on${kind === "held" ? " · 1 held" : ""}`,
			coming: ["waking", "sheet", "held"].includes(kind)
				? {
						label: "Bedroom wake",
						in: `in ${left} min`,
						at: hhmm(wake.at),
						first: true,
						next: true,
					}
				: { label: "Bedroom wake", in: "tomorrow", at: hhmm(wake.at) },
			sheet,
		},
	);
}
