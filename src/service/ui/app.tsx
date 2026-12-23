// App shell: header with the live dot and tabs, hash routing, mounting.
import { computed, effect, signal } from "@preact/signals";
import { render } from "preact";
import { type Calibrator, createCalibrator } from "./calibrate";
import { CurvePage } from "./curve";
import { warmth } from "./day";
import { mainProfile } from "./format";
import { applyDisplay, DisplayMenu, isNight } from "./mark";
import { route, routes, sheet } from "./route";
import { preview } from "./scrub";
import { SettingsPage } from "./settings";
import { Sheets } from "./sheet";
import { StatusPage } from "./status";
import { connect, createStore, type Store } from "./store";
import { TimelinePage } from "./timeline";

// On a narrow phone the bar has room for one short word beside the tabs.
const narrowQuery = matchMedia("(max-width: 420px)");
const narrow = signal(narrowQuery.matches);
narrowQuery.addEventListener("change", (e) => {
	narrow.value = e.matches;
});
function Conn({ store }: { store: Store }) {
	const link = store.link.value;
	const broker = store.broker.value;
	const ok = link === "live" && broker.connected && broker.ready;
	const text =
		link === "connecting"
			? "Connecting…"
			: link === "down" || !broker.connected
				? narrow.value
					? "Offline"
					: "Reconnecting…"
				: broker.ready
					? "Live"
					: "Starting…";
	return (
		<span class="conn" aria-live="polite">
			<span class={ok ? "dot" : "dot off"} />
			{text}
		</span>
	);
}
// The mark's shadow follows the real sun, from the service.
function SunMark({ store }: { store: Store }) {
	const solar = store.house.value?.solar ?? { azimuth: 180, elevation: -10 };
	const up = solar.elevation > 0;
	const title = up
		? `Sun at ${Math.round(solar.azimuth)}°, ${Math.round(solar.elevation)}° up`
		: "Sun below the horizon";
	return (
		<DisplayMenu
			{...solar}
			title={title}
			settings={route.value === "settings"}
		/>
	);
}
function App({ store, cal }: { store: Store; cal: Calibrator }) {
	const current = route.value;
	// While a sheet is open, the page behind it is inert.
	const modal = current === "status" && sheet.value !== null;
	return (
		<>
			<header class="bar" inert={modal}>
				<div class="brand">
					<SunMark store={store} />
					<a href="#/status">Gnomon</a>
				</div>
				<Conn store={store} />
				<nav aria-label="Screens">
					{routes.map(([k, title]) => (
						<a
							key={k}
							href={`#/${k}`}
							aria-current={k === current ? "page" : undefined}
						>
							{title}
						</a>
					))}
				</nav>
			</header>
			{current === "status" ? (
				<StatusPage store={store} inert={modal} />
			) : current === "timeline" ? (
				<TimelinePage store={store} />
			) : current === "settings" ? (
				<SettingsPage store={store} />
			) : (
				<CurvePage store={store} />
			)}
			<Sheets store={store} cal={cal} />
		</>
	);
}

const live = createStore();
const unmark = effect(() => {
	document.documentElement.classList.toggle("offline", live.offline.value);
});
const close = connect(live);
// The page warms with the house curve; "Follows sunset" turns dark at
// sunset. Both from the service's clock.
const kelvin = computed(() => {
	const h = live.house.value;
	live.layout.value;
	const rooms = Object.fromEntries(
		[...live.rooms].map(([k, r]) => [k, r.peek()]),
	);
	const id = mainProfile({ rooms, profiles: live.profiles.value });
	const p = id ? live.profiles.value[id] : undefined;
	const point = id ? h?.curves[id]?.point : undefined;
	return p && point ? warmth(point.kelvin, p.kelvin) : 0;
});
const undisplay = applyDisplay(
	() => {
		const h = live.house.value;
		return h ? isNight(h.minute, h.sun) : null;
	},
	() => kelvin.value,
);
// A preview belongs to the Status page.
const unpreview = effect(() => {
	if (route.value !== "status") preview.value = null;
});
render(<App store={live} cal={createCalibrator(live)} />, document.body);
// Under `bun run dev`, swap edited modules in place. The bundle for the
// service drops this block.
if (import.meta.hot) {
	import.meta.hot.dispose(() => {
		close();
		unmark();
		undisplay();
		unpreview();
		render(null, document.body);
	});
	import.meta.hot.accept();
}
