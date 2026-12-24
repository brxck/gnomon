// The Settings page, from the Display menu: how long manual changes last,
// the remotes' buttons, what's been saved here with Export config and Reset
// everything, and what stays in config.json.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Binding } from "../../core/config";
import { WriteError } from "./api";
import {
	bindingOf,
	changeLine,
	type Draft,
	describe,
	draftOf,
	fadeLabels,
	hours,
	KINDS,
	sameBinding,
} from "./buttons";
import {
	type ConfigView,
	configView,
	exportConfig,
	loadConfig,
	putButton,
	removeButton,
	resetChange,
	saveRules,
	setFade,
	setHoldTtl,
} from "./config";
import { clockTime, dateLabel, fmtK, roomName } from "./format";
import { Banner, Icon } from "./parts";
import { picked } from "./profile";
import { Dialog, Head } from "./sheet";
import type { Store } from "./store";

const HOUR = 3_600_000;
type ButtonSheet = { remote: string; button: string; detected: boolean };
const buttonSheet = signal<ButtonSheet | null>(null);
const resetOpen = signal(false);
// Waiting for a press: on one remote, or on any device not bound yet.
const listening = signal<{ remote: string | null; since: number } | null>(null);
const failed = (e: unknown) =>
	e instanceof WriteError
		? (e.issues[0]?.message ?? e.message)
		: "Couldn’t save. Try again.";

export function SettingsPage({ store }: { store: Store }) {
	const view = configView.value;
	const changes = store.settings.value.changes;
	// Reload when the saved changes move, from this page or another.
	useEffect(() => {
		void loadConfig();
	}, [changes]);
	// A press while listening opens the button's sheet.
	const action = store.action.value;
	useEffect(() => {
		const l = listening.peek();
		const v = configView.peek();
		if (!l || !action || !v || action.at < l.since) return;
		const known = Object.hasOwn(v.remotes, action.device);
		if (l.remote === null ? known : action.device !== l.remote) return;
		listening.value = null;
		buttonSheet.value = {
			remote: action.device,
			button: action.action,
			detected: true,
		};
	}, [action]);
	return (
		<>
			<div class="report-head">
				<div>
					<div class="meta">
						<span>{dateLabel(store.serviceNow(), store.offset.value)}</span>
						<span>For the whole house</span>
					</div>
					<h1>Settings</h1>
				</div>
			</div>
			{view ? (
				<main class="settings">
					{view.fallback ? <Fallback view={view} /> : null}
					<HoldCard store={store} view={view} />
					<RemotesCard store={store} view={view} />
					<RulesCard store={store} view={view} kind="followers" />
					<RulesCard store={store} view={view} kind="schedules" />
					<SavedCard view={view} />
					<ConfigOnly view={view} />
				</main>
			) : (
				<main class="settings">
					<p class="faint">Loading…</p>
				</main>
			)}
			{view && buttonSheet.value ? (
				<ButtonEditor
					key={`${buttonSheet.value.remote}/${buttonSheet.value.button}`}
					view={view}
					sheet={buttonSheet.value}
				/>
			) : null}
			{view && ruleSheet.value ? (
				<RuleEditor
					key={`${ruleSheet.value.kind}/${ruleSheet.value.index}`}
					store={store}
					view={view}
					sheet={ruleSheet.value}
				/>
			) : null}
			{view && resetOpen.value ? <ResetSheet view={view} /> : null}
		</>
	);
}

function Fallback({ view }: { view: ConfigView }) {
	return (
		<div class="wide">
			<Banner kind="warn" icon="late">
				<b>Saved settings don’t fit config.json.</b> Using config.json alone
				until you reset the change below.
				<ul class="issues">
					{(view.fallback ?? []).map((i) => (
						<li key={i.path}>
							<code>{i.path}</code> {i.message}
						</li>
					))}
				</ul>
			</Banner>
		</div>
	);
}

