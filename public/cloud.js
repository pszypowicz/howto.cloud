// Background effect: a slowly drifting cloud drawn with ASCII characters.
// The cloud is a 3D noise field. Two axes map to the screen, the third is time,
// so the shapes change as they drift. The mouse pointer, or a finger on a touch
// screen, thins the cloud around it. A button in the top right corner pauses the animation.

// The look of the cloud. The tuning panel in tune.js changes these values while the page runs.
const settings = {
	ramp: " .:-=+*#%@", // characters from empty to densest
	weight: 900,
	fontSize: 8, // CSS pixels
	// CSS pixels per noise unit, vertically. Narrow screens use a smaller scale,
	// so a phone shows several clouds instead of a part of one.
	scalePerWidth: 0.16,
	minScale: 120,
	maxScale: 230,
	stretch: 1.9, // clouds are wider than they are tall
	edge: 0.46, // noise value where the cloud starts. A lower value gives more cloud.
	core: 0.8, // noise value where the cloud is densest
	amount: 0, // moves the edge and the core together. Higher values give more cloud, and 0.8 fills the sky.
	drift: 0.018, // noise units per second, left to right
	evolve: 0.012, // noise units per second along the time axis
	pointerRadius: 150, // CSS pixels
	thinning: 0.85, // share of the cloud that the pointer clears at its center
	// Near the text, including the wordmark at the top, the cloud is lighter and can be thinner.
	// Each effect fades out over its own radius in CSS pixels, measured from the nearest line of text.
	textOpacity: 0.05, // share of the cloud opacity that remains behind the text
	opacityRadius: 170,
	textDensity: 0.15, // share of the cloud density that remains behind the text. At 0, no characters remain.
	densityRadius: 160,
};

const LINE_HEIGHT = 1.25;
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';
const FRAME_MS = 1000 / 30;
const FRAME_SLACK_MS = 4;
const MAX_CELLS = 24000; // character cells per screen before the characters grow
const FIELD_INTERVAL = 0.125; // seconds between noise field updates
// Screens narrower than this use smaller text radii, in proportion to the width, down to the minimum share.
const FULL_RADIUS_WIDTH = 1280;
const MIN_RADIUS_SHARE = 0.45;
// Random starting points to try, so the first view shows a cloud. See chooseSeed.
const SEED_ATTEMPTS = 40;
// Where to look for that cloud, in noise units around the target point: the center and four neighbors.
const SEED_SAMPLES = [
	[0, 0],
	[-0.3, 0],
	[0.3, 0],
	[0, -0.25],
	[0, 0.25],
];

// The page measures how long each field update and its drawing take. When the median of two
// windows in a row is over the budget, the characters grow one step, which leaves fewer cells
// to compute and draw. A field update runs on one frame in four, and the budget still fits in
// the 33 ms of a frame at 30 frames per second. The characters never shrink again during the
// visit, so the size cannot flip back and forth. The step is kept for the browser tab, so the
// next page view starts at it.
const WORK_BUDGET_MS = 20;
const SIZE_STEPS = [1, 1.25, 1.6]; // multiples of the font size
const WORK_WINDOW = 16; // field updates per measurement, about 2 seconds
const WORK_WARMUP = 8; // field updates after a layout that are not measured, because they redraw every cell
const SIZE_STEP_KEY = "howto.cloud:size-step";

const MOTION_KEY = "howto.cloud:motion"; // "paused" or "playing", stored when a visitor uses the switch
// Icons for the animation switch, in a 24 by 24 box: two bars to pause, and a triangle to play.
const PAUSE_ICON = "M7 5h3.5v14H7z M13.5 5H17v14h-3.5z";
const PLAY_ICON = "M8 5.2v13.6L19 12z";

const canvas = document.querySelector(".sky");
const text = document.querySelector(".card");
const wordmark = document.querySelector(".wordmark");
const context = canvas?.getContext("2d");
if (context) {
	start(canvas, context);
}

