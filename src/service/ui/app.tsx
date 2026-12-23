// App shell: header with the live dot and tabs, hash routing, mounting.
import { effect, signal } from "@preact/signals";
import { render } from "preact";
import { type Calibrator, createCalibrator } from "./calibrate";
import { route, routes, sheet } from "./route";
import { Sheets } from "./sheet";
import { StatusPage } from "./status";
import { connect, createStore, type Store } from "./store";

function Mark() {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true">
			<circle
				cx="12"
				cy="12"
				r="10"
				fill="none"
				stroke="currentColor"
				stroke-width="1.6"
			/>
			<path
				d="M12 12L5 16"
				stroke="currentColor"
				stroke-width="1.6"
				stroke-linecap="round"
			/>
			<path
				d="M12 2v10"
				stroke="var(--warn)"
				stroke-width="2.2"
				stroke-linecap="round"
			/>
		</svg>
	);
}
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
function Placeholder({ title }: { title: string }) {
	return (
		<main>
			<section class="card empty">
				<h2>{title}</h2>
				<p>This screen isn’t built yet.</p>
			</section>
		</main>
	);
}
function App({ store, cal }: { store: Store; cal: Calibrator }) {
	const current = route.value;
	// While a sheet is open, the page behind it is inert.
	const modal = current === "status" && sheet.value !== null;
	return (
		<>
			<header class="bar" inert={modal}>
				<a class="brand" href="#/status">
					<Mark />
					Gnomon
				</a>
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
			) : (
				<Placeholder title={current === "timeline" ? "Timeline" : "Curve"} />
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
render(<App store={live} cal={createCalibrator(live)} />, document.body);
// Under `bun run dev`, swap edited modules in place. The bundle for the
// service drops this block.
if (import.meta.hot) {
	import.meta.hot.dispose(() => {
		close();
		unmark();
		render(null, document.body);
	});
	import.meta.hot.accept();
}
