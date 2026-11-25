import { expect } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";

// A client for Mailpit, the mail catcher of the CI site: https://mailpit.axllent.org/docs/api-v1/
// UNVERIFIED: the shared staging site has no mail catcher, so none of this has run against a
// real Mailpit. It follows the documented API. The first test that uses it should check it.
// Gate such a test with `gates.mail`, which needs MAIL_CATCHER_URL in .env.

const base = () => {
	const url = (process.env.MAIL_CATCHER_URL || "").replace(/\/+$/, "");
	if (!url) throw new Error("MAIL_CATCHER_URL is empty: gate the test on gates.mail");
	return url;
};

const send = async (path, init) => {
	const res = await fetch(`${base()}${path}`, init);
	if (!res.ok) throw new Error(`Mail catcher ${init?.method ?? "GET"} ${path}: ${res.status}`);
	return res;
};

/** The newest mails first, as Mailpit lists them: `{ ID, Subject, To: [{ Address }], Snippet, Created }`. */
export const listMail = async ({ limit = 200 } = {}) => {
	const res = await send(`/api/v1/messages?limit=${limit}`);
	return (await res.json()).messages ?? [];
};

/** One mail with its body: `{ Subject, Text, HTML, To, From }`. */
export const getMail = async (id) => (await send(`/api/v1/message/${id}`)).json();

const matches = (mail, { to, subject }) => {
	const sentTo = mail.To?.some((person) => person.Address?.toLowerCase() === to.toLowerCase());
	const text = String(mail.Subject ?? "").toLowerCase();
	return Boolean(sentTo) && (!subject || text.includes(String(subject).toLowerCase()));
};

/**
 * Waits for a mail to `to` whose subject contains `subject` and returns it with its body. The
 * app sends mail from a queue and Mailpit gets it 10 to 12 seconds later, so it polls for 30 seconds. It filters the list itself rather than using the
 * search syntax, which could not be checked here.
 */
export const waitForMail = async ({ to, subject, timeout }) => {
	let found;
	await expect
		.poll(
			async () => {
				found = (await listMail()).find((mail) => matches(mail, { to, subject }));
				return Boolean(found);
			},
			{
				message: `no mail to ${to}${
					subject ? ` with "${subject}" in its subject` : ""
				} reached the mail catcher`,
				timeout: timeout ?? scaleTimeout(30000),
			}
		)
		.toBe(true);
	return getMail(found.ID);
};

/** Deletes every mail. Call it before the action, so an old mail cannot match. */
export const clearMail = async () => {
	await send("/api/v1/messages", { method: "DELETE" });
};