function start(canvas, context) {
	const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
	// A visitor can pause the animation with the button in the corner. Without a stored choice, the
	// animation follows the "reduce motion" setting of the system.
	let motionChoice = loadMotionChoice();
	let paused = motionChoice ? motionChoice === "paused" : reducedMotion.matches;
	const darkScheme = matchMedia("(prefers-color-scheme: dark)");
	const seed = { x: Math.random() * 1000, y: Math.random() * 1000, z: Math.random() * 1000 };
	const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, target: 0 };

	let dpr = 1;
	let fontSize = settings.fontSize; // CSS pixels
	let scale = settings.maxScale;
	let radiusShare = 1; // share of the text radii used at the current width
	let cellWidth = 0; // device pixels
	let cellHeight = 0;
	let cols = 0;
	let rows = 0;
	let atlas = null;
	let field = new Float32Array(0); // base density per cell
	let fade = new Float32Array(0); // composition weight per cell
	let opacity = new Float32Array(0); // opacity per cell, lower near the text
	let shown = new Int8Array(0); // ramp index drawn per cell, -1 when unknown
	let glyphs = []; // the ramp split into characters, so a character outside the basic plane stays whole
	let fadeKey = ""; // the text boxes and settings of the last fade, to skip a fade that would not change

	let clock = 0;
	let travel = 0; // noise units drifted, left to right
	let change = 0; // noise units moved along the time axis
	let fieldClock = -Infinity;
	let lastFrame = 0;
	let frameId = 0;
	let needsDraw = true; // set when the atlas or the fade changes outside a field update
	let drawn = { x: NaN, y: NaN, strength: 0 }; // pointer state of the last drawn frame
	let sizeStep = loadSizeStep();
	let workSamples = [];
	let workSkip = WORK_WARMUP;
	let slowWindows = 0; // windows in a row over the budget
	const speed = { work: 0, step: sizeStep, steps: SIZE_STEPS.length - 1, fontSize: 0, reset: () => setSizeStep(0) }; // read by the tuning panel

	function layout() {
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		scale = clamp(width * settings.scalePerWidth, settings.minScale, settings.maxScale);
		radiusShare = clamp(width / FULL_RADIUS_WIDTH, MIN_RADIUS_SHARE, 1);

		// Very large screens get bigger characters, so the work per frame stays bounded.
		// The speed step applies on top of that, so it lowers the work on those screens too.
		context.font = `${settings.weight} ${settings.fontSize}px ${MONO}`;
		const baseCells = (width / context.measureText("M").width) * (height / (settings.fontSize * LINE_HEIGHT));
		fontSize = settings.fontSize * Math.max(1, Math.sqrt(baseCells / MAX_CELLS)) * SIZE_STEPS[sizeStep];
		speed.fontSize = fontSize;
		// A new layout has a new amount of work, so the measurement starts again.
		workSamples = [];
		workSkip = WORK_WARMUP;
		slowWindows = 0;
		fadeKey = "";

		context.font = `${settings.weight} ${fontSize * dpr}px ${MONO}`;
		cellWidth = Math.ceil(context.measureText("M").width);
		cellHeight = Math.ceil(fontSize * LINE_HEIGHT * dpr);
		cols = Math.ceil(canvas.width / cellWidth);
		rows = Math.ceil(canvas.height / cellHeight);

		field = new Float32Array(cols * rows);
		fade = new Float32Array(cols * rows);
		opacity = new Float32Array(cols * rows);
		shown = new Int8Array(cols * rows).fill(-1);

		updateFade();
		buildAtlas();
		fieldClock = -Infinity;
	}

	// Cloud density from 0 to 1 for a noise value.
	function cloudAt(noiseValue) {
		return smoothstep(settings.edge - settings.amount, settings.core - settings.amount, noiseValue);
	}

	// Picks the starting point with the densest cloud in the middle of the open sky above the
	// text, or in the middle of the screen when that area is small. A random start can
	// otherwise leave the whole first view empty.
	function chooseSeed() {
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		const top = text ? text.getBoundingClientRect().top : height;
		const targetX = width / 2;
		const targetY = top > height / 4 ? top / 2 : height / 2;
		let best = -1;
		for (let attempt = 0; attempt < SEED_ATTEMPTS; attempt++) {
			const candidate = { x: Math.random() * 1000, y: Math.random() * 1000, z: Math.random() * 1000 };
			let score = 0;
			for (const [dx, dy] of SEED_SAMPLES) {
				const nx = candidate.x + targetX / (scale * settings.stretch) + dx;
				const ny = candidate.y + targetY / scale + dy;
				score += cloudAt(fbm(nx, ny, candidate.z));
			}
			if (score > best) {
				best = score;
				Object.assign(seed, candidate);
			}
		}
	}

	// Lighten the cloud near the text, so the text stays easy to read. The distance is measured
	// to each line of text, so the lighter area follows the words instead of the whole block.
	function updateFade() {
		const lines = textLines([text, wordmark]);
		// Other elements, such as the settings button, ask for the lighter cloud with this attribute.
		const marked = [...document.querySelectorAll("[data-cloud-fade]")].map(plainBox).filter(hasArea);
		const key = JSON.stringify([
			lines,
			marked,
			settings.textOpacity,
			settings.opacityRadius,
			settings.textDensity,
			settings.densityRadius,
		]);
		if (key === fadeKey) {
			return;
		}
		fadeKey = key;
		const cssCellWidth = cellWidth / dpr;
		const cssCellHeight = cellHeight / dpr;
		for (let row = 0; row < rows; row++) {
			const y = (row + 0.5) * cssCellHeight;
			for (let col = 0; col < cols; col++) {
				const x = (col + 0.5) * cssCellWidth;
				const i = row * cols + col;
				const toText = distanceToNearest(lines, x, y);
				const densityAway = smoothstep(0, settings.densityRadius * radiusShare, toText);
				const toMarked = marked.length ? Math.min(toText, distanceToNearest(marked, x, y)) : toText;
				const opacityAway = smoothstep(0, settings.opacityRadius * radiusShare, toMarked);
				fade[i] = settings.textDensity + (1 - settings.textDensity) * densityAway;
				const cellOpacity = settings.textOpacity + (1 - settings.textOpacity) * opacityAway;
				// A cell whose character stays the same still needs drawing when its opacity changes.
				if (cellOpacity !== opacity[i]) {
					opacity[i] = cellOpacity;
					shown[i] = -1;
				}
			}
		}
		needsDraw = true;
	}

	function buildAtlas() {
		glyphs = Array.from(settings.ramp);
		atlas = document.createElement("canvas");
		atlas.width = cellWidth * glyphs.length;
		atlas.height = cellHeight;
		const ink = atlas.getContext("2d");
		ink.font = `${settings.weight} ${fontSize * dpr}px ${MONO}`;
		ink.textAlign = "center";
		ink.textBaseline = "middle";
		ink.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--cloud").trim();
		for (let i = 1; i < glyphs.length; i++) {
			ink.fillText(glyphs[i], (i + 0.5) * cellWidth, cellHeight / 2);
		}
		context.clearRect(0, 0, canvas.width, canvas.height);
		shown.fill(-1);
		needsDraw = true;
	}

	function updateField() {
		const cssCellWidth = cellWidth / dpr;
		const cssCellHeight = cellHeight / dpr;
		const z = seed.z + change;
		const xOffset = seed.x - travel;
		for (let row = 0; row < rows; row++) {
			const ny = seed.y + ((row + 0.5) * cssCellHeight) / scale;
			for (let col = 0; col < cols; col++) {
				const nx = xOffset + ((col + 0.5) * cssCellWidth) / (scale * settings.stretch);
				field[row * cols + col] = cloudAt(fbm(nx, ny, z));
			}
		}
	}

	function draw(usePointer) {
		const radius = settings.pointerRadius * dpr;
		const px = pointer.x * dpr;
		const py = pointer.y * dpr;
		const strength = usePointer ? pointer.strength : 0;
		const top = glyphs.length - 1;
		let alpha = context.globalAlpha; // set only when it changes, because most cells share it

		for (let row = 0; row < rows; row++) {
			const y = row * cellHeight;
			const dy = y + cellHeight / 2 - py;
			for (let col = 0; col < cols; col++) {
				const i = row * cols + col;
				let density = field[i] * fade[i];
				if (strength > 0.001) {
					const dx = col * cellWidth + cellWidth / 2 - px;
					const distance = Math.sqrt(dx * dx + dy * dy);
					if (distance < radius) {
						density *= 1 - settings.thinning * strength * (1 - smoothstep(0, radius, distance));
					}
				}
				const index = Math.min(top, Math.round(density * top));
				if (index === shown[i]) {
					continue;
				}
				shown[i] = index;
				const x = col * cellWidth;
				context.clearRect(x, y, cellWidth, cellHeight);
				if (index > 0) {
					if (opacity[i] !== alpha) {
						alpha = opacity[i];
						context.globalAlpha = alpha;
					}
					context.drawImage(atlas, index * cellWidth, 0, cellWidth, cellHeight, x, y, cellWidth, cellHeight);
				}
			}
		}
	}

	function frame(now) {
		frameId = requestAnimationFrame(frame);
		// The slack absorbs vsync jitter, so every second 60 Hz frame is used.
		if (now - lastFrame < FRAME_MS - FRAME_SLACK_MS) {
			return;
		}
		const elapsed = Math.min((now - lastFrame) / 1000, 0.1);
		clock += elapsed;
		travel += elapsed * settings.drift;
		change += elapsed * settings.evolve;
		lastFrame = now;

		let workStart = 0;
		if (clock - fieldClock >= FIELD_INTERVAL) {
			fieldClock = clock;
			if (bitmapMismatch()) {
				// Wait for the debounced layout instead of laying out on every check during a resize.
				if (!resizeTimer) {
					scheduleLayout();
				}
			} else {
				workStart = performance.now();
				updateField();
				needsDraw = true;
			}
		}
		pointer.x = approach(pointer.x, pointer.targetX, 0.2, 0.5);
		pointer.y = approach(pointer.y, pointer.targetY, 0.2, 0.5);
		pointer.strength = approach(pointer.strength, pointer.target, 0.06, 0.002);

		// Between field updates, only a moving or fading pointer changes what is on screen.
		const pointerChanged =
			(pointer.strength > 0 || drawn.strength > 0) &&
			(pointer.x !== drawn.x || pointer.y !== drawn.y || pointer.strength !== drawn.strength);
		if (needsDraw || pointerChanged) {
			paint(true);
		}
		if (workStart) {
			measureWork(performance.now() - workStart);
		}
	}

	// Collects the time of each field update with its drawing, and grows the characters one
	// step when two full windows in a row have a median over the budget.
	function measureWork(ms) {
		if (workSkip > 0) {
			workSkip--;
			return;
		}
		workSamples.push(ms);
		if (workSamples.length < WORK_WINDOW) {
			return;
		}
		speed.work = median(workSamples);
		workSamples = [];
		slowWindows = speed.work > WORK_BUDGET_MS ? slowWindows + 1 : 0;
		if (slowWindows >= 2 && sizeStep < SIZE_STEPS.length - 1) {
			setSizeStep(sizeStep + 1);
		}
	}

	function setSizeStep(step) {
		sizeStep = step;
		speed.step = step;
		speed.work = 0;
		try {
			sessionStorage.setItem(SIZE_STEP_KEY, String(step));
		} catch {
			// Without storage, the next page view measures again from the smallest size.
		}
		relayout();
	}

	// Draws the changed cells and remembers which pointer state is on screen.
	function paint(usePointer) {
		draw(usePointer);
		drawn = usePointer ? { x: pointer.x, y: pointer.y, strength: pointer.strength } : { x: NaN, y: NaN, strength: 0 };
		needsDraw = false;
	}

	function play() {
		if (frameId === 0 && !document.hidden && !paused) {
			lastFrame = performance.now();
			frameId = requestAnimationFrame(frame);
		}
	}

	function pause() {
		cancelAnimationFrame(frameId);
		frameId = 0;
	}

	function renderStill() {
		updateField();
		fieldClock = clock;
		paint(false);
	}

	function refresh() {
		pause();
		if (paused) {
			renderStill();
		} else {
			play();
		}
	}

	// The bitmap must match the canvas box, or the browser stretches it and the
	// characters look squeezed. Mobile browsers can change the box without a resize
	// event, for example when the tab returns from the tab overview or the
	// back-forward cache, so the size is also checked at every field update.
	function bitmapMismatch() {
		const ratio = Math.min(window.devicePixelRatio || 1, 2);
		return (
			ratio !== dpr ||
			Math.round(canvas.clientWidth * ratio) !== canvas.width ||
			Math.round(canvas.clientHeight * ratio) !== canvas.height
		);
	}

	function relayout() {
		clearTimeout(resizeTimer);
		resizeTimer = 0;
		layout();
		renderStill(); // layout() clears the canvas, so draw at once instead of on the next frame
		play(); // starts the loop if it stopped, and leaves a running loop on its own frame timing
	}

	// Mobile browsers can discard a hidden page's canvas, so draw every cell again at once.
	function repaint() {
		context.clearRect(0, 0, canvas.width, canvas.height);
		shown.fill(-1);
		paint(!paused);
	}

	let resizeTimer = 0;
	function scheduleLayout() {
		clearTimeout(resizeTimer);
		resizeTimer = setTimeout(relayout, 100);
	}
	window.addEventListener("resize", scheduleLayout);
	new ResizeObserver(() => {
		if (bitmapMismatch()) {
			scheduleLayout();
		}
	}).observe(canvas);
	window.addEventListener("pageshow", (event) => {
		if (!event.persisted) {
			return;
		}
		if (bitmapMismatch()) {
			relayout();
		} else {
			repaint();
			play();
		}
	});

	function aim(x, y) {
		if (pointer.strength < 0.01) {
			pointer.x = x;
			pointer.y = y;
		}
		pointer.targetX = x;
		pointer.targetY = y;
		pointer.target = 1;
	}

	// Mouse: the cloud opens around the pointer while it is over the page.
	window.addEventListener(
		"pointermove",
		(event) => {
			if (event.pointerType === "mouse") {
				aim(event.clientX, event.clientY);
			}
		},
		{ passive: true },
	);
	document.documentElement.addEventListener("pointerleave", () => {
		pointer.target = 0;
	});

	// Touch: the cloud opens under the finger and closes after the finger lifts.
	// Touch events keep firing while the page scrolls, and pointer events do not.
	const touch = (event) => {
		const point = event.touches[0];
		if (point) {
			aim(point.clientX, point.clientY);
		} else {
			pointer.target = 0;
		}
	};
	window.addEventListener("touchstart", touch, { passive: true });
	window.addEventListener("touchmove", touch, { passive: true });
	window.addEventListener("touchend", touch, { passive: true });
	window.addEventListener("touchcancel", () => (pointer.target = 0), { passive: true });

	// While the page fits on the screen, a one-finger drag moves only the cloud.
	// The page does not scroll or bounce. Pinch zoom, and panning while zoomed in, still work.
	window.addEventListener(
		"touchmove",
		(event) => {
			const root = document.documentElement;
			const fits = root.scrollHeight <= window.innerHeight + 1 && root.scrollWidth <= window.innerWidth + 1;
			const zoomed = (window.visualViewport?.scale ?? 1) > 1.01;
			if (event.cancelable && event.touches.length === 1 && fits && !zoomed && !paused) {
				event.preventDefault();
			}
		},
		{ passive: false },
	);

	// The text block moves on scroll and changes size when the email address appears.
	const refreshFade = () => {
		updateFade();
		if (paused) {
			draw(false);
		}
	};
	window.addEventListener("scroll", refreshFade, { passive: true });
	if (text) {
		new ResizeObserver(refreshFade).observe(text);
		// The address, the status messages and the challenge change the text without changing the block size.
		new MutationObserver(refreshFade).observe(text, { childList: true, subtree: true, characterData: true });
	}

	document.addEventListener("visibilitychange", () => {
		if (document.hidden) {
			pause();
			return;
		}
		if (bitmapMismatch()) {
			relayout();
		} else {
			repaint();
			play();
		}
	});
	reducedMotion.addEventListener("change", () => {
		if (!motionChoice) {
			paused = reducedMotion.matches;
			showMotionState();
			refresh();
		}
	});
	darkScheme.addEventListener("change", () => applySettings(new Set(["colors"])));

	// The buttons in the top right corner: this switch, and a slot that tune.js fills with the settings
	// button. The slot has the size of that button from the start, so the switch never moves.
	const corner = document.createElement("div");
	corner.className = "corner";
	const motion = document.createElement("button");
	motion.type = "button";
	motion.className = "motion";
	motion.dataset.cloudFade = ""; // the cloud is lighter behind the button
	motion.addEventListener("click", () => {
		paused = !paused;
		motionChoice = paused ? "paused" : "playing";
		try {
			localStorage.setItem(MOTION_KEY, motionChoice);
		} catch {
			// Without storage, the choice lasts until the page closes.
		}
		showMotionState();
		refresh();
	});
	const slot = document.createElement("div");
	slot.className = "corner-slot";
	corner.append(motion, slot);
	document.body.append(corner);
	showMotionState();

	// The button names the action that a press takes, and shows its icon.
	function showMotionState() {
		const label = paused ? "Play animation" : "Pause animation";
		motion.title = label;
		motion.setAttribute("aria-label", label);
		motion.replaceChildren(icon(paused ? PLAY_ICON : PAUSE_ICON));
	}

	layout();
	chooseSeed();
	if (paused) {
		renderStill();
	} else {
		play();
	}

	// Applies changed settings with the least work. Only the characters and the cloud size need a
	// new layout. Speeds and the pointer need nothing, because the frame loop reads them each frame.
	// "colors" stands for the theme and the opacity in style.css, and "fade" for a moved fade element.
	const LAYOUT_KEYS = ["ramp", "weight", "fontSize", "scalePerWidth", "minScale", "maxScale"];
	const FIELD_KEYS = ["stretch", "edge", "core", "amount"];
	const FADE_KEYS = ["textOpacity", "opacityRadius", "textDensity", "densityRadius", "fade"];
	function applySettings(changed) {
		const any = (keys) => keys.some((key) => changed.has(key));
		if (any(LAYOUT_KEYS)) {
			relayout();
			return;
		}
		if (changed.has("colors")) {
			buildAtlas();
		}
		if (any(FADE_KEYS)) {
			updateFade();
		}
		if (any(FIELD_KEYS)) {
			updateField();
			fieldClock = clock;
			needsDraw = true;
		}
		if (needsDraw) {
			paint(!paused);
		}
	}

	// The settings panel loads after the cloud is on screen, so it never delays the first frame.
	import("./tune.js")
		.then(({ mount }) => mount(settings, applySettings, speed))
		.catch((error) => console.error("The cloud settings did not load.", error));
}