// The first running hold, to say that it keeps its end time.
function runningHold(store: Store) {
	for (const [id, s] of store.lights) {
		const h = s.peek().holds.find((x) => x.until !== null);
		if (h?.until) return { id, since: h.since, until: h.until };
	}
	return null;
}
function HoldCard({ store, view }: { store: Store; view: ConfigView }) {
	const h = view.holdTtlMs;
	const n = Math.round(h.value / HOUR);
	const [busy, setBusy] = useState(false);
	const [note, setNote] = useState("");
	const [error, setError] = useState("");
	const change = view.changes.find((c) => c.kind === "holdTtlMs");
	async function save(write: () => Promise<ConfigView>) {
		setBusy(true);
		try {
			const next = await write();
			const offset = store.offset.value;
			const held = runningHold(store);
			setNote(
				`Saved · new holds end after ${hours(next.holdTtlMs.value)}.${
					held
						? ` ${held.id}’s hold${held.since ? `, from ${clockTime(held.since, offset)},` : ""} still ends at ${clockTime(held.until, offset)}.`
						: ""
				}`,
			);
			setError("");
		} catch (e) {
			setError(failed(e));
		} finally {
			setBusy(false);
		}
	}
	const off = busy || store.offline.value;
	return (
		<section class="card" aria-labelledby="ttl-h">
			<div class="card-head">
				<h2 id="ttl-h">Manual changes</h2>
			</div>
			<div class={`mrow prow${change ? " over" : ""}`}>
				<span class="name">
					<span class="lbl">Last for</span>
					{change ? (
						<small class="def">
							config.json {hours(h.config)} ·{" "}
							<button
								type="button"
								class="btn quiet inline"
								disabled={off}
								onClick={() => void save(() => resetChange(change.key))}
							>
								<Icon k="reset" />
								Reset
							</button>
						</small>
					) : (
						<small>1–72 h</small>
					)}
				</span>
				<span class="v">
					<output>{hours(h.value)}</output>
				</span>
				<span class="mini-step">
					<button
						type="button"
						class="btn sq"
						aria-label="An hour less"
						disabled={off || n <= 1}
						onClick={() => void save(() => setHoldTtl((n - 1) * HOUR))}
					>
						<Icon k="minus" />
					</button>
					<button
						type="button"
						class="btn sq"
						aria-label="An hour more"
						disabled={off || n >= 72}
						onClick={() => void save(() => setHoldTtl((n + 1) * HOUR))}
					>
						<Icon k="plus" />
					</button>
				</span>
			</div>
			{error ? (
				<p class="note warn">
					<Icon k="late" />
					<span>{error}</span>
				</p>
			) : note ? (
				<p class="live" aria-live="polite">
					<Icon k="ok" />
					<span>{note}</span>
				</p>
			) : null}
		</section>
	);
}

type Row = { button: string; action: Binding | null; over: boolean };
// A remote's bound buttons, removed ones, then ones seen but not bound.
function rowsOf(view: ConfigView, remote: string): Row[] {
	const bound = view.remotes[remote] ?? {};
	const rows: Row[] = Object.entries(bound).map(([button, b]) => ({
		button,
		action: b.action,
		over: b.source === "overlay",
	}));
	for (const s of view.seen[remote] ?? [])
		if (!Object.hasOwn(bound, s.action))
			rows.push({ button: s.action, action: null, over: false });
	return rows;
}

function RemotesCard({ store, view }: { store: Store; view: ConfigView }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const remotes = Object.keys(view.remotes);
	const l = listening.value;
	const offset = store.offset.value;
	const listen = (remote: string | null) => {
		listening.value = { remote, since: store.serviceNow() };
	};
	const waiting = (who: string) => (
		<div class="listening">
			<Icon k="remote" />
			<output>
				Press the button on <b>{who}</b>…
			</output>
			<button
				type="button"
				class="btn quiet"
				onClick={() => {
					listening.value = null;
				}}
			>
				Cancel
			</button>
		</div>
	);
	return (
		<section class="card remotes" aria-labelledby="rem-h">
			<div class="card-head">
				<h2 id="rem-h">Remotes</h2>
				<span class="faint">
					{remotes.length} remote{remotes.length === 1 ? "" : "s"}
				</span>
			</div>
			{(["on", "off", "change"] as const).map((field) => {
				const ms = view.remoteFades[field];
				return (
					<Step
						key={field}
						label={fadeLabels[field]}
						value={ms}
						min={0}
						max={Number.MAX_SAFE_INTEGER}
						step={100}
						text={`${ms / 1000} s`}
						disabled={busy || store.offline.value}
						onChange={async (v) => {
							setBusy(true);
							try {
								await setFade(field, v);
								setError("");
							} catch (e) {
								setError(failed(e));
							} finally {
								setBusy(false);
							}
						}}
					/>
				);
			})}
			{error ? <p class="note warn">{error}</p> : null}
			{remotes.map((r) => {
				const last = view.seen[r]?.[0];
				return (
					<div class="remote" key={r}>
						<div class="remote-head">
							<Icon k="remote" />
							<h3>{r}</h3>
							{last ? (
								<span class="faint">
									last pressed {clockTime(last.at, offset)}
								</span>
							) : null}
						</div>
						<ul class="btns">
							{rowsOf(view, r).map((row) => {
								const [icon, text, more] = describe(row.action);
								return (
									<li key={row.button}>
										<button
											type="button"
											class={`brow${row.action ? "" : " none"}${row.over ? " over" : ""}`}
											aria-haspopup="dialog"
											onClick={() => {
												buttonSheet.value = {
													remote: r,
													button: row.button,
													detected: false,
												};
											}}
										>
											<span class="act">
												<Icon k={icon} />
												<span>
													<b>{text}</b>
													<small>
														<code>{row.button}</code>
														{more ? ` · ${more}` : ""}
													</small>
												</span>
											</span>
											<Icon k="chev" />
										</button>
									</li>
								);
							})}
						</ul>
						{l?.remote === r ? (
							waiting(r)
						) : (
							<div class="add-row">
								<button
									type="button"
									class="btn quiet"
									disabled={store.offline.value}
									onClick={() => listen(r)}
								>
									<Icon k="plus" />
									Add a button
								</button>
							</div>
						)}
					</div>
				);
			})}
			{l && l.remote === null ? (
				waiting("the new remote")
			) : (
				<div class="add-row">
					<button
						type="button"
						class="btn"
						disabled={store.offline.value}
						onClick={() => listen(null)}
					>
						<Icon k="plus" />
						Add a remote
					</button>
				</div>
			)}
		</section>
	);
}

