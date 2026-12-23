// The Status page: Now card, room cards with one row per light, Recent.
import { type Signal, signal, useComputed } from "@preact/signals";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Profile, Sun } from "../../curve";
import { target } from "../../curve/solar";
import { setMode } from "./api";
import {
	clockTime,
	dateLabel,
	fmtK,
	type House,
	hasColour,
	hhmm,
	kelvinRGB,
	type Mode,
	mainProfile,
	moments,
	phase,
	recent,
	roomName,
	roomSummary,
	row,
	sleepTarget,
	span,
} from "./format";
import { Banner, Icon, ModeControl, openMenu, St, Swatch } from "./parts";
import { openSheet, sheet } from "./route";
import type { Store } from "./store";

const failure = signal<string | null>(null);

async function pick(store: Store, mode: Mode, room?: string) {
	const r = room ? store.rooms.get(room) : undefined;
	try {
		if (r)
			await store.optimistic(r, { mode }, async () =>
				Object.assign({}, r.peek(), await setMode(mode, room)),
			);
		else if (room === undefined && store.house.peek())
			await store.optimistic(store.house as Signal<House>, { mode }, async () =>
				Object.assign({}, store.house.peek(), await setMode(mode)),
			);
		failure.value = null;
	} catch (e) {
		failure.value = `Couldn’t change ${room ? roomName(room) : "all rooms"} to ${mode}${e instanceof Error ? ` (${e.message.toLowerCase()})` : ""}.`;
	}
}

function DayStrip(p: {
	profile: Profile;
	sun: Sun;
	minute: number;
	at: number[];
}) {
	const ref = useRef<HTMLDivElement>(null);
	const [W, setW] = useState(320);
	const [hover, setHover] = useState<number | null>(null);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const ro = new ResizeObserver(() => setW(el.clientWidth || 320));
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	const pts = useMemo(() => {
		const out: { b: number; k: number }[] = [];
		for (let t = 0; t <= 1440; t += 10) {
			const v = target(p.profile, t, p.sun);
			out.push({ b: v.brightnessPct, k: v.kelvin });
		}
		return out;
	}, [p.profile, p.sun]);
	const H = 64;
	const padL = 40;
	const padR = 8;
	const padT = 8;
	const padB = 20;
	const x = (m: number) => padL + (m / 1440) * (W - padL - padR);
	const y = (v: number) => padT + (1 - v / 100) * (H - padT - padB);
	const d = pts
		.map(
			(v, i) => `${i ? "L" : "M"}${x(i * 10).toFixed(1)},${y(v.b).toFixed(1)}`,
		)
		.join("");
	const step = W < 500 ? 360 : 180;
	const ticks: number[] = [];
	for (let m = 0; m <= 1440; m += step) ticks.push(m);
	const stops = pts
		.filter((_, i) => i % 3 === 0)
		.map((v, i) => `${kelvinRGB(v.k)} ${((i * 30 * 100) / 1440).toFixed(1)}%`);
	const tip = hover == null ? null : pts[Math.round(hover / 10)];
	function move(e: PointerEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const m = ((e.clientX - r.left - padL) / (W - padL - padR)) * 1440;
		setHover(Math.max(0, Math.min(1440, m)));
	}
	return (
		<div class="daystrip">
			<div
				class="chart"
				ref={ref}
				onPointerMove={move}
				onPointerLeave={() => setHover(null)}
			>
				<svg
					viewBox={`0 0 ${W} ${H}`}
					height={H}
					role="img"
					aria-label="Brightness through the day"
				>
					{[0, 100].map((v) => (
						<g key={v}>
							<line
								class={v === 0 ? "base" : "grid"}
								x1={padL}
								x2={W - padR}
								y1={y(v)}
								y2={y(v)}
							/>
							<text x={padL - 6} y={y(v) + 4} text-anchor="end">{`${v}%`}</text>
						</g>
					))}
					{ticks.map((m) => (
						<text key={m} x={x(m)} y={H - 4} text-anchor="middle">
							{hhmm(m).slice(0, 2)}
						</text>
					))}
					{p.at.map((m) => (
						<line
							key={m}
							class="vline"
							x1={x(m)}
							x2={x(m)}
							y1={padT - 2}
							y2={H - padB}
						/>
					))}
					<path class="area" d={`${d}L${x(1440)},${y(0)}L${x(0)},${y(0)}Z`} />
					<path class="s-curve" d={d} vector-effect="non-scaling-stroke" />
					<line
						class="nowline"
						x1={x(p.minute)}
						x2={x(p.minute)}
						y1={padT - 4}
						y2={H - padB}
					/>
					<circle cx={x(p.minute)} cy={padT - 4} r="3" fill="var(--ink)" />
					<line
						class="cursor"
						x1={x(hover ?? 0)}
						x2={x(hover ?? 0)}
						y1={padT}
						y2={H - padB}
						visibility={hover == null ? "hidden" : "visible"}
					/>
				</svg>
				{tip && hover != null ? (
					<div
						class="tip"
						style={{
							left: `${Math.max(70, Math.min(W - 70, x(hover)))}px`,
							top: "8px",
						}}
					>
						<b>{hhmm(hover)}</b> · {Math.round(tip.b)}% · {fmtK(tip.k)} K
					</div>
				) : null}
			</div>
			<div
				class="kstrip"
				style={{
					marginLeft: `${padL}px`,
					marginRight: `${padR}px`,
					background: `linear-gradient(90deg, ${stops.join(",")})`,
				}}
			/>
		</div>
	);
}

