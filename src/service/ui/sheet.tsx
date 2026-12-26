// The light sheet and the Match colours sheet. A bottom sheet on a phone
// and a side panel on desktop, both from gnomon.css.
import type { Signal } from "@preact/signals";
import { type ComponentChildren, Fragment } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import {
	type Calibration,
	correctionAt,
	isNeutral,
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

const jumpToVia = (id: string) =>
	document
		.getElementById(`via-${id}`)
		?.scrollIntoView({ block: "center", behavior: "smooth" });

// Tint and brightness at an anchor, under the warmth stepper. Tint only
// reaches a light that sends white as colour.
export function DeviceRows(p: {
	l: Light;
	cal: Calibrator;
	atK: number;
	disabled: boolean;
	// For a row in a list of lights: labels name the light, the rows are
	// short, and warmth comes first.
	named?: boolean;
}) {
	const { l, cal, atK } = p;
	const point = pointFor(atK, cal.calibration(l));
	const warmth = point.warmthK ?? 0;
	const tint = point.tint ?? 0;
	const level = point.levelPct ?? 100;
	const tintable = cal.whiteOn(l);
	const who = p.named ? `${l.id} ` : "";
	const label = (s: string) => (p.named ? s.toLowerCase() : s);
	const hint = (s: ComponentChildren) => (p.named ? null : <small>{s}</small>);
	return (
		<ul class="axes">
			{p.named ? (
				<li class="mrow prow">
					<span class="name">Warmth</span>
					<span class="v">
						<b>{signed(warmth)}</b>
					</span>
					<span class="mini-step">
						<button
							type="button"
							class="btn sq"
							aria-label={`${who}warmer at ${K(atK)}`}
							disabled={p.disabled || warmth <= -RANGE}
							onClick={() => cal.setWarmth(l, atK, warmth - STEP)}
						>
							<Icon k="minus" />
						</button>
						<button
							type="button"
							class="btn sq"
							aria-label={`${who}cooler at ${K(atK)}`}
							disabled={p.disabled || warmth >= RANGE}
							onClick={() => cal.setWarmth(l, atK, warmth + STEP)}
						>
							<Icon k="plus" />
						</button>
					</span>
				</li>
			) : null}
			<li class={tintable ? "mrow prow" : "mrow prow off"}>
				<span class="name">
					Tint
					{tintable ? (
						hint("Green or magenta")
					) : (
						<small>
							{canWhiteViaColour(l) ? (
								<>
									Needs{" "}
									{p.named ? (
										// The switch is on the light's own sheet.
										<a href={`#/status/light/${encodeURIComponent(l.id)}`}>
											White via colour
										</a>
									) : (
										<button
											type="button"
											class="btn quiet inline"
											onClick={() => jumpToVia(l.id)}
										>
											White via colour
										</button>
									)}
								</>
							) : (
								"Needs a colour light"
							)}
						</small>
					)}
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
					{hint("Of what the curve asks")}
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

// Where the curve sits among the anchors, and so which corrections apply.
function anchorNote(k: number, anchors: readonly number[]) {
	const m = 1e6 / k;
	const near = anchors.find((a) => Math.abs(1e6 / a - m) < 0.5);
	const first = anchors[0],
		last = anchors[anchors.length - 1];
	const now = `The curve is at ${K(k)} now`;
	if (near !== undefined || first === undefined || last === undefined)
		return `${now}, so the light uses the ${K(near ?? k)} correction.`;
	if (k <= first)
		return `${now}, so the light uses the ${K(first)} correction.`;
	if (k >= last) return `${now}, so the light uses the ${K(last)} correction.`;
	const above = anchors.findIndex((a) => a > k);
	const below = anchors[above - 1];
	const next = anchors[above];
	return `${now}, so the light blends the ${fmtK(below ?? first)} and ${K(next ?? last)} corrections.`;
}
function PreviewError({ cal }: { cal: Calibrator }) {
	const e = cal.previewError.value;
	return e ? (
		<p class="live" aria-live="polite">
			<Icon k="bad" />
			<span>Couldn’t show it ({e})</span>
		</p>
	) : null;
}

// Show the anchor on this light alone, or go back to the curve.
function ShowButton(p: {
	l: Light;
	cal: Calibrator;
	atK: number;
	disabled: boolean;
}) {
	const { l, atK } = p;
	const showing = l.preview?.kelvin === atK;
	return (
		<button
			type="button"
			class="btn quiet show-btn"
			disabled={p.disabled || !l.available || !l.reported?.on}
			onClick={() => p.cal.preview({ light: l.id }, showing ? null : atK)}
		>
			<Icon k="preview" />
			{showing
				? `Showing ${K(atK)} · back to curve`
				: `Show ${K(atK)} on this light`}
		</button>
	);
}

// The anchors to correct at, with a dot on those already corrected.
function AnchorPicker(p: {
	anchors: number[];
	atK: number;
	corrected: number[];
	pick: (k: number) => void;
}) {
	if (p.anchors.length < 2) return null;
	return (
		<fieldset class="seg anchors">
			<legend class="sr">Correct at</legend>
			{p.anchors.map((a) => {
				const done = p.corrected.includes(a);
				return (
					<button
						type="button"
						key={a}
						aria-pressed={a === p.atK}
						aria-label={`${K(a)}${done ? ", corrected" : ""}`}
						onClick={() => p.pick(a)}
					>
						{done ? <span class="dot" aria-hidden="true" /> : null}
						{K(a)}
					</button>
				);
			})}
		</fieldset>
	);
}

function CalibrationSection(p: {
	store: Store;
	cal: Calibrator;
	l: Light;
	peers: number;
	// The anchor picked on this sheet, if any.
	atK: number | null;
	pick: (k: number) => void;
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
	const atK =
		p.atK !== null && l.anchorsK.includes(p.atK) ? p.atK : anchorOf(l);
	const off = warmthOf(calib, atK);
	const range = whiteRange(l.caps);
	const curve = l.target.kelvin;
	const held = l.holds.find((h) => h.axis === "kelvin")?.value;
	// What the light gets now, and what it gets at the anchor.
	const gets = held ?? calibrated(curve, calib, range);
	const there = calibrated(atK, calib, range);
	const limit =
		held === undefined ? calibrationLimit(curve, calib, range) : null;
	const cfg = l.calibrationConfig;
	const saved = l.saved && cal.cal(l.id).value.phase !== "sending";
	const corrected = l.anchorsK.filter(
		(a) => calib[a] && !isNeutral(calib[a] ?? {}),
	);
	const extra = deviceNote(calib, atK, cal.whiteOn(l));
	return (
		<section class="sec cal-sec" id="cal">
			<div class="sec-head">
				<h3>Colour calibration</h3>
				<span class="faint">
					{corrected.length
						? `${corrected.length} of ${l.anchorsK.length} corrected`
						: offsetWord(off)}
				</span>
			</div>
			<AnchorPicker
				anchors={l.anchorsK}
				atK={atK}
				corrected={corrected}
				pick={p.pick}
			/>
			<p class="anchor-note">{anchorNote(curve, l.anchorsK)}</p>
			<div
				class="split"
				role="img"
				aria-label={`Target ${K(atK)}, light gets ${K(there)}${extra}`}
			>
				<span style={{ background: kelvinRGB(atK) }} />
				<span style={{ background: kelvinRGB(there) }} />
			</div>
			<div class="split-lbl">
				<span>
					Target <b>{K(atK)}</b>
				</span>
				<span>
					Light gets <b>{K(there)}</b>
					{extra}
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
			<DeviceRows l={l} cal={cal} atK={atK} disabled={disabled} />
			<ShowButton l={l} cal={cal} atK={atK} disabled={disabled} />
			<PreviewError cal={cal} />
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
	const b = off
		? "Off"
		: pct(
				l.preview
					? l.desired.brightnessPct
					: (hb?.value ?? l.desired.brightnessPct),
			);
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
	const [picked, pick] = useState<number | null>(null);
	const colour = hasColour(l);
	const calib = p.cal.calibration(l);
	// A preview shows its anchor, corrected, over any hold.
	const gets = l.preview
		? l.desired.kelvin
		: (l.holds.find((h) => h.axis === "kelvin")?.value ??
			calibrated(l.target.kelvin, calib, whiteRange(l.caps)));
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
			<CalibrationSection
				store={p.store}
				cal={p.cal}
				l={l}
				peers={peers}
				atK={picked}
				pick={pick}
			/>
			<p class="faint foot">
				{l.lastReport != null
					? `Last report ${clockSeconds(l.lastReport, offset)}`
					: "No report yet"}{" "}
				· <a href="#/timeline">today’s timeline</a>
			</p>
		</>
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
	const { store, cal } = p;
	const ids = store.layout.value.find((r) => r.id === p.room)?.lights ?? [];
	const lights = ids.flatMap((id) => store.lights.get(id)?.value ?? []);
	const colour = lights.filter(hasColour);
	const settings = store.house.value?.calibration;
	const anchors = settings?.anchorsK ?? [2200, 3500, 5000];
	const [step, setStep] = useState(0);
	const [done, setDone] = useState<number[]>([]);
	const [chosen, setChosen] = useState<string | null>(null);
	const [choosing, setChoosing] = useState(false);
	const [open, setOpen] = useState<string | null>(null);
	const kelvin = anchors[Math.min(step, anchors.length - 1)] ?? 2200;
	const reference =
		colour.find((l) => l.id === chosen) ?? defaultReference(colour);
	const others = colour.filter((l) => l.id !== reference?.id);
	const expanded =
		open ?? others.find((l) => l.available && l.reported?.on)?.id ?? null;
	const showing = colour.some((l) => l.preview?.kelvin === kelvin);
	const last = step >= anchors.length - 1;
	// Every light shows the step's anchor while the sheet is open.
	useEffect(() => {
		cal.preview({ room: p.room }, kelvin);
	}, [cal, p.room, kelvin]);
	const go = (next: number, finished: boolean) => {
		if (finished) setDone((d) => (d.includes(step) ? d : [...d, step]));
		setStep(next);
	};
	const ref = reference?.id ?? "the reference";
	return (
		<>
			<Head
				icon={
					<span class="ico-lg">
						<Icon k="tune" />
					</span>
				}
				title="Match colours"
				sub={`${roomName(p.room)} · step ${step + 1} of ${anchors.length}`}
				onClose={p.onClose}
			/>
			<p class="note preview-note">
				<Icon k="preview" />
				{showing ? (
					<span>
						Every light shows{" "}
						<b>
							{K(kelvin)} at {pct(settings?.previewPct ?? 60)}
						</b>{" "}
						for {span(settings?.previewMinutes ?? 10)}.{" "}
						<button
							type="button"
							class="btn quiet inline"
							onClick={() => cal.preview({ room: p.room }, null)}
						>
							Back to curve
						</button>
					</span>
				) : (
					<span>
						The lights follow the curve.{" "}
						<button
							type="button"
							class="btn quiet inline"
							disabled={store.offline.value}
							onClick={() => cal.preview({ room: p.room }, kelvin)}
						>
							Show {K(kelvin)} on every light
						</button>
					</span>
				)}
			</p>
			<PreviewError cal={cal} />
			{anchors.length > 1 ? (
				<fieldset class="seg anchors">
					<legend class="sr">Match at</legend>
					{anchors.map((a, i) => (
						<button
							type="button"
							key={a}
							aria-pressed={i === step}
							onClick={() => go(i, false)}
						>
							{done.includes(i) && i !== step ? <Icon k="check" /> : null}
							{K(a)}
						</button>
					))}
				</fieldset>
			) : null}
			<p class="help">
				Nudge each light until it looks like {ref}. Changes are sent straight
				away.
			</p>
			<ul class="match">
				{reference ? (
					<li class="mrow ref">
						<Swatch k={glow(reference, kelvin)} cls="md" />
						<span class="name">
							{reference.id}
							<span class="chip">Reference</span>
							<small>{whiteKind(reference)}</small>
						</span>
						<button
							type="button"
							class="btn quiet"
							aria-expanded={choosing}
							onClick={() => setChoosing(!choosing)}
						>
							{choosing ? "Keep" : "Change"}
						</button>
					</li>
				) : null}
				{others.map((l) => (
					<MatchRow
						key={l.id}
						store={store}
						cal={cal}
						l={l}
						kelvin={kelvin}
						open={!choosing && expanded === l.id}
						choosing={choosing}
						onToggle={() => setOpen(expanded === l.id ? "" : l.id)}
						onChoose={() => {
							setChosen(l.id);
							setChoosing(false);
						}}
					/>
				))}
				{lights
					.filter((l) => !hasColour(l))
					.map((l) => (
						<li class="mrow dim" key={l.id}>
							<Swatch k={null} />
							<span class="name">{l.id}</span>
							<span class="st-more">brightness only</span>
						</li>
					))}
			</ul>
			<MatchLive store={store} cal={cal} ids={ids} />
			<MatchFoot anchors={anchors} step={step} go={go} onDone={p.onClose} />
			<p class="faint foot">
				{last
					? "Brightness only turns lights down, so match the others to the dimmest."
					: "Between steps, Gnomon blends the corrections. Colour holds are left alone."}
			</p>
		</>
	);
}

// Skip or Next through the anchors; on the last, Back or Done.
function MatchFoot(p: {
	anchors: number[];
	step: number;
	go: (next: number, finished: boolean) => void;
	onDone: () => void;
}) {
	const { step } = p;
	const last = step >= p.anchors.length - 1;
	const at = (i: number) => K(p.anchors[i] ?? 0);
	return (
		<div class="match-foot">
			{last && step > 0 ? (
				<button
					type="button"
					class="btn quiet"
					onClick={() => p.go(step - 1, false)}
				>
					Back to {at(step - 1)}
				</button>
			) : last ? (
				<span />
			) : (
				<button
					type="button"
					class="btn quiet"
					onClick={() => p.go(step + 1, false)}
				>
					Skip
				</button>
			)}
			{last ? (
				<button
					type="button"
					class="btn fill"
					onClick={() => {
						p.go(step, true);
						p.onDone();
					}}
				>
					Done, back to curve
				</button>
			) : (
				<button
					type="button"
					class="btn fill"
					onClick={() => p.go(step + 1, true)}
				>
					Next: {at(step + 1)}
				</button>
			)}
		</div>
	);
}

// The light others are matched to: the first verified model sending native
// colour temperature, else the first sending colour temperature.
function defaultReference(ls: Light[]) {
	const native = (l: Light) =>
		l.caps.colourModes.includes("ct") && l.caps.ctVia !== "xy";
	return ls.find((l) => l.verified && native(l)) ?? ls.find(native) ?? ls[0];
}
const whiteKind = (l: Light) =>
	l.caps.ctVia === "xy" ? "White via colour" : "Native colour temperature";
// The colour a light shows at an anchor, or null if it's off.
function glow(l: Light, kelvin: number) {
	if (!l.available || !l.reported?.on) return null;
	return calibrated(kelvin, l.calibration, whiteRange(l.caps));
}
// This light's anchor for one of the house's: limited to its range.
const anchorFor = (l: Light, kelvin: number) => {
	const [low, high] = whiteRange(l.caps);
	return Math.round(Math.max(low, Math.min(high, kelvin)));
};

function MatchRow(p: {
	store: Store;
	cal: Calibrator;
	l: Light;
	kelvin: number;
	open: boolean;
	choosing: boolean;
	onToggle: () => void;
	onChoose: () => void;
}) {
	const { l, cal } = p;
	const on = l.available && !!l.reported?.on;
	const atK = anchorFor(l, p.kelvin);
	const calib = cal.calibration(l);
	const point = pointFor(atK, calib);
	const shown = cal.whiteOn(l) ? point : { ...point, tint: 0 };
	const k = on ? calibrated(p.kelvin, calib, whiteRange(l.caps)) : null;
	const sub = !l.available
		? "Offline"
		: on
			? pointText(shown)
			: "Off · turn on to compare";
	if (p.choosing)
		return (
			<li class={on ? "mrow head" : "mrow head dim"}>
				<Swatch k={k} cls="md" />
				<span class="name">
					{l.id}
					<small>{whiteKind(l)}</small>
				</span>
				<button type="button" class="btn quiet" onClick={p.onChoose}>
					Use
				</button>
			</li>
		);
	return (
		<>
			<li class={`mrow head${p.open ? " sel" : ""}${on ? "" : " dim"}`}>
				<button
					type="button"
					class="rowbtn"
					aria-expanded={p.open}
					disabled={!on}
					onClick={p.onToggle}
				>
					<Swatch k={k} cls="md" />
					<span class="name">
						{l.id}
						<small>{sub}</small>
					</span>
					<Icon k="chev" />
				</button>
			</li>
			{p.open ? (
				<li>
					<DeviceRows
						l={l}
						cal={cal}
						atK={atK}
						disabled={!on || p.store.offline.value}
						named
					/>
				</li>
			) : null}
		</>
	);
}

export function Sheets({ store, cal }: { store: Store; cal: Calibrator }) {
	const s = sheet.value;
	if (!s || route.value !== "status" || !store.loaded.value) return null;
	// Closing a sheet takes its lights back to the curve.
	const close = () => {
		closeSheet();
		cal.forget();
		if (s.kind === "light") {
			if (store.lights.get(s.id)?.peek().preview)
				cal.preview({ light: s.id }, null);
			// Match colours starts one as it opens, so it may still be on its way.
		} else cal.preview({ room: s.room }, null);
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
