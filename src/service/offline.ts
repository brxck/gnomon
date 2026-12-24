import { axes, graceMs } from "../core";
import { config } from "../core/config";
import { Clock, SimCoordinator } from "../sim";
import { checkInvariants } from "../sim/scenario";
import { report } from "./report";
import { type Frame, type Header, session } from "./session";

export function read(text: string) {
	const [first, ...rows] = text.trim().split("\n");
	const header: Header = JSON.parse(first ?? "");
	if (header.version !== 1) throw Error("Unsupported capture");
	// Captures made before remote fades used instantaneous commands.
	function recorded(c: Header["config"]) {
		const parsed = config.parse(c);
		if (!Object.hasOwn(c, "remoteFades"))
			parsed.remoteFades = { on: 0, off: 0, change: 0 };
		return parsed;
	}
	header.config = recorded(header.config);
	const frames: Frame[] = rows.map((s) => JSON.parse(s));
	for (const { input } of frames)
		if (input.type === "config") input.config = recorded(input.config);
	return { header, frames };
}
export function replay(
	data: ReturnType<typeof read>,
	settings = data.header.config,
) {
	const header = { ...data.header, config: settings };
	const clock = new Clock(),
		radios = new Map<string, SimCoordinator>();
	const differences: unknown[] = [],
		violations: string[] = [];
	const deadlines = new Map<string, number>();
	const off = new Set<string>();
	const overrides = new Map<string, string>();
	for (const [id, o] of Object.entries(header.saved.lights))
		overrides.set(id, Object.keys(o).sort().join());
	const { run } = session(header, (topic) => {
		if (!topic.startsWith("zigbee2mqtt/")) return;
		const name = topic.split("/")[1] ?? "";
		const id =
			Object.values(settings.groups).find((g) => g.topic === name)?.lights[0] ??
			name;
		const key = settings.lights[id]?.coordinator ?? name;
		const radio = radios.get(key) ?? new SimCoordinator(100);
		radios.set(key, radio);
		if (radio.send(clock.now) === "BUFFER_FULL") full = true;
	});
	let full = false;
	const frames = data.frames.map(({ at, input, decisions }, index) => {
		clock.until(at);
		full = false;
		// Use captured observations as the power baseline even under a new config.
		for (const observed of decisions) {
			if (observed.event === "report" && observed.reported) {
				if (observed.reported.on) off.delete(observed.id);
				else off.add(observed.id);
			}
		}
		const frame = run(clock.now, input);
		if (JSON.stringify(frame.decisions) !== JSON.stringify(decisions))
			differences.push({
				line: index + 2,
				at,
				expected: decisions,
				actual: frame.decisions,
			});
		for (const d of frame.decisions) {
			const held = [...d.overrides].sort().join();
			const sent = d.event === "sent" ? d.command : undefined;
			if (sent)
				for (const a of axes)
					if (sent[a] !== undefined)
						deadlines.set(
							`${d.id}/${a}`,
							at +
								sent.transition +
								(settings.lights[d.id]?.capabilities.reportLatencyMs ?? 0) +
								graceMs,
						);
			try {
				checkInvariants(
					{
						off: off.has(d.id) && !sent?.user,
						inferredDuringGrace:
							d.event === "report" &&
							d.overrides.some(
								(axis) =>
									!overrides.get(d.id)?.split(",").includes(axis) &&
									at < (deadlines.get(`${d.id}/${axis}`) ?? 0),
							),
					},
					sent?.power === true,
					full,
				);
			} catch (e) {
				violations.push(`${at} ${d.id} ${String(e)}`);
			}
			overrides.set(d.id, held);
		}
		return frame;
	});
	return { header, frames, differences, violations };
}
export async function offline(args: string[]) {
	const [mode, path] = args;
	const flag = (key: string) =>
		args.includes(key) ? args[args.indexOf(key) + 1] : undefined;
	const out = flag("-o"),
		other = flag("--config");
	if (!path || (mode === "report" && !out))
		throw Error("Expected capture path and -o for report");
	const data = read(await Bun.file(path).text());
	if (mode === "report" && out) {
		await Bun.write(out, report(data.frames));
		return 0;
	}
	const result = replay(
		data,
		other ? config.parse(await Bun.file(other).json()) : undefined,
	);
	if (out)
		await Bun.write(
			out,
			`${[result.header, ...result.frames]
				.map((x) => JSON.stringify(x))
				.join("\n")}\n`,
		);
	console.log(
		JSON.stringify({
			frames: result.frames.length,
			differences: result.differences,
			violations: result.violations,
		}),
	);
	return result.differences.length || result.violations.length ? 1 : 0;
}
