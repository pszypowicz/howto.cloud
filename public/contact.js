// Shows the contact address after a Turnstile check. The address is not in the
// page source. The Worker returns it from /api/contact for a valid token.

const TURNSTILE_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const ACTION = "contact";

// Local development uses Turnstile's public testing site key, which pairs with
// the testing secret in .dev.vars. The production key only pairs with the production secret.
const TEST_SITEKEY = "1x00000000000000000000AA";
const LOCAL_HOSTNAMES = new Set(["localhost", "127.0.0.1"]);

const contact = document.querySelector("[data-contact]");
const button = contact?.querySelector("button");
const challenge = document.querySelector("[data-turnstile]");
const status = document.querySelector("[data-contact-status]");

let turnstileLoaded = null;
let widgetId = null;

if (contact && button && challenge && status) {
	button.hidden = false;
	const preload = () => loadTurnstile().catch(() => {});
	button.addEventListener("pointerenter", preload, { once: true });
	button.addEventListener("focus", preload, { once: true });
	button.addEventListener("click", reveal);
}

async function reveal() {
	button.disabled = true;
	status.textContent = "Checking that you are not a bot...";
	try {
		const turnstile = await loadTurnstile();
		const token = await solve(turnstile);
		const response = await fetch("/api/contact", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ token }),
		});
		if (!response.ok) {
			throw new Error(`contact returned ${response.status}`);
		}
		const { email } = await response.json();
		turnstile.remove(widgetId);
		widgetId = null;
		showAddress(email);
	} catch {
		status.textContent = "The check did not pass. Try again, or message me on LinkedIn.";
		button.disabled = false;
	}
}

function loadTurnstile() {
	turnstileLoaded ??= new Promise((resolve, reject) => {
		const script = document.createElement("script");
		script.src = TURNSTILE_URL;
		script.async = true;
		script.onload = () => resolve(window.turnstile);
		script.onerror = () => {
			script.remove();
			turnstileLoaded = null;
			reject(new Error("Turnstile did not load"));
		};
		document.head.append(script);
	});
	return turnstileLoaded;
}

/** Renders a fresh widget and resolves with its single-use token. */
function solve(turnstile) {
	if (widgetId !== null) {
		turnstile.remove(widgetId);
		widgetId = null;
	}
	return new Promise((resolve, reject) => {
		widgetId = turnstile.render(challenge, {
			sitekey: LOCAL_HOSTNAMES.has(location.hostname) ? TEST_SITEKEY : challenge.dataset.sitekey,
			action: ACTION,
			appearance: "interaction-only",
			callback: resolve,
			"error-callback": () => {
				reject(new Error("Turnstile error"));
				return true;
			},
			"timeout-callback": () => reject(new Error("Turnstile timeout")),
		});
	});
}

function showAddress(email) {
	const link = document.createElement("a");
	link.href = `mailto:${email}`;
	link.textContent = email;

	const copy = document.createElement("button");
	copy.type = "button";
	copy.className = "copy";
	copy.textContent = "Copy";
	copy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(email);
			copy.textContent = "Copied";
		} catch {
			copy.textContent = "Copy failed";
		}
		setTimeout(() => (copy.textContent = "Copy"), 2000);
	});

	contact.replaceChildren(link, copy);
	status.textContent = "";
	link.focus();
}
