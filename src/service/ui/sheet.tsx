// The light sheet and the Match colours sheet. A bottom sheet on a phone
// and a side panel on desktop, both from gnomon.css.
import type { Signal } from "@preact/signals";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
	type Calibration,
	correctionAt,
	LEVEL_MIN_PCT,
	nearestAnchor,
	pointFor,
	same,
	summary,
	TINT_LIMIT,
} from "../../core/calibration";
import { whiteRange } from "../../core/xy";
import type { Calibrator, Write } from "./calibrate";
import { lastSent } from "./calibrate";
import {
	calibrated,
	calibrationLimit,
	canWhiteViaColour,
	clockSeconds,
	clockTime,
	fmtK,
	hasColour,
	hhmm,
	holdSource,
	K,
	kelvinRGB,
	type Light,
	offsetWord,
	pct,
	pointText,
	roomName,
	row,
	signed,
	span,
	tintWord,
} from "./format";
import { Icon, St, Swatch } from "./parts";
import { closeSheet, route, sheet } from "./route";
import { LightStrip } from "./status";
import type { Store } from "./store";
import { Axis } from "./strip";

const RANGE = 1000;
const STEP = 25;
const FOCUSABLE =
	'a[href],button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])';

// The dialog shell: focus moves in and is trapped, Escape and a downward
// swipe close it, and focus goes back to where it came from.
export function Dialog(p: {
	onClose: () => void;
	fallback: () => HTMLElement | null;
	children: ComponentChildren;
	// "small-sheet" for a short one, such as a name or a confirmation.
	cls?: string;
}) {
	const ref = useRef<HTMLElement>(null);
	const [opener] = useState(() =>
		document.activeElement instanceof HTMLElement
			? document.activeElement
			: null,
	);
	const drag = useRef<{ y: number; dy: number } | null>(null);
	const scrim = useRef<HTMLDivElement>(null);
	const close = useRef(p.onClose);
	close.current = p.onClose;
	// Tapping outside closes; keyboard users have Escape and the button.
	// Touch listeners are added directly, as passive ones.
	useEffect(() => {
		const el = scrim.current;
		const sheetEl = ref.current;
		const onClick = () => close.current();
		el?.addEventListener("click", onClick);
		const passive = { passive: true };
		sheetEl?.addEventListener("touchstart", touchStart, passive);
		sheetEl?.addEventListener("touchmove", touchMove, passive);
		sheetEl?.addEventListener("touchend", touchEnd, passive);
		sheetEl?.addEventListener("touchcancel", touchEnd, passive);
		return () => {
			el?.removeEventListener("click", onClick);
			sheetEl?.removeEventListener("touchstart", touchStart);
			sheetEl?.removeEventListener("touchmove", touchMove);
			sheetEl?.removeEventListener("touchend", touchEnd);
			sheetEl?.removeEventListener("touchcancel", touchEnd);
		};
	}, []);
	useEffect(() => {
		ref.current
			?.querySelector<HTMLElement>(".sheet-head .icon-btn")
			?.focus({ preventScroll: true });
		const overflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.body.style.overflow = overflow;
			// The opener may be gone or hidden (a closed menu's item).
			opener?.focus({ preventScroll: true });
			if (!opener || document.activeElement !== opener)
				p.fallback()?.focus({ preventScroll: true });
		};
	}, []);
	function keydown(e: KeyboardEvent) {
		if (e.key === "Escape") {
			e.stopPropagation();
			p.onClose();
			return;
		}
		const el = ref.current;
		if (e.key !== "Tab" || !el) return;
		const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
		const first = items[0];
		const last = items.at(-1);
		if (!first || !last) return;
		if (e.shiftKey && document.activeElement === first) {
			e.preventDefault();
			last.focus();
		} else if (!e.shiftKey && document.activeElement === last) {
			e.preventDefault();
			first.focus();
		}
	}
	// Swipe down from the top of the bottom sheet to close it. Not on the
	// slider, and not on desktop, where it's a side panel.
	function touchStart(e: TouchEvent) {
		const el = ref.current;
		const t = e.touches[0];
		if (
			!el ||
			!t ||
			el.scrollTop > 0 ||
			!matchMedia("(max-width: 899px)").matches ||
			(e.target instanceof Element && e.target.closest("input"))
		)
			return;
		drag.current = { y: t.clientY, dy: 0 };
	}
	function touchMove(e: TouchEvent) {
		const d = drag.current;
		const t = e.touches[0];
		const el = ref.current;
		if (!d || !t || !el) return;
		d.dy = Math.max(0, t.clientY - d.y);
		el.style.transform = d.dy ? `translateY(${d.dy}px)` : "";
	}
	function touchEnd() {
		const d = drag.current;
		drag.current = null;
		if (!d) return;
		if (d.dy > 90) close.current();
		else if (ref.current) ref.current.style.transform = "";
	}
	return (
		<>
			<div class="scrim" ref={scrim} />
			<aside
				ref={ref}
				class={p.cls ? `sheet ${p.cls}` : "sheet"}
				role="dialog"
				aria-modal="true"
				aria-labelledby="sheet-h"
				onKeyDown={keydown}
			>
				{p.children}
			</aside>
		</>
	);
}

