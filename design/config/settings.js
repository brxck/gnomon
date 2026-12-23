// The Settings page: how long manual changes last, the remotes' buttons,
// what's been changed here and Export config, and what stays in config.json.
//
// ?s= rest | ttl | listen | button | new-button | reset | menu
//     ttl: Manual changes set to 4 h and just saved.
//     listen: "Add button" waiting for a press on the Bedside remote.
//     button: the sheet for Living room remote's brightness_up_hold.
//     new-button: the sheet after a press was detected (Bedside, hold).
//     reset: the confirmation for Reset everything.
//     menu: the Display menu open, with Settings in it.

import { defaults, target } from "../ui-v3/mock.js";
import { sunsetTheme, warm } from "../ui-v3/v3.js";
import { bar, esc, fmtK, ico, icon, q, sun, wireBar } from "./config.js";

const s = new URLSearchParams(location.search).get("s") ?? "rest";
const clock = 1275;
sunsetTheme(clock, sun);
warm(target(defaults, clock, sun).kelvin, defaults.kelvin);

// config.json's remotes, plus one button added here (over: true).
const remotes = [
	{
		id: "Living room remote",
		last: "20:41",
		buttons: [
			["on", { group: "Living room lights", power: true }],
			["off", { group: "Living room lights", power: false }],
			["brightness_up_click", { light: "Living room ceiling", step: 10 }],
			["brightness_down_click", { light: "Living room ceiling", step: -10 }],
			[
				"brightness_up_hold",
				{ light: "Living room ceiling", step: 10, repeatMs: 400 },
			],
			[
				"brightness_down_hold",
				{ light: "Living room ceiling", step: -10, repeatMs: 400 },
			],
			["brightness_up_release", { light: "Living room ceiling", stop: true }],
			["brightness_down_release", { light: "Living room ceiling", stop: true }],
		],
	},
	{
		id: "Bedside remote",
		last: "yesterday 23:02",
		buttons: [
			["single", { room: "Bedroom", sleep: "toggle" }],
			[
				"double",
				{ light: "Bedside lamp", set: { brightnessPct: 30, kelvin: 2200 } },
				true,
			],
			["hold", null],
		],
	},
	{
		id: "Kitchen switch",
		last: "19:12",
		buttons: [
			["on", { group: "Kitchen lights", power: true }],
			["off", { group: "Kitchen lights", power: false }],
		],
	},
];
const KINDS = [
	["none", "off", "Nothing", "Gnomon ignores this button"],
	[
		"sleep",
		"sleep",
		"Sleep on or off",
		"Toggle a room between Sleep and Following",
	],
	[
		"step",
		"plus",
		"Brighter or dimmer",
		"Step a light’s brightness; repeat while held",
	],
	["stop", "pause", "Stop stepping", "End a step that repeats, on release"],
	["power", "power", "Group on or off", "Turn a Zigbee group on or off"],
	["set", "tune", "Set a light", "Brightness, colour or both"],
];
const kindOf = (a) =>
	!a
		? "none"
		: "room" in a
			? "sleep"
			: "group" in a
				? "power"
				: "stop" in a
					? "stop"
					: "set" in a
						? "set"
						: "step";
function describe(a) {
	const k = kindOf(a);
	if (k === "none") return ["off", "Nothing", "seen, not used"];
	if (k === "sleep") return ["sleep", `${a.room} sleep on/off`, ""];
	if (k === "power")
		return ["power", `${a.group} ${a.power ? "on" : "off"}`, ""];
	if (k === "stop") return ["pause", `${a.light}: stop`, ""];
	if (k === "set")
		return [
			"tune",
			`${a.light} to ${[a.set.brightnessPct != null && `${a.set.brightnessPct}%`, a.set.kelvin && `${fmtK(a.set.kelvin)} K`].filter(Boolean).join(" · ")}`,
			"",
		];
	return [
		a.step > 0 ? "plus" : "minus",
		`${a.light} ${a.step > 0 ? "+" : "−"}${Math.abs(a.step)}%`,
		a.repeatMs ? `every ${a.repeatMs} ms while held` : "",
	];
}

