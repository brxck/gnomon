// The Curve page: a profile's brightness and colour through the day, a
// scrubber with a glowing readout, its moments, what calibrated lights get
// at the scrubbed time, and the profile's settings, read-only.
import { signal } from "@preact/signals";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Profile } from "../../curve";
import { type Curve, curveAt } from "./day";
import {
	calibrated,
	dateLabel,
	fmtK,
	hhmm,
	K,
	kelvinRGB,
	type Moments,
	mainProfile,
	moments,
	phase,
	roomName,
	signed,
	span,
} from "./format";
import { Swatch } from "./parts";
import type { Store } from "./store";

const picked = signal<string | null>(null);
const scrubbed = signal<number | null>(null);

type Series = { cls: string; pts: [number, number][]; area?: boolean };
function useWidth() {
	const ref = useRef<HTMLDivElement>(null);
	const [w, setW] = useState(320);
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const ro = new ResizeObserver(() => setW(el.clientWidth || 320));
		ro.observe(el);
		return () => ro.disconnect();
	}, []);
	return [ref, w] as const;
}
const PAD_L = 40;
const PAD_R = 8;
// One line chart over local minutes, with one y-axis.
function Chart(p: {
	height: number;
	top: number;
	y: [number, number];
	ticks: number[];
	fmtY?: (v: number) => string;
	axis: boolean;
	night: { from: number; to: number }[];
	vlines: { at: number; label?: string; short?: string }[];
	series: Series[];
	cursor: number;
	label: string;
	onPick: (m: number) => void;
}) {
	const [ref, W] = useWidth();
	const H = p.height;
	const padB = p.axis ? 20 : 4;
	const x = (m: number) => PAD_L + (m / 1440) * (W - PAD_L - PAD_R);
	const y = (v: number) =>
		p.top + (1 - (v - p.y[0]) / (p.y[1] - p.y[0])) * (H - p.top - padB);
	const step = W < 500 ? 360 : 180;
	const hours: number[] = [];
	for (let m = 0; m <= 1440; m += step) hours.push(m);
	// Labels drop to a second row when they would collide.
	const ends = [-Infinity, -Infinity];
	const labels = p.vlines.flatMap((v) => {
		const text = W < 600 && v.short ? v.short : v.label;
		if (!text) return [];
		const row = x(v.at) + 3 > (ends[0] ?? 0) ? 0 : 1;
		const w = text.length * 6.8 + 8;
		const lx = Math.min(x(v.at) + 3, W - PAD_R - w + 8);
		ends[row] = lx + w;
		return [{ text, lx, row }];
	});
	const d = (pts: [number, number][]) =>
		pts
			.map(
				([m, v], i) => `${i ? "L" : "M"}${x(m).toFixed(1)},${y(v).toFixed(1)}`,
			)
			.join("");
	function move(e: PointerEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		const m = ((e.clientX - r.left - PAD_L) / (W - PAD_L - PAD_R)) * 1440;
		p.onPick(Math.round(Math.max(0, Math.min(1435, m)) / 5) * 5);
	}
	return (
		<div class="chart" ref={ref} onPointerMove={move} onPointerDown={move}>
			<svg viewBox={`0 0 ${W} ${H}`} height={H} role="img" aria-label={p.label}>
				{p.night.map((b) => (
					<rect
						key={b.from}
						class="b-sleep"
						x={x(b.from)}
						y={p.top}
						width={Math.max(1, x(b.to) - x(b.from))}
						height={H - p.top - padB}
					/>
				))}
				{p.ticks.map((v) => (
					<g key={v}>
						<line
							class={v === p.y[0] ? "base" : "grid"}
							x1={PAD_L}
							x2={W - PAD_R}
							y1={y(v)}
							y2={y(v)}
						/>
						<text x={PAD_L - 6} y={y(v) + 4} text-anchor="end">
							{p.fmtY ? p.fmtY(v) : v}
						</text>
					</g>
				))}
				{p.axis
					? hours.map((m) => (
							<text key={m} x={x(m)} y={H - 4} text-anchor="middle">
								{hhmm(m).slice(0, 2)}
							</text>
						))
					: null}
				{p.vlines.map((v) => (
					<line
						key={v.at}
						class="vline"
						x1={x(v.at)}
						x2={x(v.at)}
						y1={p.top - 2}
						y2={H - padB}
					/>
				))}
				{labels.map((l) => (
					<text
						key={l.text}
						class="vlabel"
						x={l.lx}
						y={p.top - 20 + l.row * 12}
					>
						{l.text}
					</text>
				))}
				{p.series.map((s) => (
					<g key={s.cls}>
						{s.area ? (
							<path
								class="area"
								d={`${d(s.pts)}L${x(1440)},${y(p.y[0])}L${x(0)},${y(p.y[0])}Z`}
							/>
						) : null}
						<path
							class={s.cls}
							d={d(s.pts)}
							vector-effect="non-scaling-stroke"
						/>
					</g>
				))}
				<line
					class="cursor"
					x1={x(p.cursor)}
					x2={x(p.cursor)}
					y1={p.top}
					y2={H - padB}
				/>
			</svg>
		</div>
	);
}