export function Head(p: {
	icon: ComponentChildren;
	title: string;
	sub: string;
	onClose: () => void;
}) {
	return (
		<div class="sheet-head">
			{p.icon}
			<div>
				<h2 id="sheet-h">{p.title}</h2>
				{p.sub ? <p class="faint">{p.sub}</p> : null}
			</div>
			<button
				type="button"
				class="icon-btn"
				aria-label="Close"
				onClick={p.onClose}
			>
				<Icon k="close" />
			</button>
		</div>
	);
}

const axisName = { brightnessPct: "Brightness", kelvin: "Colour" } as const;
const kind = (l: Light) =>
	!hasColour(l)
		? "Brightness only"
		: l.caps.colourModes.some((m) => m === "xy" || m === "hs")
			? "Colour bulb"
			: "Colour temperature bulb";
// Close enough that the light has taken the value: within a few mireds.
const landed = (a: number | undefined, b: number) =>
	a !== undefined && Math.abs(1e6 / a - 1e6 / b) <= 3;
const failedWrite = (w: Write | null) =>
	w === null || w === "reset" ? "the reset" : `${pointText(w)} at ${K(w.atK)}`;
// The anchor a light's controls correct: the one nearest its curve now.
const anchorOf = (l: Light) => nearestAnchor(l.target.kelvin, l.anchorsK);
const warmthOf = (c: Calibration, atK: number) => pointFor(atK, c).warmthK ?? 0;

function LiveLine(p: {
	l: Light;
	cal: Calibrator;
	gets: number;
	held: number | undefined;
}) {
	const c = p.cal.cal(p.l.id).value;
	const [, redraw] = useState(0);
	const confirmed =
		c.last !== null &&
		same(p.l.calibration, c.last) &&
		landed(p.l.reported?.kelvin, p.l.desired.kelvin);
	const waiting = c.phase === "sent" && !confirmed && p.l.reported?.on;
	// Stop showing "Sending" if the light never reports.
	useEffect(() => {
		if (!waiting) return;
		const t = setTimeout(
			() => redraw((n) => n + 1),
			10500 - (Date.now() - c.at),
		);
		return () => clearTimeout(t);
	}, [waiting, c.at]);
	let body: ComponentChildren = null;
	if (p.held !== undefined)
		body = (
			<>
				<Icon k="hold" />
				<span>
					Colour is held at {K(p.held)}, so you won’t see a change until the
					hold ends
				</span>
			</>
		);
	else if (c.phase === "error")
		body = (
			<>
				<Icon k="bad" />
				<span>
					Couldn’t save {failedWrite(c.failed)} ({c.error}).{" "}
					<button
						type="button"
						class="btn quiet inline"
						onClick={() => p.cal.retry(p.l.id)}
					>
						Retry
					</button>
				</span>
			</>
		);
	else if (c.phase === "sent" && !p.l.reported?.on)
		body = (
			<>
				<Icon k="off" />
				<span>Off · saved, and staged for when it turns on</span>
			</>
		);
	else if (c.phase === "sent" && confirmed)
		body = (
			<>
				<Icon k="ok" />
				<span>Sent · the light now gets {K(p.gets)}</span>
			</>
		);
	else if (c.phase === "sent" && Date.now() - c.at > 10000)
		body = (
			<>
				<Icon k="waiting" />
				<span>Saved · waiting for the light to report {K(p.gets)}</span>
			</>
		);
	else if (c.phase !== "idle")
		body = (
			<>
				<span class="spin" aria-hidden="true" />
				<span>Sending {K(p.gets)}…</span>
			</>
		);
	return (
		<p class="live" aria-live="polite">
			{body}
		</p>
	);
}

