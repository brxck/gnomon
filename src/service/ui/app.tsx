// App shell: header with the live dot and tabs, hash routing, mounting.
import { effect, signal } from "@preact/signals";
import { render } from "preact";
import { StatusPage } from "./status";
import { connect, createStore, type Store } from "./store";

const routes = [
	["status", "Status"],
	["timeline", "Timeline"],
	["curve", "Curve"],
] as const;
type Route = (typeof routes)[number][0];
const read = (): Route => {
	const r = location.hash.replace(/^#\/?/, "");
	return routes.some(([k]) => k === r) ? (r as Route) : "status";
};
const route = signal<Route>(read());
addEventListener("hashchange", () => {
	route.value = read();
});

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
function Conn({ store }: { store: Store }) {
	const link = store.link.value;
	const broker = store.broker.value;
	const ok = link === "live" && broker.connected && broker.ready;
	const text =
		link === "connecting"
			? "Connecting…"
			: link === "down" || !broker.connected
				? "Reconnecting…"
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
function App({ store }: { store: Store }) {
	const current = route.value;
	return (
		<>
			<header class="bar">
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
				<StatusPage store={store} />
			) : (
				<Placeholder title={current === "timeline" ? "Timeline" : "Curve"} />
			)}
		</>
	);
}

const live = createStore();
const unmark = effect(() => {
	document.documentElement.classList.toggle("offline", live.offline.value);
});
const close = connect(live);
render(<App store={live} />, document.body);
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
