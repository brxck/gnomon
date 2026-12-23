// The header mark: a square sundial seen at an angle, with a triangular
// gnomon blade. Its shadow falls away from the real sun: long and thin near
// sunrise and sunset, short at noon, gone at night when the dial dims.
// Behind it sits the Display menu: theme and page warmth, per browser.
import { computed, effect, signal } from "@preact/signals";
import { Icon } from "./parts";

const rad = Math.PI / 180;
const PHI = 45 * rad;
const SQUASH = 0.58;
const R = 11;
const CY = 14.8;
const BLADE = 7.5;
// Dial coordinates, east and north in plate radii, to the 24 px box.
function at(e: number, n: number): [number, number] {
	const x = e * Math.cos(PHI) + n * Math.sin(PHI);
	const y = -e * Math.sin(PHI) + n * Math.cos(PHI);
	return [12 + x * R, CY - y * R * SQUASH];
}
const pt = ([x, y]: [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`;
const path = (ps: [number, number][]) => `M${ps.map(pt).join("L")}Z`;
const C = at(0, -0.42);
const N = at(0, 0.42);
export const PLATE = path([
	at(-0.66, -0.66),
	at(0.66, -0.66),
	at(0.66, 0.66),
	at(-0.66, 0.66),
]);
export const TICKS = [-90, -45, 0, 45, 90]
	.map((a) => {
		const e = Math.sin(a * rad),
			n = Math.cos(a * rad);
		return `M${pt(at(e * 0.62, n * 0.62))}L${pt(at(e * 0.8, n * 0.8))}`;
	})
	.join("");
export const BLADE_PATH = path([C, N, [N[0], N[1] - BLADE]]);

// The shadow of the blade on the dial, or null with the sun down. Its tip
// is the blade's top cast away from the sun, 0.36 / tan(elevation) long,
// kept on the plate.
export function shadow(azimuth: number, elevation: number) {
	if (elevation <= 0) return null;
	const d = (azimuth + 180) * rad;
	const e = Math.sin(d),
		n = Math.cos(d);
	let room = 0;
	for (let t = 0; t < 2; t += 0.02) {
		if (Math.max(Math.abs(t * e), Math.abs(0.42 + t * n)) > 0.62) break;
		room = t;
	}
	const length = Math.max(
		0.16,
		Math.min(0.36 / Math.tan(Math.max(elevation, 1) * rad), room),
	);
	return { length, d: path([C, N, at(length * e, 0.42 + length * n)]) };
}

export function Mark(p: { azimuth: number; elevation: number }) {
	const s = shadow(p.azimuth, p.elevation);
	return (
		<svg
			class={`mark${s ? "" : " night"}`}
			viewBox="0 0 24 24"
			aria-hidden="true"
		>
			<path class="m-plate" d={PLATE} />
			<path class="m-ticks" d={TICKS} />
			{s ? <path class="m-shadow" d={s.d} /> : null}
			<path class="m-blade" d={BLADE_PATH} />
		</svg>
	);
}

// ---------- Display preferences ----------
export type Theme = "system" | "light" | "dark" | "sunset";
type Prefs = { theme: Theme; warm: boolean };
const KEY = "gnomon-display";
function load(): Prefs {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
		if (v && typeof v === "object") {
			const theme = "theme" in v ? v.theme : "system";
			const warm = "warm" in v ? v.warm : true;
			return {
				theme:
					theme === "light" || theme === "dark" || theme === "sunset"
						? theme
						: "system",
				warm: warm !== false,
			};
		}
	} catch {
		// Private mode or a bad value: use the defaults.
	}
	return { theme: "system", warm: true };
}
export const prefs = signal<Prefs>(
	typeof localStorage === "undefined"
		? { theme: "system", warm: true }
		: load(),
);
function save(next: Prefs) {
	prefs.value = next;
	try {
		localStorage.setItem(KEY, JSON.stringify(next));
	} catch {
		// Not stored; it still applies until the page reloads.
	}
}
// Is it night at a local minute, for "Follows sunset".
export const isNight = (
	minute: number,
	sun: { sunrise: number; sunset: number },
) => minute < sun.sunrise || minute >= sun.sunset;

// Apply the theme and warmth to <html>. Returns the effect's disposer.
export function applyDisplay(
	night: () => boolean | null,
	warmth: () => number,
) {
	return effect(() => {
		const { theme, warm } = prefs.value;
		const root = document.documentElement;
		const n = night();
		const t =
			theme === "sunset" ? (n === null ? null : n ? "dark" : "light") : theme;
		if (t === "light" || t === "dark") root.dataset["theme"] = t;
		else delete root.dataset["theme"];
		root.style.setProperty("--warmth", (warm ? warmth() : 0).toFixed(2));
	});
}

export const displayOpen = signal(false);
if (typeof document !== "undefined") {
	document.addEventListener("click", (e) => {
		if (!(e.target instanceof Element && e.target.closest(".display-wrap")))
			displayOpen.value = false;
	});
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape") displayOpen.value = false;
	});
	// Settings is a link in the menu.
	window.addEventListener("hashchange", () => {
		displayOpen.value = false;
	});
}
const THEMES: [Theme, string, string, string][] = [
	["system", "System", "Follows this device", "cal"],
	["light", "Light", "Always light", "sun"],
	["dark", "Dark", "Always dark", "sleep"],
	["sunset", "Follows sunset", "Dark from sunset until sunrise", "sunset"],
];
const label = computed(
	() => THEMES.find(([k]) => k === prefs.value.theme)?.[1] ?? "System",
);
export function DisplayMenu(p: {
	azimuth: number;
	elevation: number;
	title: string;
	// On the Settings page.
	settings: boolean;
}) {
	const open = displayOpen.value;
	const { theme, warm } = prefs.value;
	return (
		<div class="display-wrap menu-wrap">
			<button
				type="button"
				class="mark-btn"
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls="menu-display"
				aria-label={`Display settings. ${p.title}. Theme: ${label.value}`}
				title={p.title}
				onClick={() => {
					displayOpen.value = !open;
				}}
			>
				<Mark azimuth={p.azimuth} elevation={p.elevation} />
			</button>
			<div class="menu display" role="menu" id="menu-display" hidden={!open}>
				<p class="menu-h">Display · this browser</p>
				{THEMES.map(([k, title, desc, icon]) => (
					<button
						type="button"
						key={k}
						role="menuitemradio"
						aria-checked={k === theme}
						onClick={() => save({ ...prefs.peek(), theme: k })}
					>
						<Icon k={icon} />
						<span class="mi">
							<b>{title}</b>
							<span>{desc}</span>
						</span>
						{k === theme ? <Icon k="check" /> : null}
					</button>
				))}
				<hr />
				<button
					type="button"
					role="menuitemcheckbox"
					aria-checked={warm}
					onClick={() => save({ ...prefs.peek(), warm: !warm })}
				>
					<span class={`box${warm ? " on" : ""}`} aria-hidden="true">
						{warm ? <Icon k="check" /> : null}
					</span>
					<span class="mi">
						<b>Warm the page</b>
						<span>Tint the background as the curve warms</span>
					</span>
				</button>
				<hr />
				<p class="menu-h">House</p>
				<a
					role="menuitem"
					href="#/settings"
					aria-current={p.settings ? "page" : undefined}
				>
					<Icon k="gear" />
					<span class="mi">
						<b>Settings</b>
						<span>Manual changes, remotes, export</span>
					</span>
					<span />
				</a>
			</div>
		</div>
	);
}
