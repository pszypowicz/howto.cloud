// A panel behind a cog button in the top right corner that changes the cloud while the page runs.
// cloud.js loads it on every page view. The changes stay in this browser until Reset.

const STORAGE_KEY = "howto.cloud:tune";
const ALPHA = /\/\s*[\d.]+\s*\)\s*$/; // the alpha part of "rgb(r g b / a)"

// Preset characters from light to dense. The empty first character is added in code.
const RAMPS = [".:-=+*#", ".:-=+*#%@", ".,:;+*?%S#@", ".:oO0@", "-=#", ".oO@"];

// Each control shows its hint when the pointer rests on it.
const GROUPS = [
	{
		title: "Look",
		controls: [
			{
				key: "theme",
				label: "Theme",
				options: ["system", "light", "dark"],
				hint: "Shows the page in light or dark mode. System follows the device setting.",
			},
			{
				key: "lightOpacity",
				label: "Light opacity",
				min: 0.05,
				max: 1,
				step: 0.01,
				hint: "Opacity of the cloud characters in light mode. At 1, the characters are as dark as the text.",
			},
			{
				key: "darkOpacity",
				label: "Dark opacity",
				min: 0.05,
				max: 1,
				step: 0.01,
				hint: "Opacity of the cloud characters in dark mode. At 1, the characters are as bright as the text.",
			},
			{
				key: "weight",
				label: "Weight",
				min: 100,
				max: 900,
				step: 100,
				hint: "Font weight of the cloud characters. 400 is regular and 700 is bold.",
			},
			{
				key: "ramp",
				label: "Characters",
				hint: "Characters from the thinnest part of a cloud to the densest. Pick a preset or type your own.",
			},
			{
				key: "fontSize",
				label: "Font size",
				min: 5,
				max: 28,
				step: 1,
				hint: "Size of the cloud characters in CSS pixels. Very large screens get bigger characters on their own.",
			},
		],
	},
	{
		title: "Shape",
		controls: [
			{
				key: "amount",
				label: "Amount",
				min: -0.4,
				max: 0.8,
				step: 0.02,
				hint: "How much of the sky is cloud. Lower values give fewer and smaller clouds. At 0.8, the cloud fills the whole sky.",
			},
			{
				key: "scalePerWidth",
				label: "Size per width",
				min: 0.04,
				max: 0.5,
				step: 0.01,
				hint: "Cloud size as a share of the screen width. Min size and Max size limit the result.",
			},
			{
				key: "minScale",
				label: "Min size",
				min: 40,
				max: 500,
				step: 10,
				hint: "Smallest cloud size in CSS pixels. Narrow screens, such as phones, use it.",
			},
			{
				key: "maxScale",
				label: "Max size",
				min: 40,
				max: 800,
				step: 10,
				hint: "Largest cloud size in CSS pixels. Wide screens use it.",
			},
			{
				key: "stretch",
				label: "Stretch",
				min: 0.5,
				max: 4,
				step: 0.1,
				hint: "How many times wider than tall the clouds are.",
			},
			{
				key: "edge",
				label: "Edge",
				min: 0.2,
				max: 0.8,
				step: 0.01,
				hint: "Where a cloud starts. A lower value gives bigger clouds with longer, softer edges.",
			},
			{
				key: "core",
				label: "Core",
				min: 0.3,
				max: 1,
				step: 0.01,
				hint: "Where a cloud reaches its densest characters. A lower value gives denser clouds with harder edges.",
			},
		],
	},
	{
		title: "Motion",
		controls: [
			{
				key: "drift",
				label: "Drift",
				min: 0,
				max: 0.15,
				step: 0.002,
				hint: "Speed at which the clouds move from left to right. 0 stops them.",
			},
			{
				key: "evolve",
				label: "Change",
				min: 0,
				max: 0.08,
				step: 0.002,
				hint: "Speed at which the cloud shapes change. 0 keeps the shapes fixed.",
			},
			{
				key: "pointerRadius",
				label: "Pointer radius",
				min: 0,
				max: 400,
				step: 10,
				hint: "Size in CSS pixels of the area that the mouse or a finger opens in the cloud.",
			},
			{
				key: "thinning",
				label: "Thinning",
				min: 0,
				max: 1,
				step: 0.05,
				hint: "How much of the cloud the mouse or a finger clears at the center. 1 clears all of it.",
			},
		],
	},
	{
		title: "Text",
		controls: [
			{
				key: "textOpacity",
				label: "Opacity behind",
				min: 0,
				max: 1,
				step: 0.05,
				hint: "Share of the cloud opacity that remains behind the name, the links and the wordmark. 1 changes nothing.",
			},
			{
				key: "opacityRadius",
				label: "Opacity radius",
				min: 0,
				max: 400,
				step: 10,
				hint: "Distance in CSS pixels from the text over which the cloud returns to full opacity. Phones use a smaller distance.",
			},
			{
				key: "textDensity",
				label: "Density behind",
				min: 0,
				max: 1,
				step: 0.05,
				hint: "Share of the cloud characters that remain behind the text. At 0, no characters remain. 1 changes nothing.",
			},
			{
				key: "densityRadius",
				label: "Density radius",
				min: 0,
				max: 400,
				step: 10,
				hint: "Distance in CSS pixels from the text over which the characters return to full density. Phones use a smaller distance.",
			},
		],
	},
];

