// Calibration writes from the light sheet and the match sheet. Each light
// keeps the calibration the user last chose; writes are coalesced per
// light and anchor, so a held button or a dragged slider sends a few per
// second at most.
import { type Signal, signal } from "@preact/signals";
import {
	type Calibration,
	edit,
	LEVEL_MIN_PCT,
	type Point,
	TINT_LIMIT,
	WARMTH_LIMIT_K,
} from "../../core/calibration";
import {
	type PreviewTarget,
	resetCalibration,
	setCalibration,
	setPreview,
	setWhiteVia,
	stopPreview,
} from "./api";
import { coalesce } from "./coalesce";
import type { Light } from "./format";
import type { Store } from "./store";

// One anchor's point, as sent.
export type Edit = { atK: number } & Point;
export type Write = Edit | "reset";
export type Cal = {
	// The calibration the user chose, until the service has it.
	want: Calibration | null;
	// The calibration last saved from here, to tell when the light has it.
	last: Calibration | null;
	phase: "idle" | "sending" | "sent" | "error";
	error: string;
	// The write that failed, to retry as it was.
	failed: Write | null;
	at: number;
};
const IDLE: Cal = {
	want: null,
	last: null,
	phase: "idle",
	error: "",
	failed: null,
	at: 0,
};
type CtVia = "ct" | "xy";
// A White via colour write: the choice until the service has it.
type White = {
	want: CtVia | null;
	phase: "idle" | "sending" | "error";
	error: string;
};
const WHITE_IDLE: White = { want: null, phase: "idle", error: "" };
const STEP_K = 25;
const LEVEL_STEP = 5;

// The last light written from a room, for "Floor lamp sent 2 s ago".
export const lastSent = signal<{ id: string; at: number } | null>(null);

export function createCalibrator(store: Store) {
	const cals = new Map<string, Signal<Cal>>();
	const writers = new Map<string, ReturnType<typeof coalesce<Write>>>();
	// The newest write per light: only its answer settles the light.
	const newest = new Map<string, Write>();
	function cal(id: string) {
		let s = cals.get(id);
		if (!s) {
			s = signal(IDLE);
			cals.set(id, s);
		}
		return s;
	}
	const whites = new Map<string, Signal<White>>();
	function white(id: string) {
		let s = whites.get(id);
		if (!s) {
			s = signal(WHITE_IDLE);
			whites.set(id, s);
		}
		return s;
	}
	const write = (id: string, value: Write) =>
		value === "reset" ? resetCalibration(id) : setCalibration(id, value);
	async function send(id: string, value: Write) {
		const c = cal(id);
		try {
			const result = await write(id, value);
			const light = store.lights.get(id);
			if (light) light.value = result;
			// A newer choice is still on its way; leave it sending.
			if (newest.get(id) !== value) return;
			const at = Date.now();
			c.value = {
				...c.peek(),
				want: null,
				last: result.calibration,
				phase: "sent",
				error: "",
				failed: null,
				at,
			};
			lastSent.value = { id, at };
		} catch (e) {
			c.value = {
				...c.peek(),
				phase: "error",
				failed: value,
				error: e instanceof Error ? e.message.toLowerCase() : "no answer",
			};
		}
	}
	function push(id: string, value: Write) {
		const key = `${id}\n${value === "reset" ? "reset" : value.atK}`;
		let w = writers.get(key);
		if (!w) {
			w = coalesce<Write>((v) => send(id, v));
			writers.set(key, w);
		}
		newest.set(id, value);
		w.push(value);
	}
	const pending = (id: string) =>
		[...writers].some(([key, w]) => key.startsWith(`${id}\n`) && w.pending);
	// The calibration to show: the user's choice, else the light's own.
	const calibration = (l: Light) => cal(l.id).value.want ?? l.calibration;
	function set(l: Light, atK: number, patch: Point) {
		const next = edit(calibration(l), atK, patch, l.anchorsK);
		cal(l.id).value = { ...cal(l.id).peek(), want: next, phase: "sending" };
		push(l.id, { ...next[atK], atK });
	}
	// Why the last preview request failed, if it did.
	const previewError = signal("");
	// Show an anchor on a room or a light, or with null, go back to the curve.
	async function preview(target: PreviewTarget, kelvin: number | null) {
		try {
			const result =
				kelvin === null
					? await stopPreview(target)
					: await setPreview(target, kelvin);
			for (const l of result.lights) {
				const light = store.lights.get(l.id);
				if (light) light.value = l;
			}
			previewError.value = "";
		} catch (e) {
			previewError.value =
				e instanceof Error ? e.message.toLowerCase() : "no answer";
		}
	}
	return {
		cal,
		calibration,
		preview,
		previewError,
		// Warmth at an anchor, in 25 K steps within the page's limit.
		setWarmth(l: Light, atK: number, value: number) {
			const k = Math.round(value / STEP_K) * STEP_K;
			set(l, atK, {
				warmthK: Math.max(-WARMTH_LIMIT_K, Math.min(WARMTH_LIMIT_K, k)),
			});
		},
		// Tint at an anchor, in whole steps.
		setTint(l: Light, atK: number, value: number) {
			set(l, atK, {
				tint: Math.max(-TINT_LIMIT, Math.min(TINT_LIMIT, Math.round(value))),
			});
		},
		// Brightness level at an anchor, in 5% steps, never above 100%.
		setLevel(l: Light, atK: number, value: number) {
			const v = Math.round(value / LEVEL_STEP) * LEVEL_STEP;
			set(l, atK, { levelPct: Math.max(LEVEL_MIN_PCT, Math.min(100, v)) });
		},
		reset(l: Light) {
			cal(l.id).value = {
				...cal(l.id).peek(),
				want: l.calibrationConfig,
				phase: "sending",
			};
			push(l.id, "reset");
		},
		retry(id: string) {
			const c = cal(id).peek();
			if (c.failed === null) return;
			cal(id).value = { ...c, phase: "sending" };
			push(id, c.failed);
		},
		white,
		// White via colour: on as the light has it, or as the user chose.
		whiteOn(l: Light) {
			return (white(l.id).value.want ?? l.caps.ctVia ?? "ct") === "xy";
		},
		async setWhite(
			id: string,
			value: CtVia,
			options?: import("../../core/config").WhiteOptions,
		) {
			const w = white(id);
			w.value = { want: value, phase: "sending", error: "" };
			try {
				const result = await setWhiteVia(id, value, options);
				const light = store.lights.get(id);
				if (light) light.value = result;
				// A newer choice is still on its way; leave it sending.
				if (w.peek().want === value) w.value = WHITE_IDLE;
			} catch (e) {
				if (w.peek().want !== value) return;
				w.value = {
					want: null,
					phase: "error",
					error: e instanceof Error ? e.message.toLowerCase() : "no answer",
				};
			}
		},
		// Forget choices once nothing is on its way, so the sheets show the
		// service's values next time.
		forget() {
			for (const [id, c] of cals) if (!pending(id)) c.value = IDLE;
			for (const w of whites.values())
				if (w.peek().phase === "error") w.value = WHITE_IDLE;
		},
	};
}
export type Calibrator = ReturnType<typeof createCalibrator>;
