// The Curve page's profile editor: every setting as a row with a stepper or
// a switch, a draft kept in this browser until Save, and the ⋯ menu to make,
// copy, rename and delete profiles. Saving goes to /api/config.
import { signal } from "@preact/signals";
import { useState } from "preact/hooks";
import type { Profile } from "../../curve";
import { WriteError } from "./api";
import {
	type ConfigView,
	createProfile,
	deleteProfile,
	renameProfile,
	saveProfile,
} from "./config";
import {
	copyField,
	type DaySun,
	differing,
	FIELDS,
	type Field,
	GROUPS,
	momentsOf,
	type NumberField,
	problems,
	same,
	show,
	stepped,
} from "./fields";
import { roomName } from "./format";
import { Icon, openMenu, Swatch } from "./parts";
import { Dialog, Head } from "./sheet";

// The profile shown on the Curve page, if picked.
export const picked = signal<string | null>(null);
// Unsaved edits, in this browser only.
export const draft = signal<{ name: string; values: Profile } | null>(null);
// What the last save said, until the next edit.
const savedNote = signal("");
// Why the service refused the last save, by field key.
const refused = signal<Record<string, string>>({});
type Sheet = "new" | "duplicate" | "rename" | "delete";
export const profileSheet = signal<Sheet | null>(null);
const NAME = /^[a-z0-9][a-z0-9-]*$/;

function edit(name: string, values: Profile) {
	draft.value = { name, values };
	savedNote.value = "";
	refused.value = {};
}
// A field key from an issue path such as profiles.day.sunrise.earliest.
function keyOf(path: string, name: string) {
	const prefix = `profiles.${name}.`;
	if (!path.startsWith(prefix)) return null;
	const key = path.slice(prefix.length);
	return FIELDS.find((f) => f.key === key || f.key.startsWith(`${key}.`))?.key;
}

function Row(p: {
	f: Field;
	value: Profile;
	saved: Profile;
	base: Profile;
	editing: boolean;
	fromConfig: boolean;
	problem: string | undefined;
	disabled: boolean;
	onChange: (next: Profile) => void;
}) {
	const { f, value, saved, base } = p;
	const over = !same(f, saved, base);
	const edited = p.editing && !same(f, value, saved);
	const cls = `mrow prow${over ? " over" : ""}${edited ? " edited" : ""}${p.problem ? " bad" : ""}`;
	const name = (
		<span class="name">
			<span class="lbl">{f.label}</span>
			<Sub {...p} over={over} edited={edited} />
		</span>
	);
	if (f.kind === "bool") {
		const on = f.get(value);
		return (
			<div class={`${cls} prow-bool`}>
				{name}
				<button
					type="button"
					class="pswitch"
					role="switch"
					aria-label={f.label}
					aria-checked={on}
					disabled={p.disabled}
					onClick={() => p.onChange(f.set(value, !on))}
				>
					<span class="v">{on ? "On" : "Off"}</span>
					<span class={`box${on ? " on" : ""}`} aria-hidden="true">
						{on ? <Icon k="check" /> : null}
					</span>
				</button>
			</div>
		);
	}
	return (
		<>
			<div class={cls}>
				{name}
				<Stepper
					f={f}
					value={value}
					disabled={p.disabled}
					onChange={p.onChange}
				/>
			</div>
			{p.problem ? (
				<p class="note warn prow-note">
					<Icon k="late" />
					<span>{p.problem}</span>
				</p>
			) : null}
		</>
	);
}
// Under the name: the default when the value differs from it, with Reset,
// or else the hint.
function Sub(p: {
	f: Field;
	value: Profile;
	base: Profile;
	fromConfig: boolean;
	disabled: boolean;
	over: boolean;
	edited: boolean;
	onChange: (next: Profile) => void;
}) {
	const { f, value, base } = p;
	const differs = !same(f, value, base);
	if (!(p.over || (p.edited && differs)))
		return f.hint ? <small>{f.hint}</small> : null;
	return (
		<small class="def">
			{p.fromConfig ? "config.json" : "Default"} {show(f, base)}
			{differs ? (
				<>
					{" · "}
					<button
						type="button"
						class="btn quiet inline reset"
						aria-label={`Reset ${f.label} to ${show(f, base)}`}
						disabled={p.disabled}
						onClick={() => p.onChange(copyField(f, value, base))}
					>
						<Icon k="reset" />
						Reset
					</button>
				</>
			) : null}
		</small>
	);
}
function Stepper(p: {
	f: NumberField;
	value: Profile;
	disabled: boolean;
	onChange: (next: Profile) => void;
}) {
	const { f, value } = p;
	const v = f.get(value);
	return (
		<>
			<span class="v">
				{f.swatch ? <Swatch k={v} /> : null}
				<output>{f.fmt(v)}</output>
			</span>
			<span class="mini-step">
				<button
					type="button"
					class="btn sq"
					aria-label={`${f.label}, less`}
					disabled={p.disabled || v <= f.min(value)}
					onClick={() => p.onChange(stepped(f, value, -1))}
				>
					<Icon k="minus" />
				</button>
				<button
					type="button"
					class="btn sq"
					aria-label={`${f.label}, more`}
					disabled={p.disabled || v >= f.max(value)}
					onClick={() => p.onChange(stepped(f, value, 1))}
				>
					<Icon k="plus" />
				</button>
			</span>
		</>
	);
}