/**
 * Builds the panel. `settings` is the object that cloud.js reads, `apply` takes the set of changed
 * keys and updates the cloud, and `speed` reports the measured work and the character size.
 */
export function mount(settings, apply, speed) {
	const theme = findThemeRules();
	const themeColors = [...document.querySelectorAll('meta[name="theme-color"]')].map((meta) => ({
		meta,
		media: meta.media,
		dark: meta.media.includes("dark"),
	}));
	const controls = new Map(GROUPS.flatMap((group) => group.controls).map((control) => [control.key, control]));
	const defaults = {
		theme: "system",
		lightOpacity: readAlpha(theme.light),
		darkOpacity: readAlpha(theme.dark),
		...settings,
	};
	const values = { ...defaults, ...storedValues(defaults, controls) };

	const inputs = new Map();
	const undos = new Map(); // the reset button of each setting
	const pending = new Set(); // keys changed since the cloud last applied them
	let frame = 0; // the pending apply
	const panel = element("aside", { className: "tune", ariaLabel: "Cloud settings" });
	// The panel starts closed on every visit, so it never covers the page by surprise.
	const details = element("details");
	const summary = element("summary", { title: "Cloud settings", ariaLabel: "Cloud settings" });
	summary.dataset.cloudFade = ""; // cloud.js lightens the cloud behind the button
	summary.append(cogIcon());
	details.append(summary);
	const body = element("div", { className: "tune-body" });
	// Touch screens show no hover hints, so the hint of the setting touched last shows here.
	// On devices with a mouse, tune.css shows this line only after the Tab key moved the focus,
	// because a click into a text field or a dropdown also counts as keyboard focus to the browser.
	const hint = element("p", { className: "tune-hint", textContent: "Tap a setting to see what it does." });
	body.append(hint);
	document.addEventListener("keydown", (event) => event.key === "Tab" && body.classList.add("is-keyboard"));
	document.addEventListener("pointerdown", () => body.classList.remove("is-keyboard"));
	details.append(body);
	panel.append(details);

	for (const group of GROUPS) {
		const fieldset = element("fieldset");
		fieldset.append(element("legend", { textContent: group.title }));
		for (const control of group.controls) {
			fieldset.append(row(control));
		}
		body.append(fieldset);
	}

	const output = element("pre", { className: "tune-output" });
	const copy = element("button", { type: "button", textContent: "Copy" });
	const reset = element("button", { type: "button", textContent: "Reset all" });
	const actions = element("div", { className: "tune-actions" });
	actions.append(copy, reset);
	const speedLine = speedRow();
	body.append(output, speedLine.line, actions);

	copy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(output.textContent);
			copy.textContent = "Copied";
		} catch {
			// The clipboard works only on HTTPS and localhost, so select the text instead.
			getSelection().selectAllChildren(output);
			copy.textContent = "Selected";
		}
		setTimeout(() => (copy.textContent = "Copy"), 1500);
	});
	reset.addEventListener("click", () => {
		for (const key of Object.keys(values)) {
			if (values[key] !== defaults[key]) {
				pending.add(key);
			}
		}
		Object.assign(values, defaults);
		for (const [key, input] of inputs) {
			input.set(values[key]);
		}
		update({ save: true });
	});
	details.addEventListener("toggle", () => speedLine.watch(details.open));
	// Escape closes the panel wherever the focus is, because Safari does not focus a slider on a click.
	document.addEventListener("keydown", (event) => {
		if (event.key === "Escape" && details.open) {
			const focusWasInPanel = panel.contains(document.activeElement);
			details.open = false;
			if (focusWasInPanel) {
				summary.focus();
			}
		}
	});

	// The cloud reacts to touches and drags on the whole page. Inside the panel,
	// they belong to the controls and to scrolling the panel.
	for (const type of ["pointermove", "touchstart", "touchmove", "touchend"]) {
		panel.addEventListener(type, (event) => event.stopPropagation(), { passive: true });
	}

	// The panel stays hidden until its styles load, so it never shows unstyled.
	panel.hidden = true;
	const styles = element("link", { rel: "stylesheet", href: "/tune.css" });
	styles.addEventListener("load", () => {
		panel.hidden = false;
		apply(new Set(["fade"])); // the cog now has a size, so the cloud can lighten behind it
	});
	document.head.append(styles);
	// cloud.js keeps a slot for the settings button next to its animation switch.
	(document.querySelector(".corner-slot") ?? document.body).append(panel);

	// Values stored on an earlier visit apply once. With nothing stored, the cloud needs no update.
	for (const key of Object.keys(values)) {
		if (values[key] !== defaults[key]) {
			pending.add(key);
		}
	}
	update({ save: false });

	// The measured work per field update, and the character size that it led to.
	function speedRow() {
		const line = element("div", { className: "tune-speed" });
		const report = element("span");
		const undo = element("button", {
			type: "button",
			className: "tune-undo",
			textContent: "↺",
			title: "Go back to the smallest characters and measure again",
			ariaLabel: "Go back to the smallest characters and measure again",
		});
		undo.addEventListener("click", () => {
			speed.reset();
			refresh();
		});
		line.title =
			"The page measures how long the cloud takes to update. When it is too slow, the characters grow one step, so there are fewer to draw.";
		const refresh = () => {
			const work = speed.work ? `${speed.work.toFixed(1)} ms per update` : "measuring";
			const enlarged = speed.step ? `, enlarged ${speed.step} of ${speed.steps} steps` : "";
			report.textContent = `Speed: ${work}. Characters ${speed.fontSize.toFixed(1)} px${enlarged}.`;
			markDefault(undo, speed.step === 0);
		};
		let timer = 0;
		// The report refreshes once a second while the panel is open.
		const watch = (open) => {
			clearInterval(timer);
			if (open) {
				refresh();
				timer = setInterval(refresh, 1000);
			}
		};
		line.append(report, undo);
		return { line, watch };
	}

	// One line per setting: its name, its control, the value for sliders, and a reset button.
	function row(control) {
		const id = `tune-${control.key}`;
		const descriptionId = `${id}-description`;
		const line = element("div", { className: "tune-row", title: control.hint });
		line.append(element("label", { htmlFor: id, textContent: control.label }));
		// Screen readers read the hint as the description of the control.
		line.append(element("span", { id: descriptionId, className: "tune-description", hidden: true, textContent: control.hint }));
		if (control.options) {
			const select = element("select", { id });
			select.setAttribute("aria-describedby", descriptionId);
			for (const option of control.options) {
				select.append(element("option", { value: option, textContent: option }));
			}
			select.value = values[control.key];
			select.addEventListener("change", () => change(control.key, select.value));
			inputs.set(control.key, { set: (value) => (select.value = value) });
			line.append(select);
		} else if (control.key === "ramp") {
			line.append(rampInput(id, descriptionId));
		} else {
			const range = element("input", { id, type: "range", min: control.min, max: control.max, step: control.step });
			range.setAttribute("aria-describedby", descriptionId);
			// The slider announces its own value, so the visible copy stays out of the accessibility tree.
			const shown = element("output", { htmlFor: id, ariaHidden: "true" });
			const set = (value) => {
				range.value = value;
				shown.textContent = value;
			};
			set(values[control.key]);
			range.addEventListener("input", () => {
				shown.textContent = range.value;
				change(control.key, Number(range.value));
			});
			inputs.set(control.key, { set });
			line.append(range, shown);
		}

		const initial = defaults[control.key];
		const shownDefault = control.key === "ramp" ? `"${initial.trimStart()}"` : initial;
		const undo = element("button", {
			type: "button",
			className: "tune-undo",
			textContent: "↺",
			title: `Reset to ${shownDefault}`,
			ariaLabel: `Reset ${control.label.toLowerCase()} to ${shownDefault}`,
		});
		undo.addEventListener("click", () => {
			inputs.get(control.key).set(initial);
			change(control.key, initial);
		});
		undos.set(control.key, undo);
		line.append(undo);
		const show = () => (hint.textContent = `${control.label}: ${control.hint}`);
		line.addEventListener("pointerdown", show);
		line.addEventListener("focusin", show);
		return line;
	}

	// A preset list and a text field. The text field takes any characters, from light to dense.
	function rampInput(id, descriptionId) {
		const wrap = element("span", { className: "tune-ramp" });
		const select = element("select", { ariaLabel: "Preset characters" });
		select.setAttribute("aria-describedby", descriptionId);
		for (const ramp of RAMPS) {
			select.append(element("option", { value: ramp, textContent: ramp }));
		}
		select.append(element("option", { value: "", textContent: "custom" }));
		const text = element("input", { id, type: "text", maxLength: 40, spellcheck: false, autocapitalize: "off", autocomplete: "off" });
		text.setAttribute("aria-describedby", descriptionId);
		const set = (ramp) => {
			text.value = ramp.trimStart();
			select.value = RAMPS.includes(text.value) ? text.value : "";
		};
		set(values.ramp);
		select.addEventListener("change", () => {
			if (select.value) {
				text.value = select.value;
				change("ramp", ` ${select.value}`);
			} else {
				text.focus();
			}
		});
		text.addEventListener("input", () => {
			select.value = RAMPS.includes(text.value) ? text.value : "";
			change("ramp", ` ${text.value.replace(/\s/g, "")}`);
		});
		inputs.set("ramp", { set });
		wrap.append(select, text);
		return wrap;
	}

	function change(key, value) {
		values[key] = value;
		pending.add(key);
		// The cloud is invisible where the edge is not below the core.
		if (key === "edge" && values.core < value + 0.02) {
			values.core = Math.min(1, Math.round((value + 0.02) * 100) / 100);
			inputs.get("core").set(values.core);
			pending.add("core");
		}
		if (key === "core" && values.edge > value - 0.02) {
			values.edge = Math.max(0, Math.round((value - 0.02) * 100) / 100);
			inputs.get("edge").set(values.edge);
			pending.add("edge");
		}
		update({ save: true });
	}

	function update({ save }) {
		for (const key of Object.keys(settings)) {
			settings[key] = values[key];
		}
		writeAlpha(theme.light, values.lightOpacity);
		writeAlpha(theme.dark, values.darkOpacity);
		theme.media.media.mediaText = { system: theme.query, light: "not all", dark: "all" }[values.theme];
		document.documentElement.style.colorScheme = values.theme === "system" ? "" : values.theme;
		// The browser toolbar color follows the theme too.
		for (const { meta, media, dark } of themeColors) {
			meta.media = values.theme === "system" ? media : dark === (values.theme === "dark") ? "all" : "not all";
		}
		for (const [key, undo] of undos) {
			markDefault(undo, values[key] === defaults[key]);
		}

		const changed = Object.keys(values).filter((key) => values[key] !== defaults[key]);
		output.textContent = changed.length
			? changed.map((key) => `${key}: ${JSON.stringify(values[key])}`).join("\n")
			: "No changes from the defaults.";
		summary.classList.toggle("is-custom", changed.length > 0);
		if (save) {
			store(Object.fromEntries(changed.map((key) => [key, values[key]])));
		}

		// A slider fires many events per frame, so the cloud applies the changes once per frame.
		if (pending.size && !frame) {
			frame = requestAnimationFrame(() => {
				frame = 0;
				const keys = new Set([...pending].map((key) => (THEME_KEYS.includes(key) ? "colors" : key)));
				pending.clear();
				apply(keys);
			});
		}
	}
}

