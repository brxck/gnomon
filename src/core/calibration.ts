// Per-light colour calibration: corrections at up to a few anchor
// temperatures, blended linearly in mired between them and held beyond
// the outer ones. Pure, so the reducer, the service and the page share it.
import { z } from "zod";
import { clamp } from "../curve";

// The anchors Gnomon offers for a light, before clamping to its range.
export const DEFAULT_ANCHORS_K = [2200, 3500, 5000] as const;
// Where a legacy single offset (cctOffsetK) is defined.
export const LEGACY_K = 2700;
// The largest warmth correction the page and API set.
export const WARMTH_LIMIT_K = 1000;

// Tint, in steps of 0.001 Duv: positive is greener, negative more magenta.
export const TINT_LIMIT = 20;
export const TINT_DUV = 0.001;
// Brightness can only come down: a share of what the curve asks.
export const LEVEL_MIN_PCT = 50;

export const warmthK = z.number().min(-1700).max(7300);
export const point = z.strictObject({
	warmthK: warmthK.optional(),
	tint: z.number().min(-TINT_LIMIT).max(TINT_LIMIT).optional(),
	levelPct: z.number().min(LEVEL_MIN_PCT).max(100).optional(),
});
export type Point = z.infer<typeof point>;
const anchorKey = z
	.string()
	.regex(/^[1-9]\d{3,4}$/, "Use a whole kelvin, 1000 to 99999");
// Two neighbouring points may differ by at most this share of the mired
// gap between them, so a warmer target never comes out cooler.
export const MAX_SLOPE = 0.5;
export type Calibration = Record<string, Point>;
export const calibration = z.record(anchorKey, point).superRefine((c, ctx) => {
	for (const [k, p] of Object.entries(c))
		if (Number(k) + (p.warmthK ?? 0) < 1000)
			ctx.addIssue({
				code: "custom",
				path: [k, "warmthK"],
				message: "Warmth would go below 1000 K",
			});
	const problem = steep(c);
	if (problem)
		ctx.addIssue({
			code: "custom",
			path: [problem],
			message: "Too far from the neighbouring anchor",
		});
});
// House-wide calibration knobs.
export const calibrationSettings = z.strictObject({
	anchorsK: z
		.array(z.number().int().min(1000).max(10000))
		.nonempty()
		.default([...DEFAULT_ANCHORS_K]),
	// Match colours shows each anchor at this brightness, for this long.
	previewPct: z.number().min(1).max(100).default(60),
	previewMinutes: z.number().positive().max(120).default(10),
});
export type CalibrationSettings = z.infer<typeof calibrationSettings>;

// The one point a legacy offset means.
export const legacy = (offsetK: number | undefined): Calibration =>
	offsetK ? { [LEGACY_K]: { warmthK: offsetK } } : {};

// A point's warmth as a mired shift at its anchor.
const shiftOf = (k: number, p: Point) => 1e6 / (k + (p.warmthK ?? 0)) - 1e6 / k;
type Node = { mired: number; shift: number; tint: number; level: number };
function nodes(c: Calibration): Node[] {
	return Object.entries(c)
		.map(([k, p]) => ({
			mired: 1e6 / Number(k),
			shift: shiftOf(Number(k), p),
			tint: p.tint ?? 0,
			level: p.levelPct ?? 100,
		}))
		.sort((a, b) => a.mired - b.mired);
}
// The first anchor whose step from its neighbour is too steep, if any.
function steep(c: Calibration) {
	const sorted = Object.keys(c).sort((a, b) => Number(b) - Number(a));
	const ns = nodes(c);
	for (let i = 1; i < ns.length; i++) {
		const a = ns[i - 1],
			b = ns[i];
		if (
			a &&
			b &&
			Math.abs(b.shift - a.shift) > MAX_SLOPE * (b.mired - a.mired) + 1e-9
		)
			return sorted[i];
	}
	return undefined;
}
export const isSteep = (c: Calibration) => steep(c) !== undefined;
function blend(ns: Node[], m: number, value: (n: Node) => number) {
	const first = ns[0],
		last = ns[ns.length - 1];
	if (!first || !last) return 0;
	if (m <= first.mired) return value(first);
	if (m >= last.mired) return value(last);
	for (let i = 1; i < ns.length; i++) {
		const a = ns[i - 1],
			b = ns[i];
		if (a && b && m <= b.mired)
			return (
				value(a) + ((value(b) - value(a)) * (m - a.mired)) / (b.mired - a.mired)
			);
	}
	return value(last);
}
// The mired shift for a curve target of k kelvin.
export const shiftAt = (k: number, c: Calibration) =>
	blend(nodes(c), 1e6 / k, (n) => n.shift);
// What a target of k becomes before the light's range limits it.
export const shifted = (k: number, c: Calibration) =>
	1e6 / (1e6 / k + shiftAt(k, c));
