// Coalesce rapid writes: keep only the newest value, send at most one per
// `gap` ms and never two at once. Dragging a slider through twenty steps
// sends a handful of writes and always ends on the last value.
export type Wait = (run: () => void, ms: number) => void;

export function coalesce<T>(
	send: (value: T) => Promise<unknown>,
	gap = 250,
	wait: Wait = (run, ms) => {
		setTimeout(run, ms);
	},
) {
	let next: { value: T } | undefined;
	let timer = false;
	let busy = false;
	function schedule() {
		if (timer || busy || !next) return;
		timer = true;
		wait(fire, gap);
	}
	function fire() {
		timer = false;
		const item = next;
		if (busy || !item) return;
		next = undefined;
		busy = true;
		const done = () => {
			busy = false;
			schedule();
		};
		send(item.value).then(done, done);
	}
	return {
		push(value: T) {
			next = { value };
			schedule();
		},
		get pending() {
			return busy || timer;
		},
	};
}