// " · magenta 3 · 90%" after what the light gets, where set and sent.
function deviceNote(c: Calibration, k: number, tinted: boolean) {
	const { tint, levelPct } = correctionAt(k, c);
	return [
		tinted && Math.round(tint) ? tintWord(tint).toLowerCase() : "",
		Math.round(levelPct) !== 100 ? pct(levelPct) : "",
	]
		.filter(Boolean)
		.map((s) => ` · ${s}`)
		.join("");
}

// Tint and brightness at an anchor, under the warmth stepper. Tint only
// reaches a light that sends white as colour.
export function DeviceRows(p: {
	l: Light;
	cal: Calibrator;
	atK: number;
	disabled: boolean;
	// Labels name the light, for rows in a list of lights.
	named?: boolean;
}) {
	const { l, cal, atK } = p;
	const point = pointFor(atK, cal.calibration(l));
	const tint = point.tint ?? 0;
	const level = point.levelPct ?? 100;
	const tintable = cal.whiteOn(l);
	const who = p.named ? `${l.id} ` : "";
	const label = (s: string) => (p.named ? s.toLowerCase() : s);
	return (
		<ul class="axes">
			<li class={tintable ? "mrow prow" : "mrow prow off"}>
				<span class="name">
					Tint
					<small>
						{tintable ? (
							"Green or magenta"
						) : canWhiteViaColour(l) ? (
							<>
								Needs{" "}
								<button
									type="button"
									class="btn quiet inline"
									onClick={() =>
										document
											.getElementById(`via-${l.id}`)
											?.scrollIntoView({ block: "center", behavior: "smooth" })
									}
								>
									White via colour
								</button>
							</>
						) : (
							"Needs a colour light"
						)}
					</small>
				</span>
				<span class="v">{tintable ? <b>{tintWord(tint)}</b> : "—"}</span>
				<span class="mini-step">
					<button
						type="button"
						class="btn sq"
						aria-label={`${who}${label("Greener")} at ${K(atK)}`}
						disabled={p.disabled || !tintable || tint >= TINT_LIMIT}
						onClick={() => cal.setTint(l, atK, tint + 1)}
					>
						<Icon k="minus" />
					</button>
					<button
						type="button"
						class="btn sq"
						aria-label={`${who}${label("More magenta")} at ${K(atK)}`}
						disabled={p.disabled || !tintable || tint <= -TINT_LIMIT}
						onClick={() => cal.setTint(l, atK, tint - 1)}
					>
						<Icon k="plus" />
					</button>
				</span>
			</li>
			<li class="mrow prow">
				<span class="name">
					Brightness
					<small>Of what the curve asks</small>
				</span>
				<span class="v">
					<b>{pct(level)}</b>
				</span>
				<span class="mini-step">
					<button
						type="button"
						class="btn sq"
						aria-label={`${who}${label("Dimmer")} at ${K(atK)}`}
						disabled={p.disabled || level <= LEVEL_MIN_PCT}
						onClick={() => cal.setLevel(l, atK, level - 5)}
					>
						<Icon k="minus" />
					</button>
					<button
						type="button"
						class="btn sq"
						aria-label={`${who}${label("Brighter")} at ${K(atK)}`}
						disabled={p.disabled || level >= 100}
						onClick={() => cal.setLevel(l, atK, level + 5)}
					>
						<Icon k="plus" />
					</button>
				</span>
			</li>
		</ul>
	);
}

