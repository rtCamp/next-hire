const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { CandidateEvaluationDialog } from "../../pageObjects/candidateEvaluationDialog";
import { panelCase, readFeedback, trackFeedback } from "../../helpers/candidateEvaluationData";
import { credentialsFor } from "../../utils/roles";
import { minutesToMidnight } from "../../utils/dateUtils";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

const ME = credentialsFor("interviewer");

test.describe("Interviewer: submit and edit an evaluation", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate evaluation");
	});

	test(
		"C-93: Submit feedback from the Evaluation tab (Add evaluation)",
		{ tag: "@pr" },
		async ({ page, hiring, api, seed }) => {
			test.skip(
				minutesToMidnight(await api.getSiteTimeZone()) < 20,
				"too close to midnight in the site's time zone"
			);
			// Dated today: a panelist may evaluate from the day of the interview.
			const { applicant, interview } = await panelCase(hiring, {
				day: 0,
				hour: 0,
				panel: ["interviewer"],
			});
			const comment = uniqueName("Comment");
			const tab = new CandidateEvaluationTab(page);
			const dialog = new CandidateEvaluationDialog(page);
			await tab.goto(applicant.name);
			await tab.addEvaluation.click();
			await dialog.ready();
			await dialog.rate("E2E Question A", "Yes");
			await dialog.next.click();
			await dialog.next.click();
			await dialog.recommend("Yes", comment);
			await dialog.submit.click();
			await expect(dialog.done).toBeVisible();
			await trackFeedback(seed, api, interview.name);

			// One question rated Yes and the recommendation Yes: 4 out of 5, on the screen and in Desk.
			// The row can show a moment after the dialog says done.
			let row;
			await expect
				.poll(
					async () => {
						[row] = await api.getDocList(
							"Interview Feedback",
							[["interview", "=", interview.name]],
							{ fields: ["name", "interviewer", "docstatus", "result"] }
						);
						return Boolean(row);
					},
					{ timeout: scaleTimeout(30000) }
				)
				.toBe(true);
			const desk = await readFeedback(api, row.name);
			expect(row).toMatchObject({ interviewer: ME.email, docstatus: 1, result: "Cleared" });
			expect(desk.score).toBe(4);
			await expect(dialog.modal).toContainText("1 of 2 rated");
			await expect(dialog.modal).toContainText(`${desk.score} / 5`);
			await dialog.done.click();

			// The feedback does not decide the interview. The tab shows the note and the evaluation.
			const interviewDoc = await api.getDocument("Interview", interview.name);
			expect(interviewDoc).toMatchObject({ status: "Pending", docstatus: 0 });
			await expect(tab.submittedNote).toBeVisible();
			await expect(tab.evaluations).toHaveCount(1);
			await expect(tab.evaluations.first()).toContainText(ME.name);
			await expect(tab.overall()).toHaveText("4/5");
		}
	);

	test("C-124: Edit an evaluation: an unrated ticked question is caught, the update cancels and amends", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const { applicant, interview, feedbacks } = await panelCase(hiring, {
			panel: ["interviewer"],
			feedback: [{ as: "interviewer", verdict: "Yes" }],
		});
		const first = feedbacks[0].name;
		const tab = new CandidateEvaluationTab(page);
		const dialog = new CandidateEvaluationDialog(page);
		await tab.goto(applicant.name);
		await tab.addEvaluation.click();
		await dialog.ready();
		await expect(dialog.modal).toContainText(
			"Already submitted. Changes update the evaluation."
		);

		// First question Strong yes. Tick the second skill's question and leave it unrated.
		await dialog.rate("E2E Question A", "Strong yes");
		await dialog.section("E2E Skill B").click();
		await dialog.asked("E2E Question B").uncheck();
		await dialog.asked("E2E Question B").check();
		await dialog.section("Overall").click();
		await expect(dialog.modal).toContainText("Rate the 1 question you ticked");
		await dialog.submit.click();
		// The click only jumps to the gap: nothing was saved.
		await expect(dialog.asked("E2E Question B")).toBeVisible();
		const unchanged = await api.getDocument("Interview Feedback", first);
		expect(unchanged.docstatus).toBe(1);

		await dialog
			.ratingOf("E2E Question B")
			.getByRole("radio", { name: "No", exact: true })
			.click();
		await dialog.section("Overall").click();
		await dialog.submit.click();
		await expect(dialog.done).toBeVisible();
		await trackFeedback(seed, api, interview.name);

		// The old feedback is cancelled and the new one amends it. Every score is the same figure.
		// The cancel and the amend finish a moment after the dialog says done: wait for both rows.
		let rows = [];
		await expect
			.poll(
				async () => {
					rows = await api.getDocList(
						"Interview Feedback",
						[["interview", "=", interview.name]],
						{
							fields: ["name", "docstatus", "amended_from"],
							orderBy: "creation asc",
						}
					);
					return rows.map((row) => [row.docstatus, row.amended_from]);
				},
				{ timeout: scaleTimeout(15000) }
			)
			.toEqual([
				[2, null],
				[1, first],
			]);
		const desk = await readFeedback(api, rows[1].name);
		// Strong yes 5, No 2 and the recommendation Yes 4: 3.7, not the stock average of the skill ratings.
		expect(desk.score).toBe(3.7);
		await expect(dialog.modal).toContainText("3.7 / 5");
		await dialog.done.click();
		await expect(tab.overall()).toHaveText("3.7/5");
		await expect(tab.evaluations.first()).toContainText("3.7 / 5");
		await expect(tab.skillRow("E2E Skill B")).toContainText("2");
	});

	test("C-182: Overall score on the Evaluation tab equals the submit dialog after an edit (BC-10)", async ({
		page,
		hiring,
		api,
	}) => {
		// Strong yes on one skill, No on the other, recommendation Yes: the same figure on the tab and on the row.
		const { applicant, interview, feedbacks } = await panelCase(hiring, {
			panel: ["interviewer"],
			feedback: [
				{
					as: "interviewer",
					verdict: "Yes",
					skillVerdicts: { "E2E Skill": "Strong yes", "E2E Skill B": "No" },
				},
			],
		});
		const desk = await readFeedback(api, feedbacks[0].name);
		expect(desk.score).toBe(3.7);
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);
		await expect(tab.overall()).toHaveText("3.7/5");
		await expect(tab.percent()).toHaveText("74%");
		await expect(tab.evaluations.first()).toContainText("3.7 / 5");
		await expect(tab.skillRow("E2E Skill")).toContainText("5");
		await expect(tab.skillRow("E2E Skill B")).toContainText("2");
		// The Interview tab says the same.
		await tab.tab("Interview").click();
		await expect(page.getByText("Average 3.7 / 5")).toBeVisible();
		expect(interview.name).toBeTruthy();
	});
});