function NowCard({ store }: { store: Store }) {
	const house = store.house.value;
	const profiles = store.profiles.value;
	const offset = store.offset.value;
	const disabled = store.offline.value;
	store.layout.value;
	const rooms = Object.fromEntries(
		[...store.rooms].map(([k, r]) => [k, r.peek()]),
	);
	const id = mainProfile({ rooms, profiles });
	const profile = id ? profiles[id] : undefined;
	const curve = id ? house?.curves[id] : undefined;
	if (!house || !profile || !curve) return null;
	const now = house.mode === "sleep" ? profile.sleep : curve.point;
	const minute = house.minute;
	const ms = moments(curve.moments);
	const upcoming = ms.filter((m) => m.at > minute);
	const first = ms[0];
	const rows = upcoming.length
		? upcoming.map((m) => ({ ...m, in: `in ${span(m.at - minute)}` }))
		: first
			? [{ ...first, label: "Sunrise tomorrow", in: "" }]
			: [];
	// The service clock, for the date label.
	const at = store.serviceNow();
	return (
		<section class="card now" aria-labelledby="now-h">
			<h2 id="now-h" class="sr">
				Curve now
			</h2>
			<div class="now-time">
				<span>{dateLabel(at, offset)}</span>
				<time>{hhmm(minute)}</time>
				<span>{phase(curve.moments, minute)}</span>
			</div>
			<div class="now-values">
				<Swatch k={now.kelvin} cls="lg" />
				<span class="big">
					{Math.round(now.brightnessPct)}
					<small>%</small>
				</span>
				<span class="big">
					{fmtK(now.kelvin)}
					<small>K</small>
				</span>
			</div>
			<p class="phase">
				{house.mode === "sleep"
					? "Sleep target for the "
					: "Curve target for the "}
				<b>{id}</b> profile
			</p>
			<DayStrip
				profile={profile}
				sun={
					house.sun.geometry
						? { ...house.sun, geometry: house.sun.geometry }
						: { sunrise: house.sun.sunrise, sunset: house.sun.sunset }
				}
				minute={minute}
				at={ms.map((m) => m.at)}
			/>
			<ul class="moments" aria-label="Coming up">
				{rows.map((m, i) => (
					<li key={m.label} class={i ? undefined : "next"}>
						<span>{m.label}</span>
						<span class="in">{m.in}</span>
						<time>{hhmm(m.at)}</time>
					</li>
				))}
			</ul>
			<div class="global">
				<span>All rooms</span>
				<ModeControl
					scope="all"
					label="All rooms"
					mode={house.mode}
					disabled={disabled}
					items={[
						["following", "Following", "Each room uses its own mode"],
						["sleep", "Sleep everywhere", "Every room uses the sleep target"],
						["paused", "Pause everything", "Gnomon sends nothing"],
					]}
					onPick={(m) => void pick(store, m)}
				/>
			</div>
		</section>
	);
}