function smoothstep(edge0, edge1, x) {
	if (edge1 <= edge0) {
		return x <= edge0 ? 0 : 1;
	}
	const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
	return t * t * (3 - 2 * t);
}

function hash(x, y, z) {
	let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1);
	h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise(x, y, z) {
	const x0 = Math.floor(x);
	const y0 = Math.floor(y);
	const z0 = Math.floor(z);
	const fx = x - x0;
	const fy = y - y0;
	const fz = z - z0;
	const u = fx * fx * (3 - 2 * fx);
	const v = fy * fy * (3 - 2 * fy);
	const w = fz * fz * (3 - 2 * fz);
	const x1 = x0 + 1;
	const y1 = y0 + 1;
	const z1 = z0 + 1;

	const a = lerp(hash(x0, y0, z0), hash(x1, y0, z0), u);
	const b = lerp(hash(x0, y1, z0), hash(x1, y1, z0), u);
	const c = lerp(hash(x0, y0, z1), hash(x1, y0, z1), u);
	const d = lerp(hash(x0, y1, z1), hash(x1, y1, z1), u);
	return lerp(lerp(a, b, v), lerp(c, d, v), w);
}

function fbm(x, y, z) {
	let sum = 0;
	let amplitude = 0.5;
	let frequency = 1;
	for (let octave = 0; octave < 4; octave++) {
		sum += amplitude * noise(x * frequency, y * frequency, z * frequency);
		frequency *= 2.03;
		amplitude *= 0.5;
	}
	return sum / 0.9375;
}

