// Sample house shared by the evening status mocks. Fictional rooms and lights.
// Each light mirrors GET / lights[name]: state, curve target, cctOffsetK,
// holds with since/source, capability range. v3 adds `day`: the hours it was
// on, holds, pauses and switch ticks, which the strips draw. The API has no
// such history yet (see NOTES.md).
import { defaults as p, target } from "./mock.js";

export const sun = { sunrise: 372, sunset: 1084 };
export const evening = 1275;
const sw = (...at) => at.map((a) => ({ at: a, kind: "ev" }));
export function house(minute = evening, o = {}) {
	const t = target(p, minute, sun);
	const sl = target(p, minute, sun, true);
	const bed = o.bedroomSleep;
	const kp = o.kitchenPaused;
	return [
		{
			id: "living",
			name: "Living room",
			lights: [
				{
					name: "Floor lamp",
					state: "following",
					...t,
					day: {
						on: [
							[400, 500],
							[1010, 1440],
						],
						ticks: sw(400, 500, 1010),
					},
				},
				{
					name: "Ceiling",
					state: "held",
					brightnessPct: 70,
					kelvin: t.kelvin,
					curveBrightness: t.brightnessPct,
					cctOffsetK: -150,
					configOffsetK: 0,
					caps: [2000, 6500],
					model: "Ceiling light",
					held: { brightness: { since: "20:41", by: "Living room remote" } },
					day: {
						on: [[1020, 1440]],
						holds: [
							{ axis: "brightnessPct", from: 1241, to: minute, value: 70 },
						],
						ticks: [...sw(1020), { at: 1241, kind: "hold" }],
					},
				},
				{
					name: "Reading lamp",
					state: "following",
					...t,
					cctOffsetK: 100,
					day: { on: [[1080, 1440]], ticks: sw(1080) },
				},
			],
		},
		{
			id: "kitchen",
			name: "Kitchen",
			mode: kp ? "paused" : undefined,
			since: "22:05",
			lights: [
				kp
					? {
							name: "Ceiling",
							state: "following",
							brightnessPct: 100,
							kelvin: 4000,
							caps: [2700, 6500],
							day: {
								on: [
									[410, 470],
									[1080, 1440],
								],
								holds: [
									{ axis: "brightnessPct", from: 1325, to: minute, value: 100 },
									{ axis: "kelvin", from: 1325, to: minute, value: 4000 },
								],
								paused: [[1325, minute]],
								ticks: sw(410, 470, 1080, 1325),
							},
						}
					: {
							name: "Ceiling",
							state: "off",
							caps: [2700, 6500],
							day: {
								on: [
									[410, 470],
									[1080, 1230],
								],
								ticks: sw(410, 470, 1080, 1230),
							},
						},
				{
					name: "Counter strip",
					state: kp ? "off" : "following",
					...t,
					colour: false,
					note: "brightness only",
					day: {
						on: [[1000, kp ? 1325 : 1440]],
						ticks: sw(1000, ...(kp ? [1325] : [])),
					},
				},
			],
		},
		{
			id: "study",
			name: "Study",
			lights: [
				{
					name: "Desk lamp",
					state: "held",
					brightnessPct: 40,
					kelvin: t.kelvin,
					curveBrightness: t.brightnessPct,
					model: "Desk lamp",
					held: { brightness: { since: "19:12", by: "Desk switch" } },
					day: {
						on: [
							[540, 720],
							[790, 1440],
						],
						holds: [
							{ axis: "brightnessPct", from: 1152, to: minute, value: 40 },
						],
						ticks: [...sw(540, 720, 790), { at: 1152, kind: "hold" }],
					},
				},
			],
		},
		{
			id: "bedroom",
			name: "Bedroom",
			mode: bed ? "sleep" : undefined,
			since: "22:30",
			lights: [
				{
					name: "Ceiling",
					state: "staged",
					kelvin: bed ? sl.kelvin : t.kelvin,
					day: { on: [[395, 440]], ticks: sw(395, 440) },
				},
				bed
					? {
							name: "Bedside lamp",
							state: "following",
							...sl,
							cctOffsetK: -100,
							caps: [2200, 4000],
							day: {
								on: [
									[390, 430],
									[1290, 1440],
								],
								sleep: [[1350, 1440]],
								ticks: sw(390, 430, 1290, 1350),
							},
						}
					: {
							name: "Bedside lamp",
							state: "off",
							cctOffsetK: -100,
							caps: [2200, 4000],
							day: { on: [[390, 430]], ticks: sw(390, 430) },
						},
			],
		},
	];
}
export function eveningEvents(t) {
	return [
		{
			at: "21:10",
			icon: "command",
			text: `Living room: 2 lights dimmed to ${Math.round(t.brightnessPct)}%`,
			why: "Evening dim, 1 h 50 min to bedtime. Ceiling skipped: brightness held",
		},
		{
			at: "20:41",
			icon: "switch",
			text: "Living room remote: Ceiling brightened to 70%",
		},
		{
			at: "20:41",
			icon: "hold",
			text: "Living room ceiling held on brightness",
			why: "Colour keeps following until it’s turned off",
		},
		{ at: "19:12", icon: "switch", text: "Desk switch: dimmed to 40%" },
		{ at: "19:12", icon: "hold", text: "Desk lamp held on brightness" },
	];
}