function SavedCard({ view }: { view: ConfigView }) {
	const n = view.changes.length;
	const [error, setError] = useState("");
	return (
		<section class="card" id="export" aria-labelledby="ex-h">
			<div class="card-head">
				<h2 id="ex-h">Saved here</h2>
				<span class="faint">
					{n} change{n === 1 ? "" : "s"}
				</span>
			</div>
			{n ? (
				<ul class="overrides">
					{view.changes.map((c) => {
						const { what, how } = changeLine(c);
						const profile =
							c.kind === "profile"
								? c.profile
								: c.kind === "renamed"
									? c.to
									: null;
						return (
							<li key={c.key.join("/")}>
								<span>{what}</span>
								<span class="faint">{how}</span>
								{view.fallback ? (
									<button
										type="button"
										class="btn quiet inline"
										onClick={() =>
											void resetChange(c.key).catch((e) => setError(failed(e)))
										}
									>
										<Icon k="reset" />
										Reset
									</button>
								) : profile ? (
									<a
										href="#/curve"
										aria-label={`Edit ${profile}`}
										onClickCapture={() => {
											picked.value = profile;
										}}
									>
										<Icon k="chev" />
									</a>
								) : c.kind === "room" ? (
									<a href="#/status" aria-label="Open Status">
										<Icon k="chev" />
									</a>
								) : null}
							</li>
						);
					})}
				</ul>
			) : (
				<p class="faint">Nothing changed here yet.</p>
			)}
			<div class="export">
				<button
					type="button"
					class="btn"
					onClick={() => void exportConfig().catch((e) => setError(failed(e)))}
				>
					<Icon k="download" />
					Export config
				</button>
				{n ? (
					<button
						type="button"
						class="btn quiet danger-text"
						onClick={() => {
							resetOpen.value = true;
						}}
					>
						Reset everything to config.json
					</button>
				) : null}
			</div>
			{error ? (
				<p class="note warn">
					<Icon k="late" />
					<span>{error}</span>
				</p>
			) : null}
			<p class="faint foot">
				Export merges these into <code>config.json</code>
			</p>
		</section>
	);
}

function ConfigOnly({ view }: { view: ConfigView }) {
	const h = view.house;
	const rows: [string, string, string][] = [
		["Location", h.located ? "Set" : "Not set", "latitude, longitude"],
		["Time zone", h.zoned ? "Set" : "The system’s", "timezone"],
		["MQTT broker", "Environment", "MQTT_URL"],
		[
			"Lights",
			`${h.lights.length} light${h.lights.length === 1 ? "" : "s"}`,
			"lights",
		],
		[
			"Groups",
			`${h.groups.length} group${h.groups.length === 1 ? "" : "s"}`,
			"groups",
		],
		["Recording", h.recording ? "On" : "Off", "recording"],
		["Verified models", String(h.verifiedModels), "verifiedModels"],
	];
	return (
		<details class="card adv">
			<summary>
				<h2>In config.json only</h2>
				<span class="faint">restart to change</span>
				<Icon k="chev" />
			</summary>
			<dl class="params">
				{rows.map(([name, value, key]) => (
					<>
						<dt key={`${key}-t`}>{name}</dt>
						<dd key={`${key}-v`}>{value}</dd>
						<dd key={`${key}-k`}>
							<code>{key}</code>
						</dd>
					</>
				))}
			</dl>
			<p class="faint foot">Wakes and calibration: on Status</p>
		</details>
	);
}

// A − + pair for the button sheet.
// A null value is left as it is; either button starts it from start.
function Step(p: {
	disabled?: boolean;
	label: string;
	hint?: ComponentChildren;
	value: number | null;
	start?: number;
	text: string;
	min: number;
	max: number;
	step: number;
	// The value a press goes to, where steps aren't even.
	next?: (v: number, d: 1 | -1) => number;
	onChange: (v: number) => void;
}) {
	const v = p.value;
	const to = (d: 1 | -1) =>
		p.onChange(
			v === null
				? (p.start ?? p.min)
				: Math.max(
						p.min,
						Math.min(p.max, p.next ? p.next(v, d) : v + d * p.step),
					),
		);
	return (
		<div class="mrow prow">
			<span class="name">
				{p.label}
				{p.hint ? <small>{p.hint}</small> : null}
			</span>
			<span class="v">
				<output>{p.text}</output>
			</span>
			<span class="mini-step">
				<button
					type="button"
					class="btn sq"
					aria-label={`${p.label}, less`}
					disabled={p.disabled || (v !== null && v <= p.min)}
					onClick={() => to(-1)}
				>
					<Icon k="minus" />
				</button>
				<button
					type="button"
					class="btn sq"
					aria-label={`${p.label}, more`}
					disabled={p.disabled || (v !== null && v >= p.max)}
					onClick={() => to(1)}
				>
					<Icon k="plus" />
				</button>
			</span>
		</div>
	);
}
type Follower = ConfigView["followers"][number];
type Schedule = ConfigView["schedules"][number];
const MODES: [Follower["mode"], string][] = [
	["both", "On and off"],
	["onOnly", "On only"],
	["offOnly", "Off only"],
];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MAX_DELAY = 6 * HOUR;
const seconds = (ms: number) => `${ms / 1000} s`;
// Finer steps for short delays: 1 s to 10 s, 5 s to a minute, then 30 s
// to ten minutes and whole minutes after.
function delayStep(v: number, d: 1 | -1) {
	const at = d > 0 ? v : v - 1;
	const s =
		at < 10_000 ? 1000 : at < 60_000 ? 5000 : at < 600_000 ? 30_000 : 60_000;
	return d > 0 ? Math.floor(v / s) * s + s : Math.ceil(v / s) * s - s;
}
function toggled<T>(list: T[], v: T) {
	return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}
