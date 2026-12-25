const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { CandidateEvaluationDialog } from "../../pageObjects/candidateEvaluationDialog";
import { credentialsFor } from "../../utils/roles";
import { uniqueName } from "../../utils/names";

test.describe("HR User: Candidate owner and evaluation form", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate evaluation");
	});

	test("C-72: Owner picker assigns a user and makes a ToDo; Not set cancels it (HR User)", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const owner = credentialsFor("hr-manager");
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name, "");
		await expect(tab.ownerButton).toHaveText("Not set");

		await tab.ownerButton.click();
		await page.keyboard.type(owner.name);
		await page
			.getByRole("option", { name: new RegExp(owner.name) })
			.first()
			.click();
		await expect(tab.ownerButton).toContainText(owner.name);
		const todos = () =>
			api.getDocList(
				"ToDo",
				[
					["reference_type", "=", "Job Applicant"],
					["reference_name", "=", applicant.name],
				],
				{ fields: ["name", "allocated_to", "status", "creation"] }
			);
		// A ToDo is made for that user.
		await expect
			.poll(async () => (await todos()).map((row) => `${row.allocated_to}:${row.status}`))
			.toEqual([`${owner.email}:Open`]);
		for (const row of await todos()) seed.track("ToDo", row.name, "hr-user", row.creation);

		// Not set cancels it.
		await tab.ownerButton.click();
		await page.getByRole("option", { name: "Not set" }).first().click();
		await expect(tab.ownerButton).toHaveText("Not set");
		await expect
			.poll(async () => (await todos()).map((row) => row.status))
			.toEqual(["Cancelled"]);
	});

	test("C-201: Set up and save an evaluation form with a skill and a question (HR User)", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const masters = await hiring.masters();
		// A type of its own with no skill and no question: no shared type is touched.
		const type = await seed.create(
			"Interview Type",
			{ interview_type_name: uniqueName("Round") },
			{ role: "hr-manager" }
		);
		const job = await hiring.createJob({
			stages: [
				{ stage: masters.stages.applied },
				{ stage: masters.stages.interview, interview_type: type.name },
			],
		});
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		const tab = new CandidateEvaluationTab(page);
		const dialog = new CandidateEvaluationDialog(page);
		await tab.goto(applicant.name);
		await expect(tab.formNote).toContainText(`${type.name} has no evaluation form yet`);

		await tab.setUpForm.click();
		await dialog.ready();
		// Skills, then Questions, then Review, then Save.
		await dialog.modal.getByPlaceholder("Search skills").fill(masters.skills[0]);
		await dialog.modal
			.locator("label")
			.filter({ hasText: /E2E Skill(?! B)/ })
			.first()
			.click();
		await dialog.modal.getByRole("button", { name: "Next: Questions" }).click();
		await dialog.modal
			.getByText(masters.questions[0].question, { exact: true })
			.first()
			.click();
		await dialog.modal.getByRole("button", { name: "Next: Review" }).click();
		await dialog.modal.getByRole("button", { name: "Save form" }).click();
		await expect(dialog.modal).toBeHidden();

		// The form is saved on the type and the "no form yet" note is gone.
		const desk = await api.getDocument("Interview Type", type.name);
		expect(desk.expected_skill_set.map((row) => row.skill)).toEqual([masters.skills[0]]);
		expect(desk.custom_nh_questions.map((row) => row.question)).toEqual([
			masters.questions[0].question,
		]);
		await expect(tab.formNote).toHaveCount(0);
		await expect(tab.setUpForm).toHaveCount(0);
	});
});
