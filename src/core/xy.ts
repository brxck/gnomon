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

export function xyToKelvin({ x, y }: { x: number; y: number }, redder = true) {
	// McCamy alone is inaccurate for warm whites. Refine against the
	// local tangent so an echo stays inside half a mired step.
	const n = (x - 0.332) / (0.1858 - y);
	let k = clamp(
		449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33,
		1667,
		25000,
	);
	for (let i = 0; i < 5; i++) {
		const p = kelvinToXy(k, redder);
		const step = k === 1667 ? 1 : -1;
		const q = kelvinToXy(k + step, redder);
		const dx = (q.x - p.x) * step,
			dy = (q.y - p.y) * step;
		if (!dx && !dy) break;
		k = clamp(
			k + ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy),
			1667,
			25000,
		);
	}
	const p = kelvinToXy(k, redder);
	return Math.hypot(x - p.x, y - p.y) <= 0.015 ? k : undefined;
}
