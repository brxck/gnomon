// A small fictional house, as its config.json would have it: keys left to
// the schema's defaults stay out. For the settings overlay tests.
const caps = {
	kelvin: [2200, 6500],
	colourModes: ["ct"],
	miredStep: 1,
	brightnessStep: 1,
	reportLatencyMs: 100,
};
export const file = {
	profiles: { day: { bedtime: 1380 }, nursery: { kelvin: [2000, 4500] } },
	rooms: {
		den: { profile: "day" },
		loft: { profile: "day" },
		nook: { profile: "nursery" },
	},
	lights: {
		"Den lamp": { room: "den", coordinator: "radio", capabilities: caps },
		"Loft lamp": { room: "loft", coordinator: "radio", capabilities: caps },
		"Nook lamp": { room: "nook", coordinator: "radio", capabilities: caps },
	},
	groups: {},
	remotes: {
		den_remote: {
			on: { light: "Den lamp", set: { brightnessPct: 80 } },
			off: { room: "den", sleep: "toggle" },
		},
	},
};
