import path from "path";

export const AUTH_DIR = path.resolve(__dirname, "../auth");

/**
 * `<role>.json` is the browser session, `<role>-API.json` the API one. They are kept apart:
 * loading a page makes the server expect a CSRF token that plain API calls do not send.
 */
export const authPath = (role, isApi = false) =>
	path.join(AUTH_DIR, isApi ? `${role}-API.json` : `${role}.json`);