function daysText(days: number[]) {
	const on = DAYS.filter((_, i) => days.includes(i + 1));
	if (on.length === 7) return "Every day";
	const text = on.join(" ");
	return text === "Mon Tue Wed Thu Fri"
		? "Weekdays"
		: text === "Sat Sun"
			? "Weekends"
			: text;
}
// A schedule's edge: a clock time, or sunrise or sunset with minutes off.
type Edge = { at: string } | { sun: "sunrise" | "sunset"; minutes: number };
function edgeOf(s: string): Edge {
	const m = /^(sunrise|sunset)(?:([+-])(\d+)m)?$/.exec(s);
	if (!m) return { at: s };
	return {
		sun: m[1] === "sunrise" ? "sunrise" : "sunset",
		minutes: (m[2] === "-" ? -1 : 1) * Number(m[3] ?? 0),
	};
}
function edgeString(e: Edge) {
	if ("at" in e) return e.at;
	if (!e.minutes) return e.sun;
	return `${e.sun}${e.minutes < 0 ? "-" : "+"}${Math.abs(e.minutes)}m`;
}
const edgeText = (s: string) => s.replace("-", "−");
function followerLine(f: Follower) {
	const parts = [MODES.find(([m]) => m === f.mode)?.[1] ?? f.mode];
	if (f.mode !== "offOnly" && f.onDelayMs)
		parts.push(`on after ${seconds(f.onDelayMs)}`);
	if (f.mode !== "onOnly" && f.offDelayMs)
		parts.push(`off after ${seconds(f.offDelayMs)}`);
	return parts.join(" · ");
}
function scheduleLine(s: Schedule) {
	return `${daysText(s.days)}${s.offWhile ? ` · off while ${s.offWhile.group} is on` : ""}`;
}

type RuleSheet = { kind: "followers" | "schedules"; index: number };
const ruleSheet = signal<RuleSheet | null>(null);

function RulesCard(p: {
	store: Store;
	view: ConfigView;
	kind: "followers" | "schedules";
}) {
	const { view, kind } = p;
	const follow = kind === "followers";
	const rows = follow
		? view.followers.map((f) => ({
				icon: "power",
				text: `${f.device} follows ${f.group}`,
				more: followerLine(f),
			}))
		: view.schedules.map((s) => ({
				icon: "waiting",
				text: `${s.devices.join(", ")} · ${edgeText(s.on)} to ${edgeText(s.off)}`,
				more: scheduleLine(s),
			}));
	const noun = follow ? "follower" : "schedule";
	const id = follow ? "fol-h" : "sch-h";
	return (
		<section class="card rules" aria-labelledby={id}>
			<div class="card-head">
				<h2 id={id}>{follow ? "Followers" : "Schedules"}</h2>
				<span class="faint">
					{rows.length} {noun}
					{rows.length === 1 ? "" : "s"}
				</span>
			</div>
			{rows.length ? (
				<ul class="btns">
					{rows.map((row, index) => (
						<li key={row.text}>
							<button
								type="button"
								class="brow"
								aria-haspopup="dialog"
								onClick={() => {
									ruleSheet.value = { kind, index };
								}}
							>
								<span class="act">
									<Icon k={row.icon} />
									<span>
										<b>{row.text}</b>
										<small>{row.more}</small>
									</span>
								</span>
								<Icon k="chev" />
							</button>
						</li>
					))}
				</ul>
			) : null}
			<div class="add-row">
				{follow && !view.house.groups.length ? (
					<p class="faint">Followers need a group in config.json</p>
				) : (
					<button
						type="button"
						class="btn"
						disabled={p.store.offline.value}
						onClick={() => {
							ruleSheet.value = { kind, index: rows.length };
						}}
					>
						<Icon k="plus" />
						Add a {noun}
					</button>
				)}
			</div>
		</section>
	);
}