function CalibrationSection(p: {
	store: Store;
	cal: Calibrator;
	l: Light;
	peers: number;
}) {
	const { l, cal } = p;
	const disabled = p.store.offline.value;
	if (!hasColour(l))
		return (
			<section class="sec">
				<h3>Colour calibration</h3>
				<p class="faint">Brightness-only light. Nothing to calibrate.</p>
			</section>
		);
	const calib = cal.calibration(l);
	const atK = anchorOf(l);
	const off = warmthOf(calib, atK);
	const range = whiteRange(l.caps);
	const curve = l.target.kelvin;
	const held = l.holds.find((h) => h.axis === "kelvin")?.value;
	const gets = held ?? calibrated(curve, calib, range);
	const limit =
		held === undefined ? calibrationLimit(curve, calib, range) : null;
	const cfg = l.calibrationConfig;
	const saved = l.saved && cal.cal(l.id).value.phase !== "sending";
	const pos =
		((Math.max(-RANGE, Math.min(RANGE, off)) + RANGE) / (2 * RANGE)) * 100;
	return (
		<section class="sec cal-sec" id="cal">
			<div class="sec-head">
				<h3>Colour calibration</h3>
				<span class="faint">{offsetWord(off)}</span>
			</div>
			<div
				class="split"
				role="img"
				aria-label={`Curve ${K(curve)}, light gets ${K(gets)}`}
			>
				<span style={{ background: kelvinRGB(curve) }} />
				<span style={{ background: kelvinRGB(gets) }} />
			</div>
			<div class="split-lbl">
				<span>
					Curve <b>{K(curve)}</b>
				</span>
				<span>
					Light gets <b>{K(gets)}</b>
					{deviceNote(calib, curve, cal.whiteOn(l))}
				</span>
			</div>
			<div class="stepper">
				<button
					type="button"
					class="btn"
					aria-label={`Warmer by ${STEP} K at ${K(atK)}`}
					disabled={disabled || off <= -RANGE}
					onClick={() => cal.setWarmth(l, atK, off - STEP)}
				>
					<Icon k="minus" />
					Warmer
				</button>
				<output aria-live="polite">
					<b>{signed(off)}</b>
					<span>at {K(atK)}</span>
				</output>
				<button
					type="button"
					class="btn"
					aria-label={`Cooler by ${STEP} K at ${K(atK)}`}
					disabled={disabled || off >= RANGE}
					onClick={() => cal.setWarmth(l, atK, off + STEP)}
				>
					Cooler
					<Icon k="plus" />
				</button>
			</div>
			<input
				class="cal-range"
				type="range"
				min={-RANGE}
				max={RANGE}
				step={STEP}
				value={off}
				disabled={disabled}
				aria-label={`Colour offset at ${K(atK)}`}
				aria-valuetext={signed(off)}
				style={{ "--pos": `${pos}%` }}
				onInput={(e) => cal.setWarmth(l, atK, Number(e.currentTarget.value))}
			/>
			<div class="range-ends">
				<span>Warmer</span>
				<span>0</span>
				<span>Cooler</span>
			</div>
			<DeviceRows l={l} cal={cal} atK={atK} disabled={disabled} />
			<LiveLine l={l} cal={cal} gets={gets} held={held} />
			{limit ? (
				<p class="note warn">
					<Icon k="late" />
					<span>
						At this bulb’s {limit.end}, {K(limit.gets)}. The full correction
						returns once the target is{" "}
						{limit.end === "warmest" ? "above" : "below"} {K(limit.returns)}.
					</span>
				</p>
			) : null}
			<div class="cfg">
				<span>
					Config <code>calibration</code>{" "}
					<b>
						{Object.keys(cfg).length ? summary(cfg, (n) => signed(n)) : "none"}
					</b>
					{saved && !same(calib, cfg) ? " · saved value in use" : ""}
				</span>
				<button
					type="button"
					class="btn quiet"
					disabled={disabled || (!l.saved && same(calib, cfg))}
					onClick={() => cal.reset(l)}
				>
					Reset
				</button>
			</div>
			<WhiteVia store={p.store} cal={cal} l={l} />
			{p.peers > 1 ? (
				<a
					class="more-link"
					href={`#/status/match/${encodeURIComponent(l.room)}`}
				>
					<Icon k="tune" />
					Match with the other {roomName(l.room)} lights
				</a>
			) : null}
		</section>
	);
}

