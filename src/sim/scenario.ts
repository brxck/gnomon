import { House, seeded } from "./house";

// Call after each event. Supply the expected power and user attribution
// from the scenario, independently of the controller's conclusions.
export function invariants(
	h: House,
	name: string,
	expected: { off: boolean; override: boolean; userAction: boolean },
) {
	checkInvariants(
		expected,
		Boolean(h.bulbs.get(name)?.value.on),
		h.attempts.at(-1)?.result === "BUFFER_FULL",
	);
}
export function checkInvariants(
	expected: { off: boolean; override: boolean; userAction: boolean },
	on: boolean,
	full: boolean,
) {
	if (expected.off && on) throw Error("Unexpected turn-on");
	if (expected.override && !expected.userAction)
		throw Error("Unattributed override");
	if (full) throw Error("Rate budget exceeded");
}
export function converge(
	h: House,
	ticks: number,
	period: number,
	settled: () => boolean,
) {
	h.at(h.clock.now + ticks * period, () => {
		if (!settled()) throw Error("Did not converge");
	});
}
export function fuzz(
	seed: number,
	count: number,
	end: number,
	setup: (h: House) => Array<(h: House) => void>,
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
