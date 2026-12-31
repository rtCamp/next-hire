import { request } from "@playwright/test";
import fs from "fs";
import { baseURL } from "../env";
import { authPath } from "../authPaths";
import { failureDetail } from "./authRequestForStorage";

// Every helper signs in as the role it is given, from that role's API session.
export const DEFAULT_ROLE = "hr-manager";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const loadAuthState = (role) => {
	const filePath = authPath(role, true);
	if (!fs.existsSync(filePath)) {
		throw new Error(
			`No saved API session for "${role}" (${filePath}). Check the ${role
				.toUpperCase()
				.replace(
					/-/g,
					"_"
				)}_EMAIL and _PASS values in .env, then run the suite: globalSetup signs in and writes it.`
		);
	}
	return filePath;
};

const withContext = async (role, fn) => {
	const requestContext = await request.newContext({
		baseURL: baseURL(),
		storageState: loadAuthState(role),
	});
	try {
		return await fn(requestContext);
	} finally {
		await requestContext.dispose();
	}
};

const CSRF_TOKEN = /csrf_token["']?\s*[:=]\s*["']([a-f0-9]{16,})["']/i;
let csrfRecoveryLogged = false;

const isCsrfRefusal = async (res) =>
	res.status() === 400 && /CSRFTokenError/.test(await res.text().catch(() => ""));

// A page loaded on an API session makes Frappe expect a CSRF token on later writes.
// Read the token from the desk page and send the request again with it.
const retryWithCsrfToken = async (requestContext, endpoint, fetchOptions, refused) => {
	for (const page of ["/desk", "/next-hire/"]) {
		const html = await (await requestContext.fetch(page)).text();
		const token = html.match(CSRF_TOKEN)?.[1];
		if (!token) continue;
		if (!csrfRecoveryLogged) {
			csrfRecoveryLogged = true;
			console.warn(
				"An API session was refused with CSRFTokenError (a page was loaded on it); sending its CSRF token instead."
			);
		}
		return requestContext.fetch(endpoint, {
			...fetchOptions,
			headers: { ...fetchOptions?.headers, "X-Frappe-CSRF-Token": token },
		});
	}
	return refused;
};

/** Retries only when no response came back (a dropped connection). An HTTP error is returned as is. */
export const fetchWithRetry = async (
	requestContext,
	endpoint,
	fetchOptions,
	{ retries = 3, backoffMs = 2000 } = {}
) => {
	let attempt = 0;
	for (;;) {
		try {
			const res = await requestContext.fetch(endpoint, fetchOptions);
			return (await isCsrfRefusal(res))
				? await retryWithCsrfToken(requestContext, endpoint, fetchOptions, res)
				: res;
		} catch (err) {
			attempt += 1;
			if (attempt > retries) throw err;
			const delay = backoffMs * 2 ** (attempt - 1);
			console.warn(
				`Network error on ${
					fetchOptions?.method || "GET"
				} ${endpoint} (attempt ${attempt}/${retries}): ${
					err.message
				}. Retrying in ${delay}ms.`
			);
			await sleep(delay);
		}
	}
};

