const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const ACTION = "contact";
const MAX_BODY_BYTES = 4096;
const MAX_TOKEN_LENGTH = 2048;

export default {
	async fetch(request, env) {
		const { pathname } = new URL(request.url);
		if (pathname === "/api/contact") {
			if (request.method !== "POST") {
				return json({ error: "method_not_allowed" }, 405, { Allow: "POST" });
			}
			return revealContact(request, env);
		}
		return env.ASSETS.fetch(request);
	},
};

/** Returns the contact address when the request carries a valid Turnstile token. */
async function revealContact(request, env) {
	const hostnames = new Set(
		(env.TURNSTILE_HOSTNAMES ?? "")
			.split(",")
			.map((hostname) => hostname.trim())
			.filter(Boolean),
	);
	if (!env.TURNSTILE_SECRET || !env.CONTACT_EMAIL || hostnames.size === 0) {
		console.error("contact: TURNSTILE_SECRET, CONTACT_EMAIL or TURNSTILE_HOSTNAMES is not set");
		return json({ error: "unavailable" }, 503);
	}

	const token = await readToken(request);
	if (token === null) {
		return forbidden();
	}

	const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token });
	const clientIp = request.headers.get("CF-Connecting-IP");
	if (clientIp) {
		body.set("remoteip", clientIp);
	}

	let result;
	try {
		const response = await fetch(SITEVERIFY_URL, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			signal: AbortSignal.timeout(10_000),
			body,
		});
		if (!response.ok) {
			throw new Error(`siteverify returned ${response.status}`);
		}
		result = await response.json();
	} catch (error) {
		console.error("contact: siteverify failed", String(error));
		return json({ error: "unavailable" }, 503);
	}

	if (result.success !== true) {
		console.warn("contact: token rejected", result["error-codes"]);
		return forbidden();
	}

	if (result.metadata?.result_with_testing_key === true) {
		// Testing keys return no action and the hostname "example.com".
		if (env.TURNSTILE_ALLOW_TEST_KEYS !== "true") {
			console.warn("contact: testing key result without TURNSTILE_ALLOW_TEST_KEYS");
			return forbidden();
		}
	} else if (result.action !== ACTION || !hostnames.has(result.hostname)) {
		console.warn("contact: unexpected action or hostname", result.action, result.hostname);
		return forbidden();
	}

	return json({ email: env.CONTACT_EMAIL }, 200);
}

/** Reads `{ "token": "..." }` from the request body, or returns null. */
async function readToken(request) {
	if (Number(request.headers.get("Content-Length") ?? 0) > MAX_BODY_BYTES) {
		return null;
	}
	try {
		const text = await readText(request.body, MAX_BODY_BYTES);
		if (text === null) {
			return null;
		}
		const { token } = JSON.parse(text);
		if (typeof token === "string" && token.length > 0 && token.length <= MAX_TOKEN_LENGTH) {
			return token;
		}
	} catch {
		// Malformed JSON or a broken stream is treated like a missing token.
	}
	return null;
}

/**
 * Reads a body stream as UTF-8 text, or returns null when it exceeds `limit` bytes.
 * Counting while reading also bounds bodies sent without a Content-Length header.
 */
async function readText(body, limit) {
	if (!body) {
		return "";
	}
	const reader = body.getReader();
	const chunks = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) {
			break;
		}
		size += value.byteLength;
		if (size > limit) {
			await reader.cancel();
			return null;
		}
		chunks.push(value);
	}
	const bytes = new Uint8Array(size);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return new TextDecoder().decode(bytes);
}

function forbidden() {
	return json({ error: "forbidden" }, 403);
}

function json(data, status, headers = {}) {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Content-Type-Options": "nosniff",
			"X-Robots-Tag": "noindex",
			...headers,
		},
	});
}