const MOMENT_SHORT: Record<string, string> = {
	Sunrise: "Rise",
	Sunset: "Set",
	"Evening dim": "Dim",
	Bedtime: "Bed",
};
function Charts(p: {
	profile: Profile;
	curve: Curve;
	moments: Moments;
	at: number;
}) {
	const { profile, curve } = p;
	const ms = moments(p.moments);
	const pts = (f: (i: number) => number) =>
		curve.kelvin.map((_, i): [number, number] => [i * 5, f(i)]);
	const sunrise = ms.find((m) => m.label === "Sunrise")?.at ?? 0;
	const night = [
		{ from: 0, to: Math.max(0, sunrise - 15) },
		{ from: profile.bedtime, to: 1440 },
	];
	const vlines = ms.map((m) => ({
		at: m.at,
		label: m.label,
		short: MOMENT_SHORT[m.label] ?? m.label,
	}));
	const pick = (m: number) => {
		scrubbed.value = m;
	};
	const stops = Array.from({ length: 49 }, (_, i) => {
		const m = i * 30;
		return `${kelvinRGB(curveAt(curve, m).kelvin)} ${((m / 1440) * 100).toFixed(1)}%`;
	});
	return (
		<div class="lc-charts">
			<h3>
				Brightness <span>%</span>
			</h3>
			<Chart
				height={190}
				top={36}
				y={[0, 100]}
				ticks={[0, 50, 100]}
				axis={false}
				night={night}
				vlines={vlines}
				label="Brightness curve"
				cursor={p.at}
				onPick={pick}
				series={[
					{
						cls: "s-curve",
						pts: pts((i) => curve.brightnessPct[i] ?? 0),
						area: true,
					},
					{
						cls: "s-sleep",
						pts: [
							[0, profile.sleep.brightnessPct],
							[1440, profile.sleep.brightnessPct],
						],
					},
				]}
			/>
			<h3>
				Colour temperature <span>K</span>
			</h3>
			<Chart
				height={170}
				top={20}
				y={[2000, 6000]}
				ticks={[2000, 4000, 6000]}
				fmtY={(v) => `${v / 1000}k`}
				axis
				night={night}
				vlines={ms.map((m) => ({ at: m.at }))}
				label="Colour temperature curve"
				cursor={p.at}
				onPick={pick}
				series={[
					{ cls: "s-curve", pts: pts((i) => curve.kelvin[i] ?? 0) },
					{
						cls: "s-sleep",
						pts: [
							[0, profile.sleep.kelvin],
							[1440, profile.sleep.kelvin],
						],
					},
				]}
			/>
			<div
				class="kstrip"
				style={{
					marginLeft: `${PAD_L}px`,
					marginRight: `${PAD_R}px`,
					background: `linear-gradient(90deg, ${stops.join(",")})`,
				}}
			/>
		</div>
	);
}

function params(p: Profile): [string, string, string][] {
	return [
		[
			"Colour range",
			`${fmtK(p.kelvin[0])}–${fmtK(p.kelvin[1])}\u00a0K`,
			"kelvin",
		],
		[
			"Sunrise window",
			`${hhmm(p.sunrise.earliest)}–${hhmm(p.sunrise.latest)}${p.sunrise.offset ? `, ${signed(p.sunrise.offset, " min")}` : ""}`,
			"sunrise",
		],
		[
			"Sunset window",
			`${hhmm(p.sunset.earliest)}–${hhmm(p.sunset.latest)}${p.sunset.offset ? `, ${signed(p.sunset.offset, " min")}` : ""}`,
			"sunset",
		],
		["Full day at", `${p.fullDayElevation}° sun`, "fullDayElevation"],
		["Bedtime", hhmm(p.bedtime), "bedtime"],
		["Evening dim", span(p.dimMinutes), "dimMinutes"],
		["Evening level", `${p.eveningPct}%`, "eveningPct"],
		["Sleep", `${p.sleep.brightnessPct}% · ${K(p.sleep.kelvin)}`, "sleep"],
		["Warm on dim", p.warmOnDim ? "On" : "Off", "warmOnDim"],
	];
}

