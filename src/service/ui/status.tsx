// The Status page: Now card with the house scrubber and the horizon band,
// room cards with one row per light and its day strip, and Recent.
import { type Signal, signal, useComputed } from "@preact/signals";
import { setMode } from "./api";
import { setRoomProfile } from "./config";
import { bars, curveAt, marks, previewOf, sunAt, sunDay } from "./day";
import {
	clockTime,
	dateLabel,
	fmtK,
	type House,
	hasColour,
	hhmm,
	type Light,
	type Mode,
	mainProfile,
	moments,
	phase,
	type Row,
	recent,
	roomName,
	roomSummary,
	row,
	sleepTarget,
	span,
} from "./format";
import { Horizon } from "./horizon";
import { Banner, Icon, ModeControl, openMenu, St, Swatch } from "./parts";
import { picked } from "./profile";
import { openSheet, sheet } from "./route";
import { PreviewBar, preview, Scrubber } from "./scrub";
import type { Store } from "./store";
import { Axis, DayStrip, sunBars } from "./strip";
import { Ticking } from "./tick";
import { nextWake, WakeLine } from "./wake";

const failure = signal<string | null>(null);

// config.json's profile for a room: the one saved with a change from the
// page, or else the one it has now.
function configuredProfile(store: Store, room: string, now: string) {
	const rooms = store.settings.value.rooms;
	return Object.hasOwn(rooms, room) ? rooms[room] : now;
}
async function pickProfile(store: Store, room: string, name: string) {
	const r = store.rooms.get(room);
	if (!r) return;
	try {
		await store.optimistic(r, { profile: name }, async () => {
			await setRoomProfile(room, name);
			return undefined;
		});
		failure.value = null;
	} catch (e) {
		failure.value = `Couldn’t give ${roomName(room)} the ${name} profile${e instanceof Error ? ` (${e.message.toLowerCase()})` : ""}.`;
	}
}
// The room menu's Profile section: each profile as a radio item with its
// colour range and bedtime, then a way to the Curve page.
function ProfileItems(p: { store: Store; room: string; current: string }) {
	const { store, room, current } = p;
	const configured = configuredProfile(store, room, current);
	return (
		<>
			<hr />
			<p class="menu-h">Profile</p>
			{Object.entries(store.profiles.value).map(([name, v]) => (
				<button
					type="button"
					key={name}
					role="menuitemradio"
					class="prof-item"
					aria-checked={name === current}
					onClick={() => {
						openMenu.value = null;
						if (name !== current) void pickProfile(store, room, name);
					}}
				>
					<span />
					<span class="mi">
						<b>
							{name}
							{name === configured ? <span> · config.json</span> : null}
						</b>
						<span>
							{fmtK(v.kelvin[0])}–{fmtK(v.kelvin[1])} K · bed{" "}
							{v.bedtime === 1440 ? "24:00" : hhmm(v.bedtime)}
						</span>
					</span>
					{name === current ? <Icon k="check" /> : <span />}
				</button>
			))}
			<button
				type="button"
				role="menuitem"
				onClick={() => {
					openMenu.value = null;
					picked.value = current;
					location.hash = "#/curve";
				}}
			>
				<Icon k="edit" />
				<span class="mi">
					<b>Edit profiles…</b>
					<span>On the Curve page</span>
				</span>
				<span />
			</button>
		</>
	);
}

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

const int = (n: number) => String(Math.round(n));
const values = (b: number, k: number) =>
	`${Math.round(b)} percent, ${Math.round(k)} kelvin`;

// The mode a room's lights are in once the house mode is applied.
export function effectiveMode(store: Store, room: string): Mode {
	const house = store.house.value?.mode;
	if (house === "paused" || house === "sleep") return house;
	return store.rooms.get(room)?.value.mode ?? "following";
}
// The curve a room's lights get at a minute: its profile, or sleep.
function roomCurve(store: Store, room: string, minute: number) {
	const r = store.rooms.get(room)?.value;
	const p = r ? store.profiles.value[r.profile] : undefined;
	const c = r ? store.day.value?.curves[r.profile] : undefined;
	if (!p || !c) return null;
	return effectiveMode(store, room) === "sleep" ? p.sleep : curveAt(c, minute);
}
// The house's main profile and its curve samples, for the Now card.
function houseProfile(store: Store) {
	store.layout.value;
	const profiles = store.profiles.value;
	const rooms = Object.fromEntries(
		[...store.rooms].map(([k, r]) => [k, r.peek()]),
	);
	const id = mainProfile({ rooms, profiles });
	return {
		id,
		profile: id ? profiles[id] : undefined,
		samples: id ? store.day.value?.curves[id] : undefined,
	};
}

