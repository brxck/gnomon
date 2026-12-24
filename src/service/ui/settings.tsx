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
					<Rules view={view} kind="followers" />
					<Rules view={view} kind="schedules" />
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
	onChange: (v: number) => void;
}) {
	const v = p.value;
	const to = (d: 1 | -1) =>
		p.onChange(
			v === null
				? (p.start ?? p.min)
				: Math.max(p.min, Math.min(p.max, v + d * p.step)),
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
function modeName(mode: string) {
	if (mode === "both") return "Both";
	return mode === "onOnly" ? "On only" : "Off only";
}
function ruleTitle(
	rule: ConfigView["followers"][number] | ConfigView["schedules"][number],
) {
	return "device" in rule ? rule.device : rule.devices.join(", ");
}
function ruleDetail(
	rule: ConfigView["followers"][number] | ConfigView["schedules"][number],
) {
	return "device" in rule ? rule.group : `${rule.on} – ${rule.off}`;
}
function readRule(
	form: HTMLFormElement,
	follow: boolean,
	group: string,
	mode: string,
) {
	const data = new FormData(form);
	const read = (key: string) => String(data.get(key) ?? "").trim();
	if (follow)
		return {
			device: read("device"),
			group,
			mode,
			onDelayMs: Number(read("onDelayMs")),
			offDelayMs: Number(read("offDelayMs")),
		};
	return {
		devices: read("devices")
			.split(",")
			.map((v) => v.trim()),
		on: read("on"),
		off: read("off"),
		days: data.getAll("days").map(Number),
		offWhile: group ? { group } : undefined,
	};
}
function Rules({
	view,
	kind,
}: {
	view: ConfigView;
	kind: "followers" | "schedules";
}) {
	const [index, edit] = useState<number | null>(null);
	const [error, show] = useState("");
	const [busy, wait] = useState(false);
	const rules = view[kind];
	const follow = kind === "followers";
	const groups = view.house.groups;
	const f = view.followers[index ?? -1];
	const s = view.schedules[index ?? -1];
	const [group, choose] = useState("");
	const [mode, setMode] = useState("");
	function open(i: number) {
		show("");
		edit(i);
		choose(
			follow
				? (view.followers[i]?.group ?? groups[0] ?? "")
				: (view.schedules[i]?.offWhile?.group ?? ""),
		);
		setMode(view.followers[i]?.mode ?? "both");
	}
	async function save(value?: object) {
		if (index === null) return;
		const next: unknown[] = [...rules];
		next.splice(index, 1, ...(value ? [value] : []));
		wait(true);
		try {
			await saveRules(kind, next);
			edit(null);
		} catch (e) {
			show(e instanceof Error ? e.message : "Could not save");
		} finally {
			wait(false);
		}
	}
	const field = (label: string, name: string, value: string | number) => (
		<label class="mrow prow plain">
			<span class="name">{label}</span>
			<input
				required
				name={name}
				type={typeof value === "number" ? "number" : "text"}
				min="0"
				defaultValue={value}
			/>
		</label>
	);
	return (
		<section class="card rules">
			<div class="card-head">
				<h2>{follow ? "Followers" : "Schedules"}</h2>
				<span class="faint">{rules.length}</span>
			</div>
			{index === null ? (
				<>
					{rules.map((rule, i) => (
						<button
							class="mrow plain"
							type="button"
							key={ruleTitle(rule)}
							onClick={() => open(i)}
						>
							<span class="name">{ruleTitle(rule)}</span>
							<span class="faint">{ruleDetail(rule)}</span>
						</button>
					))}
					<div class="add-row">
						{follow && !groups.length ? (
							<span class="faint">Add a group in config.json first.</span>
						) : (
							<button
								class="btn"
								type="button"
								onClick={() => open(rules.length)}
							>
								<Icon k="plus" />
								{follow ? "Add a follower" : "Add a schedule"}
							</button>
						)}
					</div>
				</>
			) : (
				<form
					onSubmit={(e) => {
						e.preventDefault();
						void save(readRule(e.currentTarget, follow, group, mode));
					}}
				>
					{follow ? (
						<>
							{field("Device", "device", f?.device ?? "")}
							<Pick
								label="Group"
								options={groups}
								value={group}
								onChange={choose}
							/>
							<Pick
								label="Mode"
								options={["both", "onOnly", "offOnly"]}
								name={modeName}
								value={mode}
								onChange={setMode}
							/>
							{field("On delay (ms)", "onDelayMs", f?.onDelayMs ?? 0)}
							{field("Off delay (ms)", "offDelayMs", f?.offDelayMs ?? 0)}
						</>
					) : (
						<>
							{field("Devices", "devices", s?.devices.join(", ") ?? "")}
							<p class="faint">Separate names with commas.</p>
							{field("On", "on", s?.on ?? "07:00")}
							{field("Off", "off", s?.off ?? "21:00")}
							<p class="faint">HH:MM, sunrise or sunset (sunset-30m).</p>
							<div class="add-row">
								{["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((d, i) => (
									<label key={d}>
										{d}
										<input
											type="checkbox"
											name="days"
											value={i + 1}
											defaultChecked={s?.days.includes(i + 1) ?? true}
										/>
									</label>
								))}
							</div>
							<Pick
								label="Off while group is on"
								options={["", ...groups]}
								name={(g) => g || "None"}
								value={group}
								onChange={choose}
							/>
						</>
					)}
					<p hidden={!error} role="alert">
						{error}
					</p>
					<div class="add-row">
						<button class="btn" disabled={busy} type="submit">
							Save
						</button>
						<button
							class="btn quiet"
							type="button"
							disabled={busy}
							onClick={() => edit(null)}
						>
							Cancel
						</button>
						<button
							hidden={index >= rules.length}
							class="btn quiet"
							disabled={busy}
							type="button"
							onClick={() => void save()}
						>
							Remove
						</button>
					</div>
				</form>
			)}
		</section>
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
