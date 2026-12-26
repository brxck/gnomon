// The Timeline: today per light from the service's history, as day strips
// under a sticky hour axis and Sun row. Holds are shaded, sleep washed,
// problems outlined and events ticked, with facts and a folded event log.
import { signal } from "@preact/signals";
import type { LightHistory } from "../history";
import { bars, curveAt, marks, sunAt } from "./day";
import {
	clockSeconds,
	dateLabel,
	fmtK,
	hasColour,
	hhmm,
	isCalibrated,
	type Light,
	mainProfile,
	roomName,
	signed,
} from "./format";
import { Icon, St } from "./parts";
import type { Store } from "./store";
import { Axis, DayStrip, sunBars } from "./strip";

const only = signal(false);
const rooms = signal<Set<string>>(new Set());

const icons: Record<string, string> = {
	ev: "switch",
	hold: "hold",
	bad: "bad",
	cal: "cal",
};
const plural = (n: number, word: string) =>
	`${n} ${word}${n === 1 ? "" : /(s|sh|ch)$/.test(word) ? "es" : "s"}`;
const caps = (l: Light) =>
	[
		hasColour(l)
			? `${fmtK(l.caps.kelvin[0])}–${fmtK(l.caps.kelvin[1])} K`
			: "brightness only",
		l.caps.execute_if_off ? "pre-stages" : "",
		isCalibrated(l) ? `calibrated, ${signed(l.correctionNow.warmthK)} now` : "",
	]
		.filter(Boolean)
		.join(" · ");
// Problems: bad events and the hours that diverged from target.
function problems(h: LightHistory | undefined) {
	return (h?.problems ?? 0) + (h?.hours.filter((x) => x.bad).length ?? 0);
}

function Row(p: { store: Store; id: string }) {
	const l = p.store.lights.get(p.id)?.value;
	const h = p.store.history.get(p.id)?.value;
	const house = p.store.house.value;
	const offset = p.store.offset.value;
	if (!l || !house) return null;
	const n = problems(h);
	const problemsOnly = only.value;
	const holds = h?.periods.filter((x) => x.kind === "held").length ?? 0;
	const slept = h?.periods.some((x) => x.kind === "sleep") ?? false;
	if (problemsOnly && !n)
		return (
			<div class="tl-row ok-row">
				<b>{p.id}</b>
				<St
					kind="ok"
					word="No problems"
					more={`${plural(h?.commands ?? 0, "command")} today`}
				/>
			</div>
		);
	const { bands, ticks } = marks(h, house.minute);
	const hourBars = bars(h, house.minute, { colour: hasColour(l) }).filter(
		(b) => !b.future,
	);
	const shownBands = problemsOnly
		? [
				...bands,
				...hourBars
					.filter((b) => b.bad)
					.map((b) => ({ from: b.h * 60, to: b.h * 60 + 60, cls: "badb" })),
			]
		: bands;
	const events = (h?.events ?? []).filter(
		(e) => !problemsOnly || e.kind === "bad",
	);
	const diverged = problemsOnly
		? (h?.hours ?? [])
				.filter((x) => x.bad)
				.map((x) => ({
					at: (h?.day ?? 0) + x.h * 3600000,
					kind: "bad" as const,
					text: `Diverged from target, ${hhmm(x.h * 60)}–${hhmm(x.h * 60 + 60)}: ${x.b ?? "—"}% against ${x.tb ?? "—"}%${x.k && x.tk ? `, ${fmtK(x.k)} K against ${fmtK(x.tk)} K` : ""}`,
				}))
		: [];
	const log = [...events, ...diverged].sort((a, b) => a.at - b.at);
	return (
		<article class="tl-row">
			<div class="tl-name">
				<b>{p.id}</b>
				<span class="faint">{caps(l)}</span>
			</div>
			<div class="tl-strip">
				<DayStrip
					bars={hourBars}
					bands={shownBands}
					ticks={ticks.filter((t) => !problemsOnly || t.kind === "bad")}
					now={house.minute}
					label={`${p.id}: hourly reported brightness and colour against target`}
				/>
			</div>
			<ul class="facts">
				<li>
					<St kind="command" word={plural(h?.commands ?? 0, "command")} />
				</li>
				{holds ? (
					<li>
						<St kind="hold" word={plural(holds, "hold")} />
					</li>
				) : null}
				{slept ? (
					<li>
						<St kind="sleep" word="Sleep" />
					</li>
				) : null}
				{isCalibrated(l) ? (
					<li>
						<St
							kind="cal"
							word={`Calibrated ${signed(l.correctionNow.warmthK)}`}
						/>
					</li>
				) : null}
				<li>
					{n ? (
						<St kind="bad" word={plural(n, "problem")} />
					) : (
						<St kind="ok" word="No problems" />
					)}
				</li>
			</ul>
			<details class="tl-log" open={problemsOnly}>
				<summary>Events · {log.length}</summary>
				{log.length ? (
					<ul class="elog">
						{log.map((e, i) => (
							<li key={i} class={e.kind === "bad" ? "problem" : undefined}>
								<time>{clockSeconds(e.at, offset)}</time>
								<Icon k={icons[e.kind] ?? "switch"} label={e.kind} />
								<span>{e.text}</span>
							</li>
						))}
					</ul>
				) : (
					<p class="faint">Nothing yet today.</p>
				)}
			</details>
		</article>
	);
}