// Settings that live in style.css. cloud.js redraws its characters in the new colors for them.
const THEME_KEYS = ["theme", "lightOpacity", "darkOpacity"];

/** A reset button at its default has nothing to do, so it is dimmed and left out of the tab order. */
function markDefault(button, isDefault) {
	button.classList.toggle("is-default", isDefault);
	button.tabIndex = isDefault ? -1 : 0;
}

/** The stored values that are still valid settings, within the range of their controls. */
function storedValues(defaults, controls) {
	const valid = {};
	for (const [key, value] of Object.entries(load())) {
		const control = controls.get(key);
		if (!control || typeof value !== typeof defaults[key]) {
			continue;
		}
		const allowed = control.options
			? control.options.includes(value)
			: key === "ramp"
				? value.startsWith(" ") && value.length <= 41
				: Number.isFinite(value) && value >= control.min && value <= control.max;
		if (allowed) {
			valid[key] = value;
		}
	}
	return valid;
}

/** Keeps the changed values, and removes the stored entry when nothing differs from the defaults. */
function store(changed) {
	try {
		if (Object.keys(changed).length) {
			localStorage.setItem(STORAGE_KEY, JSON.stringify(changed));
		} else {
			localStorage.removeItem(STORAGE_KEY);
		}
	} catch {
		// Storage can be off. The panel still works, but forgets on reload.
	}
}

