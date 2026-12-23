// Icon glyphs from design/ui-v3/mock.js. Each draws in currentColor.
export const glyphs: Record<string, string> = {
	switch:
		'<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="2"/>',
	command: '<path d="M8 3v10" stroke="currentColor" stroke-width="2"/>',
	following:
		'<path d="M1.5 9.5c1.6-3.2 3-4.5 4.3-4.5 2.6 0 2.4 6.5 5 6.5 1.3 0 2.4-1.3 3.7-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
	hold: '<path d="M8 2l6 6-6 6-6-6z" fill="currentColor"/>',
	release:
		'<path d="M8 2.5l5.5 5.5-5.5 5.5-5.5-5.5z" fill="none" stroke="currentColor" stroke-width="1.6"/>',
	sleep:
		'<path d="M11.5 10.8A5.5 5.5 0 0 1 6 2.6a5.5 5.5 0 1 0 7.4 7.4 5.4 5.4 0 0 1-1.9.8z" fill="currentColor"/>',
	late: '<path d="M8 1.8l6.6 11.7H1.4z" fill="currentColor"/><path d="M8 6.2v3.6M8 11.4v.5" stroke="var(--surface)" stroke-width="1.6"/>',
	bad: '<circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5.6 5.6l4.8 4.8m0-4.8l-4.8 4.8" stroke="var(--surface)" stroke-width="1.7"/>',
	diff: '<rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 4.5l3.5 7h-7z" fill="none" stroke="currentColor" stroke-width="1.4"/>',
	power:
		'<path d="M8 2v6M4.6 4.4a5 5 0 1 0 6.8 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	off: '<circle cx="8" cy="8" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/>',
	paused:
		'<path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" stroke-width="2.4"/>',
	stage:
		'<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.2 2"/>',
	offline:
		'<path d="M3 3l10 10M2 6.5a9 9 0 0 1 12 0M4.5 9a5.5 5.5 0 0 1 7 0M8 12.2v.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
	waiting:
		'<circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 5v3.2l2.2 1.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
	cal: '<circle cx="8" cy="8" r="5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 3a5 5 0 0 1 0 10z" fill="currentColor"/>',
	tune: '<path d="M2 5h12M2 11h12" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="10" cy="5" r="2" fill="var(--surface)" stroke="currentColor" stroke-width="1.5"/><circle cx="6" cy="11" r="2" fill="var(--surface)" stroke="currentColor" stroke-width="1.5"/>',
	chev: '<path d="M4.5 6.5L8 10l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
	check:
		'<path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
	close:
		'<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
	minus:
		'<path d="M3.5 8h9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	plus: '<path d="M3.5 8h9M8 3.5v9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
	preview:
		'<path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8z" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="8" cy="8" r="2" fill="currentColor"/>',
	sun: '<circle cx="8" cy="8" r="3" fill="currentColor"/><path d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
	sunset:
		'<path d="M3.5 11a4.5 4.5 0 0 1 9 0z" fill="currentColor"/><path d="M1.5 13.5h13M8 2.5v2M3.2 5.2l1.4 1.4M12.8 5.2l-1.4 1.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
	ok: '<circle cx="8" cy="8" r="6.5" fill="currentColor"/><path d="M5 8.2l2 2 4-4.4" fill="none" stroke="var(--surface)" stroke-width="1.7" stroke-linecap="round"/>',
};
for (const [alias, name] of [
	["pause", "paused"],
	["held", "hold"],
	["unavailable", "offline"],
	["staged", "stage"],
	["calib", "cal"],
] as const)
	glyphs[alias] = glyphs[name] ?? "";