export function ProfileEditor(p: {
	name: string;
	saved: Profile;
	view: ConfigView["profiles"][string] | undefined;
	rooms: string[];
	sun: DaySun;
	offline: boolean;
}) {
	const { name, saved } = p;
	const base = p.view?.base ?? saved;
	const fromConfig = p.view ? p.view.from !== null : true;
	const d = draft.value;
	const editing = d?.name === name ? d.values : null;
	const value = editing ?? saved;
	const [saving, setSaving] = useState(false);
	const found = { ...problems(value), ...refused.value };
	const disabled = saving || p.offline;
	const onChange = (next: Profile) => edit(name, next);
	const ms = momentsOf(value, p.sun);
	return (
		<section class="card pedit" id="pedit" aria-labelledby="pe-h">
			<div class="card-head">
				<h2 id="pe-h">Profile</h2>
				<span class="faint">
					<code>{name}</code>
					{fromConfig ? " · config.json" : " · made here"}
				</span>
			</div>
			{savedNote.value && !editing ? (
				<p class="live" aria-live="polite">
					<Icon k="ok" />
					<span>{savedNote.value}</span>
				</p>
			) : null}
			{GROUPS.map((g) => (
				<div class="pgroup" key={g.title}>
					<div class="sec-head">
						<h3>{g.title}</h3>
						<span class="faint">
							{g.title === "Sleep" ? (
								<Swatch k={value.sleep.kelvin} b={value.sleep.brightnessPct} />
							) : null}
							{g.note(value, ms)}
						</span>
					</div>
					{g.fields.map((f) => (
						<Row
							key={f.key}
							f={f}
							value={value}
							saved={saved}
							base={base}
							editing={!!editing}
							fromConfig={fromConfig}
							problem={found[f.key]}
							disabled={disabled}
							onChange={onChange}
						/>
					))}
				</div>
			))}
			<Foot
				saved={saved}
				base={base}
				value={value}
				fromConfig={fromConfig}
				disabled={disabled}
				onChange={onChange}
			/>
			{editing ? (
				<SaveBar
					name={name}
					saved={saved}
					editing={editing}
					rooms={p.rooms}
					bad={Object.keys(found).length > 0}
					disabled={disabled}
					saving={saving}
					setSaving={setSaving}
				/>
			) : null}
		</section>
	);
}
function Foot(p: {
	saved: Profile;
	base: Profile;
	value: Profile;
	fromConfig: boolean;
	disabled: boolean;
	onChange: (next: Profile) => void;
}) {
	const over = differing(p.saved, p.base).length;
	return (
		<div class="pfoot">
			<p class="faint">
				<span class="odot" aria-hidden="true" />{" "}
				{p.fromConfig ? (
					<>
						Differs from <code>config.json</code>.
					</>
				) : (
					"Differs from the defaults."
				)}{" "}
				Saved in Gnomon, not in the file.
			</p>
			{over ? (
				<button
					type="button"
					class="btn quiet"
					disabled={p.disabled}
					onClick={() => {
						let next = p.value;
						for (const f of FIELDS) next = copyField(f, next, p.base);
						p.onChange(next);
					}}
				>
					<Icon k="reset" />
					Reset all {over} to {p.fromConfig ? "config.json" : "defaults"}
				</button>
			) : null}
		</div>
	);
}
// Save the draft. A refusal shows next to the fields it names.
async function saveDraft(name: string, values: Profile, rooms: string[]) {
	try {
		await saveProfile(name, values);
		draft.value = null;
		savedNote.value = rooms.length
			? `Saved · ${rooms.map(roomName).join(", ")} now follow${rooms.length === 1 ? "s" : ""} the new curve`
			: "Saved · no rooms use it yet";
	} catch (e) {
		const out: Record<string, string> = {};
		for (const i of e instanceof WriteError ? e.issues : []) {
			const key = keyOf(i.path, name);
			if (key) out[key] = i.message;
		}
		refused.value = Object.keys(out).length
			? out
			: { [FIELDS[0]?.key ?? ""]: "Couldn’t save. Try again." };
	}
}
// Sticks to the bottom of the card: how many changes, where they apply,
// Revert and Save.
function SaveBar(p: {
	name: string;
	saved: Profile;
	editing: Profile;
	rooms: string[];
	bad: boolean;
	disabled: boolean;
	saving: boolean;
	setSaving: (on: boolean) => void;
}) {
	const changes = differing(p.editing, p.saved).length;
	if (!changes) return null;
	const where = p.rooms.length
		? `Saving applies to ${p.rooms.map(roomName).join(", ")}`
		: "No rooms use this profile";
	return (
		<section class="savebar" aria-label="Unsaved changes">
			<span class="sb-t">
				<b>
					{changes} change{changes === 1 ? "" : "s"}
				</b>{" "}
				not saved
				<small>{p.bad ? "Fix the highlighted setting to save" : where}</small>
			</span>
			<button
				type="button"
				class="btn"
				disabled={p.saving}
				onClick={() => {
					draft.value = null;
					refused.value = {};
				}}
			>
				Revert
			</button>
			<button
				type="button"
				class="btn fill"
				disabled={p.bad || p.disabled}
				onClick={async () => {
					p.setSaving(true);
					await saveDraft(p.name, p.editing, p.rooms);
					p.setSaving(false);
				}}
			>
				{p.saving ? "Saving…" : "Save"}
			</button>
		</section>
	);
}
// The ⋯ menu next to the profile picker.
export function ProfileMenu(p: {
	name: string;
	rooms: string[];
	disabled: boolean;
}) {
	const open = openMenu.value === "profile" && !p.disabled;
	const pick = (s: Sheet) => () => {
		openMenu.value = null;
		profileSheet.value = s;
	};
	const used = p.rooms.map(roomName).join(", ");
	return (
		<div class="menu-wrap">
			<button
				type="button"
				class="icon-btn"
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls="menu-profile"
				aria-label="Profile actions"
				title={p.disabled ? "Save or revert first" : undefined}
				disabled={p.disabled}
				onClick={() => {
					openMenu.value = open ? null : "profile";
				}}
			>
				<Icon k="more" />
			</button>
			<div class="menu" role="menu" id="menu-profile" hidden={!open}>
				<button type="button" role="menuitem" onClick={pick("new")}>
					<Icon k="plus" />
					<span class="mi">
						<b>New profile</b>
					</span>
					<span />
				</button>
				<button type="button" role="menuitem" onClick={pick("duplicate")}>
					<Icon k="copy" />
					<span class="mi">
						<b>Duplicate {p.name}</b>
					</span>
					<span />
				</button>
				<button type="button" role="menuitem" onClick={pick("rename")}>
					<Icon k="edit" />
					<span class="mi">
						<b>Rename {p.name}</b>
						<span>Rooms follow it</span>
					</span>
					<span />
				</button>
				<hr />
				<button
					type="button"
					role="menuitem"
					class={p.rooms.length ? undefined : "danger"}
					aria-disabled={p.rooms.length ? "true" : undefined}
					onClick={pick("delete")}
				>
					<Icon k="trash" />
					<span class="mi">
						<b>Delete {p.name}</b>
						<span>
							{p.rooms.length ? `Used by ${used}` : "No rooms use it"}
						</span>
					</span>
					<span />
				</button>
			</div>
		</div>
	);
}

