import "./env";
import { hasCredentials, roleLabel } from "./roles";

/** What a test may need that a shared site can lack: `test.skip(!gates.mail.ok, gates.mail.why)`. */
export const gates = {
	admin: {
		ok: hasCredentials("admin"),
		why: "needs an Administrator login (ADMIN_EMAIL and ADMIN_PASS in .env) to seed records the roles cannot create",
	},
	mail: {
		ok: Boolean(process.env.MAIL_CATCHER_URL),
		why: "needs an outgoing mail account and a mail catcher (MAIL_CATCHER_URL in .env); the shared staging site has neither",
	},
	throwaway: {
		ok: process.env.E2E_THROWAWAY_SITE === "1",
		why: "changes shared Settings: run it only on a throwaway site (E2E_THROWAWAY_SITE=1)",
	},
};

/** For an optional role: the test skips when .env has no login for it. */
export const roleGate = (role) => ({
	ok: hasCredentials(role),
	why: `needs a ${roleLabel(role)} login in .env`,
});
