// Shows the contact address after a Turnstile check. The address is not in the
// page source. The Worker returns it from /api/contact for a valid token.

const TURNSTILE_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const ACTION = "contact";

// Each step gives up after this long, so a stalled connection never leaves the button stuck.
const LOAD_TIMEOUT_MS = 15_000;
const SOLVE_TIMEOUT_MS = 60_000; // long enough for a person to finish an interactive challenge
const REQUEST_TIMEOUT_MS = 15_000;

// Local development uses Turnstile's public testing site key, which pairs with
// the testing secret in .dev.vars. The production key only pairs with the production secret.
// Local means this machine, a private network address, or a .local name.
const TEST_SITEKEY = "1x00000000000000000000AA";
const LOCAL_HOSTNAME = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[\w-]+\.local)$/;

// Short enough to fit the one-line status on a phone.
const CHECKING = "Checking that you are human...";
const INTERACTIVE = "Complete the check above.";
const FAILED = "The check failed. Try again.";

const contact = document.querySelector("[data-contact]");
const button = contact?.querySelector("button");
const challenge = document.querySelector("[data-turnstile]");
const status = document.querySelector("[data-contact-status]");

let turnstileLoaded = null;
let widgetId = null;
let busy = false;

if (contact && button && challenge && status) {
	button.hidden = false;
	const preload = () => loadTurnstile().catch(() => {});
	button.addEventListener("pointerenter", preload, { once: true });
	button.addEventListener("focus", preload, { once: true });
	button.addEventListener("click", reveal);
}

async function reveal() {
	if (busy) {
		return;
	}
	// aria-disabled keeps keyboard focus on the button, which `disabled` would drop.
	busy = true;
	button.setAttribute("aria-disabled", "true");
	status.textContent = CHECKING;
	let turnstile = null;
	try {
		turnstile = await loadTurnstile();
		const token = await withTimeout(solve(turnstile), SOLVE_TIMEOUT_MS);
		const response = await fetchWithTimeout("/api/contact", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ token }),
		});
		if (!response.ok) {
			throw new Error(`contact returned ${response.status}`);
		}
		const { email } = await response.json();
		removeWidget(turnstile);
		showAddress(email);
	} catch {
		// Removing the focused challenge would leave focus nowhere, so return it to the button.
		const focusWasInChallenge = challenge.contains(document.activeElement);
		removeWidget(turnstile);
		status.textContent = FAILED;
		button.removeAttribute("aria-disabled");
		if (focusWasInChallenge || document.activeElement === document.body) {
			button.focus();
		}
	} finally {
		busy = false;
	}
}

/** Loads the Turnstile script once. A failed or stalled load is discarded, so a retry loads it again. */
function loadTurnstile() {
	turnstileLoaded ??= new Promise((resolve, reject) => {
		const script = document.createElement("script");
		const fail = (message) => {
			clearTimeout(timer);
			script.onload = script.onerror = null;
			script.remove();
			turnstileLoaded = null;
			reject(new Error(message));
		};
		const timer = setTimeout(() => fail("Turnstile did not load in time"), LOAD_TIMEOUT_MS);
		script.src = TURNSTILE_URL;
		script.async = true;
		script.onload = () => {
			// A content blocker can answer with an empty script.
			if (!window.turnstile) {
				fail("Turnstile is not available");
				return;
			}
			clearTimeout(timer);
			resolve(window.turnstile);
		};
		script.onerror = () => fail("Turnstile did not load");
		document.head.append(script);
	});
	return turnstileLoaded;
}

/** Renders a fresh widget and resolves with its single-use token. */
function solve(turnstile) {
	removeWidget(turnstile);
	return new Promise((resolve, reject) => {
		widgetId = turnstile.render(challenge, {
			sitekey: LOCAL_HOSTNAME.test(location.hostname) ? TEST_SITEKEY : challenge.dataset.sitekey,
			action: ACTION,
			appearance: "interaction-only",
			retry: "never",
			callback: resolve,
			"error-callback": () => {
				reject(new Error("Turnstile error"));
				return true;
			},
			"timeout-callback": () => reject(new Error("Turnstile timeout")),
			"before-interactive-callback": () => {
				challenge.classList.add("is-interactive");
				status.textContent = INTERACTIVE;
				challenge.scrollIntoView({ block: "nearest" });
			},
			"after-interactive-callback": () => {
				status.textContent = CHECKING;
			},
		});
	});
}

function removeWidget(turnstile) {
	if (turnstile && widgetId !== null) {
		turnstile.remove(widgetId);
	}
	widgetId = null;
	challenge.classList.remove("is-interactive");
}

function withTimeout(promise, ms) {
	let timer = 0;
	const timeout = new Promise((_, reject) => {
		timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
	});
	return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// AbortController with a timer works in Safari 15, which lacks AbortSignal.timeout.
function fetchWithTimeout(url, options) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
	return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function showAddress(email) {
	const link = document.createElement("a");
	link.href = `mailto:${email}`;
	link.textContent = email;

	const copy = document.createElement("button");
	copy.type = "button";
	copy.className = "copy";
	copy.textContent = "Copy";
	let clearTimer = 0;
	copy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(email);
			status.textContent = "Address copied.";
		} catch {
			status.textContent = "Copy failed. Select the address.";
		}
		clearTimeout(clearTimer);
		clearTimer = setTimeout(() => (status.textContent = ""), 3000);
	});

	contact.replaceChildren(link, copy);
	status.textContent = "";
	link.focus();
}
