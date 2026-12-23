import { axes, type Command, type Event, reduce, type State } from "../core";
import type { Caps } from "../core/config";
import { Bucket, Queue } from "../core/queue";
import { clamp, type Values } from "../curve";
export class Clock {
	now = 0;
	jobs: { at: number; run: () => void }[] = [];
	at(at: number, run: () => void) {
		if (!Number.isFinite(at) || at < this.now)
			throw Error("Invalid event time");
		let lo = 0,
			hi = this.jobs.length;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if ((this.jobs[mid]?.at ?? Infinity) <= at) lo = mid + 1;
			else hi = mid;
		}
		this.jobs.splice(lo, 0, { at, run });
	}
	until(end: number, check: () => void = () => {}) {
		if (!Number.isFinite(end) || end < this.now) throw Error("Invalid end");
		while (this.jobs[0] && this.jobs[0].at <= end) {
			const job = this.jobs.shift();
			if (job) {
				this.now = job.at;
				job.run();
				check();
			}
		}
		this.now = end;
	}
}
export class SimCoordinator extends Bucket {
	send(now: number) {
		return this.take(now) ? "OK" : "BUFFER_FULL";
	}
}
export class SimBulb {
	busy = false;
	private generation = 0;
	constructor(
		readonly clock: Clock,
		readonly caps: Caps,
		public value: Values & { on: boolean },
		readonly report: (
			event: Extract<Event, { type: "report" }>,
			context?: string,
		) => void,
		public drop = 0,
		readonly random = Math.random,
		readonly options: {
			jitter?: number;
			ignoreBusy?: boolean;
			midpoint?: boolean;
			fadeOn?: boolean;
		} = {},
	) {}
	publish(context?: string) {
		const at = this.clock.now,
			value = { ...this.value };
		this.clock.at(
			at +
				this.caps.reportLatencyMs +
				Math.floor(this.random() * (this.options.jitter ?? 0)),
			() => this.report({ type: "report", at, value }, context),
		);
	}
	send(cmd: Command, context?: string) {
		if (
			(this.busy && this.options.ignoreBusy !== false) ||
			this.random() < this.drop
		)
			return;
		const c = this.caps;
		if (!this.value.on && !cmd.power && !(cmd.stage && c.execute_if_off))
			return;
		this.busy = true;
		const generation = ++this.generation;
		if (cmd.power === false && cmd.transition && this.options.fadeOn !== false)
			this.publish(context);
		if (cmd.transition && this.options.midpoint)
			this.clock.at(this.clock.now + cmd.transition / 2, () => {
				if (generation !== this.generation) return;
				for (const axis of axes)
					this.value[axis] =
						(this.value[axis] + (cmd[axis] ?? this.value[axis])) / 2;
				this.publish(context);
			});
		this.clock.at(this.clock.now + cmd.transition, () => {
			if (generation !== this.generation) return;
			const round = (x: number, step: number) => Math.round(x / step) * step;
			if (cmd.power !== undefined) this.value.on = cmd.power;
			if (cmd.kelvin)
				this.value.kelvin = clamp(
					1e6 / round(1e6 / clamp(cmd.kelvin, ...c.kelvin), c.miredStep),
					...c.kelvin,
				);
			if (cmd.brightnessPct)
				this.value.brightnessPct = clamp(
					round(cmd.brightnessPct, c.brightnessStep),
					1,
					100,
				);
			this.busy = false;
			this.publish(context);
		});
	}
}
export type Step = [number, Event];
export class Scenario {
	clock = new Clock();
	queue: Queue;
	coordinator: SimCoordinator;
	bulb: SimBulb;
	log: { at: number; event: Event; reasons: string[]; commands: Command[] }[] =
		[];
	sent: { at: number; command: Command }[] = [];
	constructor(
		public state: State,
		on = true,
		readonly slot = 100,
	) {
		this.queue = new Queue(new Bucket(slot));
		this.coordinator = new SimCoordinator(slot);
		this.bulb = new SimBulb(
			this.clock,
			state.caps,
			{ on, brightnessPct: 42, kelvin: 3100 },
			(e) => this.pass(e),
		);
		this.bulb.publish();
	}
	pass(event: Event) {
		const at = this.clock.now;
		const result = reduce(this.state, event, at);
		for (const a of axes)
			if (
				result.state.overrides[a] &&
				result.state.overrides[a] !== this.state.overrides[a] &&
				event.type !== "remote" &&
				!(event.type === "ha" && event.context)
			)
				throw Error("Unattributed override");
		this.state = result.state;
		this.log.push({
			at,
			event,
			reasons: result.reasons,
			commands: result.commands,
		});
		if (event.type !== "sent") this.queue.update("lantern", result.commands[0]);
	}
	flush() {
		const at = this.clock.now;
		const next = this.queue.pop(at);
		if (!next) return;
		const { command } = next;
		if (this.coordinator.send(at) !== "OK") throw Error("BUFFER_FULL");
		if (!command.user) {
			if (command.power !== undefined) throw Error("Adaptive power change");
			for (const a of axes)
				if (command[a] !== undefined && this.state.overrides[a])
					throw Error("Manual axis touched");
		}
		this.sent.push({ at, command });
		this.pass({ type: "sent", command });
		this.bulb.send(command);
	}
	run(steps: Step[], end: number, check: (s: Scenario) => void = () => {}) {
		for (const [at, event] of steps) this.clock.at(at, () => this.pass(event));
		for (let at = this.clock.now; at <= end; at += this.slot)
			this.clock.at(at, () => this.flush());
		this.clock.until(end, () => check(this));
	}
}
