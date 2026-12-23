import type { Decision, Frame } from "./session";

const esc = (s: string) => Bun.escapeHTML(String(s));
const time = (at: number) => new Date(at).toISOString().slice(11, 19);
export function report(frames: Frame[]) {
	const start = frames[0]?.at ?? 0,
		end = frames.at(-1)?.at ?? start;
	const x = (at: number) => (100 * (at - start)) / (end - start || 1);
	const presses = new Set<Decision>();
	const lights = new Map<string, Decision[]>();
	for (const f of frames)
		for (const d of f.decisions) {
			if (
				f.input.type === "mqtt" &&
				!f.input.retained &&
				typeof (f.input.value as { action?: unknown } | null)?.action ===
					"string" &&
				(d.event === "remote" || d.event === "sleep")
			)
				presses.add(d);
			const list = lights.get(d.id) ?? [];
			list.push(d);
			lights.set(d.id, list);
		}
	function card(id: string, list: Decision[]) {
		const events: { at: number; label: string }[] = [];
		let previous: Decision | undefined;
		for (const d of list) {
			const add = (label: string) => events.push({ at: d.at, label });
			if (d.event === "sent") add("Command");
			if (presses.has(d)) add("Switch press");
			if (d.event === "external") add("External set");
			if ((previous?.overrides.join() ?? "") !== d.overrides.join())
				add(
					d.overrides.length
						? `Override · ${d.overrides.join(", ")}`
						: "Override cleared",
				);
			if (d.sleep !== (previous?.sleep ?? false))
				add(d.sleep ? "Sleep on" : "Sleep off");
			if (d.reasons.includes("stale or unavailable"))
				add("Late / dropped report");
			previous = d;
		}
		function plot(axis: "brightnessPct" | "kelvin") {
			const pct = axis === "brightnessPct";
			const top = pct
				? 100
				: Math.max(
						6000,
						...Array.from(
							new Set(
								list.flatMap((d) => [
									Math.ceil(d.target[axis] / 1000) * 1000,
									Math.ceil((d.reported?.[axis] ?? 0) / 1000) * 1000,
								]),
							),
						),
					);
			const bottom = pct ? 0 : 1000;
			function line(key: "target" | "reported") {
				let points = "";
				for (const d of list) {
					const value = d[key]?.[axis];
					if (value !== undefined)
						points +=
							Number(x(d.at)).toFixed(4) +
							"," +
							(((top - value) * 100) / (top - bottom)).toFixed(2) +
							" ";
				}
				return (
					'<polyline vector-effect="non-scaling-stroke" stroke="' +
					(key === "target" ? "#00786f" : "#d55825") +
					'" stroke-width="' +
					(key === "target" ? 4 : 2) +
					'" fill="none" points="' +
					points +
					'"/>'
				);
			}
			return `<h3>${pct ? "Brightness · %" : "Color temperature · K"}</h3><div class="chart"><aside>${top}<span>${(bottom + top) / 2}</span>${bottom}</aside><svg viewBox="0 0 100 100" preserveAspectRatio="none">${line("target")}${line("reported")}</svg></div>`;
		}
		return `<article><h2>${esc(id)}</h2>${plot("brightnessPct")}${plot("kelvin")}<div class="rail">${events.map((e, i) => `<a href="#e${esc(id)}-${i}" title="${esc(e.label)}" style="left:${x(e.at)}%">◆</a>`).join("")}</div><footer>${[0, 0.25, 0.5, 0.75, 1].map((n) => `<span>${time(start + n * (end - start)).slice(0, 5)}</span>`).join("")}</footer><h3>Event log · ${events.length}</h3>${events.map((e, i) => `<section id="e${esc(id)}-${i}"><code>${time(e.at)}</code> ${esc(e.label)}</section>`).join("")}</article>`;
	}
	return `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width, initial-scale=1"><title>Gnomon · Timeline</title>
<style>
body{background:#f3f5f1;color:#183436;font:16px system-ui;margin:32px auto;padding:0 16px;max-width:920px}
small,code,footer,aside{font:12px monospace;color:#536569}small{letter-spacing:2px}
h1{font-size:34px;letter-spacing:-1px;margin:6px 0 12px}
article{background:white;padding:20px;border-radius:18px;margin-top:22px;border:1px solid #dae2df;overflow-wrap:anywhere}
h2{margin:0;font-size:24px}h3{font-size:14px;margin:24px 0 16px}
b{color:#00786f;font-size:14px;margin-right:15px}b+b{color:#bc481a}
.chart,.rail,footer{margin-left:40px;position:relative}
.chart{height:145px;background:linear-gradient(#dce6e3 1px,transparent 1px) 0 0/100% 50%,linear-gradient(90deg,#edf2ef 1px,transparent 1px) 0 0/25% 100%;border-bottom:1px solid #dce6e3}
aside,footer{display:flex;justify-content:space-between}aside{position:absolute;left:-40px;top:-7px;bottom:-7px;flex-direction:column}
svg{width:100%;height:100%;overflow:visible}
.rail{height:25px}a{position:absolute;transform:translateX(-50%);text-decoration:none;color:#7055aa}
section{border-top:1px solid #edf2ef;padding:10px 0;font-size:14px}section:target{background:#eeeaff}code{margin-right:12px}
@media(max-width:500px){article{padding:14px}.chart{height:110px}body{margin-top:20px}}
</style><small>GNOMON / ${new Date(start).toISOString().slice(0, 10)} UTC</small><h1>Light timeline</h1><b>━ Target</b><b>━ Reported</b>${Array.from(lights, ([id, list]) => card(id, list)).join("")}`;
}
