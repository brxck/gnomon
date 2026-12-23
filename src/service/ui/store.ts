// Client state: one signal per light, room and the house, plus the log.
// The stream's first event is a snapshot; later events replace one record.
import { batch, computed, type Signal, signal } from "@preact/signals";
import type { Events, Status } from "../status";
import { type Log, offsetMinutes } from "./format";

export type Layout = { id: string; lights: string[] }[];
export type Link = "connecting" | "live" | "down";
const LOG = 50;

export function createStore() {
	const lights = new Map<string, Signal<Events["light"]>>();
	const rooms = new Map<string, Signal<Events["room"]>>();
	const layout = signal<Layout>([]);
	const house = signal<Events["house"] | null>(null);
	const profiles = signal<Status["profiles"]>({});
	const settings = signal<Status["settings"]>({
		fallback: null,
		changes: 0,
		rooms: {},
	});
	// The last button pressed on any remote, for pairing.
	const action = signal<Events["action"] | null>(null);
	const broker = signal<Events["broker"]>({ connected: false, ready: false });
	const log = signal<Log[]>([]);
	const day = signal<Status["day"] | null>(null);
	const history = new Map<string, Signal<Status["history"][string]>>();
	// Bumped when a light's history is added or removed.
	const histories = signal(0);
	const offset = signal(0);
	// Service clock minus browser clock, so local events use service time.
	let skew = 0;
	const serviceNow = () => Date.now() + skew;
	const link = signal<Link>("connecting");
	// When the stream or the broker went down, in epoch ms.
	const lost = signal<{
		stream?: number | undefined;
		broker?: number | undefined;
	}>({});
	const loaded = signal(false);

	function relayout() {
		const next: Layout = [...rooms.keys()].map((id) => ({
			id,
			lights: [...lights]
				.filter(([, l]) => l.peek().room === id)
				.map(([lid]) => lid),
		}));
		if (JSON.stringify(next) !== JSON.stringify(layout.peek()))
			layout.value = next;
	}
	function put<T>(map: Map<string, Signal<T>>, id: string, value: T) {
		const s = map.get(id);
		if (s) s.value = value;
		else map.set(id, signal(value));
		return !s;
	}
	// Replace a map's records with the snapshot's, dropping ones that went.
	function replace<T extends { id: string }>(
		map: Map<string, Signal<T>>,
		next: Record<string, T>,
	) {
		for (const id of [...map.keys()])
			if (!Object.hasOwn(next, id)) map.delete(id);
		for (const record of Object.values(next)) put(map, record.id, record);
	}
	function snapshot(s: Status) {
		batch(() => {
			replace(rooms, s.rooms);
			replace(lights, s.lights);
			relayout();
			house.value = s.house;
			profiles.value = s.profiles;
			settings.value = s.settings;
			broker.value = s.broker;
			log.value = s.log.slice(-LOG);
			day.value = s.day;
			const before = history.size;
			for (const id of [...history.keys()])
				if (!Object.hasOwn(s.history, id)) history.delete(id);
			for (const [id, h] of Object.entries(s.history)) put(history, id, h);
			if (history.size !== before) histories.value++;
			offset.value = offsetMinutes(s.now, s.house.minute);
			skew = s.now - Date.now();
			if (s.broker.connected)
				lost.value = { ...lost.peek(), broker: undefined };
			loaded.value = true;
		});
	}
	function apply<K extends keyof Events>(
		name: K,
		data: Events[K],
		at = serviceNow(),
	) {
		switch (name) {
			case "snapshot":
				return snapshot(data as Status);
			case "light": {
				const l = data as Events["light"];
				const room = lights.get(l.id)?.peek().room;
				if (put(lights, l.id, l) || room !== l.room) relayout();
				return;
			}
			case "room": {
				const r = data as Events["room"];
				if (put(rooms, r.id, r)) relayout();
				return;
			}
			case "house":
				house.value = data as Events["house"];
				return;
			case "broker": {
				const b = data as Events["broker"];
				const was = broker.peek().connected;
				batch(() => {
					broker.value = b;
					if (was && !b.connected) lost.value = { ...lost.peek(), broker: at };
					if (b.connected) lost.value = { ...lost.peek(), broker: undefined };
				});
				return;
			}
			case "log":
				log.value = [...log.peek(), data as Log].slice(-LOG);
				return;
			case "day":
				day.value = data as Events["day"];
				return;
			case "history": {
				const { id, ...h } = data as Events["history"];
				if (put(history, id, h)) histories.value++;
				return;
			}
			case "profiles":
				profiles.value = data as Events["profiles"];
				return;
			case "settings":
				settings.value = data as Events["settings"];
				return;
			case "action":
				action.value = data as Events["action"];
				return;
		}
	}
	function streamState(state: Link, at = serviceNow()) {
		batch(() => {
			if (state === "down" && link.peek() !== "down")
				lost.value = { ...lost.peek(), stream: at };
			if (state === "live") lost.value = { ...lost.peek(), stream: undefined };
			link.value = state;
		});
	}
	const offline = computed(
		() => loaded.value && (link.value === "down" || !broker.value.connected),
	);
	// Optimistic write: show the value now, restore it if the write fails and
	// nothing newer has arrived in the meantime.
	async function optimistic<T extends object>(
		s: Signal<T>,
		patch: Partial<T>,
		write: () => Promise<T | undefined>,
	) {
		const before = s.peek();
		const guess = { ...before, ...patch };
		s.value = guess;
		try {
			const result = await write();
			if (result && s.peek() === guess) s.value = result;
		} catch (e) {
			if (s.peek() === guess) s.value = before;
			throw e;
		}
	}
	return {
		lights,
		rooms,
		layout,
		house,
		profiles,
		settings,
		action,
		broker,
		log,
		day,
		history,
		histories,
		offset,
		link,
		lost,
		loaded,
		offline,
		apply,
		snapshot,
		streamState,
		optimistic,
		serviceNow,
	};
}
export type Store = ReturnType<typeof createStore>;

// Connect to the event stream. EventSource retries on its own; every
// reconnect starts with a fresh snapshot, which replaces the state.
// If the browser gives up (a non-stream response), open a new one later.
export function connect(store: Store, url = "/api/events") {
	const names = [
		"snapshot",
		"light",
		"room",
		"house",
		"broker",
		"log",
		"day",
		"history",
		"profiles",
		"settings",
		"action",
	] as const;
	let source: EventSource;
	let timer: ReturnType<typeof setTimeout> | undefined;
	function open() {
		source = new EventSource(url);
		for (const name of names)
			source.addEventListener(name, (e) => {
				if (name === "snapshot") store.streamState("live");
				store.apply(name, JSON.parse((e as MessageEvent<string>).data));
			});
		source.onerror = () => {
			store.streamState("down");
			if (source.readyState === EventSource.CLOSED)
				timer = setTimeout(open, 5000);
		};
	}
	open();
	return () => {
		clearTimeout(timer);
		source.close();
	};
}