// Send white as an xy colour instead of a colour temperature. Only for
// lights that can take it; config's ctVia is the default.
export function WhiteVia(p: { store: Store; cal: Calibrator; l: Light }) {
	const { l, cal } = p;
	if (!canWhiteViaColour(l)) return null;
	const on = cal.whiteOn(l);
	const w = cal.white(l.id).value;
	const extend = l.caps.extendWhite ?? false;
	const toggle = (
		name: string,
		hint: string,
		checked: boolean,
		options: import("../../core/config").WhiteOptions,
	) => (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			disabled={p.store.offline.value || w.phase === "sending"}
			onClick={() => cal.setWhite(l.id, on ? "xy" : "ct", options)}
		>
			<span class="mi">
				<b>{name}</b>
				<span>{hint}</span>
			</span>
			<span class={`box${checked ? " on" : ""}`} aria-hidden="true">
				{checked ? <Icon k="check" /> : null}
			</span>
		</button>
	);
	return (
		<div class="via" id={`via-${l.id}`}>
			<button
				type="button"
				role="switch"
				aria-checked={on}
				disabled={p.store.offline.value || w.phase === "sending"}
				onClick={() => cal.setWhite(l.id, on ? "ct" : "xy")}
			>
				<span class="mi">
					<b>White via colour</b>
					<span>For strips whose white looks off</span>
				</span>
				<span class={`box${on ? " on" : ""}`} aria-hidden="true">
					{on ? <Icon k="check" /> : null}
				</span>
			</button>
			{!on &&
				l.caps.colourModes.includes("ct") &&
				toggle(
					"Extend white range",
					"Use colour beyond native limits",
					extend,
					{ extendWhite: !extend },
				)}
			{(on || extend) &&
				toggle(
					"Redder whites",
					"Below 3,000 K in colour mode",
					l.caps.redderWhites ?? true,
					{ redderWhites: !(l.caps.redderWhites ?? true) },
				)}
			{w.phase === "error" ? (
				<p class="live" aria-live="polite">
					<Icon k="bad" />
					<span>Couldn’t save ({w.error})</span>
				</p>
			) : null}
		</div>
	);
}

function Values(p: { l: Light; gets: number; calibrated: boolean }) {
	const { l, gets } = p;
	const colour = hasColour(l);
	const hb = l.holds.find((h) => h.axis === "brightnessPct");
	const hk = l.holds.find((h) => h.axis === "kelvin");
	const off = l.status === "off" || l.status === "staged";
	const gone = l.status === "offline" || l.status === "waiting";
	const b = off ? "Off" : pct(hb?.value ?? l.desired.brightnessPct);
	const k = colour ? K(gets) : "—";
	return (
		<table class="vt" aria-label="Curve and light values">
			<thead>
				<tr>
					<td />
					<th scope="col">Curve</th>
					<th scope="col">{off ? "Staged" : "Light"}</th>
				</tr>
			</thead>
			<tbody>
				<tr>
					<th scope="row">Brightness</th>
					<td class="v">{pct(l.target.brightnessPct)}</td>
					<td class="v">{gone ? "—" : hb ? <em>{b}</em> : b}</td>
				</tr>
				<tr>
					<th scope="row">Colour</th>
					<td class="v">{colour ? K(l.target.kelvin) : "—"}</td>
					<td class="v">
						{gone ? "—" : hk ? <em>{k}</em> : k}
						{!(hk || gone) && colour && p.calibrated ? (
							<>
								{" "}
								<Icon k="cal" label="calibrated" />
							</>
						) : null}
					</td>
				</tr>
			</tbody>
		</table>
	);
}

function Hold({ l, offset }: { l: Light; offset: number }) {
	if (!l.holds.length) return null;
	const until = Math.min(...l.holds.map((h) => h.until ?? Infinity));
	return (
		<section class="sec">
			<h3>Hold</h3>
			<dl class="kv">
				{l.holds.map((h) => (
					<Fragment key={h.axis}>
						<dt>{axisName[h.axis]}</dt>
						<dd>
							Held at {h.axis === "kelvin" ? K(h.value) : pct(h.value)}{" "}
							<span class="faint">
								{[
									h.since != null ? `since ${clockTime(h.since, offset)}` : "",
									holdSource(h),
								]
									.filter(Boolean)
									.join(" · ")}
							</span>
						</dd>
					</Fragment>
				))}
				<dt>Releases</dt>
				<dd>
					When the light is turned off
					{Number.isFinite(until) ? (
						<span class="faint"> · or at {clockTime(until, offset)}</span>
					) : null}
				</dd>
			</dl>
		</section>
	);
}