/** Distance from a point to the nearest of the boxes, 0 inside a box, and Infinity without boxes. */
function distanceToNearest(boxes, x, y) {
	let nearest = Infinity;
	for (const box of boxes) {
		const dx = Math.max(box.left - x, 0, x - box.right);
		const dy = Math.max(box.top - y, 0, y - box.bottom);
		nearest = Math.min(nearest, dx * dx + dy * dy);
	}
	return Math.sqrt(nearest);
}

/** The box of an element, or a copy of a box, as a plain object. A loop reads it much faster than a DOMRect. */
function plainBox(box) {
	const { left, top, right, bottom } = box instanceof Element ? box.getBoundingClientRect() : box;
	return { left, top, right, bottom };
}

function hasArea(box) {
	return box.right > box.left && box.bottom > box.top;
}

/** The boxes of the visible lines of text in the elements. A line that wraps gives one box per line. */
function textLines(elements) {
	const boxes = [];
	const range = document.createRange();
	for (const element of elements) {
		if (!element) {
			continue;
		}
		const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			if (!node.data.trim()) {
				continue;
			}
			range.selectNodeContents(node);
			for (const box of range.getClientRects()) {
				if (hasArea(box)) {
					boxes.push(plainBox(box));
				}
			}
		}
	}
	return boxes;
}

