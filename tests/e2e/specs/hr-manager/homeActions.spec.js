const { test, expect } = require("../../playwright.fixture.cjs");
import { gates } from "../../utils/gates";
import { uniqueEmail } from "../../utils/names";
import { waitForMail } from "../../helpers/mail";
import { scaleTimeout } from "../../utils/timeouts";
import {
	emptyCards,
	outOfOffice,
	pendingRows,
	reminderDialogs,
	templatesShowButtons,
	timeOffBalances,
} from "../../helpers/homeActionScenarios";
import { homeDescribe } from "../../helpers/homeScenarios";

const ROLE = "hr-manager";

homeDescribe("HR Manager: Home Nudge, Remind, out of office and time off", (home) => {
	reminderDialogs("H-60, H-71", ROLE, { home });
	templatesShowButtons("H-40", ROLE, { home });
	pendingRows("H-37, H-61", ROLE, { home });
	outOfOffice("H-28, H-62", ROLE, { home, panelist: "interviewer2" });
	timeOffBalances("H-44", ROLE, { home });
	emptyCards("H-22", ROLE, { home, staff: true });

	test("H-41: Nudge and Remind ask first, then send", async ({ page, hiring }) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const email = uniqueEmail("nudge");
		const applicant = await hiring.createApplicant({
			job,
			email,
			stage: masters.stages.offer,
		});
		await hiring.createOffer({ applicant, day: -89 });
		await home().goto();
		const row = home()
			.offers.getByRole("button", { name: `Open the offer to ${applicant.applicant_name}` })
			.locator("xpath=..");
		await row.getByRole("button", { name: "Nudge", exact: true }).click();
		const dialog = page.getByRole("dialog", { name: `Nudge ${applicant.applicant_name}?` });
		await dialog.getByRole("button", { name: "Send reminder" }).click();
		await expect(dialog).toBeHidden();
		const mail = await waitForMail({ to: email, subject: "", timeout: scaleTimeout(30000) });
		expect(mail.Text.length).toBeGreaterThan(0);
		// A second Nudge within a day is refused.
		await row.getByRole("button", { name: "Nudge", exact: true }).click();
		await dialog.getByRole("button", { name: "Send reminder" }).click();
		await expect(
			home().shell.toasts.getByText(/already sent|in the last 24 hours/)
		).toBeVisible();
		await expect(dialog).toBeVisible();
	});
});