export function TimelinePage({ store }: { store: Store }) {
	const house = store.house.value;
	const day = store.day.value;
	const layout = store.layout.value.filter((r) => r.lights.length);
	store.histories.value;
	const offset = store.offset.value;
	if (!house || !day)
		return (
			<main class="tl">
				<PowerEvents store={store} />
				<p class="faint">Loading…</p>
			</main>
		);
	const ids = layout.flatMap((r) => r.lights);
	const hs = ids.map((id) => store.history.get(id)?.value);
	const sum = (f: (h: LightHistory) => number) =>
		hs.reduce((n, h) => n + (h ? f(h) : 0), 0);
	const total = sum((h) => problems(h));
	const presses = sum(
		(h) => h.events.filter((e) => e.text === "Remote or switch").length,
	);
	const holds = sum((h) => h.periods.filter((p) => p.kind === "held").length);
	const cals = sum((h) => h.events.filter((e) => e.kind === "cal").length);
	const sleep = hs
		.flatMap((h) => h?.periods.filter((p) => p.kind === "sleep") ?? [])
		.sort((a, b) => a.from - b.from)[0];
	const picked = rooms.value;
	const shown = layout.filter((r) => !picked.size || picked.has(r.id));
	const profiles = store.profiles.value;
	const main = mainProfile({
		rooms: Object.fromEntries([...store.rooms].map(([k, r]) => [k, r.peek()])),
		profiles,
	});
	const samples = main ? day.curves[main] : undefined;
	const toggle = (id: string) => {
		const next = new Set(picked);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		rooms.value = next;
	};
	return (
		<>
			<div class="report-head">
				<div>
					<div class="meta">
						<span>{dateLabel(store.serviceNow(), offset)} · today so far</span>
						<span>
							Sunrise {hhmm(day.sunrise)} · sunset {hhmm(day.sunset)}
						</span>
					</div>
					<h1>Day timeline</h1>
				</div>
				<ul class="facts">
					<li>
						<St
							kind="command"
							word={plural(
								sum((h) => h.commands),
								"command",
							)}
						/>
					</li>
					<li>
						<St kind="switch" word={plural(presses, "switch press")} />
					</li>
					<li>
						<St kind="hold" word={plural(holds, "hold")} />
					</li>
					{sleep ? (
						<li>
							<St
								kind="sleep"
								word={`Sleep ${clockSeconds(sleep.from, offset).slice(0, 5)}`}
							/>
						</li>
					) : null}
					{cals ? (
						<li>
							<St kind="cal" word={plural(cals, "calibration")} />
						</li>
					) : null}
					<li>
						{total ? (
							<St kind="bad" word={plural(total, "problem")} />
						) : (
							<St kind="ok" word="No problems" />
						)}
					</li>
				</ul>
			</div>
			<div class="toolbar">
				<fieldset class="seg">
					<legend class="sr">Show</legend>
					<button
						type="button"
						aria-pressed={!only.value}
						onClick={() => {
							only.value = false;
						}}
					>
						All events
					</button>
					<button
						type="button"
						aria-pressed={only.value}
						onClick={() => {
							only.value = true;
						}}
					>
						Only problems <span class="count">{total}</span>
					</button>
				</fieldset>
				<fieldset class="jump">
					<legend class="sr">Rooms</legend>
					{layout.map((r) => (
						<button
							type="button"
							key={r.id}
							aria-pressed={picked.has(r.id)}
							onClick={() => toggle(r.id)}
						>
							{roomName(r.id)}
						</button>
					))}
				</fieldset>
			</div>
			<ul class="strip-key legend-key">
				<li>
					<i class="k-bar" />
					Reported, hourly
				</li>
				<li>
					<i class="k-tgt" />
					Target
				</li>
				<li>
					<i class="k-held" />
					Held
				</li>
				<li>
					<i class="k-sleep" />
					Sleep
				</li>
				{only.value ? (
					<li>
						<i class="k-bad" />
						Diverged
					</li>
				) : null}
				<li>
					<i class="k-tick" />
					Switch or command
				</li>
				<li>
					<i class="k-tick hold" />
					Hold
				</li>
				<li>
					<i class="k-tick bad" />
					Problem
				</li>
				<li>
					<i class="k-ramp" />
					2,200 → 5,500 K
				</li>
			</ul>
			<main class="tl">
				<div class="card tl-head">
					<div class="tl-axis">
						<div />
						<Axis labels="all" />
					</div>
					<div class="tl-row tl-sun">
						<div class="tl-name">
							<b>Sun</b>
							<span class="faint">
								{hhmm(day.sunrise)}–{hhmm(day.sunset)}
							</span>
						</div>
						<div class="tl-strip">
							<DayStrip
								bars={sunBars(
									(m) => sunAt(day, m).elevation,
									(m) => (samples ? curveAt(samples, m).kelvin : null),
								)}
								target={false}
								now={house.minute}
								label="Sun elevation"
							/>
						</div>
					</div>
				</div>
				{shown.map((r) => (
					<section
						class="card tl-room"
						key={r.id}
						aria-labelledby={`tl-${r.id}`}
					>
						<div class="room-title">
							<h2 id={`tl-${r.id}`}>{roomName(r.id)}</h2>
							<span class="faint">{plural(r.lights.length, "light")}</span>
						</div>
						{r.lights.map((id) => (
							<Row key={id} store={store} id={id} />
						))}
					</section>
				))}
			</main>
		</>
	);
}
function PowerEvents({ store }: { store: Store }) {
	const events = store.log.value.filter(
		(e) =>
			e.event === "sent" &&
			e.reasons.some(
				(r) =>
					r === "schedule" ||
					r.startsWith("followed ") ||
					r.startsWith("off while "),
			),
	);
	if (!events.length) return null;
	return (
		<section class="card">
			<h2>Device power</h2>
			<ul class="elog">
				{events.map((e) => (
					<li key={`${e.at}-${e.id}`}>
						<time>{clockSeconds(e.at, store.offset.value)}</time>
						<span>
							{e.id} {e.command?.power ? "on" : "off"} · {e.reasons.at(-1)}
						</span>
					</li>
				))}
			</ul>
		</section>
	);
}