// The corrected target, limited to the light's range.
export function calibrated(
	k: number,
	c: Calibration,
	[low, high]: readonly [number, number],
) {
	const shift = shiftAt(k, c);
	if (!shift) return clamp(k, low, high);
	return 1e6 / clamp(1e6 / k + shift, 1e6 / high, 1e6 / low);
}
// The curve target whose correction comes out at k: the inverse of
// shifted(), which the slope limit keeps one to one.
export function uncalibrated(k: number, c: Calibration) {
	const ns = nodes(c);
	if (!ns.length) return k;
	const want = 1e6 / k;
	let lo = want - 2000,
		hi = want + 2000;
	for (let i = 0; i < 60; i++) {
		const m = (lo + hi) / 2;
		if (m + blend(ns, m, (n) => n.shift) < want) lo = m;
		else hi = m;
	}
	return 1e6 / ((lo + hi) / 2);
}
// The warmth at k, as kelvin at k: what the light gets minus the target.
export const warmthAt = (k: number, c: Calibration) => shifted(k, c) - k;
// Tint (in steps) and brightness level (%) for a curve target of k.
export const tintAt = (k: number, c: Calibration) =>
	blend(nodes(c), 1e6 / k, (n) => n.tint);
export const levelAt = (k: number, c: Calibration) =>
	nodes(c).length ? blend(nodes(c), 1e6 / k, (n) => n.level) : 100;
// The tint and level for a colour that was sent: looked up at the curve
// target it came from, so an anchor gets exactly its own values.
export function deviceAt(sentK: number, c: Calibration) {
	if (!Object.keys(c).length) return { tint: 0, levelPct: 100 };
	const k = uncalibrated(sentK, c);
	return { tint: tintAt(k, c), levelPct: levelAt(k, c) };
}
// Everything at a target: warmth in K, tint in steps, level in %.
export const correctionAt = (k: number, c: Calibration) => ({
	warmthK: warmthAt(k, c),
	tint: tintAt(k, c),
	levelPct: levelAt(k, c),
});
// The point to store at an anchor for the blend there now.
export function pointAt(k: number, c: Calibration): Point {
	const w = Math.round(warmthAt(k, c));
	const tint = Math.round(tintAt(k, c));
	const level = Math.round(levelAt(k, c));
	return {
		...(w ? { warmthK: w } : {}),
		...(tint ? { tint } : {}),
		...(level !== 100 ? { levelPct: level } : {}),
	};
}
// The point at an anchor: stored, or what the blend gives there now.
export const pointFor = (k: number, c: Calibration): Point =>
	c[k] ?? pointAt(k, c);
// A light's anchors: the house's, limited to its range, without repeats.
export function anchorsFor(
	anchorsK: readonly number[],
	[low, high]: readonly [number, number],
) {
	return [
		...new Set(anchorsK.map((k) => Math.round(clamp(k, low, high)))),
	].sort((a, b) => a - b);
}
export const nearestAnchor = (k: number, anchors: readonly number[]) =>
	anchors.reduce(
		(best, a) =>
			Math.abs(1e6 / a - 1e6 / k) < Math.abs(1e6 / best - 1e6 / k) ? a : best,
		anchors[0] ?? Math.round(k),
	);
export const isNeutral = (p: Point) =>
	!p.warmthK && !p.tint && (p.levelPct ?? 100) === 100;
// An edit at one anchor. The first edit fills every anchor from the
// current blend, so stored points stay on the anchors.
export function edit(
	c: Calibration,
	atK: number,
	patch: Point,
	anchors: readonly number[],
): Calibration {
	const keys = new Set(Object.keys(c));
	const on =
		keys.size === anchors.length && anchors.every((a) => keys.has(String(a)));
	const all = anchors.includes(atK) ? anchors : [...anchors, atK];
	const base: Calibration = on
		? { ...c }
		: Object.fromEntries(all.map((a) => [String(a), c[a] ?? pointAt(a, c)]));
	const next: Calibration = { ...base, [atK]: { ...base[atK], ...patch } };
	// Nothing left to correct: no points at all.
	return Object.values(next).every(isNeutral) ? {} : next;
}
// Each point's warmth, warmest anchor first, for a short summary.
export const warmths = (c: Calibration) =>
	Object.entries(c)
		.sort(([a], [b]) => Number(a) - Number(b))
		.map(([, p]) => p.warmthK ?? 0);
// "+150 K", or "−50 K / +25 K / +150 K" across anchors.
export const summary = (c: Calibration, signed: (n: number) => string) =>
	(warmths(c).length ? warmths(c) : [0]).map(signed).join(" / ");
// Calibrations compare by value, for change checks.
export const same = (a: Calibration, b: Calibration) =>
	JSON.stringify(Object.entries(a).sort()) ===
	JSON.stringify(Object.entries(b).sort());