function LightRow({ store, id }: { store: Store; id: string }) {
	const light = store.lights.get(id);
	const open = useComputed(() => {
		const s = sheet.value;
		return s?.kind === "light" && s.id === id;
	}).value;
	if (!light) return null;
	const v = row(light.value, store.offset.value);
	return (
		<li>
			<button
				type="button"
				class={`light${v.dim ? " dim" : ""}${open ? " open" : ""}`}
				data-light={id}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => openSheet({ kind: "light", id })}
			>
				<Swatch k={v.swatch} />
				<span class="name">{id}</span>
				<span class="line2">
					<St kind={v.status} word={v.word} more={v.more} />
				</span>
				<span class="v b">{v.heldB ? <em>{v.b}</em> : v.b}</span>
				<span class="v k">{v.heldK ? <em>{v.k}</em> : v.k}</span>
				<span class="cal" title={v.cal || undefined}>
					{v.cal ? <Icon k="cal" label={v.cal} /> : null}
				</span>
			</button>
		</li>
	);
}
function RoomSub({
	store,
	id,
	lights,
}: {
	store: Store;
	id: string;
	lights: string[];
}) {
	const room = store.rooms.get(id)?.value;
	if (!room) return null;
	const ls = lights.flatMap((l) => store.lights.get(l)?.value ?? []);
	return <p class="room-sub">{roomSummary(room, ls, store.offset.value)}</p>;
}
function RoomCard({
	store,
	id,
	lights,
}: {
	store: Store;
	id: string;
	lights: string[];
}) {
	const room = store.rooms.get(id)?.value;
	const disabled = store.offline.value;
	if (!room) return null;
	const name = roomName(id);
	const p = store.profiles.peek()[room.profile];
	const colour = lights.filter((l) => {
		const s = store.lights.get(l)?.peek();
		return s && hasColour(s);
	}).length;
	return (
		<section class="card room" aria-labelledby={`r-${id}`}>
			<div class="room-head">
				<div>
					<h2 id={`r-${id}`}>{name}</h2>
					<RoomSub store={store} id={id} lights={lights} />
				</div>
				<ModeControl
					scope={id}
					label={`${name} mode`}
					mode={room.mode}
					disabled={disabled}
					items={[
						["following", "Following", "Lights follow the curve"],
						["sleep", "Sleep", `Use the sleep target, ${sleepTarget(p)}`],
						["paused", "Paused", "Leave lights as they are"],
					]}
					onPick={(m) => void pick(store, m, id)}
					extra={
						colour >= 2 ? (
							<>
								<hr />
								<button
									type="button"
									role="menuitem"
									onClick={() => {
										openMenu.value = null;
										openSheet({ kind: "match", room: id });
									}}
								>
									<Icon k="tune" />
									<span class="mi">
										<b>Match colours…</b>
										<span>Calibrate these lights side by side</span>
									</span>
								</button>
							</>
						) : null
					}
				/>
			</div>
			<ul class="lights">
				{lights.map((l) => (
					<LightRow key={l} store={store} id={l} />
				))}
			</ul>
		</section>
	);
}