const ttl = s === "ttl" ? 4 : 12;
const ttlCard = `<section class="card" aria-labelledby="ttl-h"><div class="card-head"><h2 id="ttl-h">Manual changes</h2><span class="faint"><code>holdTtlMs</code></span></div>
<p class="help">When a light is changed by hand, an app or a remote, Gnomon leaves it alone. It picks it up again when the light is turned off, or after this long.</p>
<div class="mrow prow${ttl !== 12 ? " over" : ""}"><span class="name"><label for="ttl">Manual changes last</label>${ttl !== 12 ? `<small class="def">config.json 12 h · <button class="btn quiet inline">${ico("reset")}Reset</button></small>` : "<small>1 to 72 hours</small>"}</span><span class="v"><output for="ttl">${ttl} h</output></span><span class="mini-step" id="ttl" role="group" aria-label="Manual changes last"><button class="btn sq" aria-label="An hour less">${icon("minus")}</button><button class="btn sq" aria-label="An hour more">${icon("plus")}</button></span></div>
${s === "ttl" ? `<p class="live" aria-live="polite">${icon("ok")}<span>Saved · new holds end after 4 h. Living room ceiling’s hold, from 20:41, still ends at 08:41.</span></p>` : ""}</section>`;

const remoteCard = `<section class="card remotes" aria-labelledby="rem-h"><div class="card-head"><h2 id="rem-h">Remotes</h2><span class="faint">${remotes.length} remotes</span></div>
<p class="help">What each button does. Button names are the <code>action</code> values Zigbee2MQTT reports.</p>
${remotes
	.map((r) => {
		const rows = r.buttons
			.map(([b, a, over]) => {
				const [ic, text, more] = describe(a);
				return `<li><button class="brow${a ? "" : " none"}${over ? " over" : ""}" data-b="${esc(b)}" aria-haspopup="dialog"><span class="act">${ico(ic)}<span>${esc(text)}<small><code>${esc(b)}</code>${more ? ` · ${esc(more)}` : ""}</small></span></span>${icon("chev")}</button></li>`;
			})
			.join("");
		const listen =
			s === "listen" && r.id === "Bedside remote"
				? `<div class="listening" role="status"><span class="spin" aria-hidden="true"></span><span>Press the button on <b>Bedside remote</b>…</span><button class="btn quiet">Cancel</button></div>`
				: `<div class="add-row"><button class="btn quiet">${icon("plus")}Add a button</button></div>`;
		return `<div class="remote"><div class="remote-head">${ico("remote")}<h3>${esc(r.id)}</h3><span class="faint">last pressed ${r.last}</span></div><ul class="btns">${rows}</ul>${listen}</div>`;
	})
	.join("")}
<div class="add-row"><button class="btn">${icon("plus")}Add a remote</button></div>
<p class="faint foot">Add a remote, then press any of its buttons: Gnomon picks it up from Zigbee2MQTT.</p></section>`;

const saved = [
	["Profile <b>day</b>", "bedtime 22:30, sunset shift −30 min", "curve.html"],
	["Profile <b>reading</b>", "new", "curve.html?p=reading"],
	["Bedside remote <code>double</code>", "new button", ""],
	...(s === "ttl" ? [["Manual changes", "4 h, was 12 h", ""]] : []),
];
const exportCard = `<section class="card" id="export" aria-labelledby="ex-h"><div class="card-head"><h2 id="ex-h">Saved here</h2><span class="faint">${saved.length} changes</span></div>
<p class="help"><code>config.json</code> is the starting point. What you change in Gnomon is kept in its state file, checked like <code>config.json</code> and used straight away, with no restart.</p>
<ul class="overrides">${saved.map(([a, b, h]) => `<li><span>${a}</span><span class="faint">${b}</span>${h ? `<a href="${h}${h.includes("?") ? (q ? `&${q.slice(1)}` : "") : q}" aria-label="Open">${icon("chev")}</a>` : ""}</li>`).join("")}</ul>
<div class="export"><button class="btn">${ico("download")}Export config</button><button class="btn quiet danger-text" id="reset-everything">Reset everything to config.json</button></div>
<p class="faint foot">Export config downloads <code>config.json</code> with these changes merged in, ready to replace the file. Defaults the file leaves out stay out.</p></section>`;