function NameSheet(p: {
	icon: string;
	title: string;
	sub: string;
	start: string;
	ok: string;
	taken: string[];
	from?: string[];
	foot: string;
	onSubmit: (name: string, from: string | null) => Promise<unknown>;
	onClose: () => void;
}) {
	const [name, setName] = useState(p.start);
	const [from, setFrom] = useState<string | null>(null);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const problem = !name
		? ""
		: p.taken.includes(name)
			? `There’s already a profile called ${name}.`
			: NAME.test(name)
				? ""
				: "Use lower case letters, numbers and dashes.";
	const shown = problem || error;
	async function submit(e: Event) {
		e.preventDefault();
		if (problem || !name) return;
		setBusy(true);
		try {
			await p.onSubmit(name, from);
			p.onClose();
		} catch (err) {
			setError(
				err instanceof WriteError
					? (err.issues[0]?.message ?? err.message)
					: "Couldn’t save. Try again.",
			);
		} finally {
			setBusy(false);
		}
	}
	return (
		<form onSubmit={submit}>
			<Head
				icon={
					<span class="ico-lg">
						<Icon k={p.icon} />
					</span>
				}
				title={p.title}
				sub={p.sub}
				onClose={p.onClose}
			/>
			<label class="fld">
				<span>Name</span>
				<input
					type="text"
					value={name}
					autocapitalize="none"
					spellcheck={false}
					aria-invalid={shown ? "true" : undefined}
					aria-describedby={shown ? "name-err" : "name-help"}
					onInput={(e) => {
						setName(e.currentTarget.value.trim());
						setError("");
					}}
				/>
			</label>
			{shown ? (
				<p class="note warn" id="name-err">
					<Icon k="late" />
					<span>{shown}</span>
				</p>
			) : (
				<p class="faint foot" id="name-help">
					Lower case letters, numbers and dashes. It’s the profile’s key in{" "}
					<code>config.json</code>.
				</p>
			)}
			{p.from ? (
				<label class="fld">
					<span>Start from</span>
					<select
						value={from ?? ""}
						onChange={(e) => setFrom(e.currentTarget.value || null)}
					>
						<option value="">Defaults</option>
						{p.from.map((k) => (
							<option key={k} value={k}>
								{k}
							</option>
						))}
					</select>
				</label>
			) : null}
			{p.foot ? <p class="faint foot">{p.foot}</p> : null}
			<div class="sheet-actions">
				<button type="button" class="btn" onClick={p.onClose}>
					Cancel
				</button>
				<button
					type="submit"
					class="btn fill"
					disabled={busy || !name || !!problem}
				>
					{p.ok}
				</button>
			</div>
		</form>
	);
}

