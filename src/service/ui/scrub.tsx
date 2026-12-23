// The house scrubber: drag through the day to preview every light at that
// time, in 5-minute steps. Nothing is sent; values come from the curve
// samples the service sends with the status.
import { signal } from "@preact/signals";
import { hhmm } from "./format";
import { Icon } from "./parts";

export const preview = signal<number | null>(null);
if (typeof document !== "undefined")
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape") preview.value = null;
	});

export function Scrubber(p: {
	minute: number;
	text: (t: number) => string;
	mini?: boolean;
}) {
	const t = preview.value ?? Math.round(p.minute / 5) * 5;
	const pos = (m: number) => `${((m / 1440) * 100).toFixed(2)}%`;
	return (
		<input
			class="hscrub"
			type="range"
			min="0"
			max="1435"
			step="5"
			value={t}
			tabIndex={p.mini ? -1 : undefined}
			aria-hidden={p.mini ? "true" : undefined}
			style={{ "--pos": pos(t), "--now": pos(p.minute) }}
			aria-label="Preview the house at a time"
			aria-valuetext={p.text(t)}
			onInput={(e) => {
				const next = Number(e.currentTarget.value);
				preview.value = Math.abs(next - p.minute) < 3 ? null : next;
			}}
		/>
	);
}

export function PreviewBar() {
	const t = preview.value;
	return (
		<output class="preview-bar" hidden={t === null}>
			<Icon k="preview" />
			<span>
				Previewing <b>{t === null ? "" : hhmm(t)}</b>
				<span class="faint"> · curve values, nothing is sent</span>
			</span>
			<button
				type="button"
				class="btn"
				onClick={() => {
					preview.value = null;
				}}
			>
				Back to now
			</button>
		</output>
	);
}
