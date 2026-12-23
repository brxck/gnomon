// The day strip: 24 hourly bars on one 0–1440 minute axis, so every strip
// on a page lines up. Height is brightness, fill colour temperature. Bands
// (held, paused, sleep, offline, problem) sit behind; ticks mark events;
// the now line is solid and a preview line dashed.
import type { Band, Bar, Tick } from "./day";
import { kfill } from "./day";

const H = 100;
const TOP = 6;
const y = (b: number) => H - Math.max(b > 0 ? 3 : 0, (b / 100) * (H - TOP));
const tickClass: Record<string, string> = {
	hold: "t-hold",
	bad: "t-bad",
	cal: "t-cal",
};

export function DayStrip(p: {
	bars: Bar[];
	bands?: Band[];
	ticks?: Tick[];
	now?: number | null;
	preview?: number | null;
	target?: boolean;
	cls?: string;
	label: string;
}) {
	return (
		<svg
			class={`dstrip${p.cls ? ` ${p.cls}` : ""}`}
			viewBox={`0 0 1440 ${H}`}
			preserveAspectRatio="none"
			role="img"
			aria-label={p.label}
		>
			{(p.bands ?? []).map((b) => (
				<rect
					key={`${b.cls}${b.from}`}
					class={`bd ${b.cls}`}
					x={b.from}
					y="0"
					width={Math.max(4, b.to - b.from)}
					height={H}
				/>
			))}
			<line class="base" x1="0" x2="1440" y1={H - 0.5} y2={H - 0.5} />
			{p.bars.map((v) => {
				if (v.b == null) return null;
				const x = v.h * 60 + 5;
				const fill = v.k == null ? "var(--k-none)" : kfill(v.k);
				return (
					<g key={v.h}>
						<rect
							class={`hb${v.future ? " fut" : ""}${v.bad ? " badbar" : ""}`}
							x={x}
							y={y(v.b)}
							width="50"
							height={H - y(v.b)}
							style={{ fill }}
						/>
						{p.target !== false && v.tb != null ? (
							<rect
								class="tgt"
								x={x}
								y={y(v.tb)}
								width="50"
								height={H - y(v.tb)}
							/>
						) : null}
					</g>
				);
			})}
			{(p.ticks ?? []).map((t, i) => (
				<line
					key={i}
					class={`tick ${tickClass[t.kind] ?? "t-ev"}`}
					x1={t.at}
					x2={t.at}
					y1="0"
					y2="16"
				/>
			))}
			{p.now != null ? (
				<line class="nowline" x1={p.now} x2={p.now} y1="0" y2={H} />
			) : null}
			{p.preview != null ? (
				<line class="pvline" x1={p.preview} x2={p.preview} y1="0" y2={H} />
			) : null}
		</svg>
	);
}

const HOURS = Array.from({ length: 24 }, (_, h) => String(h).padStart(2, "0"));
export function Axis({ labels }: { labels: "all" | "sparse" }) {
	return (
		<div class={`hours ${labels}`} aria-hidden="true">
			{HOURS.map((h) => (
				<span key={h}>{h}</span>
			))}
		</div>
	);
}

// The Sun row: bar height is elevation above the horizon, fill the curve's
// colour at that hour.
export function sunBars(
	elevation: (m: number) => number,
	kelvin: (m: number) => number | null,
): Bar[] {
	return Array.from({ length: 24 }, (_, h) => {
		const el = elevation(h * 60 + 30);
		return {
			h,
			future: false,
			b: el > 0 ? Math.min(100, (el / 50) * 100) : null,
			k: kelvin(h * 60 + 30),
			tb: null,
			bad: false,
		};
	});
}
