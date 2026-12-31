import { expect } from "@playwright/test";

/**
 * Watches a page for failed requests (status 400+), console errors and page errors.
 * Start it before the page navigates. Requests the browser cancelled go to `aborted`, not `failures`.
 * So does the console error the app logs when it is cancelled by a navigation (see `CANCELLED_FETCH`).
 * `settled()` waits until nothing has run or started for `quietMs`. Give it a `timeout` on a slow site.
 *
 * @param {import('@playwright/test').Page} page
 */
// The app's request code logs this when the page leaves (or a newer request replaces one) while a fetch is
// running: the fetch rejects with "AbortError: ..." or "TypeError: Failed to fetch". The browser's own
// `requestfailed` (net::ERR_ABORTED) goes to `aborted` already. A real failure still shows: a refused
// connection is a `requestfailed` with another reason, and a server error is a status of 400 or more.
const CANCELLED_FETCH =
	/Fetch request succeeded but there was a programming error:\s*(AbortError|TypeError: Failed to fetch)/;

export const trackRequests = (page) => {
	const pending = new Set();
	const failures = [];
	const aborted = [];
	let lastActivity = Date.now();
	const touch = () => {
		lastActivity = Date.now();
	};

	page.on("request", (request) => {
		pending.add(request);
		touch();
	});
	page.on("requestfinished", (request) => {
		pending.delete(request);
		touch();
	});
	page.on("requestfailed", (request) => {
		pending.delete(request);
		touch();
		const reason = request.failure()?.errorText ?? "unknown";
		const line = `${request.method()} ${request.url()} (${reason})`;
		if (reason === "net::ERR_ABORTED") aborted.push(line);
		else failures.push(`request failed: ${line}`);
	});
	page.on("response", (response) => {
		if (response.status() >= 400) {
			failures.push(`${response.status()} ${response.request().method()} ${response.url()}`);
		}
	});
	page.on("console", (message) => {
		if (message.type() !== "error") return;
		const text = message.text();
		if (CANCELLED_FETCH.test(text)) aborted.push(`console error: ${text}`);
		else failures.push(`console error: ${text}`);
	});
	page.on("pageerror", (error) => {
		failures.push(`page error: ${error.message}`);
	});

	return {
		failures,
		aborted,
		pending,
		settled: async (quietMs = 1000, { timeout } = {}) => {
			await expect
				.poll(() => pending.size === 0 && Date.now() - lastActivity >= quietMs, {
					message: "the page never went quiet: requests are still running",
					timeout,
				})
				.toBe(true);
		},
	};
};