// Toggle chips: one choice, or several when multiple is set.
function Chips(p: {
	label: string;
	options: string[];
	picked: string[];
	disabled?: (o: string) => boolean;
	name?: (o: string) => string;
	cls?: string;
	onPick: (o: string) => void;
}) {
	return (
		<fieldset class={`jump chips${p.cls ? ` ${p.cls}` : ""}`}>
			<legend class="sr">{p.label}</legend>
			{p.options.map((o) => (
				<button
					type="button"
					key={o}
					aria-pressed={p.picked.includes(o)}
					disabled={p.disabled?.(o)}
					onClick={() => p.onPick(o)}
				>
					{p.name ? p.name(o) : o}
				</button>
			))}
		</fieldset>
	);
}
function Seg<T extends string>(p: {
	label: string;
	options: [T, string][];
	value: T;
	onChange: (v: T) => void;
}) {
	return (
		<div class="mrow prow plain">
			<span class="name">{p.label}</span>
			<fieldset class="seg" aria-label={p.label}>
				{p.options.map(([v, text]) => (
					<button
						type="button"
						key={v}
						aria-pressed={p.value === v}
						onClick={() => p.onChange(v)}
					>
						{text}
					</button>
				))}
			</fieldset>
		</div>
	);
}
// On or off for a schedule: a time, or sunrise or sunset and an offset.
function EdgeField(p: {
	label: string;
	value: string;
	onChange: (v: string) => void;
}) {
	const e = edgeOf(p.value);
	const kind = "at" in e ? "time" : e.sun;
	return (
		<section class="sec bfields">
			<h3>{p.label}</h3>
			<Seg
				label="At"
				options={[
					["time", "Time"],
					["sunrise", "Sunrise"],
					["sunset", "Sunset"],
				]}
				value={kind}
				onChange={(k) =>
					p.onChange(
						k === "time"
							? "at" in e
								? e.at
								: "07:00"
							: edgeString({ sun: k, minutes: "at" in e ? 0 : e.minutes }),
					)
				}
			/>
			{"at" in e ? (
				<label class="mrow prow plain">
					<span class="name">Time</span>
					<input
						type="time"
						class="clock"
						required
						value={e.at}
						onInput={(ev) => {
							const v = ev.currentTarget.value;
							if (/^\d\d:\d\d$/.test(v)) p.onChange(v);
						}}
					/>
				</label>
			) : (
				<Step
					label="Offset"
					value={e.minutes}
					text={`${e.minutes < 0 ? "−" : e.minutes ? "+" : ""}${Math.abs(e.minutes)} min`}
					min={-1435}
					max={1435}
					step={5}
					onChange={(minutes) => p.onChange(edgeString({ ...e, minutes }))}
				/>
			)}
		</section>
	);
}
type RuleDraft =
	| { kind: "followers"; rule: Follower }
	| {
			kind: "schedules";
			rule: Omit<Schedule, "devices" | "days"> & {
				devices: string[];
				days: number[];
			};
	  };