function Recent({ store }: { store: Store }) {
	const offset = store.offset.value;
	const items = recent(
		store.log.value,
		(id) => store.lights.get(id)?.peek().room,
	);
	return (
		<section class="card" aria-labelledby="ev-h">
			<div class="card-head">
				<h2 id="ev-h">Recent</h2>
				<a href="#/timeline">Today’s timeline</a>
			</div>
			{items.length ? (
				<ul class="events">
					{items.map((e) => (
						<li key={e.key}>
							<time>{clockTime(e.at, offset)}</time>
							<Icon k={e.icon} label={e.icon} />
							<span>
								{e.text}
								{e.why ? <small>{e.why}</small> : null}
							</span>
						</li>
					))}
				</ul>
			) : (
				<p class="faint">Nothing yet.</p>
			)}
		</section>
	);
}

function Banners({ store }: { store: Store }) {
	const lost = store.lost.value;
	const offset = store.offset.value;
	const link = store.link.value;
	const broker = store.broker.value;
	const loaded = store.loaded.value;
	const out = [];
	if (loaded && link === "down")
		out.push(
			<Banner key="stream" kind="warn" icon="late">
				<b>
					Lost the connection to Gnomon
					{lost.stream ? ` at ${clockTime(lost.stream, offset)}` : ""}.
				</b>{" "}
				Showing the last state it sent. The page reconnects by itself.
			</Banner>,
		);
	else if (loaded && !broker.connected)
		out.push(
			<Banner key="broker" kind="warn" icon="late">
				<b>
					Lost the MQTT broker
					{lost.broker ? ` at ${clockTime(lost.broker, offset)}` : ""}.
				</b>{" "}
				Showing the last state Gnomon saw. Modes and calibration come back when
				it reconnects; holds are kept.
			</Banner>,
		);
	if (failure.value)
		out.push(
			<Banner key="fail" kind="bad" icon="bad">
				{failure.value}
			</Banner>,
		);
	return (
		<>
			{out}
			<SleepBanners store={store} />
		</>
	);
}

// Sleep is shown once for the house, else once per sleeping room.
function SleepBanners({ store }: { store: Store }) {
	const house = store.house.value;
	const offset = store.offset.value;
	const profiles = store.profiles.value;
	const out = [];
	if (house?.mode === "sleep") {
		const id = Object.keys(profiles)[0];
		out.push(
			<Banner key="sleep" kind="sleep" icon="sleep">
				<b>Sleep everywhere</b>
				{house.since != null ? ` since ${clockTime(house.since, offset)}` : ""}.
				Every room uses the sleep target
				{id ? `, ${sleepTarget(profiles[id])}` : ""}.
			</Banner>,
		);
	} else if (house?.mode !== "paused")
		for (const r of store.layout.value) {
			const room = store.rooms.get(r.id)?.value;
			if (room?.mode === "sleep")
				out.push(
					<Banner key={`sleep-${r.id}`} kind="sleep" icon="sleep">
						<b>{roomName(r.id)} is in sleep mode</b>
						{room.since != null
							? ` since ${clockTime(room.since, offset)}`
							: ""}
						. Its lights use the sleep target,{" "}
						{sleepTarget(profiles[room.profile])}, until sleep is switched off.
					</Banner>,
				);
		}
	return <>{out}</>;
}

function Rooms({ store }: { store: Store }) {
	const layout = store.layout.value;
	if (!store.loaded.value) return null;
	if (!layout.some((r) => r.lights.length))
		return (
			<section class="card empty">
				<h2>No lights yet</h2>
				<p>
					Gnomon is connected but the config has no lights. Add rooms and lights
					to <code>config.json</code> and restart.
				</p>
			</section>
		);
	return (
		<>
			{layout
				.filter((r) => r.lights.length)
				.map((r) => (
					<RoomCard key={r.id} store={store} id={r.id} lights={r.lights} />
				))}
		</>
	);
}

export function StatusPage({ store, inert }: { store: Store; inert: boolean }) {
	return (
		<main class="status" inert={inert}>
			<div class="side-now stack">
				<Banners store={store} />
				<NowCard store={store} />
			</div>
			<div class="rooms stack">
				<Rooms store={store} />
			</div>
			<div class="side-events">
				<Recent store={store} />
			</div>
		</main>
	);
}
