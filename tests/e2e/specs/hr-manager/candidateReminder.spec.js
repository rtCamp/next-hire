const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateInterviewTab } from "../../pageObjects/candidateInterviewTab";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { panelCase } from "../../helpers/candidateEvaluationData";
import { credentialsFor } from "../../utils/roles";
import { gates } from "../../utils/gates";
import { clearMail, waitForMail } from "../../helpers/mail";

// Interviewer 2 has not given feedback: the page offers a reminder for them only.
const waitingCase = (hiring) =>
	panelCase(hiring, {
		panel: ["interviewer", "interviewer2"],
		feedback: [{ as: "interviewer", verdict: "Yes" }],
	});
const reminderCalls = (page) => {
	const calls = [];
	page.on("request", (request) => {
		if (request.url().includes("remind_feedback")) calls.push(request.postDataJSON());
	});
	return calls;
};

test.describe("HR Manager: Send reminder", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate interview");
	});

	test(
		"C-26: Send reminder asks before an email goes to a colleague",
		{ tag: "@pr" },
		async ({ page, hiring }) => {
			const { applicant } = await waitingCase(hiring);
			const calls = reminderCalls(page);
			const tab = new CandidateInterviewTab(page);
			await tab.goto(applicant.name);

			await tab.sendReminder.click();
			// Like Nudge and Remind on Home: a dialog names who gets the email, and nothing is sent yet.
			const name = credentialsFor("interviewer2").name;
			const dialog = page.getByRole("dialog", { name: `Remind ${name}?` });
			await expect(dialog).toBeVisible();
			await expect(dialog).toContainText(`This emails the feedback reminder to ${name}`);
			await expect(dialog.getByRole("button", { name: "Send reminder" })).toBeVisible();
			expect(calls).toEqual([]);

			await dialog.getByRole("button", { name: "Cancel" }).click();
			await expect(dialog).toBeHidden();
			expect(calls).toEqual([]);
			await expect(tab.sendReminder).toBeEnabled();
		}
	);

	test(
		"C-N85: Confirming sends one reminder, to the right person and interview",
		{ tag: "@pr" },
		async ({ page, hiring }) => {
			const { applicant, interview } = await waitingCase(hiring);
			const calls = reminderCalls(page);
			// The mail is stubbed: this test is about the request the dialog sends.
			// The answer has the shape of the real one, `{ email }`: the page reads it (develop destructures
			// it), so a null answer makes it throw and keep the dialog open. `message` is the v1 envelope,
			// `data` the v2 one.
			await page.route("**/*remind_feedback*", (route) =>
				route.fulfill({
					status: 200,
					contentType: "application/json",
					body: JSON.stringify({ message: { email: null }, data: { email: null } }),
				})
			);
			const tab = new CandidateInterviewTab(page);
			await tab.goto(applicant.name);
			await tab.sendReminder.click();
			const dialog = page.getByRole("dialog", { name: /^Remind / });
			await dialog.getByRole("button", { name: "Send reminder" }).click();

			await expect(dialog).toBeHidden();
			expect(calls).toEqual([
				{ interview: interview.name, interviewer: await hiring.userOf("interviewer2") },
			]);
			// The button turns into a disabled "Reminder sent": one reminder a day.
			await expect(tab.panel.getByRole("button", { name: "Reminder sent" })).toBeDisabled();
		}
	);

	test("C-N86: A failed reminder shows an error toast and keeps the dialog open", async ({
		page,
		hiring,
	}) => {
		const { applicant } = await waitingCase(hiring);
		await page.route("**/*remind_feedback*", (route) =>
			route.fulfill({
				status: 417,
				contentType: "application/json",
				body: JSON.stringify({
					exc_type: "ValidationError",
					_server_messages: JSON.stringify([
						JSON.stringify({ message: "E2E forced failure" }),
					]),
				}),
			})
		);
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);
		await tab.sendReminder.click();
		const dialog = page.getByRole("dialog", { name: /^Remind / });
		await dialog.getByRole("button", { name: "Send reminder" }).click();

		// The toast shows the server's own message. The modal hides the toast region from role queries.
		await expect(page.getByText("E2E forced failure")).toBeVisible();
		await expect(dialog).toBeVisible();
		await expect(tab.panel.getByRole("button", { name: "Reminder sent" })).toHaveCount(0);
	});

	test("C-N87: Confirming a reminder mails the panelist", async ({ page, hiring }) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const { applicant } = await waitingCase(hiring);
		await clearMail();
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await tab.sendReminder.click();
		await page
			.getByRole("dialog", { name: /^Remind / })
			.getByRole("button", { name: "Send reminder" })
			.click();
		const mail = await waitForMail({ to: credentialsFor("interviewer2").email });
		expect(mail.Subject).toBeTruthy();
	});
});
