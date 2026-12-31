const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { CandidateEvaluationDialog } from "../../pageObjects/candidateEvaluationDialog";
import { panelCase, readFeedback } from "../../helpers/candidateEvaluationData";
import { credentialsFor } from "../../utils/roles";

test.describe("Interviewer: Evaluation tab", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate evaluation");
	});

	test("C-96: Evaluation tab for a candidate the Interviewer is not on the panel for", async ({
		page,
		hiring,
	}) => {
		const { applicant } = await panelCase(hiring, {
			panel: ["interviewer2", "interviewer3"],
			feedback: [{ as: "interviewer2", verdict: "Yes" }],
		});
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);
		// Waiting on the panelist who has not answered, and no Add evaluation for someone off the panel.
		await expect(tab.waitingRow(credentialsFor("interviewer3").name)).toBeVisible();
		await expect(tab.waitingRow(credentialsFor("interviewer2").name)).toHaveCount(0);
		await expect(tab.addEvaluation).toHaveCount(0);
		// A panel member's reminder is HR's: no Send reminder either.
		await expect(tab.sendReminder).toHaveCount(0);
		await expect(tab.cell("Who gave feedback")).toContainText("1 of 2");
	});

	test("C-181: A skill the panel disagrees on reads Disagree, with the scores", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicant, interview, feedbacks } = await panelCase(hiring, {
			panel: ["interviewer", "interviewer2"],
			feedback: [
				{ as: "interviewer", verdict: "Yes" },
				{ as: "interviewer2", verdict: "No" },
			],
		});
		// The Interviewer reads both feedback records (the page reads them with the user's rights).
		const visible = await api.getDocList("Interview Feedback", [
			["interview", "=", interview.name],
		]);
		expect(visible).toHaveLength(2);
		const [yes, no] = await Promise.all(feedbacks.map(({ name }) => readFeedback(api, name)));
		const mean = (yes.score + no.score) / 2;
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);
		await expect(tab.overall()).toHaveText(`${mean}/5`);
		await expect(tab.cell("Recommended")).toContainText("Split");
		await expect(tab.cell("Agreement")).toContainText(
			"The panel is split on hiring, and 2 skills differ by 2 or more"
		);
		// Each skill: ratings 4 and 2 are 2 apart, so the grid says Disagree with the scores and the mean.
		for (const skill of ["E2E Skill", "E2E Skill B"]) {
			expect(Math.abs(yes.skills[skill] - no.skills[skill])).toBeGreaterThanOrEqual(2);
			await expect(tab.skillRow(skill)).toContainText(
				`Disagree · scores ${no.skills[skill]} to ${yes.skills[skill]}`
			);
			await expect(tab.skillRow(skill)).toContainText(
				new RegExp(`${(yes.skills[skill] + no.skills[skill]) / 2}\\s*out of 5`)
			);
		}
	});

	test("C-N89: A panelist whose interview is tomorrow is told when they may evaluate", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicant, interview } = await panelCase(hiring, {
			day: 1,
			panel: ["interviewer"],
		});
		const tab = new CandidateEvaluationTab(page);
		const dialog = new CandidateEvaluationDialog(page);
		await tab.goto(applicant.name);
		// The page offers no Add evaluation before the day of the interview.
		await expect(tab.addEvaluation).toHaveCount(0);
		await dialog.gotoScorecard(applicant.name, interview.name);
		await expect(dialog.blocker).toContainText("You can evaluate this interview from");
		await dialog.section("Overall").click();
		await expect(dialog.submit).toBeDisabled();
		expect(
			await api.getDocList("Interview Feedback", [["interview", "=", interview.name]])
		).toEqual([]);
	});

	test("C-N90: A decided interview is closed to evaluations", async ({ page, hiring }) => {
		const { applicant, interview } = await panelCase(hiring, { panel: ["interviewer"] });
		await hiring.setInterviewStatus({ interview, status: "Cleared" });
		const tab = new CandidateEvaluationTab(page);
		const dialog = new CandidateEvaluationDialog(page);
		await tab.goto(applicant.name);
		await expect(tab.addEvaluation).toHaveCount(0);
		await dialog.gotoScorecard(applicant.name, interview.name);
		await expect(dialog.blocker).toHaveText(
			"This interview is cleared, so its evaluations are closed."
		);
	});

	test("C-N91: A scorecard link to an interview that does not exist says so", async ({
		page,
		hiring,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const dialog = new CandidateEvaluationDialog(page);
		await dialog.gotoScorecard(applicant.name, "HR-INT-0000-99999");
		await expect(dialog.couldNotLoad).toBeVisible();
	});
});