// The same strip as the desktop row, larger, with its axis and key. This
// is where a phone sees a light's day.
function Today({ store, id }: { store: Store; id: string }) {
	const minute = store.house.value?.minute;
	if (minute === undefined || !store.day.value) return null;
	return (
		<section class="sec">
			<div class="sec-head">
				<h3>Today</h3>
				<span class="faint">reported until {hhmm(minute)}, then the curve</span>
			</div>
			<div class="sheet-strip">
				<LightStrip store={store} id={id} cls="tall" />
				<Axis labels="sparse" />
			</div>
			<ul class="strip-key">
				<li>
					<i class="k-bar" />
					Reported
				</li>
				<li>
					<i class="k-tgt" />
					Curve
				</li>
				<li>
					<i class="k-held" />
					Held
				</li>
				<li>
					<i class="k-tick" />
					Switch
				</li>
			</ul>
		</section>
	);
}

function LightSheet(p: {
	store: Store;
	cal: Calibrator;
	light: Signal<Light>;
	onClose: () => void;
}) {
	const l = p.light.value;
	const offset = p.store.offset.value;
	const v = row(l, offset);
	const colour = hasColour(l);
	const calib = p.cal.calibration(l);
	const gets =
		l.holds.find((h) => h.axis === "kelvin")?.value ??
		calibrated(l.target.kelvin, calib, whiteRange(l.caps));
	const peers = (
		p.store.layout.value.find((r) => r.id === l.room)?.lights ?? []
	).filter((id) => {
		const x = p.store.lights.get(id)?.peek();
		return x && hasColour(x);
	}).length;
	const [low, high] = whiteRange(l.caps);
	return (
		<>
			<Head
				icon={<Swatch k={l.reported?.on && colour ? gets : null} cls="lg" />}
				title={l.id}
				sub={[
					roomName(l.room),
					l.model ?? kind(l),
					colour ? `${fmtK(low)}–${fmtK(high)}\u00a0K` : "",
				]
					.filter(Boolean)
					.join(" · ")}
				onClose={p.onClose}
			/>
			<p class="sheet-st">
				<St kind={v.status} word={v.word} more={v.more} />
			</p>
			<Values l={l} gets={gets} calibrated={Object.keys(calib).length > 0} />
			<Today store={p.store} id={l.id} />
			<Hold l={l} offset={offset} />
			<CalibrationSection store={p.store} cal={p.cal} l={l} peers={peers} />
			<p class="faint foot">
				{l.lastReport != null
					? `Last report ${clockSeconds(l.lastReport, offset)}`
					: "No report yet"}{" "}
				· <a href="#/timeline">today’s timeline</a>
			</p>
		</>
	);
}

function MatchRow(p: { store: Store; cal: Calibrator; id: string }) {
	const l = p.store.lights.get(p.id)?.value;
	if (!l) return null;
	if (!hasColour(l))
		return (
			<li class="mrow dim">
				<Swatch k={null} />
				<span class="name">{l.id}</span>
				<span class="st-more">brightness only</span>
			</li>
		);
	const calib = p.cal.calibration(l);
	const atK = anchorOf(l);
	const off = warmthOf(calib, atK);
	const on = l.available && !!l.reported?.on;
	const gets =
		l.holds.find((h) => h.axis === "kelvin")?.value ??
		calibrated(l.target.kelvin, calib, whiteRange(l.caps));
	const disabled = !on || p.store.offline.value;
	return (
		<li class={on ? "mrow" : "mrow dim"}>
			<Swatch k={on ? gets : null} cls="md" />
			<span class="name">
				{l.id}
				<small>
					{!l.available
						? "Offline"
						: on
							? `Gets ${K(gets)}`
							: "Off · turn on to compare"}
				</small>
			</span>
			<span class={off ? "v on" : "v"}>{signed(off)}</span>
			<span class="mini-step">
				<button
					type="button"
					class="btn sq"
					aria-label={`${l.id} warmer`}
					disabled={disabled || off <= -RANGE}
					onClick={() => p.cal.setWarmth(l, atK, off - STEP)}
				>
					<Icon k="minus" />
				</button>
				<button
					type="button"
					class="btn sq"
					aria-label={`${l.id} cooler`}
					disabled={disabled || off >= RANGE}
					onClick={() => p.cal.setWarmth(l, atK, off + STEP)}
				>
					<Icon k="plus" />
				</button>
			</span>
		</li>
	);
}

