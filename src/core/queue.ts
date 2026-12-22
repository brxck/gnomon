import type { Command } from "./index";
// A one-token bucket spaces out traffic even after an idle period.
export class Bucket {
	next = 0;
	constructor(readonly slot: number) {
		if (!(slot > 0)) throw Error("Invalid slot");
	}
	take(now: number) {
		if (now < this.next) return false;
		this.next = now + this.slot;
		return true;
	}
}
export class Queue {
	private users: { id: string; command: Command }[] = [];
	private drift = new Map<string, Command>();
	takeMatchingUsers(ids: string[], command: Command) {
		if (
			!ids.every(
				(id, i) =>
					this.users[i]?.id === id &&
					JSON.stringify(this.users[i]?.command) === JSON.stringify(command),
			)
		)
			return false;
		this.users.splice(0, ids.length);
		return true;
	}
	pending(id: string) {
		return this.drift.get(id);
	}
	constructor(readonly bucket: Bucket) {}
	update(id: string, command?: Command) {
		if (!command || command.user) this.drift.delete(id);
		if (command?.user) this.users.push({ id, command });
		else if (command) this.drift.set(id, command);
	}
	pop(now: number) {
		if (!(this.users.length || this.drift.size) || !this.bucket.take(now))
			return;
		const user = this.users.shift();
		if (user) {
			this.drift.delete(user.id);
			return user;
		}
		const entry = this.drift.entries().next().value;
		if (entry) {
			this.drift.delete(entry[0]);
			return { id: entry[0], command: entry[1] };
		}
		return undefined;
	}
}
