// Sample house shared by the evening status mocks. Fictional rooms and lights.
// Each light mirrors GET / lights[name]: state, curve target, cctOffsetK,
// holds with since/source, capability range.
import { defaults as p, target } from "./mock.js";

export const sun = { sunrise: 372, sunset: 1084 };
export const evening = 1275;
export function house(minute = evening, o = {}) {
	const t = target(p, minute, sun);
	const sl = target(p, minute, sun, true);
	const bed = o.bedroomSleep;
	return [
		{
			id: "living",
			name: "Living room",
			lights: [
				{ name: "Floor lamp", state: "following", ...t },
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
				},
				{ name: "Reading lamp", state: "following", ...t, cctOffsetK: 100 },
			],
		},
		{
			id: "kitchen",
			name: "Kitchen",
			mode: o.kitchenPaused ? "paused" : undefined,
			since: "22:05",
			lights: [
				o.kitchenPaused
					? {
							name: "Ceiling",
							state: "following",
							brightnessPct: 100,
							kelvin: 4000,
							caps: [2700, 6500],
						}
					: { name: "Ceiling", state: "off", caps: [2700, 6500] },
				{
					name: "Counter strip",
					state: o.kitchenPaused ? "off" : "following",
					...t,
					colour: false,
					note: "brightness only",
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
				},
				bed
					? {
							name: "Bedside lamp",
							state: "following",
							...sl,
							cctOffsetK: -100,
							caps: [2200, 4000],
						}
					: {
							name: "Bedside lamp",
							state: "off",
							cctOffsetK: -100,
							caps: [2200, 4000],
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
