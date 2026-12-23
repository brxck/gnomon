import { useRef, useState } from "preact/hooks";
import type { Settings } from "../../core/wake";
import type { Events } from "../status";
import { send } from "./api";
import { hhmm, roomName } from "./format";
import { Icon } from "./parts";
import type { Store } from "./store";
import "./wake.css";
type Wake = NonNullable<Events["room"]["wake"]>;
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
function detail(w: Wake, now: number) {
	const run = w.run;
	if (run?.status === "waking")
		return now < run.at
			? `in ${Math.ceil((run.at - now) / 60000)} min`
			: `into the curve by ${hhmm((Number(w.at?.slice(0, 2)) * 60 + Number(w.at?.slice(3)) + w.blendMinutes) % 1440)}`;
	if (!w.enabled) return "off";
	if (run?.status === "skipped") return `skipped · ${run.lit} on`;
	if (run?.status === "missed") return "missed · Gnomon off";
	const d = days.filter((_, i) => w.days.includes(i + 1));
	return `${w.selected.length} light${w.selected.length === 1 ? "" : "s"} · ${d.length === 7 ? "every day" : d.join(" ") === "Mon Tue Wed Thu Fri" ? "weekdays" : d.join(" ")}`;
}
export function nextWake(store: Store) {
	const list = [...store.rooms.values()]
		.map((r) => r.value)
		.flatMap(({ wake: w, id }) =>
			w?.next
				? [{ id, w, at: w.run?.status === "waking" ? w.run.at : w.next }]
				: [],
		);
	const first = list.sort((a, b) => a.at - b.at)[0];
	if (!first) return null;
	const { id: room, w: item } = first;
	const active = item.run?.status === "waking";
	const at = Number(item.at?.slice(0, 2)) * 60 + Number(item.at?.slice(3));
	const day = item.label === "today" ? 0 : item.label === "tomorrow" ? 1 : 2;
	return {
		label: `${roomName(room)} wake`,
		at,
		in: active ? detail(item, store.serviceNow()) : item.label,
		order: active ? -1 : day * 1440 + at,
	};
}
function toggle<T>(list: T[], v: T) {
	return list.includes(v) ? list.filter((x) => x !== v) : [...list, v];
}
export function WakeLine({
	store,
	id,
	lights,
	w,
}: {
	store: Store;
	id: string;
	lights: string[];
	w: Wake;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [message, set] = useState("");
	const busy = store.offline.value || message === "Saving…";
	const now = store.serviceNow();
	const held = w.selected.filter(
		(l) => store.lights.get(l)?.value.holds.length,
	).length;
	const active = w.run?.status === "waking";
	const rising = active && w.run && now < w.run.at;
	async function save(changes: Settings["changes"]) {
		set("Saving…");
		try {
			const result: Events["room"] = await send("PUT", "/api/wake", {
				room: id,
				changes,
			});
			const room = store.rooms.get(id);
			if (room) room.value = result;
			set(rising ? "Stopped for today" : "Saved");
		} catch {
			set("Couldn’t save wake");
		}
	}
	const control = (
		<button
			type="button"
			class="wake-switch"
			role="switch"
			aria-label={rising ? "Stop today’s wake" : "Enable wake"}
			aria-checked={w.enabled}
			disabled={busy}
			onClick={() => save({ enabled: !w.enabled })}
		/>
	);
	return (
		<>
			<div class="wake-line" data-on={w.enabled}>
				<button type="button" onClick={() => dialog.current?.showModal()}>
					<Icon k="sun" />
					<b>{active ? "Waking" : w.enabled ? "Wake" : "Wake off"}</b>
					<time>{w.at ?? "Set time"}</time>
					{w.enabled && (
						<small>
							{detail(w, now)}
							{active && held > 0 ? ` · ${held} held` : ""}
						</small>
					)}
				</button>
				{control}
			</div>
			{active && w.run && (
				<progress
					class="wake-progress"
					max={w.rampMinutes + w.blendMinutes}
					value={w.rampMinutes + (now - w.run.at) / 60000}
				/>
			)}
			{message.startsWith("Could") && <p role="alert">{message}</p>}
			<dialog class="wake-edit" ref={dialog} aria-label="Edit wake">
				<header>
					<h2>
						<Icon k="sun" /> Wake
					</h2>
					<button
						aria-label="Close"
						type="button"
						onClick={() => dialog.current?.close()}
					>
						<Icon k="close" />
					</button>
				</header>
				<p>
					{roomName(id)} · Lights rise before the wake time, then follow the
					curve.
				</p>
				<section>
					<div>
						{active ? "Waking today" : "Wake enabled"}
						{control}
					</div>
				</section>
				<section>
					<label>
						Wake time
						<input
							type="text"
							aria-label="Wake time"
							placeholder="HH:MM"
							maxLength={5}
							value={w.at ?? ""}
							disabled={busy}
							onChange={(e) => {
								const v = e.currentTarget.value;
								if (/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) void save({ at: v });
								else set("Enter a 24-hour time, like 07:00");
							}}
						/>
					</label>
					<div>
						{days.map((d, i) => (
							<button
								type="button"
								key={d}
								disabled={
									busy || (w.days.length === 1 && w.days.includes(i + 1))
								}
								aria-pressed={w.days.includes(i + 1)}
								onClick={() => save({ days: toggle(w.days, i + 1) })}
							>
								{d}
							</button>
						))}
					</div>
				</section>
				<section>
					<h3>Lights</h3>
					{lights.map((l) => {
						const checked = w.selected.includes(l);
						const end = w.lights[l];
						return (
							<label key={l}>
								<input
									type="checkbox"
									checked={checked}
									disabled={busy || (checked && w.selected.length === 1)}
									onChange={() => save({ selected: toggle(w.selected, l) })}
								/>
								{l}
								<small>
									{checked
										? `to ${end?.brightnessPct ?? 100}%${end?.kelvin ? ` · ${end.kelvin} K` : ""}`
										: "—"}
								</small>
							</label>
						);
					})}
				</section>
				<details>
					<summary>Advanced</summary>
					<p>Configured in config.json</p>
					{(
						[
							"rampMinutes",
							"blendMinutes",
							"startKelvin",
							"lateMinutes",
						] as const
					).map((k) => (
						<p key={k}>
							<code>{k}</code> · {w[k]} {k === "startKelvin" ? "K" : "min"}
						</p>
					))}
				</details>
				<output>
					{message} {message && w.next ? " · " : ""}
					{w.next && `Next wake ${w.label} at ${w.at}`}
				</output>
			</dialog>
		</>
	);
}