const advCard = `<details class="card adv"><summary><h2>In config.json only</h2><span class="faint">and the environment · restart to change</span>${icon("chev")}</summary>
<dl class="params"><dt>Location</dt><dd>51.5° N, 0.1° W</dd><dd><code>latitude</code></dd><dt>Time zone</dt><dd>Europe/London</dd><dd><code>timezone</code></dd><dt>MQTT broker</dt><dd>environment</dd><dd><code>MQTT_URL</code></dd><dt>Lights</dt><dd>12 lights</dd><dd><code>lights</code></dd><dt>Groups</dt><dd>2 groups</dd><dd><code>groups</code></dd><dt>Recording</dt><dd>Off</dd><dd><code>recording</code></dd><dt>Verified models</dt><dd>3</dd><dd><code>verifiedModels</code></dd></dl>
<p class="faint foot">Wakes are edited from the room’s wake line, and calibration and White via colour from the light sheet, on Status.</p></details>`;

function buttonSheet(o) {
	const a = o.action;
	const k = kindOf(a);
	const opt = (list, v) =>
		list
			.map((x) => `<option${x === v ? " selected" : ""}>${esc(x)}</option>`)
			.join("");
	const lights = [
		"Living room ceiling",
		"Floor lamp",
		"Reading lamp",
		"Bedside lamp",
		"Bedroom ceiling",
		"Kitchen ceiling",
		"Desk lamp",
	];
	const fields = {
		none: "",
		sleep: `<div class="mrow prow"><span class="name">Room</span><select aria-label="Room">${opt(["Living room", "Kitchen", "Study", "Bedroom", "Nursery"], a?.room)}</select></div>`,
		power: `<div class="mrow prow"><span class="name">Group</span><select aria-label="Group">${opt(["Living room lights", "Kitchen lights"], a?.group)}</select></div><div class="mrow prow"><span class="name">Turns it</span><span></span><span class="seg" role="radiogroup" aria-label="Turns it"><button aria-pressed="${a?.power === true}">On</button><button aria-pressed="${a?.power === false}">Off</button></span></div>`,
		stop: `<div class="mrow prow"><span class="name">Light</span><select aria-label="Light">${opt(lights, a?.light)}</select></div>`,
		step: `<div class="mrow prow"><span class="name">Light</span><select aria-label="Light">${opt(lights, a?.light)}</select></div>
<div class="mrow prow"><span class="name">Step<small>Negative dims</small></span><span class="v"><output>${a?.step > 0 ? "+" : "−"}${Math.abs(a?.step ?? 10)}%</output></span><span class="mini-step"><button class="btn sq" aria-label="Step, less">${icon("minus")}</button><button class="btn sq" aria-label="Step, more">${icon("plus")}</button></span></div>
<div class="mrow prow prow-bool"><span class="name">Repeat while held<small>Stops on a Stop button or after 10 s</small></span><button class="pswitch" role="switch" aria-checked="${Boolean(a?.repeatMs)}"><span class="v">${a?.repeatMs ? "On" : "Off"}</span><span class="box${a?.repeatMs ? " on" : ""}" aria-hidden="true">${a?.repeatMs ? icon("check") : ""}</span></button></div>
${a?.repeatMs ? `<div class="mrow prow"><span class="name">Every<small>200 ms or more</small></span><span class="v"><output>${a.repeatMs} ms</output></span><span class="mini-step"><button class="btn sq" aria-label="Every, less">${icon("minus")}</button><button class="btn sq" aria-label="Every, more">${icon("plus")}</button></span></div>` : ""}`,
		set: `<div class="mrow prow"><span class="name">Light</span><select aria-label="Light">${opt(lights, a?.light)}</select></div>
<div class="mrow prow"><span class="name">Brightness</span><span class="v"><output>${a?.set?.brightnessPct ?? 50}%</output></span><span class="mini-step"><button class="btn sq" aria-label="Brightness, less">${icon("minus")}</button><button class="btn sq" aria-label="Brightness, more">${icon("plus")}</button></span></div>
<div class="mrow prow"><span class="name">Colour</span><span class="v"><output>${fmtK(a?.set?.kelvin ?? 2700)} K</output></span><span class="mini-step"><button class="btn sq" aria-label="Colour, warmer">${icon("minus")}</button><button class="btn sq" aria-label="Colour, cooler">${icon("plus")}</button></span></div>
<p class="faint foot">The light is held at these values, like any manual change.</p>`,
	}[k];
	return `<div class="scrim"></div><aside class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg">${ico("remote")}</span><div><h2 id="sheet-h"><code>${esc(o.button)}</code></h2><p class="faint">${esc(o.remote)}${o.from ? ` · ${o.from}` : ""}</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
${o.detected ? `<p class="live">${icon("ok")}<span>Got it: <code>${esc(o.button)}</code>, pressed just now</span></p>` : ""}
<section class="sec"><h3>When pressed</h3><div class="acts" role="radiogroup" aria-label="When pressed">${KINDS.map(([key, ic, title, desc]) => `<label><input type="radio" name="kind"${key === k ? " checked" : ""}>${ico(ic)}<span class="mi"><b>${title}</b><span>${desc}</span></span></label>`).join("")}</div></section>
${fields ? `<section class="sec bfields">${fields}</section>` : ""}
<div class="sheet-actions">${o.detected ? "" : '<button class="btn quiet danger-text">Remove</button>'}<span class="spacer"></span><button class="btn">Cancel</button><button class="btn fill">Save</button></div>
<p class="faint foot">Saved buttons work at once; press it to try.</p></aside>`;
}