function DeleteSheet(p: {
	name: string;
	rooms: string[];
	fromConfig: boolean;
	onDone: () => void;
	onClose: () => void;
}) {
	const [error, setError] = useState("");
	const head = (title: string, sub: string) => (
		<Head
			icon={
				<span class="ico-lg">
					<Icon k="trash" />
				</span>
			}
			title={title}
			sub={sub}
			onClose={p.onClose}
		/>
	);
	if (p.rooms.length) {
		const n = p.rooms.length;
		return (
			<>
				{head(
					`Can’t delete ${p.name} yet`,
					`${n} room${n === 1 ? " uses" : "s use"} it`,
				)}
				<p class="help">
					Give {n === 1 ? "this room" : "these rooms"} another profile first,
					from the room’s menu on Status.
				</p>
				<ul class="match">
					{p.rooms.map((r) => (
						<li class="mrow plain" key={r}>
							<span class="name">{roomName(r)}</span>
							<button
								type="button"
								class="btn quiet"
								onClick={() => {
									profileSheet.value = null;
									location.hash = "#/status";
									openMenu.value = r;
								}}
							>
								Change on Status
							</button>
						</li>
					))}
				</ul>
				<div class="sheet-actions">
					<button type="button" class="btn" onClick={p.onClose}>
						Close
					</button>
				</div>
			</>
		);
	}
	return (
		<>
			{head(`Delete ${p.name}?`, "No rooms use it")}
			<p class="help">
				{p.fromConfig
					? `${p.name} is in config.json. Deleting it here hides it from Gnomon; Reset in Settings brings it back.`
					: `${p.name} was made here, so deleting it removes it for good.`}
			</p>
			{error ? (
				<p class="note warn">
					<Icon k="late" />
					<span>{error}</span>
				</p>
			) : null}
			<div class="sheet-actions">
				<button type="button" class="btn" onClick={p.onClose}>
					Cancel
				</button>
				<button
					type="button"
					class="btn danger"
					onClick={async () => {
						try {
							await deleteProfile(p.name);
							p.onDone();
						} catch (e) {
							setError(
								e instanceof WriteError
									? (e.issues[0]?.message ?? e.message)
									: "Couldn’t delete. Try again.",
							);
						}
					}}
				>
					Delete
				</button>
			</div>
		</>
	);
}

