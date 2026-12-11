import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

import worker from "../src/worker.js";

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const realFetch = globalThis.fetch;

const baseEnv = {
	TURNSTILE_SECRET: "secret",
	TURNSTILE_HOSTNAMES: "howto.cloud, www.howto.cloud",
	CONTACT_EMAIL: "contact@example.com",
	ASSETS: { fetch: async () => new Response("asset") },
};

let siteverifyCalls;

function mockSiteverify(result) {
	globalThis.fetch = async (url, init) => {
		assert.equal(url, SITEVERIFY_URL);
		siteverifyCalls.push(Object.fromEntries(init.body));
		if (result instanceof Error) {
			throw result;
		}
		return Response.json(result);
	};
}

function post(body, headers = {}) {
	return new Request("https://howto.cloud/api/contact", {
		method: "POST",
		headers: { "Content-Type": "application/json", ...headers },
		body: typeof body === "string" ? body : JSON.stringify(body),
	});
}

const passed = { success: true, action: "contact", hostname: "howto.cloud", "error-codes": [] };

function streamOf(chunks) {
	return new ReadableStream({
		pull(controller) {
			const chunk = chunks.shift();
			if (chunk) {
				controller.enqueue(chunk);
			} else {
				controller.close();
			}
		},
	});
}

beforeEach(() => {
	siteverifyCalls = [];
});

afterEach(() => {
	globalThis.fetch = realFetch;
});

describe("/api/contact", () => {
	it("returns the address for a valid token", async () => {
		mockSiteverify(passed);
		const response = await worker.fetch(post({ token: "t" }, { "CF-Connecting-IP": "203.0.113.7" }), baseEnv);
		assert.equal(response.status, 200);
		assert.deepEqual(await response.json(), { email: "contact@example.com" });
		assert.equal(response.headers.get("Cache-Control"), "no-store");
		assert.deepEqual(siteverifyCalls, [{ secret: "secret", response: "t", remoteip: "203.0.113.7" }]);
	});

	it("rejects a token with another action", async () => {
		mockSiteverify({ ...passed, action: "login" });
		const response = await worker.fetch(post({ token: "t" }), baseEnv);
		assert.equal(response.status, 403);
	});

	it("rejects a token from another hostname", async () => {
		mockSiteverify({ ...passed, hostname: "evil.example" });
		const response = await worker.fetch(post({ token: "t" }), baseEnv);
		assert.equal(response.status, 403);
	});

	it("rejects a token that siteverify does not accept", async () => {
		mockSiteverify({ success: false, "error-codes": ["timeout-or-duplicate"] });
		const response = await worker.fetch(post({ token: "t" }), baseEnv);
		assert.equal(response.status, 403);
	});

	it("rejects testing-key results unless TURNSTILE_ALLOW_TEST_KEYS is true", async () => {
		const testResult = { success: true, hostname: "example.com", metadata: { result_with_testing_key: true } };
		mockSiteverify(testResult);
		assert.equal((await worker.fetch(post({ token: "t" }), baseEnv)).status, 403);

		const devEnv = { ...baseEnv, TURNSTILE_ALLOW_TEST_KEYS: "true" };
		assert.equal((await worker.fetch(post({ token: "t" }), devEnv)).status, 200);
	});

	it("fails closed when siteverify is unreachable", async () => {
		mockSiteverify(new Error("network down"));
		const response = await worker.fetch(post({ token: "t" }), baseEnv);
		assert.equal(response.status, 503);
		assert.deepEqual(await response.json(), { error: "unavailable" });
	});

	it("answers 503 when siteverify returns an error status", async () => {
		globalThis.fetch = async () => new Response("", { status: 500 });
		const response = await worker.fetch(post({ token: "t" }), baseEnv);
		assert.equal(response.status, 503);
	});

	it("reads a multi-chunk body with a character split across chunks", async () => {
		mockSiteverify(passed);
		const bytes = new TextEncoder().encode(JSON.stringify({ token: "tóken" }));
		const split = bytes.indexOf(0xc3) + 1; // between the two bytes of "ó"
		const body = streamOf([bytes.slice(0, split), bytes.slice(split)]);
		const response = await worker.fetch(new Request("https://howto.cloud/api/contact", { method: "POST", body, duplex: "half" }), baseEnv);
		assert.equal(response.status, 200);
		assert.equal(siteverifyCalls[0].response, "tóken");
	});

	it("accepts a body of exactly the size limit and rejects one byte more", async () => {
		mockSiteverify(passed);
		const json = JSON.stringify({ token: "t" });
		const exact = json + " ".repeat(4096 - json.length);
		assert.equal((await worker.fetch(post(exact), baseEnv)).status, 200);
		assert.equal((await worker.fetch(post(exact + " "), baseEnv)).status, 403);
		assert.equal(siteverifyCalls.length, 1);
	});

	it("rejects a body stream that fails while reading", async () => {
		mockSiteverify(passed);
		const body = new ReadableStream({
			pull(controller) {
				controller.error(new Error("connection reset"));
			},
		});
		const response = await worker.fetch(new Request("https://howto.cloud/api/contact", { method: "POST", body, duplex: "half" }), baseEnv);
		assert.equal(response.status, 403);
		assert.equal(siteverifyCalls.length, 0);
	});

	it("stops reading a streamed body without Content-Length at the size limit", async () => {
		mockSiteverify(passed);
		let pulled = 0;
		const chunk = new Uint8Array(1024).fill(0x20);
		const body = new ReadableStream({
			pull(controller) {
				pulled++;
				if (pulled > 1000) {
					controller.close();
				} else {
					controller.enqueue(chunk);
				}
			},
		});
		const request = new Request("https://howto.cloud/api/contact", { method: "POST", body, duplex: "half" });
		assert.equal(request.headers.get("Content-Length"), null);
		const response = await worker.fetch(request, baseEnv);
		assert.equal(response.status, 403);
		assert.ok(pulled < 10, `read ${pulled} chunks of 1 KiB`);
		assert.equal(siteverifyCalls.length, 0);
	});

	it("rejects missing, empty and oversized tokens without calling siteverify", async () => {
		mockSiteverify(passed);
		for (const body of [{}, { token: "" }, { token: 42 }, { token: "x".repeat(2049) }, "not json", "x".repeat(5000)]) {
			const response = await worker.fetch(post(body), baseEnv);
			assert.equal(response.status, 403);
		}
		assert.equal(siteverifyCalls.length, 0);
	});

	it("answers 503 when the Worker is not configured", async () => {
		mockSiteverify(passed);
		const { CONTACT_EMAIL, ...env } = baseEnv;
		const response = await worker.fetch(post({ token: "t" }), env);
		assert.equal(response.status, 503);
		assert.equal(siteverifyCalls.length, 0);
	});

	it("allows only POST", async () => {
		const response = await worker.fetch(new Request("https://howto.cloud/api/contact"), baseEnv);
		assert.equal(response.status, 405);
		assert.equal(response.headers.get("Allow"), "POST");
	});
});

describe("other paths", () => {
	it("are served from static assets", async () => {
		const response = await worker.fetch(new Request("https://howto.cloud/api/other"), baseEnv);
		assert.equal(await response.text(), "asset");
	});
});