let sheet = "";
if (s === "button")
	sheet = buttonSheet({
		remote: "Living room remote",
		button: "brightness_up_hold",
		action: remotes[0].buttons[4][1],
		from: "config.json",
	});
if (s === "new-button")
	sheet = buttonSheet({
		remote: "Bedside remote",
		button: "hold",
		action: { light: "Bedside lamp", step: 10, repeatMs: 400 },
		detected: true,
	});
if (s === "reset")
	sheet = `<div class="scrim"></div><aside class="sheet small-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-h"><div class="sheet-head"><span class="ico-lg">${ico("reset")}</span><div><h2 id="sheet-h">Reset everything?</h2><p class="faint">Back to config.json</p></div><button class="icon-btn" aria-label="Close">${icon("close")}</button></div>
<p class="help">The ${saved.length} changes saved here are dropped, and Gnomon uses <code>config.json</code> as it is. Profiles made here are deleted, and rooms on them go back to their <code>config.json</code> profile.</p>
<div class="export"><button class="btn">${ico("download")}Export config first</button></div>
<div class="sheet-actions"><button class="btn">Cancel</button><button class="btn danger">Reset everything</button></div></aside>`;

document.body.innerHTML = `${bar("settings", { menu: s === "menu", clock: { minute: clock, sun } })}
<div class="report-head"><div><div class="meta"><span>Wed 23 Dec</span><span>For the whole house</span></div><h1>Settings</h1></div></div>
<main class="settings">${ttlCard}${remoteCard}${exportCard}${advCard}</main>${sheet}`;
if (sheet) document.body.classList.add("has-sheet");
wireBar();