function draftFor(view: ConfigView, sheet: RuleSheet, used: Set<string>) {
	if (sheet.kind === "followers")
		return {
			kind: "followers",
			rule: view.followers[sheet.index] ?? {
				device: view.house.devices.find((d) => !used.has(d)) ?? "",
				group: view.house.groups[0] ?? "",
				mode: "both",
				onDelayMs: 0,
				offDelayMs: 0,
			},
		} satisfies RuleDraft;
	return {
		kind: "schedules",
		rule: view.schedules[sheet.index] ?? {
			devices: [],
			on: "07:00",
			off: "sunset",
			days: [1, 2, 3, 4, 5, 6, 7],
		},
	} satisfies RuleDraft;
}
const noDevices = <p class="faint">No devices from Zigbee2MQTT yet</p>;
function FollowerFields(p: {
	view: ConfigView;
	used: Set<string>;
	rule: Follower;
	onChange: (rule: Follower) => void;
}) {
	const f = p.rule;
	const devices = p.view.house.devices;
	const set = (patch: Partial<Follower>) => p.onChange({ ...f, ...patch });
	const delay = (label: string, key: "onDelayMs" | "offDelayMs") => (
		<Step
			label={label}
			value={f[key]}
			text={seconds(f[key])}
			min={0}
			max={MAX_DELAY}
			step={1000}
			next={delayStep}
			onChange={(v) => set({ [key]: v })}
		/>
	);
	return (
		<>
			<section class="sec">
				<h3>Device</h3>
				{devices.length ? (
					<Chips
						label="Device"
						options={devices}
						picked={[f.device]}
						disabled={(d) => p.used.has(d)}
						onPick={(device) => set({ device })}
					/>
				) : (
					noDevices
				)}
			</section>
			<section class="sec">
				<h3>Group</h3>
				<Chips
					label="Group"
					options={p.view.house.groups}
					picked={[f.group]}
					onPick={(group) => set({ group })}
				/>
			</section>
			<section class="sec bfields">
				<Seg
					label="Follows"
					options={MODES}
					value={f.mode}
					onChange={(mode) => set({ mode })}
				/>
				{f.mode === "offOnly" ? null : delay("On delay", "onDelayMs")}
				{f.mode === "onOnly" ? null : delay("Off delay", "offDelayMs")}
			</section>
		</>
	);
}
type ScheduleDraft = Extract<RuleDraft, { kind: "schedules" }>["rule"];
function ScheduleFields(p: {
	view: ConfigView;
	used: Set<string>;
	rule: ScheduleDraft;
	onChange: (rule: ScheduleDraft) => void;
}) {
	const s = p.rule;
	const { devices, groups } = p.view.house;
	const set = (patch: Partial<ScheduleDraft>) => p.onChange({ ...s, ...patch });
	const day = (d: string) => DAYS.indexOf(d) + 1;
	return (
		<>
			<section class="sec">
				<h3>Devices</h3>
				{devices.length ? (
					<Chips
						label="Devices"
						options={devices}
						picked={s.devices}
						disabled={(d) => p.used.has(d)}
						onPick={(d) => set({ devices: toggled(s.devices, d) })}
					/>
				) : (
					noDevices
				)}
			</section>
			<EdgeField label="On" value={s.on} onChange={(on) => set({ on })} />
			<EdgeField label="Off" value={s.off} onChange={(off) => set({ off })} />
			<section class="sec">
				<h3>Days</h3>
				<Chips
					label="Days"
					cls="days"
					options={DAYS}
					picked={DAYS.filter((d) => s.days.includes(day(d)))}
					disabled={(d) => s.days.length === 1 && s.days[0] === day(d)}
					onPick={(d) =>
						set({ days: toggled(s.days, day(d)).sort((a, b) => a - b) })
					}
				/>
			</section>
			{groups.length ? (
				<section class="sec">
					<h3>Off while a group is on</h3>
					<Chips
						label="Off while a group is on"
						options={["", ...groups]}
						picked={[s.offWhile?.group ?? ""]}
						name={(g) => g || "None"}
						onPick={(g) => {
							const { offWhile: _, ...rest } = s;
							p.onChange(g ? { ...rest, offWhile: { group: g } } : rest);
						}}
					/>
				</section>
			) : null}
		</>
	);
}
function RuleEditor(p: { store: Store; view: ConfigView; sheet: RuleSheet }) {
	const { view, sheet } = p;
	const follow = sheet.kind === "followers";
	const existing = sheet.index < view[sheet.kind].length;
	// Devices other rules already switch.
	const used = new Set([
		...view.followers
			.filter((_, i) => !(follow && i === sheet.index))
			.map((f) => f.device),
		...view.schedules
			.filter((_, i) => follow || i !== sheet.index)
			.flatMap((s) => s.devices),
	]);
	const [first] = useState<RuleDraft>(() => draftFor(view, sheet, used));
	const [draft, setDraft] = useState<RuleDraft>(first);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const close = () => {
		ruleSheet.value = null;
	};
	async function run(next: unknown[]) {
		setBusy(true);
		try {
			await saveRules(sheet.kind, next);
			close();
		} catch (e) {
			setError(failed(e));
		} finally {
			setBusy(false);
		}
	}
	function write(rule?: RuleDraft["rule"]) {
		const next: unknown[] = [...view[sheet.kind]];
		next.splice(sheet.index, 1, ...(rule ? [rule] : []));
		void run(next);
	}
	const named = existing
		? draft.kind === "followers"
			? draft.rule.device
			: draft.rule.devices.join(", ")
		: "";
	const ready =
		draft.kind === "followers"
			? Boolean(draft.rule.device && draft.rule.group)
			: draft.rule.devices.length > 0;
	const change = (d: RuleDraft) => {
		setDraft(d);
		setError("");
	};
	const body =
		draft.kind === "followers" ? (
			<FollowerFields
				view={view}
				used={used}
				rule={draft.rule}
				onChange={(rule) => change({ kind: "followers", rule })}
			/>
		) : (
			<ScheduleFields
				view={view}
				used={used}
				rule={draft.rule}
				onChange={(rule) => change({ kind: "schedules", rule })}
			/>
		);
	const changed = JSON.stringify(draft.rule) !== JSON.stringify(first.rule);
	return (
		<Dialog
			onClose={close}
			fallback={() => document.getElementById(follow ? "fol-h" : "sch-h")}
		>
			<Head
				icon={
					<span class="ico-lg">
						<Icon k={follow ? "power" : "waiting"} />
					</span>
				}
				title={named || (follow ? "New follower" : "New schedule")}
				sub={follow ? "Follower" : "Schedule"}
				onClose={close}
			/>
			{body}
			{error ? (
				<p class="note warn">
					<Icon k="late" />
					<span>{error}</span>
				</p>
			) : null}
			<div class="sheet-actions">
				{existing ? (
					<button
						type="button"
						class="btn quiet danger-text"
						disabled={busy || p.store.offline.value}
						onClick={() => write()}
					>
						Remove
					</button>
				) : null}
				<span class="spacer" />
				<button type="button" class="btn" onClick={close}>
					Cancel
				</button>
				<button
					type="button"
					class="btn fill"
					disabled={
						busy || p.store.offline.value || !ready || (existing && !changed)
					}
					onClick={() => write(draft.rule)}
				>
					Save
				</button>
			</div>
		</Dialog>
	);
}
function Pick(p: {
	label: string;
	value: string;
	options: string[];
	name?: (v: string) => string;
	onChange: (v: string) => void;
}) {
	return (
		<label class="mrow prow plain">
			<span class="name">{p.label}</span>
			<select
				value={p.value}
				onChange={(e) => p.onChange(e.currentTarget.value)}
			>
				{p.options.map((o) => (
					<option key={o} value={o}>
						{p.name ? p.name(o) : o}
					</option>
				))}
			</select>
		</label>
	);
}
// "Leave as is" under a set value, while the other one is set too.
function asIs(v: number | null, other: number | null, clear: () => void) {
	if (v === null || other === null) return undefined;
	return (
		<button type="button" class="btn quiet inline" onClick={clear}>
			Leave as is
		</button>
	);
}
// The fields for the chosen action.
function Fields(p: {
	d: Draft;
	view: ConfigView;
	set: (patch: Partial<Draft>) => void;
}) {
	const { d, view, set } = p;
	const lights = view.house.lights;
	const group = (
		<Pick
			label="Group"
			value={d.group}
			options={view.house.groups}
			onChange={(v) => set({ group: v })}
		/>
	);
	const light = (
		<Pick
			label="Light"
			value={d.light}
			options={lights}
			onChange={(v) => set({ light: v })}
		/>
	);
	switch (d.kind) {
		case "none":
			return null;
		case "sleep":
			return (
				<Pick
					label="Room"
					value={d.room}
					options={Object.keys(view.rooms)}
					name={roomName}
					onChange={(v) => set({ room: v })}
				/>
			);
		case "stop":
			return light;
		case "groupStop":
			return group;
		case "power":
		case "lightPower":
			return (
				<>
					{d.kind === "lightPower" ? light : group}
					<div class="mrow prow plain">
						<span class="name">Turns it</span>
						<fieldset class="seg" aria-label="Turns it">
							{([true, false, "toggle"] as const).map((on) => (
								<button
									type="button"
									key={String(on)}
									aria-pressed={d.power === on}
									onClick={() => set({ power: on })}
								>
									{on === "toggle" ? "Toggle" : on ? "On" : "Off"}
								</button>
							))}
						</fieldset>
					</div>
				</>
			);
		case "set":
			return (
				<>
					{light}
					<Step
						label="Brightness"
						hint={asIs(d.brightnessPct, d.kelvin, () =>
							set({ brightnessPct: null }),
						)}
						value={d.brightnessPct}
						start={50}
						text={d.brightnessPct === null ? "As is" : `${d.brightnessPct}%`}
						min={1}
						max={100}
						step={5}
						onChange={(v) => set({ brightnessPct: v })}
					/>
					<Step
						label="Colour"
						hint={asIs(d.kelvin, d.brightnessPct, () => set({ kelvin: null }))}
						value={d.kelvin}
						start={2700}
						text={d.kelvin === null ? "As is" : `${fmtK(d.kelvin)} K`}
						min={1000}
						max={10000}
						step={100}
						onChange={(v) => set({ kelvin: v })}
					/>
					<p class="faint foot">Held like a manual change</p>
				</>
			);
		case "step":
		case "groupStep":
			return (
				<>
					{d.kind === "step" ? light : group}
					<Step
						label="Step"
						hint="Negative dims"
						value={d.step}
						text={`${d.step < 0 ? "−" : "+"}${Math.abs(d.step)}%`}
						min={-100}
						max={100}
						step={5}
						onChange={(v) => set({ step: v === 0 ? d.step * -1 : v })}
					/>
					<div class="mrow prow prow-bool">
						<span class="name">Repeat while held</span>
						<button
							type="button"
							class="pswitch"
							role="switch"
							aria-checked={d.repeatMs !== null}
							onClick={() =>
								set({ repeatMs: d.repeatMs === null ? 400 : null })
							}
						>
							<span class="v">{d.repeatMs === null ? "Off" : "On"}</span>
							<span
								class={`box${d.repeatMs === null ? "" : " on"}`}
								aria-hidden="true"
							>
								{d.repeatMs === null ? null : <Icon k="check" />}
							</span>
						</button>
					</div>
					{d.repeatMs === null ? null : (
						<Step
							label="Every"
							value={d.repeatMs}
							text={`${d.repeatMs} ms`}
							min={200}
							max={10000}
							step={100}
							onChange={(v) => set({ repeatMs: v })}
						/>
					)}
				</>
			);
	}
}
function ButtonEditor(p: { view: ConfigView; sheet: ButtonSheet }) {
	const { view, sheet } = p;
	const entry = view.remotes[sheet.remote]?.[sheet.button];
	const current = entry?.action ?? null;
	const first = {
		room: Object.keys(view.rooms)[0] ?? "",
		light: view.house.lights[0] ?? "",
		group: view.house.groups[0] ?? "",
	};
	const [drafts, setDrafts] = useState(() =>
		(Array.isArray(current) ? current : [current]).map((a) =>
			draftOf(a, first),
		),
	);
	const [index, select] = useState(0);
	const d = drafts[index] ?? draftOf(null, first);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const close = () => {
		buttonSheet.value = null;
	};
	const set = (patch: Partial<Draft>) => {
		setDrafts(
			drafts.map((item, i) => (i === index ? { ...item, ...patch } : item)),
		);
		setError("");
	};
	const actions = drafts.map(bindingOf).filter((a) => a !== null);
	const next = actions.length > 1 ? actions : (actions[0] ?? null);
	const bound = current !== null;
	async function run(write: () => Promise<unknown>) {
		setBusy(true);
		try {
			await write();
			close();
		} catch (e) {
			setError(failed(e));
		} finally {
			setBusy(false);
		}
	}
	const save = () =>
		next
			? run(() => putButton(sheet.remote, sheet.button, next))
			: bound
				? run(() => removeButton(sheet.remote, sheet.button))
				: close();
	return (
		<Dialog onClose={close} fallback={() => document.getElementById("rem-h")}>
			<Head
				icon={
					<span class="ico-lg">
						<Icon k="remote" />
					</span>
				}
				title={sheet.button}
				sub={`${sheet.remote}${entry?.config ? " · config.json" : ""}`}
				onClose={close}
			/>
			{sheet.detected ? (
				<p class="live">
					<Icon k="ok" />
					<span>
						Got it: <code>{sheet.button}</code>, pressed just now
					</span>
				</p>
			) : null}
			<section class="sec">
				<h3>When pressed</h3>
				<div class="action-list">
					{drafts.map((_, i) => (
						<button
							class="btn"
							type="button"
							key={i}
							aria-pressed={index === i}
							onClick={() => select(i)}
						>
							Action {i + 1}
						</button>
					))}
					<button
						class="btn quiet"
						type="button"
						onClick={() => {
							select(drafts.length);
							setDrafts([...drafts, draftOf(null, first)]);
						}}
					>
						Add action
					</button>
				</div>
				<div class="acts" role="radiogroup" aria-label="When pressed">
					{KINDS.filter(
						([k]) =>
							view.house.groups.length ||
							!["power", "groupStep", "groupStop"].includes(k),
					).map(([k, icon, title, desc]) => (
						<label key={k}>
							<input
								type="radio"
								name="kind"
								checked={d.kind === k}
								onChange={() => set({ kind: k })}
							/>
							<Icon k={icon} />
							<span class="mi">
								<b>{title}</b>
								{desc ? <span>{desc}</span> : null}
							</span>
						</label>
					))}
				</div>
			</section>
			{d.kind === "none" ? null : (
				<section class="sec bfields">
					<Fields d={d} view={view} set={set} />
				</section>
			)}
			{error ? (
				<p class="note warn">
					<Icon k="late" />
					<span>{error}</span>
				</p>
			) : null}
			<div class="sheet-actions">
				{bound ? (
					<button
						type="button"
						class="btn quiet danger-text"
						disabled={busy}
						onClick={() =>
							void run(() => removeButton(sheet.remote, sheet.button))
						}
					>
						Remove
					</button>
				) : null}
				<span class="spacer" />
				<button type="button" class="btn" onClick={close}>
					Cancel
				</button>
				<button
					type="button"
					class="btn fill"
					disabled={busy || (sameBinding(next, current) && !sheet.detected)}
					onClick={() => void save()}
				>
					Save
				</button>
			</div>
		</Dialog>
	);
}

