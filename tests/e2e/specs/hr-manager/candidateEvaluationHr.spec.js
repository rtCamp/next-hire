const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { CandidateEvaluationDialog } from "../../pageObjects/candidateEvaluationDialog";
import { panelCase, readFeedback } from "../../helpers/candidateEvaluationData";
import { credentialsFor } from "../../utils/roles";

test.describe("HR Manager: Candidate Evaluation tab", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate evaluation");
	});

	test("C-27: Evaluation tab numbers", { tag: "@pr" }, async ({ page, hiring, api }) => {
		const { applicant, interview, feedbacks } = await panelCase(hiring, {
			panel: ["interviewer", "interviewer2"],
			// One of two panelists said No on every question.
			feedback: [{ as: "interviewer", verdict: "No" }],
		});
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);

		// What Desk holds: the submitted feedback and the panel.
		const desk = await readFeedback(api, feedbacks[0].name);
		const panel = (await api.getDocument("Interview", interview.name)).interview_details;
		const given = (
			await api.getDocList("Interview Feedback", [
				["interview", "=", interview.name],
				["docstatus", "=", 1],
			])
		).length;
		const percent = Math.round((desk.score / 5) * 100);

		// The seeded feedback is No on everything: 2 out of 5 is 40 percent.
		expect(desk.score).toBe(2);
		await expect(tab.overall()).toHaveText(`${desk.score}/5`);
		await expect(tab.percent()).toHaveText(`${percent}%`);
		await expect(tab.gauge).toHaveAccessibleName(`Overall score ${percent} percent`);
		await expect(tab.cell("Recommended")).toContainText("Most say no hire");
		await expect(tab.cell("Recommended")).toContainText("0 of 1 would hire, 1 would not");
		await expect(tab.cell("Agreement")).toContainText("Agree");
		await expect(tab.cell("Who gave feedback")).toContainText(`${given} of ${panel.length}`);
		await expect(tab.cell("Who gave feedback")).toContainText(
			`Waiting on ${credentialsFor("interviewer2").name}`
		);
		// The breakdown has one part for the answer and one for the silence.
		await expect(tab.panel.getByRole("img", { name: "No: 1" })).toBeVisible();
		await expect(tab.waitingRow(credentialsFor("interviewer2").name)).toContainText(
			"1 day late"
		);
		// One evaluation, from the panelist who answered.
		await expect(tab.evaluations).toHaveCount(1);
		await expect(tab.evaluations.first()).toContainText(credentialsFor("interviewer").name);
		await expect(tab.evaluations.first()).toContainText(`${desk.score} / 5`);
	});

	test(
		"C-28: Evaluate modal for someone not on the panel, and Edit form",
		{ tag: "@pr" },
		async ({ page, hiring, api }) => {
			const { applicant, interview } = await panelCase(hiring, {
				panel: ["interviewer", "interviewer2"],
			});
			const tab = new CandidateEvaluationTab(page);
			const dialog = new CandidateEvaluationDialog(page);

			// The scorecard link opens the modal once and leaves the URL clean.
			await dialog.gotoScorecard(applicant.name, interview.name);
			await expect(dialog.title).toHaveText(`Evaluate ${applicant.applicant_name}`);
			await expect(dialog.modal).toContainText("preview");
			await expect(dialog.blocker).toHaveText(
				"Only the interview panel can evaluate this interview."
			);
			await expect(page).not.toHaveURL(/evaluate=/);
			// A preview of the form: both sections of the type, nothing to submit.
			await expect(dialog.section("E2E Skill")).toBeVisible();
			await expect(dialog.section("E2E Skill B")).toBeVisible();
			await dialog.section("Overall").click();
			await expect(dialog.submit).toBeDisabled();

			// HR Manager may edit the form: Edit form opens its Review step.
			await expect(dialog.editForm).toBeVisible();
			await dialog.editForm.click();
			await expect(
				dialog.modal.getByRole("heading", { name: "Set up the evaluation form" })
			).toBeVisible();
			await expect(dialog.modal.getByText("E2E Question A")).toBeVisible();
			await expect(dialog.modal.getByText("E2E Question B")).toBeVisible();
			await dialog.modal.getByRole("button", { name: "Close" }).click();
			await expect(dialog.modal).toBeHidden();

			// Nothing was saved, and HR Manager has no Add evaluation on the tab.
			expect(
				await api.getDocList("Interview Feedback", [["interview", "=", interview.name]])
			).toEqual([]);
			await expect(tab.addEvaluation).toHaveCount(0);
		}
	);
});
