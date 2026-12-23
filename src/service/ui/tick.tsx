// Numbers that tick over about 320 ms (ease-out) when they change, on a
// preview or an update from the stream. With reduced motion they jump.
import { useEffect, useRef } from "preact/hooks";

// Write into the text node Preact made, so its next render still matches.
function write(el: HTMLElement, text: string) {
	const n = el.firstChild;
	if (n instanceof Text) n.data = text;
	else el.textContent = text;
}
const still =
	typeof matchMedia === "undefined"
		? { matches: true }
		: matchMedia("(prefers-reduced-motion: reduce)");

export function Ticking(p: {
	v: number;
	fmt: (n: number) => string;
	cls?: string;
}) {
	const ref = useRef<HTMLSpanElement>(null);
	const shown = useRef(p.v);
	const fmt = useRef(p.fmt);
	fmt.current = p.fmt;
	useEffect(() => {
		const el = ref.current;
		const from = shown.current;
		const to = p.v;
		if (!el || from === to) return;
		if (still.matches) {
			shown.current = to;
			write(el, fmt.current(to));
			return;
		}
		const t0 = performance.now();
		let frame = 0;
		const step = (t: number) => {
			const u = Math.min(1, (t - t0) / 320);
			const e = 1 - (1 - u) ** 3;
			shown.current = from + (to - from) * e;
			write(el, fmt.current(shown.current));
			if (u < 1) frame = requestAnimationFrame(step);
		};
		frame = requestAnimationFrame(step);
		return () => cancelAnimationFrame(frame);
	}, [p.v]);
	return (
		<span ref={ref} class={`tk${p.cls ? ` ${p.cls}` : ""}`}>
			{p.fmt(shown.current)}
		</span>
	);
}
