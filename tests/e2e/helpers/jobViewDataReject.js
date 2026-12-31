import { expect } from "@playwright/test";
import { JobPage } from "../pageObjects/jobPage";
import { seedJobWith } from "./jobViewData";
import { expectReasonRule, reasonPicker } from "../utils/rejectReason";

// Reject from the board's Move menu (RejectDialog).

const stateOf = (api, name) => api.getDocument("Job Applicant", name).then((doc) => doc.status);

/** The Reject dialog needs a reason; the email preview names the recipient; Reject only rejects without a mail. */
export const rejectDialogRules = async ({ page, hiring, api }) => {
	const masters = await hiring.masters();
	const { job, people } = await seedJobWith(hiring, 1);
	const [person] = people;
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();

	await jobPage.moveWithMenu("Open", person.applicant_name, "Rejected");
	const dialog = jobPage.rejectDialog;
	await expect(dialog).toBeVisible();
	const rejectOnly = dialog.getByRole("button", { name: "Reject only" });
	const rejectEmail = dialog.getByRole("button", { name: /^Reject and email/ });
	await expectReasonRule(dialog, api);

	await jobPage.pickReason(masters.rejectionReason);
	await expect(rejectOnly).toBeEnabled();
	await expect(rejectEmail).toBeEnabled();
	// The preview names who gets the mail.
	await expect(dialog.getByText(person.email_id, { exact: false })).toBeVisible();
	expect(await stateOf(api, person.name)).toBe("Open");

	await rejectOnly.click();
	await expect(dialog).toBeHidden();
	await expect(jobPage.card_("Rejected", person.applicant_name)).toBeVisible();
	await expect.poll(() => stateOf(api, person.name)).toBe("Rejected");
};

/** A failed Reject leaves the candidate as it was and shows an error toast: nobody is half rejected. */
export const rejectFailsCleanly = async ({ page, hiring, api }) => {
	const masters = await hiring.masters();
	const { job, people } = await seedJobWith(hiring, 1);
	const [person] = people;
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	await page.route("**/next_hire.api.candidates.reject*", (route) =>
		route.fulfill({
			status: 500,
			contentType: "application/json",
			// The shape of Frappe's own (v1) error: the app reads the server's message from it.
			body: JSON.stringify({
				exc_type: "ValidationError",
				exception: "frappe.exceptions.ValidationError: E2E forced reject failure",
				_server_messages: JSON.stringify([
					JSON.stringify({ message: "E2E forced reject failure" }),
				]),
			}),
		})
	);

	await jobPage.moveWithMenu("Open", person.applicant_name, "Rejected");
	await jobPage.pickReason(masters.rejectionReason);
	await jobPage.rejectDialog.getByRole("button", { name: /^Reject and email/ }).click();

	await expect(jobPage.shell.toast("E2E forced reject failure")).toBeVisible();
	expect(await stateOf(api, person.name)).toBe("Open");
	// The dialog stays open on a failure (the page behind it is hidden from the tree): close it, then look.
	await jobPage.rejectDialog.getByRole("button", { name: "Cancel" }).click();
	await expect(jobPage.card_("Open", person.applicant_name)).toBeVisible();
	await expect(jobPage.cards("Rejected")).toHaveCount(0);
};

/** After Reject only the tile and the tab count drop as the candidate leaves the Active list, after Refresh and a reload too. */
export const tilesAfterReject = async ({ page, hiring, api }) => {
	const masters = await hiring.masters();
	const { job, people } = await seedJobWith(hiring, 1);
	const [person] = people;
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	expect((await jobPage.tileNumbers()).active).toBe(1);

	await jobPage.moveWithMenu("Open", person.applicant_name, "Rejected");
	await jobPage.pickReason(masters.rejectionReason);
	await jobPage.rejectDialog.getByRole("button", { name: "Reject only" }).click();

	await expect(jobPage.card_("Rejected", person.applicant_name)).toBeVisible();
	const shows = async () => {
		const shown = await jobPage.tileNumbers();
		return { active: shown.active, tabCount: shown.tabCount };
	};
	await expect.poll(shows).toEqual({ active: 0, tabCount: 0 });
	await jobPage.refreshButton.click();
	await expect.poll(shows).toEqual({ active: 0, tabCount: 0 });
	await page.reload();
	await jobPage.candidatesReady();
	await expect.poll(shows).toEqual({ active: 0, tabCount: 0 });
	expect(await stateOf(api, person.name)).toBe("Rejected");
};

/** Move > Rejected opens the Reject dialog and asks for a reason; leaving it changes nothing. */
export const rejectAsksForReason = async ({ page, hiring, api }) => {
	const { job, people } = await seedJobWith(hiring, 1);
	const [person] = people;
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();

	await jobPage.moveWithMenu("Open", person.applicant_name, "Rejected");
	const dialog = jobPage.rejectDialog;
	await expect(dialog).toBeVisible();
	await expect(
		dialog.getByRole("heading", { name: `Reject ${person.applicant_name}` })
	).toBeVisible();
	await expect(reasonPicker(dialog)).toBeVisible();
	await expectReasonRule(dialog, api);
	await dialog.getByRole("button", { name: "Cancel" }).click();

	await expect(dialog).toBeHidden();
	await expect(jobPage.card_("Open", person.applicant_name)).toBeVisible();
	await expect(jobPage.cards("Rejected")).toHaveCount(0);
	expect(await stateOf(api, person.name)).toBe("Open");
};
