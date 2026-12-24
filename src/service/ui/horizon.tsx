// The horizon band under the Now card: the day's sky as a gradient, the
// sun's path as a dotted arc over the horizon line, sunrise and sunset
// ticked, and the sun where it is now, plus a ghost while previewing.
import { type Day, sunAt } from "./day";
import { hhmm } from "./format";

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const top = (el: number) => clamp(36 - (el / 55) * 30, 2, 54);
const pct = (m: number) => `${(m / 14.4).toFixed(2)}%`;

export function Horizon(p: {
	day: Day;
	minute: number;
	preview: number | null;
	// The main profile's fixed day rather than the real sun.
	fixed?: boolean;
}) {
	const { day, minute } = p;
	const rise = day.sunrise,
		set = day.sunset;
	const pts = day.sun.elevation
		.map((el, i) => `${i * 10},${clamp(36 - (el / 55) * 30, 3, 53).toFixed(1)}`)
		.join(" ");
	const now = sunAt(day, minute).elevation;
	const polar = set - rise >= 1440 || set === rise;
	const sky = polar
		? "var(--sky-day)"
		: `linear-gradient(90deg, var(--sky-night) 0%, var(--sky-night) ${pct(rise - 50)}, var(--sky-rise) ${pct(rise)}, var(--sky-day) ${pct((rise + set) / 2)}, var(--sky-set) ${pct(set)}, var(--sky-night) ${pct(set + 50)}, var(--sky-night) 100%)`;
	const label = `${p.fixed ? "Fixed day. " : ""}Sun ${Math.round(Math.abs(now))}° ${now > 0 ? "above" : "below"} the horizon. Sunrise ${hhmm(rise)}, sunset ${hhmm(set)}.`;
	return (
		<div
			class={`horizon${now > 0 ? " day" : ""}`}
			role="img"
			aria-label={label}
		>
			<div class="sky" style={{ background: sky }}>
				<svg
					viewBox="0 0 1440 56"
					preserveAspectRatio="none"
					aria-hidden="true"
				>
					<line class="hz" x1="0" x2="1440" y1="36" y2="36" />
					<polyline class="path" points={pts} />
					{polar ? null : (
						<>
							<line class="hz-tick" x1={rise} x2={rise} y1="32" y2="40" />
							<line class="hz-tick" x1={set} x2={set} y1="32" y2="40" />
						</>
					)}
				</svg>
				<span
					class="sun"
					style={{ left: pct(minute), top: `${top(now).toFixed(1)}px` }}
				/>
				{p.preview != null ? (
					<span
						class="sun ghost"
						style={{
							left: pct(p.preview),
							top: `${top(sunAt(day, p.preview).elevation).toFixed(1)}px`,
						}}
					/>
				) : null}
			</div>
			{polar ? null : (
				<div class="hz-lbl" aria-hidden="true">
					<span style={{ left: pct(rise) }}>↑ {hhmm(rise)}</span>
					<span style={{ left: pct(set) }}>↓ {hhmm(set)}</span>
				</div>
			)}
		</div>
	);
}
