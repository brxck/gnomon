import type { Config } from "../core/config";
import type { Sun } from "../curve";

function minuteOf(edge: string, sun: Sun) {
	if (edge.includes(":"))
		return Number(edge.slice(0, 2)) * 60 + Number(edge.slice(3));
	const name = edge.startsWith("sunrise") ? "sunrise" : "sunset";
	return sun[name] + Number(edge.slice(name.length, -1));
}

// Days select the start of a window, including its tail after midnight.
export function active(
	rule: Config["schedules"][number],
	day: number,
	minute: number,
	sun: Sun,
) {
	const start = minuteOf(rule.on, sun);
	let end = minuteOf(rule.off, sun);
	while (end < start) end += 1440;
	return rule.days.some((d) => {
		const elapsed = ((day - d + 7) * 1440 + minute - start + 10080) % 10080;
		return elapsed < end - start;
	});
}

type Request = { on: boolean; reason: string; at: number };
export class Power {
	private groups = new Map<string, boolean>();
	private windows = new Map<string, string>();
	private pending = new Map<string, Request>();
	private offline = new Set<string>();
	private reports = new Map<string, boolean>();
	private weekday: Intl.DateTimeFormat;
	constructor(
		private config: Config,
		private now: () => number,
		private send: (id: string, r: Request) => void,
	) {
		this.weekday = new Intl.DateTimeFormat("en", {
			weekday: "short",
			timeZone: config.timezone,
		});
	}
	// Editing a different device should never end a manual override.
	reconfigure(next: Config) {
		const unchanged = new Set(
			next.followers
				.filter((f) =>
					this.config.followers.some(
						(old) => JSON.stringify(old) === JSON.stringify(f),
					),
				)
				.map((f) => f.device),
		);
		for (const id of this.pending.keys())
			if (!unchanged.has(id)) this.pending.delete(id);
		for (const id of this.windows.keys()) {
			const rule = next.schedules.find((r) => r.devices.includes(id));
			if (
				!rule ||
				!this.config.schedules.some(
					(old) => JSON.stringify(old) === JSON.stringify(rule),
				)
			)
				this.windows.delete(id);
		}
		this.config = next;
		for (const f of next.followers) {
			const on = this.groups.get(f.group);
			if (on !== undefined && !unchanged.has(f.device)) this.follow(f, on);
		}
		this.flush();
	}
	report(id: string, on: boolean) {
		if (!this.config.followers.some((f) => f.device === id)) return;
		const previous = this.reports.get(id);
		this.reports.set(id, on);
		if (previous !== undefined && previous !== on) this.pending.delete(id);
	}
	manual(id: string) {
		this.pending.delete(id);
	}
	availability(id: string, online: boolean) {
		if (!online) this.offline.add(id);
		else if (this.offline.delete(id)) this.windows.delete(id);
	}
	group(group: string, on: boolean) {
		if (this.groups.get(group) === on) return;
		this.groups.set(group, on);
		for (const f of this.config.followers)
			if (f.group === group) this.follow(f, on);
		this.flush();
	}
	private follow(f: Config["followers"][number], on: boolean) {
		this.pending.delete(f.device);
		if (f.mode === (on ? "offOnly" : "onOnly")) return;
		this.pending.set(f.device, {
			on,
			reason: `followed ${f.group}`,
			at: this.now() + (on ? f.onDelayMs : f.offDelayMs),
		});
	}
	schedule(minute: number, sun: Sun) {
		if (!this.config.schedules.length) return;
		const weekday = this.weekday.format(this.now());
		const day =
			["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(weekday) + 1;
		for (const rule of this.config.schedules) {
			const due = active(rule, day, minute, sun);
			const group = rule.offWhile?.group;
			const blocked = group && this.groups.get(group);
			const reason = blocked ? `off while ${group} on` : "schedule";
			const key = String(due) + reason;
			for (const id of rule.devices) {
				if (this.windows.get(id) === key || this.offline.has(id)) continue;
				this.windows.set(id, key);
				this.send(id, { on: due && !blocked, reason, at: this.now() });
			}
		}
	}
	flush() {
		for (const [id, r] of this.pending)
			if (r.at <= this.now() && !this.offline.has(id)) {
				this.pending.delete(id);
				this.send(id, r);
			}
	}
}
