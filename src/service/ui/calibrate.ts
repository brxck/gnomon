// Calibration writes from the light sheet and the match sheet. Each light
// keeps the value the user last chose; writes are coalesced so a held
// button or a dragged slider sends a few per second at most.
import { type Signal, signal } from "@preact/signals";
import { resetCalibration, setCalibration, setWhiteVia } from "./api";
import { coalesce } from "./coalesce";
import type { Light } from "./format";
import type { Store } from "./store";

export type Cal = {
	// The offset the user chose, until the service has it.
	want: number | null;
	// The offset last saved from here, to tell when the light has it.
	last: number | null;
	phase: "idle" | "sending" | "sent" | "error";
	error: string;
	// The write that failed, to retry as it was.
	failed: Write | null;
	at: number;
};
type Write = number | "reset";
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

// The last light written from a room, for "Floor lamp sent 2 s ago".
export const lastSent = signal<{ id: string; at: number } | null>(null);

export function createCalibrator(store: Store) {
	const cals = new Map<string, Signal<Cal>>();
	const writers = new Map<string, ReturnType<typeof coalesce<Write>>>();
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
			const now = c.peek();
			// A newer choice is still on its way; leave it sending.
			if (now.want !== (value === "reset" ? result.cctOffsetK : value)) return;
			const at = Date.now();
			c.value = {
				...now,
				want: null,
				last: result.cctOffsetK,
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
	function writer(id: string) {
		let w = writers.get(id);
		if (!w) {
			w = coalesce<Write>((value) => send(id, value));
			writers.set(id, w);
		}
		return w;
	}
	return {
		cal,
		// The offset to show: the user's choice, else the light's own.
		offset(l: Light) {
			return cal(l.id).value.want ?? l.cctOffsetK;
		},
		set(id: string, value: number) {
			const v = Math.max(-1000, Math.min(1000, Math.round(value / 25) * 25));
			cal(id).value = { ...cal(id).peek(), want: v, phase: "sending" };
			writer(id).push(v);
		},
		reset(l: Light) {
			cal(l.id).value = {
				...cal(l.id).peek(),
				want: l.cctOffsetKConfig,
				phase: "sending",
			};
			writer(l.id).push("reset");
		},
		retry(id: string) {
			const c = cal(id).peek();
			if (c.failed === null) return;
			cal(id).value = { ...c, phase: "sending" };
			writer(id).push(c.failed);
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
			for (const [id, c] of cals) if (!writers.get(id)?.pending) c.value = IDLE;
			for (const w of whites.values())
				if (w.peek().phase === "error") w.value = WHITE_IDLE;
		},
	};
}
export type Calibrator = ReturnType<typeof createCalibrator>;