// The sheet the ⋯ menu opened, if any.
export function ProfileSheets(p: {
	name: string;
	names: string[];
	rooms: string[];
	fromConfig: boolean;
}) {
	const s = profileSheet.value;
	if (!s) return null;
	const close = () => {
		profileSheet.value = null;
	};
	const fallback = () =>
		document.querySelector<HTMLElement>('[aria-controls="menu-profile"]');
	const go = (name: string) => {
		picked.value = name;
		savedNote.value = "";
	};
	const used = p.rooms.map(roomName).join(", ");
	let body = null;
	if (s === "new")
		body = (
			<NameSheet
				icon="plus"
				title="New profile"
				sub="A curve you can give to any room"
				start=""
				ok="Create"
				taken={p.names}
				from={p.names}
				foot="It opens here to edit. No room uses it until you pick it in a room’s menu on Status."
				onSubmit={async (name, from) => {
					await createProfile(name, from);
					go(name);
				}}
				onClose={close}
			/>
		);
	else if (s === "duplicate")
		body = (
			<NameSheet
				icon="copy"
				title={`Duplicate ${p.name}`}
				sub="A copy of every setting, saved values included"
				start={`${p.name}-copy`}
				ok="Duplicate"
				taken={p.names}
				foot=""
				onSubmit={async (name) => {
					await createProfile(name, p.name);
					go(name);
				}}
				onClose={close}
			/>
		);
	else if (s === "rename")
		body = (
			<NameSheet
				icon="edit"
				title={`Rename ${p.name}`}
				sub={used ? `Used by ${used}` : "No rooms use it"}
				start={p.name}
				ok="Rename"
				taken={p.names.filter((n) => n !== p.name)}
				foot={`Rooms on ${p.name} move to the new name with it.${p.fromConfig ? " The rename is saved in Gnomon and shows up in Export config." : ""}`}
				onSubmit={async (name) => {
					if (name !== p.name) await renameProfile(p.name, name);
					go(name);
				}}
				onClose={close}
			/>
		);
	else
		body = (
			<DeleteSheet
				name={p.name}
				rooms={p.rooms}
				fromConfig={p.fromConfig}
				onDone={() => {
					close();
					picked.value = null;
				}}
				onClose={close}
			/>
		);
	return (
		<Dialog key={s} onClose={close} fallback={fallback} cls="small-sheet">
			{body}
		</Dialog>
	);
}
