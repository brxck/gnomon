import { clamp } from "../curve";

import type { Caps } from "./config";

export function extendsWhite(c: Caps) {
	return (
		c.extendWhite &&
		c.ctVia !== "xy" &&
		c.colourModes.includes("ct") &&
		c.colourModes.includes("xy")
	);
}
export function whiteRange(c: Caps): Caps["kelvin"] {
	return extendsWhite(c) ? [Math.min(1667, c.kelvin[0]), 10000] : c.kelvin;
}
export function useXy(c: Caps, k: number, previous = false) {
	if (!extendsWhite(c)) return c.ctVia === "xy";
	const [low, high] = c.kelvin;
	// Re-enter CT well inside the native band, even for narrow ranges.
	const margin = previous ? Math.min(50, (high - low) / 4) : 0;
	return k >= 1667 && (k < low + margin || k > high - margin);
}

// Kim et al., Planckian locus in CIE 1931 xy.
export function kelvinToXy(k: number, redder = true) {
	const t = 1000 / clamp(k, 1667, 25000);
	const x =
		k <= 4000
			? ((-0.2661239 * t - 0.2343589) * t + 0.8776956) * t + 0.17991
			: ((-3.0258469 * t + 2.1070379) * t + 0.2226347) * t + 0.24039;
	const y =
		k <= 2222
			? ((-1.1063814 * x - 1.3481102) * x + 2.18555832) * x - 0.20219683
			: k <= 4000
				? ((-0.9549476 * x - 1.37418593) * x + 2.09137015) * x - 0.16748867
				: ((3.081758 * x - 5.8733867) * x + 3.75112997) * x - 0.37001483;
	// Trade green for red without changing z or the separate brightness.
	const shift = redder ? 0.03 * clamp((3000 - k) / 1000, 0, 1) : 0;
	return { x: x + shift, y: y - shift };
}

type Xy = { x: number; y: number };
// CIE 1960 uv, where Duv and so tint are measured.
const toUv = ({ x, y }: Xy) => {
	const d = -2 * x + 12 * y + 3;
	return { u: (4 * x) / d, v: (6 * y) / d };
};
const toXy = (u: number, v: number): Xy => {
	const d = 2 * u - 8 * v + 4;
	return { x: (3 * u) / d, y: (2 * v) / d };
};
// White at k moved off the locus by duv along its normal in uv. Positive
// is greener, as with Duv. Zero is kelvinToXy.
export function tintedXy(k: number, redder = true, duv = 0) {
	const p = kelvinToXy(k, redder);
	if (!duv) return p;
	const step = k >= 25000 ? -1 : 1;
	const a = toUv(p),
		b = toUv(kelvinToXy(k + step, redder));
	const du = (b.u - a.u) * step,
		dv = (b.v - a.v) * step;
	const len = Math.hypot(du, dv) || 1;
	// The tangent turned so its v part points up, toward green.
	const nu = dv / len,
		nv = -du / len;
	const sign = nv >= 0 ? 1 : -1;
	return toXy(a.u + sign * nu * duv, a.v + sign * nv * duv);
}
// The kelvin nearest xy on a white curve, and how far off it the point is.
// McCamy alone is inaccurate for warm whites, so it refines against the
// local tangent, which keeps an echo inside half a mired step.
export function nearestKelvin(
	{ x, y }: Xy,
	curve: (k: number) => Xy = (k) => kelvinToXy(k),
) {
	const n = (x - 0.332) / (0.1858 - y);
	const initial = clamp(
		449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33,
		1667,
		25000,
	);
	function refine(start: number) {
		let k = start;
		for (let i = 0; i < 8; i++) {
			const p = curve(k);
			const step = k === 1667 ? 1 : -1;
			const q = curve(k + step);
			const dx = (q.x - p.x) * step,
				dy = (q.y - p.y) * step;
			if (!dx && !dy) break;
			k = clamp(
				k + ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy),
				1667,
				25000,
			);
		}
		const p = curve(k);
		return { k, distance: Math.hypot(x - p.x, y - p.y) };
	}
	let best = refine(initial);
	// The red shift and polynomial joins change the normal abruptly. A
	// tangent can converge on the wrong side of a join, especially with tint.
	for (const join of [2000, 2222, 3000, 4000]) {
		// Start two kelvin away so both one-kelvin differences stay
		// on the same segment. Also try the join itself.
		for (const offset of [-2, 0, 2]) {
			if (best.distance < 1e-9) return best;
			const candidate = refine(join + offset);
			if (candidate.distance < best.distance) best = candidate;
		}
	}
	return best;
}
// Off the curve by more than this, a report is a colour, not a white.
export const LOCUS_TOLERANCE = 0.015;
// The white xy shows, or undefined for a colour. With a tint, the curve
// is the tinted one Gnomon sends, so its own echo reads as white.
export function xyToKelvin(
	xy: Xy,
	redder = true,
	tint?: (k: number) => number,
) {
	const { k, distance } = nearestKelvin(
		xy,
		tint ? (t) => tintedXy(t, redder, tint(t)) : (t) => kelvinToXy(t, redder),
	);
	return distance <= LOCUS_TOLERANCE ? k : undefined;
}