export function CurvePage({ store }: { store: Store }) {
	const house = store.house.value;
	const day = store.day.value;
	const profiles = store.profiles.value;
	const layout = store.layout.value;
	const roomsOf = (id: string) =>
		layout.filter((r) => store.rooms.get(r.id)?.peek().profile === id);
	const main = mainProfile({
		rooms: Object.fromEntries([...store.rooms].map(([k, r]) => [k, r.peek()])),
		profiles,
	});
	const name =
		picked.value && Object.hasOwn(profiles, picked.value) ? picked.value : main;
	const profile = name ? profiles[name] : undefined;
	const curve = name ? day?.curves[name] : undefined;
	const info = name ? house?.curves[name] : undefined;
	if (!house || !day || !name || !profile || !curve || !info)
		return (
			<main class="curve-layout">
				<p class="faint">Loading…</p>
			</main>
		);
	const at = scrubbed.value ?? Math.round(house.minute / 5) * 5;
	const v = curveAt(curve, at);
	const ms = moments(info.moments);
	const lights = roomsOf(name)
		.flatMap((r) => r.lights)
		.flatMap((id) => store.lights.get(id)?.value ?? [])
		.filter((l) => l.cctOffsetK !== 0);
	return (
		<>
			<div class="report-head">
				<div>
					<div class="meta">
						<span>{dateLabel(store.serviceNow(), store.offset.value)}</span>
						<span>
							Sunrise {hhmm(day.sunrise)} · sunset {hhmm(day.sunset)}
						</span>
					</div>
					<h1>Curve</h1>
				</div>
				<div class="prof-pick">
					<label for="prof">Profile</label>
					<select
						id="prof"
						value={name}
						onChange={(e) => {
							picked.value = e.currentTarget.value;
						}}
					>
						{Object.keys(profiles).map((k) => (
							<option key={k} value={k}>
								{k}
							</option>
						))}
					</select>
					<span class="faint">
						{roomsOf(name)
							.map((r) => roomName(r.id))
							.join(", ") || "No rooms"}
					</span>
				</div>
			</div>
			<main class="curve-layout">
				<section class="card" aria-label="Today’s curve">
					<div class="legend">
						<span>
							<i class="curve" />
							Curve
						</span>
						<span>
							<i class="sleep" />
							Sleep target
						</span>
						<span>
							<i class="band sleep" />
							Night
						</span>
					</div>
					<Charts
						profile={profile}
						curve={curve}
						moments={info.moments}
						at={at}
					/>
					<label class="sr" for="scrub">
						Time of day
					</label>
					<input
						class="scrub"
						id="scrub"
						type="range"
						min="0"
						max="1435"
						step="5"
						value={at}
						aria-valuetext={`${hhmm(at)}, ${Math.round(v.brightnessPct)} percent, ${Math.round(v.kelvin)} kelvin`}
						onInput={(e) => {
							scrubbed.value = Number(e.currentTarget.value);
						}}
					/>
					<div class="readout" aria-live="polite">
						<Swatch k={v.kelvin} b={v.brightnessPct} cls="lg" />
						<time class="big">{hhmm(at)}</time>
						<span class="big">
							{Math.round(v.brightnessPct)}% · {fmtK(v.kelvin)} K
						</span>
						<span class="faint">{phase(info.moments, at)}</span>
					</div>
				</section>
				<aside class="stack">
					<section class="card">
						<h2>Moments</h2>
						<ul class="moments">
							{ms.map((m) => (
								<li key={m.label}>
									<span>{m.label}</span>
									<span class="in" />
									<time>{hhmm(m.at)}</time>
								</li>
							))}
						</ul>
					</section>
					{lights.length ? (
						<section class="card">
							<div class="card-head">
								<h2>Calibrated lights</h2>
								<span class="faint">at {hhmm(at)}</span>
							</div>
							<table class="caltab" aria-label="Calibrated lights">
								<thead>
									<tr>
										<th scope="col">Light</th>
										<th scope="col">Offset</th>
										<th scope="col">Gets</th>
									</tr>
								</thead>
								<tbody>
									{lights.map((l) => {
										const k = calibrated(v.kelvin, l.cctOffsetK, l.caps.kelvin);
										return (
											<tr key={l.id}>
												<td>{l.id}</td>
												<td class="v">{signed(l.cctOffsetK)}</td>
												<td class="v">
													<Swatch k={k} b={v.brightnessPct} />
													{K(k)}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</section>
					) : null}
					<section class="card">
						<div class="card-head">
							<h2>Profile</h2>
							<code class="faint">{name}</code>
						</div>
						<dl class="params">
							{params(profile).map(([a, b, c]) => [
								<dt key={`${c}t`}>{a}</dt>,
								<dd key={`${c}v`}>{b}</dd>,
								<dd key={`${c}k`}>
									<code>{c}</code>
								</dd>,
							])}
						</dl>
						<p class="faint foot">
							Read-only. Change <code>config.json</code> and restart to compare.
						</p>
					</section>
				</aside>
			</main>
		</>
	);
}