function NowCard({ store }: { store: Store }) {
	const house = store.house.value;
	const day = store.day.value;
	const offset = store.offset.value;
	const disabled = store.offline.value;
	const { id, profile, samples } = houseProfile(store);
	const curve = id ? house?.curves[id] : undefined;
	if (!house || !profile || !curve) return null;
	const minute = house.minute;
	const t = preview.value;
	const sleeping = house.mode === "sleep";
	const valueAt = (m: number) =>
		sleeping ? profile.sleep : samples ? curveAt(samples, m) : curve.point;
	const shown =
		t === null ? (sleeping ? profile.sleep : curve.point) : valueAt(t);
	const ms = moments(curve.moments);
	const upcoming = ms.filter((m) => m.at > minute);
	const first = ms[0];
	const rows = upcoming.length
		? upcoming.map((m) => ({ ...m, in: `in ${span(m.at - minute)}` }))
		: first
			? [{ ...first, label: "Sunrise tomorrow", in: "" }]
			: [];
	const wake = nextWake(store);
	if (wake) {
		const i = rows.findIndex(
			(r) => r.at + (upcoming.length ? 0 : 1440) > wake.order,
		);
		rows.splice(i < 0 ? rows.length : i, 0, wake);
	}
	const at = store.serviceNow();
	const curveBars = samples
		? bars(undefined, 0, { curve: samples, colour: true }).map((b) => ({
				...b,
				future: false,
			}))
		: [];
	return (
		<>
			<section
				class={`card now${t === null ? "" : " previewing"}`}
				aria-labelledby="now-h"
			>
				<h2 id="now-h" class="sr">
					Curve now
				</h2>
				<div class="now-time">
					<span>{dateLabel(at, offset)}</span>
					<time>{hhmm(t ?? minute)}</time>
					<span>{t === null ? phase(curve.moments, minute) : "Preview"}</span>
				</div>
				<div class="now-values">
					<Swatch k={shown.kelvin} b={shown.brightnessPct} cls="lg" />
					<span class="big">
						<Ticking v={Math.round(shown.brightnessPct)} fmt={int} />
						<small>%</small>
					</span>
					<span class="big">
						<Ticking v={Math.round(shown.kelvin / 10) * 10} fmt={fmtK} />
						<small>K</small>
					</span>
				</div>
				<p class="phase">
					{sleeping ? "Sleep target for the " : "Curve target for the "}
					<b>{id}</b> profile
				</p>
				{samples ? (
					<div class="scrubber">
						<Scrubber
							minute={minute}
							text={(m) => {
								const v = valueAt(m);
								return `${hhmm(m)}, ${values(v.brightnessPct, v.kelvin)}`;
							}}
						/>
						<Axis labels="sparse" />
						<div class="strip-row">
							<DayStrip
								bars={curveBars}
								target={false}
								now={minute}
								preview={t}
								cls="curve"
								label="House curve today"
							/>
						</div>
					</div>
				) : null}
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
			{day ? (
				<Horizon
					day={sunDay(day, profile)}
					minute={minute}
					preview={t}
					fixed={profile.day.mode === "fixed"}
				/>
			) : null}
		</>
	);
}

// One light's strip: past hours as reported, future hours as the curve.
export function LightStrip(p: { store: Store; id: string; cls?: string }) {
	const light = p.store.lights.get(p.id)?.value;
	const history = p.store.history.get(p.id)?.value;
	const house = p.store.house.value;
	const day = p.store.day.value;
	if (!light || !house || !day) return null;
	const room = p.store.rooms.get(light.room)?.value;
	const profile = room ? p.store.profiles.value[room.profile] : undefined;
	const minute = house.minute;
	const mode = effectiveMode(p.store, light.room);
	const { bands, ticks } = marks(history, minute);
	return (
		<DayStrip
			bars={bars(history, minute, {
				curve: room ? day.curves[room.profile] : undefined,
				sleep: mode === "sleep" ? profile?.sleep : undefined,
				colour: hasColour(light),
			})}
			bands={bands}
			ticks={ticks}
			now={minute}
			preview={preview.value}
			label={`${p.id} today: reported until ${hhmm(minute)}, then the curve`}
			{...(p.cls ? { cls: p.cls } : {})}
		/>
	);
}

// A row's numbers, live or at the previewed time, and what changed.
function rowValues(store: Store, l: Light, v: Row) {
	const hb = l.holds.find((h) => h.axis === "brightnessPct")?.value;
	const hk = l.holds.find((h) => h.axis === "kelvin")?.value;
	const out = {
		nb: v.b.endsWith("%") ? (hb ?? l.target.brightnessPct) : null,
		nk: v.k.endsWith("K") ? (hk ?? l.target.kelvin) : null,
		swatch: v.swatch,
		glow:
			l.status === "staged"
				? 0
				: v.b.endsWith("%")
					? (hb ?? l.target.brightnessPct)
					: 0,
		pv: false,
		chgB: false,
		chgK: false,
	};
	const t = preview.value;
	const at = t === null ? null : roomCurve(store, l.room, t);
	const x = at ? previewOf(l, effectiveMode(store, l.room), at) : null;
	if (!x || x.same) return out;
	out.pv = true;
	out.glow = x.b ?? 0;
	if (x.b !== null && out.nb !== null) {
		out.chgB = Math.round(x.b) !== Math.round(out.nb);
		out.nb = x.b;
	}
	if (x.k !== null && out.nk !== null) {
		out.chgK = Math.round(x.k / 10) !== Math.round(out.nk / 10);
		out.nk = x.k;
		out.swatch = x.k;
	}
	return out;
}

