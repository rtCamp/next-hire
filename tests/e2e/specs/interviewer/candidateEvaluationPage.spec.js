const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateInterviewTab } from "../../pageObjects/candidateInterviewTab";
import { CandidateEvaluationPage } from "../../pageObjects/candidateEvaluationPage";
import { panelCase } from "../../helpers/candidateEvaluationData";
import { uniqueName } from "../../utils/names";
import { chooseReason } from "../../utils/rejectReason";

const failure = (message) => ({
	status: 417,
	contentType: "application/json",
	body: JSON.stringify({
		exc_type: "ValidationError",
		_server_messages: JSON.stringify([JSON.stringify({ message })]),
	}),
});

test.describe("Interviewer: the Candidate page actions and tabs", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate page");
	});

	test("C-94: Reject as Interviewer", async ({ page, hiring, api }) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await candidate.reject.click();
		const dialog = page.getByRole("dialog", { name: `Reject ${applicant.applicant_name}` });
		// BC-07: the reasons can be read, so the Reject buttons can be used.
		await chooseReason(page, dialog, masters.rejectionReason);
		await dialog.getByRole("button", { name: "Reject only" }).click();
		await expect(dialog).toBeHidden();
		await expect
			.poll(
				async () =>
					(
						await api.as("hr-manager").getDocument("Job Applicant", applicant.name)
					).status
			)
			.toBe("Rejected");
	});

	test("C-199: Reject: a failed request shows an error toast and rejects nothing", async ({
		page,
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		await page.route("**/*candidates.reject*", (route) =>
			route.fulfill(failure("E2E forced failure"))
		);
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await candidate.reject.click();
		const dialog = page.getByRole("dialog", { name: `Reject ${applicant.applicant_name}` });
		await chooseReason(page, dialog, masters.rejectionReason);
		await dialog.getByRole("button", { name: "Reject only" }).click();

		// The toast names the failure, the dialog stays open and the candidate is unchanged.
		await expect(page.getByText("E2E forced failure")).toBeVisible();
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Reject only" })).toBeEnabled();
		expect(
			(await api.as("hr-manager").getDocument("Job Applicant", applicant.name)).status
		).toBe("Open");
	});

	test("C-126, C-165, C-166: The Candidate page hides contact and salary and offers the stage and reject actions", async ({
		page,
		hiring,
		api,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		await api.as("hr-manager").updateDocument("Job Applicant", applicant.name, {
			phone_number: "9000000012",
			currency: "INR",
			lower_range: 100000,
			upper_range: 200000,
		});
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");

		// Hidden: email, phone and salary. No Send email button.
		const labels = candidate.profile.locator("dt");
		await expect(labels.filter({ hasText: /^(Email|Phone)$/ })).toHaveCount(0);
		await expect(labels.filter({ hasText: /salary/i })).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Send email" })).toHaveCount(0);
		await expect(candidate.profile).not.toContainText(applicant.email_id);
		await expect(candidate.profile).not.toContainText("9000000012");
		// Offered: Change status, Move to stage and Reject.
		await expect(candidate.changeStatus).toBeVisible();
		await expect(candidate.moveToStage).toBeVisible();
		await expect(candidate.reject).toBeVisible();

		// What the Candidate request returns: no contact, no salary, no right to email.
		const desk = await api.callMethod(
			"next_hire.api.candidate.get_candidate",
			{ name: applicant.name },
			{ v2: true, httpMethod: "GET" }
		);
		expect(desk).toMatchObject({ can_email: false, can_see_salary: false, can_write: true });
		expect(desk.email_id ?? null).toBeNull();
		expect(desk.phone_number ?? null).toBeNull();
		expect(desk.lower_range ?? null).toBeNull();
		expect(desk.upper_range ?? null).toBeNull();
	});

	test("C-108: Activity tab as Interviewer", async ({ page, hiring }) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const text = uniqueName("Note");
		await hiring.addNote({ applicant, text });
		await hiring.moveStage({ applicant, stage: masters.stages.screening });
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "activity");
		const panel = page.getByRole("tabpanel", { name: "Activity" });
		// BC-08: the list shows, not "Could not load the activity".
		await expect(panel.getByText("Could not load the activity")).toHaveCount(0);
		await expect(panel.getByText(text)).toBeVisible();
		await expect(panel.getByText(masters.stages.screening).first()).toBeVisible();
	});

	test("C-111: Documents and Interview tabs: the empty and the populated state", async ({
		page,
		hiring,
		api,
	}) => {
		const job = await hiring.createJob();
		const empty = await hiring.createApplicant({ job });
		const full = await panelCase(hiring, { panel: ["interviewer"] });
		await api.as("hr-manager").updateDocument("Job Applicant", full.applicant.name, {
			custom_nh_assignment_link: "https://example.com/e2e-resume",
		});
		const candidate = new CandidateInterviewTab(page);

		await candidate.goto(empty.name);
		await expect(candidate.noInterviews).toBeVisible();
		await candidate.tab("Documents").click();
		await expect(page.getByText("No documents", { exact: true })).toBeVisible();

		await candidate.goto(full.applicant.name);
		await expect(candidate.rows).toHaveCount(1);
		await expect(candidate.rows.first()).toContainText("0 of 1 feedback in");
		await candidate.tab("Documents").click();
		await expect(page.getByText("https://example.com/e2e-resume")).toBeVisible();
		await expect(page.getByText("No documents", { exact: true })).toHaveCount(0);
	});
});
