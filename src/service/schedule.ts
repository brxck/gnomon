import { minute, type Wake } from "../core/wake";

// Bun provides Temporal ahead of the TypeScript standard library.
interface Day {
	dayOfWeek: number;
	add(delta: { days: number }): Day;
	toZonedDateTime(options: { timeZone: string; plainTime: string }): {
		epochMilliseconds: number;
	};
}
declare const Temporal: {
	Instant: {
		fromEpochMilliseconds(now: number): {
			toZonedDateTimeISO(zone: string): { toPlainDate(): Day };
		};
	};
};
export function schedule(
	w: Wake,
	now: number,
	timeZone = process.env["TZ"] ?? "UTC",
) {
	const today = Temporal.Instant.fromEpochMilliseconds(now)
		.toZonedDateTimeISO(timeZone)
		.toPlainDate();
	let due: number | undefined,
		next: number | undefined,
		label = "";
	if (!w.at || !w.enabled) return { due, next, label };
	for (let i = -1; i <= 8; i++) {
		const day = today.add({ days: i });
		if (!w.days.includes(day.dayOfWeek)) continue;
		// Compatible disambiguation picks the first repeated time and shifts gaps forward.
		const at = day.toZonedDateTime({
			timeZone,
			plainTime: w.at,
		}).epochMilliseconds;
		if (at - w.rampMinutes * minute <= now) {
			if (i >= 0 || at + w.blendMinutes * minute > now) due = at;
		} else {
			next = at;
			label =
				["today", "tomorrow"][i] ??
				["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][day.dayOfWeek - 1] ??
				"";
			break;
		}
	}
	return { due, next, label };
}