/** The stored choice of the animation switch, or null when the visitor never used it. */
function loadMotionChoice() {
	try {
		const choice = localStorage.getItem(MOTION_KEY);
		return choice === "paused" || choice === "playing" ? choice : null;
	} catch {
		return null;
	}
}

/** An SVG icon with one path, drawn in the text color of its button. */
function icon(path) {
	const SVG = "http://www.w3.org/2000/svg";
	const shape = document.createElementNS(SVG, "path");
	shape.setAttribute("d", path);
	const svg = document.createElementNS(SVG, "svg");
	svg.setAttribute("viewBox", "0 0 24 24");
	svg.setAttribute("aria-hidden", "true");
	svg.append(shape);
	return svg;
}

/** The size step kept for this browser tab, or 0. */
function loadSizeStep() {
	try {
		const step = Number(sessionStorage.getItem(SIZE_STEP_KEY));
		return Number.isInteger(step) ? clamp(step, 0, SIZE_STEPS.length - 1) : 0;
	} catch {
		return 0;
	}
}

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function lerp(a, b, t) {
	return a + (b - a) * t;
}

function clamp(value, min, max) {
	return Math.min(max, Math.max(min, value));
}

/** Moves `value` a step toward `target`, and snaps to it once closer than `snap`. */
function approach(value, target, rate, snap) {
	return Math.abs(target - value) < snap ? target : value + (target - value) * rate;
}
