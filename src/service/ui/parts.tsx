// Small shared pieces: icons, the status component, swatches, mode menus.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { kelvinGlow } from "./day";
import { kelvinRGB, type Mode } from "./format";
import { glyphs } from "./glyphs";

export function Icon({ k, label }: { k: string; label?: string }) {
	return (
		<svg
			class="ico"
			data-k={k}
			viewBox="0 0 16 16"
			role={label ? "img" : undefined}
			aria-label={label}
			aria-hidden={label ? undefined : "true"}
			dangerouslySetInnerHTML={{ __html: glyphs[k] ?? "" }}
		/>
	);
}
// The one status component: icon and word, then optional detail.
export function St(p: { kind: string; word: string; more?: string }) {
	return (
		<>
			<span class="st" data-s={p.kind}>
				<Icon k={p.kind} />
				<span class="st-w">{p.word}</span>
			</span>
			{p.more ? <span class="st-more">{p.more}</span> : null}
		</>
	);
}
// Swatches glow in the light's actual colour, stronger when brighter.
export function Swatch({
	k,
	b = 60,
	cls = "",
}: {
	k: number | null;
	b?: number | null;
	cls?: string;
}) {
	return k == null ? (
		<span class={`swatch none ${cls}`} />
	) : (
		<span
			class={`swatch glow ${cls}`}
			style={{
				background: kelvinRGB(k),
				"--glow": kelvinGlow(k),
				"--gb": (Math.max(0, Math.min(100, b ?? 0)) / 100).toFixed(2),
			}}
		/>
	);
}
export function Banner(p: {
	kind: string;
	icon: string;
	children: ComponentChildren;
}) {
	return (
		<div
			class={`banner ${p.kind}`}
			role={p.kind === "sleep" ? undefined : "status"}
		>
			<Icon k={p.icon} />
			<div>{p.children}</div>
		</div>
	);
}

const MODES: Record<Mode, { icon: string; word: string }> = {
	following: { icon: "following", word: "Following" },
	sleep: { icon: "sleep", word: "Sleep" },
	paused: { icon: "paused", word: "Paused" },
};
// Only one menu is open at a time; a click elsewhere or Escape closes it.
export const openMenu = signal<string | null>(null);
if (typeof document !== "undefined") {
	document.addEventListener("click", (e) => {
		if (!(e.target as Element).closest?.(".menu-wrap")) openMenu.value = null;
	});
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape") openMenu.value = null;
	});
}
export function ModeControl(p: {
	waking?: boolean;
	scope: string;
	label: string;
	mode: Mode;
	disabled: boolean;
	items: [Mode, string, string][];
	onPick: (mode: Mode) => void;
	extra?: ComponentChildren;
}) {
	const open = openMenu.value === p.scope && !p.disabled;
	const m = p.waking ? { word: "Waking", icon: "sun" as const } : MODES[p.mode];
	return (
		<div class="menu-wrap">
			<button
				type="button"
				class="mode"
				data-s={p.waking ? "waking" : p.mode}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls={`menu-${p.scope}`}
				aria-label={`${p.label}: ${m.word}`}
				disabled={p.disabled}
				onClick={() => {
					openMenu.value = open ? null : p.scope;
				}}
			>
				<Icon k={m.icon} />
				<span>{m.word}</span>
				<Icon k="chev" />
			</button>
			<div class="menu" role="menu" id={`menu-${p.scope}`} hidden={!open}>
				{p.items.map(([k, title, desc]) => (
					<button
						type="button"
						key={k}
						role="menuitemradio"
						aria-checked={k === p.mode}
						data-s={k}
						onClick={() => {
							openMenu.value = null;
							if (k !== p.mode) p.onPick(k);
						}}
					>
						<Icon k={MODES[k].icon} />
						<span class="mi">
							<b>{title}</b>
							<span>{desc}</span>
						</span>
						{k === p.mode ? <Icon k="check" /> : null}
					</button>
				))}
				{p.extra}
			</div>
		</div>
	);
}
