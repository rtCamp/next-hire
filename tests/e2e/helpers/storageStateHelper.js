import path from "path";
import fs from "fs";
import { request, chromium } from "@playwright/test";
import { baseURL, APP_PATH } from "../utils/env";
import { authPath, AUTH_DIR } from "../utils/authPaths";
import { credentialsFor, hasCredentials, missingVariables } from "../utils/roles";
import { loginToSite } from "../utils/api/authRequestForStorage";
import { scaleTimeout } from "../utils/timeouts";

let sessionCount = 0;

/**
 * True when the saved state still has a `sid` the browser will send. Playwright drops an
 * expired cookie, so the first page would load as Guest and a test would time out on a
 * selector. `sid` expires about 12 hours after it is written.
 */
export const hasUsableSession = async (filePath) => {
	try {
		const state = JSON.parse(await fs.promises.readFile(filePath, "utf-8"));
		const sid = (state.cookies || []).find((cookie) => cookie.name === "sid");
		if (!sid) return false;
		// -1 marks a session cookie that lives as long as the browser context.
		if (sid.expires === -1 || sid.expires == null) return true;
		return sid.expires * 1000 > Date.now() + 5 * 60 * 1000;
	} catch {
		return false;
	}
};

/**
 * Signs in and saves the state of a role.
 * @param {string | {email: string, password: string}} role  A role key, or the login of another user (then `outFilePath` is required)
 * @param {boolean} [isApi=false]  True saves an API session, false a browser session
 * @param {string} [outFilePath]   Where to write the storageState JSON
 */
export const storeStorageState = async (role, isApi = false, outFilePath) => {
	const known = typeof role === "string";
	if (known && !hasCredentials(role)) {
		throw new Error(
			`No login for "${role}". Set ${missingVariables(role).join(" and ")} in .env.`
		);
	}
	if (!known && !outFilePath) {
		throw new Error("A login needs an outFilePath to store its state in");
	}
	const { email, password } = known ? credentialsFor(role) : role;
	const storagePath = outFilePath || authPath(role, isApi);
	fs.mkdirSync(path.dirname(storagePath), { recursive: true });

	const requestContext = await request.newContext({ baseURL: baseURL() });
	// Written aside and renamed, so a worker never reads half a file.
	const tmpPath = `${storagePath}.${process.pid}.tmp`;
	let browser;
	try {
		await loginToSite(requestContext, email, password);

		if (isApi) {
			await requestContext.storageState({ path: tmpPath });
		} else {
			// Open the app once with the API login, so the page's own cookies are saved too.
			const { cookies } = await requestContext.storageState();
			browser = await chromium.launch();
			const context = await browser.newContext({ baseURL: baseURL() });
			await context.addCookies(cookies);
			const page = await context.newPage();
			await page.goto(`${APP_PATH}/`, { timeout: scaleTimeout(30000) });
			await context.storageState({ path: tmpPath });
		}
		fs.renameSync(tmpPath, storagePath);
	} finally {
		await browser?.close();
		await requestContext.dispose();
		fs.rmSync(tmpPath, { force: true });
	}
};

const isSessionAlive = async (filePath, expectedEmail) => {
	if (!(await hasUsableSession(filePath))) return false;
	const requestContext = await request.newContext({
		baseURL: baseURL(),
		storageState: filePath,
	});
	try {
		const res = await requestContext.get("/api/method/frappe.auth.get_logged_user");
		if (!res.ok()) return false;
		const user = (await res.json())?.message;
		if (!user || user === "Guest") return false;
		// A login changed in .env must not keep the old user's session.
		return !expectedEmail?.includes("@") || user.toLowerCase() === expectedEmail.toLowerCase();
	} catch {
		return false;
	} finally {
		await requestContext.dispose();
	}
};

/**
 * Signs a role in only when it has no working saved session. A site keeps only a few
 * sessions per user, so a new sign-in on every run could push out a person's own session.
 * @returns {Promise<"reused" | "signed in">}
 */
export const ensureSession = async (role, isApi = false) => {
	const { email } = credentialsFor(role);
	if (await isSessionAlive(authPath(role, isApi), email)) return "reused";
	await storeStorageState(role, isApi);
	return "signed in";
};

/**
 * A browser context signed in as another user. Its session file is removed when the context closes.
 * @param {import('@playwright/test').Browser} browser
 * @param {{email: string, password: string}} user
 * @param {string} name  Prefix of the session file's name
 */
export const signedInContext = async (browser, user, name) => {
	// One file per call, so parallel cases never remove each other's file.
	const file = path.join(
		AUTH_DIR,
		`${name}-${process.pid}-${Date.now()}-${sessionCount++}.json`
	);
	await storeStorageState(user, false, file);
	const context = await browser.newContext({
		baseURL: baseURL(),
		storageState: file,
	});
	context.on("close", () => fs.promises.rm(file, { force: true }));
	return context;
};

/**
 * A browser context signed in as a role, from the role's saved browser session.
 * Use it for the second user in a test that compares what two roles see.
 * @param {import('@playwright/test').Browser} browser
 * @param {string} role  A role key
 * @param {import('@playwright/test').BrowserContextOptions} [options]
 */
export const signedInAsRole = async (browser, role, options = {}) => {
	if (!hasCredentials(role)) {
		throw new Error(
			`No login for "${role}". Set ${missingVariables(role).join(" and ")} in .env.`
		);
	}
	const file = authPath(role, false);
	if (!(await hasUsableSession(file))) await storeStorageState(role, false);
	return browser.newContext({
		baseURL: baseURL(),
		storageState: file,
		viewport: { width: 1440, height: 900 },
		...options,
	});
};