/** True when Frappe refused because a row is locked or two requests deadlocked. */
export const isRowLockError = (text) =>
	/QueryTimeoutError|Lock wait timeout exceeded|being modified by another user|QueryDeadlockError|\(1213,/.test(
		String(text ?? "")
	);

const JSON_HEADERS = { "Content-Type": "application/json" };

const resourceUrl = (doctype, name) =>
	`/api/resource/${encodeURIComponent(doctype)}${
		name === undefined ? "" : `/${encodeURIComponent(name)}`
	}`;

/** Any request. Returns { ok, status, body } and does not throw on an HTTP error, so a test can assert a refusal. */
export const callApi = async (url, { role = DEFAULT_ROLE, method = "GET", params, data } = {}) => {
	const query = params
		? `${url.includes("?") ? "&" : "?"}${new URLSearchParams(
				Object.fromEntries(
					Object.entries(params).map(([key, value]) => [
						key,
						typeof value === "string" ? value : JSON.stringify(value),
					])
				)
		  )}`
		: "";
	return withContext(role, async (requestContext) => {
		const res = await fetchWithRetry(requestContext, `${url}${query}`, {
			method,
			timeout: 120000,
			headers: JSON_HEADERS,
			...(data === undefined ? {} : { data }),
		});
		const text = await res.text();
		let body = text;
		try {
			body = JSON.parse(text);
		} catch {
			// An HTML error page: the text is the body.
		}
		return { ok: res.ok(), status: res.status(), body };
	});
};

/**
 * Calls a whitelisted method and returns its answer. Next Hire's API is under /api/v2/method
 * (pass v2: true, the answer is in `data`). Frappe's is under /api/method (`message`).
 * Throws on a refusal.
 */
export const callMethod = async (
	method,
	args = {},
	{ role = DEFAULT_ROLE, httpMethod = "POST", v2 = false } = {}
) => {
	const url = `/api/${v2 ? "v2/" : ""}method/${method}`;
	const isRead = httpMethod === "GET";
	const result = await callApi(url, {
		role,
		method: httpMethod,
		...(isRead ? { params: args } : { data: args }),
	});
	if (!result.ok) {
		throw new Error(
			`${method} failed for ${role}: ${result.status} ${JSON.stringify(result.body).slice(
				0,
				300
			)}`
		);
	}
	return v2 ? result.body?.data : result.body?.message;
};

/** Lists documents as plain objects. A failed read throws, so an empty list always means none. */
export const getDocList = async (
	doctype,
	filters = [],
	{ fields = ["name"], limit = 500, role = DEFAULT_ROLE, orderBy } = {}
) => {
	const result = await callApi("/api/method/frappe.client.get_list", {
		role,
		params: {
			doctype,
			fields,
			filters,
			limit_page_length: limit,
			...(orderBy ? { order_by: orderBy } : {}),
		},
	});
	if (!result.ok) {
		throw new Error(
			`Could not list ${doctype} as ${role}: ${result.status} ${JSON.stringify(
				result.body
			).slice(0, 300)}`
		);
	}
	return result.body?.message ?? [];
};

export const getCount = async (doctype, filters = [], { role = DEFAULT_ROLE } = {}) => {
	const result = await callApi("/api/method/frappe.client.get_count", {
		role,
		params: { doctype, filters },
	});
	if (!result.ok) {
		throw new Error(
			`Could not count ${doctype} as ${role}: ${result.status} ${JSON.stringify(
				result.body
			).slice(0, 300)}`
		);
	}
	return result.body?.message;
};

/** One document with its child rows, or null when it does not exist. */
export const getDocument = async (doctype, name, { role = DEFAULT_ROLE } = {}) => {
	const result = await callApi(resourceUrl(doctype, name), { role });
	if (result.status === 404) return null;
	if (!result.ok) {
		throw new Error(`Could not read ${doctype} ${name} as ${role}: ${result.status}`);
	}
	return result.body?.data;
};

/** Creates a document. A deadlock rolls the request back, so sending it again is safe. */
export const createDocument = async (doctype, data, { role = DEFAULT_ROLE } = {}) => {
	for (let attempt = 1; ; attempt++) {
		const result = await withContext(role, async (requestContext) => {
			const res = await fetchWithRetry(requestContext, resourceUrl(doctype), {
				method: "POST",
				timeout: 120000,
				headers: JSON_HEADERS,
				data,
			});
			return {
				res,
				ok: res.ok(),
				detail: res.ok() ? "" : await failureDetail(res),
				body: res.ok() ? await res.json() : null,
			};
		});
		if (result.ok) return result.body?.data;
		if (attempt < 3 && isRowLockError(result.detail)) {
			await sleep(1000 * attempt);
			continue;
		}
		throw new Error(
			`Could not create ${doctype} as ${role}: ${result.res.status()}${result.detail}`
		);
	}
};

export const updateDocument = async (doctype, name, data, { role = DEFAULT_ROLE } = {}) => {
	const result = await callApi(resourceUrl(doctype, name), {
		role,
		method: "PUT",
		data,
	});
	if (!result.ok) {
		throw new Error(
			`Could not update ${doctype} ${name} as ${role}: ${result.status} ${JSON.stringify(
				result.body
			).slice(0, 300)}`
		);
	}
	return result.body?.data;
};

/** Submits a draft (docstatus 0 to 1). */
export const submitDocument = async (doctype, name, { role = DEFAULT_ROLE } = {}) =>
	updateDocument(doctype, name, { docstatus: 1 }, { role });

export const cancelDocument = async (doctype, name, { role = DEFAULT_ROLE } = {}) => {
	const result = await callApi("/api/method/frappe.client.cancel", {
		role,
		method: "POST",
		data: { doctype, name },
	});
	return { cancelled: result.ok, status: result.status };
};

/** Returns { deleted, reason } and does not throw. A document already gone counts as deleted. */
export const deleteDocument = async (doctype, name, { role = DEFAULT_ROLE } = {}) => {
	if (!name) return { deleted: false, reason: "no name given" };

	for (let attempt = 1; ; attempt++) {
		const result = await callApi(resourceUrl(doctype, name), {
			role,
			method: "DELETE",
		});
		if (result.ok) return { deleted: true };

		const text = JSON.stringify(result.body);
		if (result.status === 404 || /DoesNotExistError/.test(text)) {
			return { deleted: true, alreadyGone: true };
		}
		if (attempt < 4 && isRowLockError(text)) {
			await sleep(2000 * 2 ** (attempt - 1));
			continue;
		}
		const reason =
			text.match(/frappe\.exceptions\.(\w+)/)?.[1] ??
			text.match(/"exc_type":\s*"(\w+)"/)?.[1] ??
			`HTTP ${result.status}`;
		return { deleted: false, reason };
	}
};

/**
 * Deletes a document in any state. Frappe refuses to delete a submitted one, so it is cancelled first.
 * Pass the `creation` the record had when it was made: Frappe hands a deleted number to the next
 * record, so a document with that name but another creation belongs to someone else and is left.
 */
export const removeDocument = async (doctype, name, { role = DEFAULT_ROLE, creation } = {}) => {
	const doc = await getDocument(doctype, name, { role });
	if (!doc) return { deleted: true, alreadyGone: true };
	if (creation && doc.creation !== creation)
		return { deleted: true, alreadyGone: true, reused: true };
	if (doc.docstatus === 1) await cancelDocument(doctype, name, { role });
	return deleteDocument(doctype, name, { role });
};

/** The user an API session is signed in as ("Guest" when the session is not valid). */
export const getLoggedUser = async (role = DEFAULT_ROLE) => {
	const result = await callApi("/api/method/frappe.auth.get_logged_user", {
		role,
	});
	return result.ok ? result.body?.message : "Guest";
};

let siteTimeZone;

/**
 * The site's time zone, for example "Asia/Kolkata". It comes from the app page, as the app
 * gets it: not every role can read System Settings. The browser session is used, because
 * loading a page on an API session would make later API writes need a CSRF token.
 */
export const getSiteTimeZone = async (role = DEFAULT_ROLE) => {
	if (!siteTimeZone) {
		const requestContext = await request.newContext({
			baseURL: baseURL(),
			storageState: authPath(role, false),
		});
		try {
			const res = await requestContext.get("/next-hire/");
			const match = (await res.text()).match(/window\["time_zone"\]\s*=\s*"([^"]+)"/);
			if (!match) {
				throw new Error(
					`Could not read the site time zone as ${role}: the app page has no time_zone (status ${res.status()})`
				);
			}
			siteTimeZone = match[1];
		} finally {
			await requestContext.dispose();
		}
	}
	return siteTimeZone;
};

/**
 * The helpers above bound to a role: `bindApi("hr-manager")`. `.as("admin")` gives the same
 * helpers for another role. The `api` fixture is this.
 */
export const bindApi = (role) => {
	const bind = (asRole) => ({
		role: asRole,
		callApi: (url, options) => callApi(url, { role: asRole, ...options }),
		callMethod: (method, args, options) =>
			callMethod(method, args, { role: asRole, ...options }),
		getDocList: (doctype, filters, options) =>
			getDocList(doctype, filters, { role: asRole, ...options }),
		getCount: (doctype, filters, options) =>
			getCount(doctype, filters, { role: asRole, ...options }),
		getDocument: (doctype, name, options) =>
			getDocument(doctype, name, { role: asRole, ...options }),
		createDocument: (doctype, data, options) =>
			createDocument(doctype, data, { role: asRole, ...options }),
		updateDocument: (doctype, name, data, options) =>
			updateDocument(doctype, name, data, { role: asRole, ...options }),
		getSiteTimeZone: () => getSiteTimeZone(asRole),
		getLoggedUser: () => getLoggedUser(asRole),
		// A bound api can switch role too, so a helper may take any of them.
		as: bind,
	});
	return bind(role);
};