function MatchLive(p: { store: Store; cal: Calibrator; ids: string[] }) {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const t = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(t);
	}, []);
	const cals = p.ids.map((id) => [id, p.cal.cal(id).value] as const);
	const failed = cals.find(([, c]) => c.phase === "error");
	const sending = cals.find(([, c]) => c.phase === "sending");
	const last = lastSent.value;
	let body: ComponentChildren = null;
	if (failed) {
		const [id, c] = failed;
		body = (
			<>
				<Icon k="bad" />
				<span>
					Couldn’t save {id} ({c.error}).{" "}
					<button
						type="button"
						class="btn quiet inline"
						onClick={() => p.cal.retry(id)}
					>
						Retry
					</button>
				</span>
			</>
		);
	} else if (sending)
		body = (
			<>
				<span class="spin" aria-hidden="true" />
				<span>Sending {sending[0]}…</span>
			</>
		);
	else if (last && p.ids.includes(last.id))
		body = (
			<>
				<Icon k="ok" />
				<span>
					Saved as you go · {last.id} sent{" "}
					{now - last.at < 60000
						? `${Math.max(0, Math.round((now - last.at) / 1000))} s`
						: span((now - last.at) / 60000)}{" "}
					ago
				</span>
			</>
		);
	return (
		<p class="live" aria-live="polite">
			{body}
		</p>
	);
}

function MatchSheet(p: {
	store: Store;
	cal: Calibrator;
	room: string;
	onClose: () => void;
}) {
	const ids = p.store.layout.value.find((r) => r.id === p.room)?.lights ?? [];
	const lights = ids.flatMap((id) => p.store.lights.get(id)?.value ?? []);
	const first = lights.find((l) => hasColour(l));
	const asked = first?.target.kelvin;
	const anchor = first && anchorOf(first);
	return (
		<>
			<Head
				icon={
					<span class="ico-lg">
						<Icon k="tune" />
					</span>
				}
				title="Match colours"
				sub={`${roomName(p.room)}${asked ? ` · all lights asked for ${K(asked)}` : ""}`}
				onClose={p.onClose}
			/>
			<p class="help">
				Look at the lights together. Nudge any that look off until they match.
				Each step is 25 K and is sent straight away.
			</p>
			<ul class="match">
				{ids.map((id) => (
					<MatchRow key={id} store={p.store} cal={p.cal} id={id} />
				))}
			</ul>
			<MatchLive store={p.store} cal={p.cal} ids={ids} />
			<p class="faint foot">
				Each light is corrected at the anchor nearest the curve
				{anchor ? `, ${K(anchor)}` : ""}. Between anchors, Gnomon blends the
				corrections. Colour holds are left alone.
			</p>
		</>
	);
}

export function Sheets({ store, cal }: { store: Store; cal: Calibrator }) {
	const s = sheet.value;
	if (!s || route.value !== "status" || !store.loaded.value) return null;
	const close = () => {
		closeSheet();
		cal.forget();
	};
	if (s.kind === "light") {
		const light = store.lights.get(s.id);
		if (!light) return null;
		return (
			<Dialog
				key={`light-${s.id}`}
				onClose={close}
				fallback={() =>
					document.querySelector<HTMLElement>(
						`[data-light="${CSS.escape(s.id)}"]`,
					)
				}
			>
				<LightSheet store={store} cal={cal} light={light} onClose={close} />
			</Dialog>
		);
	}
	if (!store.rooms.has(s.room)) return null;
	return (
		<Dialog
			key={`match-${s.room}`}
			onClose={close}
			fallback={() =>
				document.querySelector<HTMLElement>(
					`[aria-controls="menu-${CSS.escape(s.room)}"]`,
				)
			}
		>
			<MatchSheet store={store} cal={cal} room={s.room} onClose={close} />
		</Dialog>
	);
}
