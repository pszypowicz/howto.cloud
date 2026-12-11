// Background effect: a slowly drifting cloud drawn with ASCII characters.
// The cloud is a 3D noise field. Two axes map to the screen, the third is time,
// so the shapes change as they drift. The mouse pointer, or a finger on a touch
// screen, thins the cloud around it.

const RAMP = " .:-=+*#";
const FONT_SIZE = 13;
const LINE_HEIGHT = 1.25;
const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace';

// CSS pixels per noise unit, vertically. Narrow screens use a smaller scale,
// so a phone shows several clouds instead of a part of one.
const SCALE_PER_WIDTH = 0.16;
const MIN_SCALE = 120;
const MAX_SCALE = 230;
const STRETCH = 1.9; // clouds are wider than they are tall
const DRIFT = 0.018; // noise units per second, left to right
const EVOLVE = 0.012; // noise units per second along the time axis

const FRAME_MS = 1000 / 30;
const FRAME_SLACK_MS = 4;
const MAX_CELLS = 24000; // character cells per screen before the characters grow
const FIELD_INTERVAL = 0.125; // seconds between noise field updates
const POINTER_RADIUS = 150;
// CSS pixels over which the cloud thins out toward the text, smaller on narrow screens.
const CLEARANCE_PER_WIDTH = 0.1;
const MIN_CLEARANCE = 60;
const MAX_CLEARANCE = 140;
const TEXT_DENSITY = 0.25; // remaining cloud density behind the text

const canvas = document.querySelector(".sky");
const text = document.querySelector(".card");
const context = canvas?.getContext("2d");
if (context) {
	start(canvas, context);
}

