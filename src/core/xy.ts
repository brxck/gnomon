import { clamp } from "../curve";

// Kim et al., Planckian locus in CIE 1931 xy.
export function kelvinToXy(k: number) {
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
	return { x, y };
}

export function xyToKelvin({ x, y }: { x: number; y: number }) {
	// McCamy alone is inaccurate for warm whites. Refine against the
	// local tangent so an echo stays inside half a mired step.
	const n = (x - 0.332) / (0.1858 - y);
	let k = clamp(
		449 * n ** 3 + 3525 * n ** 2 + 6823.3 * n + 5520.33,
		1667,
		25000,
	);
	for (let i = 0; i < 5; i++) {
		const p = kelvinToXy(k);
		const q = kelvinToXy(k - 1);
		const dx = p.x - q.x,
			dy = p.y - q.y;
		if (!dx && !dy) break;
		k = clamp(
			k + ((x - p.x) * dx + (y - p.y) * dy) / (dx * dx + dy * dy),
			1667,
			25000,
		);
	}
	const p = kelvinToXy(k);
	return Math.hypot(x - p.x, y - p.y) <= 0.015 ? k : undefined;
}