function LightRow({ store, id }: { store: Store; id: string }) {
	const light = store.lights.get(id);
	const open = useComputed(() => {
		const s = sheet.value;
		return s?.kind === "light" && s.id === id;
	}).value;
	if (!light) return null;
	const raw = light.value;
	const w = store.rooms.get(raw.room)?.value.wake;
	const l =
		w?.run?.status === "waking" && w.selected.includes(id)
			? { ...raw, target: raw.desired }
			: raw;
	const v = row(l, store.offset.value);
	const { nb, nk, swatch, glow, pv, chgB, chgK } = rowValues(store, l, v);
	const num = (
		n: number | null,
		text: string,
		held: boolean,
		unit: "%" | "K",
		chg: boolean,
	) => {
		if (n === null) return text;
		const tk = (
			<Ticking
				v={unit === "%" ? Math.round(n) : Math.round(n / 10) * 10}
				fmt={unit === "%" ? int : fmtK}
				cls={chg ? "chg" : ""}
			/>
		);
		const out = (
			<>
				{tk}
				{unit === "%" ? "%" : " K"}
			</>
		);
		return held ? <em>{out}</em> : out;
	};
	return (
		<li>
			<button
				type="button"
				class={`light${v.dim ? " dim" : ""}${open ? " open" : ""}${pv ? " pv" : ""}`}
				data-light={id}
				aria-haspopup="dialog"
				aria-expanded={open}
				onClick={() => openSheet({ kind: "light", id })}
			>
				<Swatch k={swatch} b={glow} />
				<span class="name">{id}</span>
				<span class="line2">
					{w?.run?.status === "waking" &&
					w.selected.includes(id) &&
					l.reported?.on &&
					!l.holds.length ? (
						<span class="wake-note">
							Waking ·{" "}
							{store.serviceNow() < w.run.at
								? `to ${w.lights[id]?.brightnessPct ?? 100}% by ${w.at}`
								: "into the curve"}
						</span>
					) : (
						<St kind={v.status} word={v.word} more={v.more} />
					)}
				</span>
				<span class="strip">
					<LightStrip store={store} id={id} />
				</span>
				<span class="v b">{num(nb, v.b, v.heldB, "%", chgB)}</span>
				<span class="v k">{num(nk, v.k, v.heldK, "K", chgK)}</span>
				<span class="cal" title={v.cal || undefined}>
					{v.cal ? <Icon k="cal" label={v.cal} /> : null}
				</span>
			</button>
		</li>
	);
}

// Desktop: the hour axis, a Sun row and a second scrubber handle, lined up
// with every light's strip.
function AxisCard({ store }: { store: Store }) {
	const house = store.house.value;
	const today = store.day.value;
	const { profile, samples } = houseProfile(store);
	if (!house || !today) return null;
	const day = sunDay(today, profile);
	return (
		<div class="card axis-card" aria-hidden="true">
			<div class="light axisrow">
				<span />
				<span class="name">
					<Icon k="sun" />
					<span>Sun</span>
				</span>
				<span class="line2" />
				<span class="strip">
					<span class="scrub-mini">
						<Scrubber minute={house.minute} mini text={hhmm} />
					</span>
					<Axis labels="all" />
					<DayStrip
						bars={sunBars(
							(m) => sunAt(day, m).elevation,
							(m) => (samples ? curveAt(samples, m).kelvin : null),
						)}
						target={false}
						now={house.minute}
						preview={preview.value}
						label="Sun elevation"
					/>
				</span>
				<span class="v b">Bright</span>
				<span class="v k">Colour</span>
				<span class="cal" />
			</div>
		</div>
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
	const over = configuredProfile(store, id, room.profile) !== room.profile;
	return (
		<p class="room-sub">
			{roomSummary(room, ls, store.offset.value)} ·{" "}
			<span title="Profile">{room.profile}</span>
			{over ? (
				<>
					{" "}
					<span class="odot" title="Differs from config.json" />
				</>
			) : null}
		</p>
	);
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
					waking={room.wake?.run?.status === "waking"}
					disabled={disabled}
					items={[
						["following", "Following", "Lights follow the curve"],
						["sleep", "Sleep", `Use the sleep target, ${sleepTarget(p)}`],
						["paused", "Paused", "Leave lights as they are"],
					]}
					onPick={(m) => void pick(store, m, id)}
					extra={
						<>
							<ProfileItems store={store} room={id} current={room.profile} />
							{colour >= 2 ? (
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
							) : null}
						</>
					}
				/>
			</div>
			{room.wake && (
				<WakeLine store={store} id={id} lights={lights} w={room.wake} />
			)}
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
			<AxisCard store={store} />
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
			<PreviewBar />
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