/** Finds the light and dark :root rules in style.css, which hold the cloud color. */
function findThemeRules() {
	const sheet = [...document.styleSheets].find((candidate) => candidate.href?.endsWith("/style.css"));
	const rules = [...sheet.cssRules];
	const media = rules.find((rule) => rule.media?.mediaText.includes("prefers-color-scheme: dark"));
	return {
		light: rules.find((rule) => rule.selectorText === ":root"),
		dark: [...media.cssRules].find((rule) => rule.selectorText === ":root"),
		media,
		query: media.media.mediaText,
	};
}

function readAlpha(rule) {
	const color = rule.style.getPropertyValue("--cloud").trim();
	return Number(color.match(/\/\s*([\d.]+)\s*\)\s*$/)?.[1] ?? 1);
}

function writeAlpha(rule, alpha) {
	const color = rule.style.getPropertyValue("--cloud").trim();
	rule.style.setProperty("--cloud", color.replace(ALPHA, `/ ${alpha})`));
}

function load() {
	try {
		return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {};
	} catch {
		return {};
	}
}

/** A cog with eight teeth, drawn here so the panel needs no icon files. */
function cogIcon() {
	const SVG = "http://www.w3.org/2000/svg";
	const teeth = 8;
	const corners = [];
	for (let i = 0; i < teeth * 4; i++) {
		// Each tooth has two corners on the outer circle, then two on the inner one.
		const angle = ((i + 0.5) / (teeth * 4)) * Math.PI * 2;
		const radius = i % 4 < 2 ? 11 : 8;
		corners.push(`${(12 + radius * Math.cos(angle)).toFixed(2)} ${(12 + radius * Math.sin(angle)).toFixed(2)}`);
	}
	const path = document.createElementNS(SVG, "path");
	path.setAttribute("d", `M${corners.join("L")}Z M15.5 12a3.5 3.5 0 1 0-7 0a3.5 3.5 0 1 0 7 0Z`);
	path.setAttribute("fill-rule", "evenodd");
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.append(path);
	return svg;
}

function element(tag, properties = {}) {
	return Object.assign(document.createElement(tag), properties);
}
