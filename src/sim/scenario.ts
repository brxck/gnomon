import { axes, close, type State } from "../core";
import type { Values } from "../curve";
import { House, seeded } from "./house";

// Call after each event. Supply the expected power and grace interval
// from the scenario, independently of the controller's conclusions.
export function invariants(
	h: House,
	name: string,
	expected: { off: boolean; inferredDuringGrace?: boolean },
) {
	checkInvariants(
		expected,
		Boolean(h.bulbs.get(name)?.value.on),
		h.attempts.at(-1)?.result === "BUFFER_FULL",
	);
}
export function checkInvariants(
	expected: { off: boolean; inferredDuringGrace?: boolean },
	on: boolean,
	full: boolean,
) {
	if (expected.off && on) throw Error("Unexpected turn-on");
	if (expected.inferredDuringGrace) throw Error("Hold during grace");
	if (full) throw Error("Rate budget exceeded");
}
export function converge(
	h: House,
	ticks: number,
	period: number,
	isSettled: () => boolean,
) {
	h.at(h.clock.now + ticks * period, () => {
		if (!isSettled()) throw Error("Did not converge");
	});
}
export function fuzz(
	seed: number,
	count: number,
	end: number,
	setup: (h: House) => Array<(house: House) => void>,
	check: (h: House) => void,
) {
	const h = new House(seed),
		random = seeded(seed),
		actions = setup(h);
	try {
		for (let i = 0; i < count; i++) {
			const action = actions[Math.floor(random() * actions.length)];
			if (!action) throw Error("No actions");
			h.at(Math.floor(random() * end), action);
		}
		return h.run(end, check);
	} catch (cause) {
		throw Error(`seed ${seed} at ${h.clock.now} ms`, { cause });
	}
}

export function settled(
	s: State,
	actual: Values & { on: boolean },
	pressed: Partial<Values> = {},
) {
	if (!actual.on || !s.available) return;
	if (!s.confirmed?.on) throw Error("Missing ON report");
	for (const axis of axes) {
		if (
			axis === "kelvin" &&
			s.caps.ctVia !== "xy" &&
			!s.caps.colourModes.includes("ct")
		)
			continue;
		const value = pressed[axis];
		if (value !== undefined && !close(s.caps, axis, actual[axis], value))
			throw Error(`Reverted ${axis}`);
		if (
			!s.overrides[axis] &&
			!close(s.caps, axis, s.confirmed[axis], s.desired[axis])
		)
			throw Error(`Unsettled ${axis}`);
	}
}