function ResetSheet({ view }: { view: ConfigView }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const close = () => {
		resetOpen.value = false;
	};
	const n = view.changes.length;
	return (
		<Dialog
			onClose={close}
			fallback={() => document.getElementById("ex-h")}
			cls="small-sheet"
		>
			<Head
				icon={
					<span class="ico-lg">
						<Icon k="reset" />
					</span>
				}
				title="Reset everything?"
				sub={`Drops ${n} change${n === 1 ? "" : "s"}`}
				onClose={close}
			/>
			<p class="help">Profiles made here are deleted</p>
			<div class="export">
				<button
					type="button"
					class="btn"
					onClick={() => void exportConfig().catch((e) => setError(failed(e)))}
				>
					<Icon k="download" />
					Export config first
				</button>
			</div>
			{error ? (
				<p class="note warn">
					<Icon k="late" />
					<span>{error}</span>
				</p>
			) : null}
			<div class="sheet-actions">
				<button type="button" class="btn" onClick={close}>
					Cancel
				</button>
				<button
					type="button"
					class="btn danger"
					disabled={busy}
					onClick={async () => {
						setBusy(true);
						try {
							await resetChange();
							picked.value = null;
							close();
						} catch (e) {
							setError(failed(e));
						} finally {
							setBusy(false);
						}
					}}
				>
					Reset everything
				</button>
			</div>
		</Dialog>
	);
}