function start(canvas, context) {
	const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
	const darkScheme = matchMedia("(prefers-color-scheme: dark)");
	const seed = { x: Math.random() * 1000, y: Math.random() * 1000, z: Math.random() * 1000 };
	const pointer = { x: 0, y: 0, targetX: 0, targetY: 0, strength: 0, target: 0 };

	let dpr = 1;
	let fontSize = FONT_SIZE; // CSS pixels
	let scale = MAX_SCALE;
	let clearance = MAX_CLEARANCE;
	let cellWidth = 0; // device pixels
	let cellHeight = 0;
	let cols = 0;
	let rows = 0;
	let atlas = null;
	let field = new Float32Array(0); // base density per cell
	let fade = new Float32Array(0); // composition weight per cell
	let shown = new Int8Array(0); // ramp index drawn per cell, -1 when unknown

	let clock = 0;
	let fieldClock = -Infinity;
	let lastFrame = 0;
	let frameId = 0;
	let needsDraw = true; // set when the atlas or the fade changes outside a field update
	let drawn = { x: NaN, y: NaN, strength: 0 }; // pointer state of the last drawn frame

	function layout() {
		dpr = Math.min(window.devicePixelRatio || 1, 2);
		const width = canvas.clientWidth;
		const height = canvas.clientHeight;
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		scale = clamp(width * SCALE_PER_WIDTH, MIN_SCALE, MAX_SCALE);
		clearance = clamp(width * CLEARANCE_PER_WIDTH, MIN_CLEARANCE, MAX_CLEARANCE);

		// Very large screens get bigger characters, so the work per frame stays bounded.
		context.font = `${FONT_SIZE}px ${MONO}`;
		const baseCells = (width / context.measureText("M").width) * (height / (FONT_SIZE * LINE_HEIGHT));
		fontSize = FONT_SIZE * Math.max(1, Math.sqrt(baseCells / MAX_CELLS));

		context.font = `${fontSize * dpr}px ${MONO}`;
		cellWidth = Math.ceil(context.measureText("M").width);
		cellHeight = Math.ceil(fontSize * LINE_HEIGHT * dpr);
		cols = Math.ceil(canvas.width / cellWidth);
		rows = Math.ceil(canvas.height / cellHeight);

		field = new Float32Array(cols * rows);
		fade = new Float32Array(cols * rows);
		shown = new Int8Array(cols * rows).fill(-1);

		updateFade();
		buildAtlas();
		fieldClock = -Infinity;
	}

	// Thin the cloud behind the text block so the text stays easy to read.
	function updateFade() {
		if (!text) {
			fade.fill(1);
			return;
		}
		const box = text.getBoundingClientRect();
		const cssCellWidth = cellWidth / dpr;
		const cssCellHeight = cellHeight / dpr;
		for (let row = 0; row < rows; row++) {
			const y = (row + 0.5) * cssCellHeight;
			const dy = Math.max(box.top - y, 0, y - box.bottom);
			for (let col = 0; col < cols; col++) {
				const x = (col + 0.5) * cssCellWidth;
				const dx = Math.max(box.left - x, 0, x - box.right);
				const distance = Math.sqrt(dx * dx + dy * dy);
				fade[row * cols + col] = TEXT_DENSITY + (1 - TEXT_DENSITY) * smoothstep(0, clearance, distance);
			}
		}
		needsDraw = true;
	}

	function buildAtlas() {
		atlas = document.createElement("canvas");
		atlas.width = cellWidth * RAMP.length;
		atlas.height = cellHeight;
		const ink = atlas.getContext("2d");
		ink.font = `${fontSize * dpr}px ${MONO}`;
		ink.textAlign = "center";
		ink.textBaseline = "middle";
		ink.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--cloud").trim();
		for (let i = 1; i < RAMP.length; i++) {
			ink.fillText(RAMP[i], (i + 0.5) * cellWidth, cellHeight / 2);
		}
		context.clearRect(0, 0, canvas.width, canvas.height);
		shown.fill(-1);
		needsDraw = true;
	}

	function updateField() {
		const cssCellWidth = cellWidth / dpr;
		const cssCellHeight = cellHeight / dpr;
		const z = seed.z + clock * EVOLVE;
		const xOffset = seed.x - clock * DRIFT;
		for (let row = 0; row < rows; row++) {
			const ny = seed.y + ((row + 0.5) * cssCellHeight) / scale;
			for (let col = 0; col < cols; col++) {
				const nx = xOffset + ((col + 0.5) * cssCellWidth) / (scale * STRETCH);
				field[row * cols + col] = smoothstep(0.46, 0.8, fbm(nx, ny, z));
			}
		}
	}

	function draw(usePointer) {
		const radius = POINTER_RADIUS * dpr;
		const px = pointer.x * dpr;
		const py = pointer.y * dpr;
		const strength = usePointer ? pointer.strength : 0;
		const top = RAMP.length - 1;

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
						density *= 1 - 0.85 * strength * (1 - smoothstep(0, radius, distance));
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
		clock += Math.min((now - lastFrame) / 1000, 0.1);
		lastFrame = now;

		if (clock - fieldClock >= FIELD_INTERVAL) {
			fieldClock = clock;
			if (bitmapMismatch()) {
				// Wait for the debounced layout instead of laying out on every check during a resize.
				if (!resizeTimer) {
					scheduleLayout();
				}
			} else {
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
	}

	// Draws the changed cells and remembers which pointer state is on screen.
	function paint(usePointer) {
		draw(usePointer);
		drawn = usePointer ? { x: pointer.x, y: pointer.y, strength: pointer.strength } : { x: NaN, y: NaN, strength: 0 };
		needsDraw = false;
	}

	function play() {
		if (frameId === 0 && !document.hidden && !reducedMotion.matches) {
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
		if (reducedMotion.matches) {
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
		pause();
		play();
	}

	// Mobile browsers can discard a hidden page's canvas, so draw every cell again at once.
	function repaint() {
		context.clearRect(0, 0, canvas.width, canvas.height);
		shown.fill(-1);
		paint(!reducedMotion.matches);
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
			if (event.cancelable && event.touches.length === 1 && fits && !zoomed && !reducedMotion.matches) {
				event.preventDefault();
			}
		},
		{ passive: false },
	);

	// The text block moves on scroll and changes size when the email address appears.
	const refreshFade = () => {
		updateFade();
		if (reducedMotion.matches) {
			draw(false);
		}
	};
	window.addEventListener("scroll", refreshFade, { passive: true });
	if (text) {
		new ResizeObserver(refreshFade).observe(text);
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
	reducedMotion.addEventListener("change", refresh);
	darkScheme.addEventListener("change", () => {
		buildAtlas();
		if (reducedMotion.matches) {
			draw(false);
		}
	});

	layout();
	if (reducedMotion.matches) {
		renderStill();
	} else {
		play();
	}
}

function smoothstep(edge0, edge1, x) {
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
