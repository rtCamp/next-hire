const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowCandidate } from "../../pageObjects/flowCandidate";
import { FlowHome } from "../../pageObjects/flowHome";
import { SLOW, expectedScore, widenHomeCards } from "../../helpers/flowData";
import { signedInAsRole } from "../../helpers/storageStateHelper";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueName } from "../../utils/names";
import { credentialsFor } from "../../utils/roles";

// Verdicts for the two skills of the E2E form (one question each) and the overall recommendation.
const QUESTIONS = [
	{ skill: "E2E Skill", question: "E2E Question A" },
	{ skill: "E2E Skill B", question: "E2E Question B" },
];

/** A held interview with a panel, made by the builders. */
const heldInterview = async (hiring, panel) => {
	const m = await hiring.masters();
	const job = await hiring.createJob({ hiringManagers: ["hr-manager"] });
	const applicant = await hiring.createApplicant({ job });
	await hiring.moveStage({ applicant, stage: m.stages.interview });
	const interview = await hiring.createInterview({ applicant, panel, day: -1, hour: 10 });
	return { job, applicant, interview };
};

test.describe("Interviewer: feedback flows", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test(
		"FL-06: The panel gives feedback",
		{ tag: "@pr" },
		async ({ page, browser, api, seed, hiring }) => {
			test.setTimeout(scaleTimeout(150000));
			const { applicant, interview } = await heldInterview(hiring, [
				"interviewer",
				"interviewer2",
			]);
			const fullName = applicant.applicant_name;
			const plans = {
				interviewer: {
					answers: ["Yes", "Strong yes"],
					recommendation: "Yes",
					comment: uniqueName("First"),
				},
				interviewer2: {
					answers: ["Strong yes", "Yes"],
					recommendation: "Strong yes",
					comment: uniqueName("Second"),
				},
			};
			const scoreOf = (role) =>
				expectedScore(plans[role].answers, plans[role].recommendation);

			/** Submits and checks the confirmation: every verdict and the score the dialog shows, then Done. */
			const submitAndClose = async (candidate, role) => {
				const dialog = candidate.evaluateDialog;
				const { answers, recommendation } = plans[role];
				await candidate.submitEvaluation.click();
				await expect(dialog).toContainText("is in", SLOW);
				await expect(dialog).toContainText(recommendation);
				await expect(dialog).toContainText(new RegExp(`${scoreOf(role)}\\s*/\\s*5`));
				await expect(dialog).toContainText(new RegExp(`E2E Question A\\s*${answers[0]}`));
				await expect(dialog).toContainText(new RegExp(`E2E Question B\\s*${answers[1]}`));
				await dialog.getByRole("button", { name: "Done" }).click();
				await expect(dialog).toBeHidden();
			};

			/** Evaluates from the Pending feedback row of the person's own Home, as the person. */
			const evaluateFromHome = async (who, role) => {
				const candidate = new FlowCandidate(who);
				const home = new FlowHome(who);
				const plan = plans[role];
				await widenHomeCards(who);
				await home.open();
				await expect(home.pendingRow(fullName)).toBeVisible();
				await home.pendingRow(fullName).click();
				await expect(candidate.evaluateDialog).toBeVisible();
				return { candidate, home, plan };
			};

			const first =
				await test.step("Interviewer: Evaluate opens from the Pending feedback row", () =>
					evaluateFromHome(page, "interviewer"));

			await test.step("Negative: submit without an overall verdict is refused", async () => {
				const { candidate, plan } = first;
				await candidate.rate({ ...QUESTIONS[0], verdict: plan.answers[0] });
				await candidate.section("Overall");
				await expect(candidate.evaluateDialog).toContainText(
					"Pick an overall recommendation"
				);
				await candidate.submitEvaluation.click();
				// Still open, and Desk holds no feedback for this interview.
				await expect(candidate.evaluateDialog).toBeVisible();
				expect(
					await api
						.as("hr-manager")
						.getCount("Interview Feedback", [["interview", "=", interview.name]])
				).toBe(0);
			});

			await test.step("Interviewer: a verdict per skill and an overall verdict, submit", async () => {
				const { candidate, plan } = first;
				await candidate.rate({ ...QUESTIONS[1], verdict: plan.answers[1] });
				await candidate.fillOverall({
					recommendation: plan.recommendation,
					comment: plan.comment,
				});
				await submitAndClose(candidate, "interviewer");
				await expect(page.getByRole("tabpanel", { name: "Evaluation" })).toContainText(
					"1 of 2"
				);
			});

			await seed.trackWhere("Interview Feedback", [["interview", "=", interview.name]], {
				role: "interviewer",
			});

			await test.step("After a reload the Evaluation tab shows the saved recommendation and the skill", async () => {
				await new FlowCandidate(page).open(applicant.name, "evaluation");
				const tab = page.getByRole("tabpanel", { name: "Evaluation" });
				await expect(tab).toContainText("1 of 1 would hire, 0 would not");
				await expect(tab).toContainText("E2E Skill");
			});

			await test.step("Pending feedback lost the row", async () => {
				await first.home.open();
				await expect(first.home.pendingRow(fullName)).toHaveCount(0);
			});

			const secondContext = await signedInAsRole(browser, "interviewer2");
			const secondPage = await secondContext.newPage();

			await test.step("Interviewer 2 does the same and the Evaluation tab says all in", async () => {
				const { candidate, plan } = await evaluateFromHome(secondPage, "interviewer2");
				await candidate.rate({ ...QUESTIONS[0], verdict: plan.answers[0] });
				await candidate.rate({ ...QUESTIONS[1], verdict: plan.answers[1] });
				await candidate.fillOverall({
					recommendation: plan.recommendation,
					comment: plan.comment,
				});
				await submitAndClose(candidate, "interviewer2");
				await expect(
					secondPage.getByRole("tabpanel", { name: "Evaluation" })
				).toContainText("2 of 2");
			});

			await seed.trackWhere("Interview Feedback", [["interview", "=", interview.name]], {
				role: "interviewer2",
			});
			await secondContext.close();

			const managerContext = await signedInAsRole(browser, "hr-manager");
			const managerPage = await managerContext.newPage();

			await test.step("HR Manager: Ready to decide on Home, all in and the score on the Evaluation tab", async () => {
				const managerHome = new FlowHome(managerPage);
				await widenHomeCards(managerPage);
				await managerHome.open();
				await expect(managerHome.evaluationLink(applicant.name)).toHaveText(
					/Ready to decide/
				);
				const managerCandidate = new FlowCandidate(managerPage);
				await managerCandidate.open(applicant.name, "evaluation");
				const tab = managerPage.getByRole("tabpanel", { name: "Evaluation" });
				await expect(tab).toContainText("2 of 2");
				const overall =
					Math.round(((scoreOf("interviewer") + scoreOf("interviewer2")) / 2) * 10) / 10;
				await expect(tab).toContainText(new RegExp(`Overall score\\s*${overall}\\s*/5`));
			});

			await test.step("Negative: a second submit amends the first and adds no row", async () => {
				await hiring.submitFeedback({ interview, as: "interviewer", verdict: "No" });
				const mine = credentialsFor("interviewer").email;
				const rows = await api.as("hr-manager").getDocList(
					"Interview Feedback",
					[
						["interview", "=", interview.name],
						["interviewer", "=", mine],
					],
					{ fields: ["docstatus", "custom_nh_recommendation"] }
				);
				expect(rows.filter((row) => row.docstatus === 1)).toEqual([
					{ docstatus: 1, custom_nh_recommendation: "No" },
				]);
				expect(rows.filter((row) => row.docstatus === 2)).toHaveLength(1);
				await new FlowCandidate(managerPage).open(applicant.name, "evaluation");
				await expect(
					managerPage.getByRole("tabpanel", { name: "Evaluation" })
				).toContainText("2 of 2");
			});

			await test.step("Negative: interviewer 3 is not on the panel and cannot evaluate", async () => {
				await expect(
					hiring.submitFeedback({ interview, as: "interviewer3" })
				).rejects.toThrow();
				const rows = await api.as("hr-manager").getDocList("Interview Feedback", [
					["interview", "=", interview.name],
					["interviewer", "=", credentialsFor("interviewer3").email],
				]);
				expect(rows).toEqual([]);
			});

			await managerContext.close();
		}
	);

	test("FL-07: A panel of three that disagrees", async ({ page, browser, api, hiring }) => {
		test.setTimeout(scaleTimeout(150000));
		const { applicant, interview } = await heldInterview(hiring, [
			"interviewer",
			"interviewer2",
			"interviewer3",
		]);
		const verdicts = {
			interviewer: "Strong yes",
			interviewer2: "Strong no",
			interviewer3: "Yes",
		};

		await test.step("Three interviewers give Strong yes, Strong no and Yes", async () => {
			for (const [role, verdict] of Object.entries(verdicts)) {
				await hiring.submitFeedback({ interview, as: role, verdict });
			}
			const rows = await api.as("hr-manager").getDocList(
				"Interview Feedback",
				[
					["interview", "=", interview.name],
					["docstatus", "=", 1],
				],
				{ fields: ["interviewer", "custom_nh_recommendation"] }
			);
			expect(
				Object.fromEntries(
					rows.map((row) => [row.interviewer, row.custom_nh_recommendation])
				)
			).toEqual(
				Object.fromEntries(
					Object.entries(verdicts).map(([role, verdict]) => [
						credentialsFor(role).email,
						verdict,
					])
				)
			);
		});

		const manager = await signedInAsRole(browser, "hr-manager");
		const managerPage = await manager.newPage();
		const managerHome = new FlowHome(managerPage);
		// Each feedback rates every answer and the recommendation the same, so its score is that verdict's points.
		const scores = Object.values(verdicts).map((verdict) =>
			expectedScore([verdict, verdict], verdict)
		);
		const overall =
			Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 10) / 10;

		for (const [who, label] of [
			[page, "Interviewer"],
			[managerPage, "HR Manager"],
		]) {
			await test.step(`${label}: the Evaluation tab shows the split, the disagreement and the score`, async () => {
				await new FlowCandidate(who).open(applicant.name, "evaluation");
				const tab = who.getByRole("tabpanel", { name: "Evaluation" });
				await expect(tab).toContainText("3 of 3");
				await expect(tab).toContainText("Split");
				await expect(tab).toContainText("2 of 3 would hire, 1 would not");
				await expect(tab).toContainText("Disagree · scores 1 to 5");
				await expect(tab).toContainText(new RegExp(`Overall score\\s*${overall}\\s*/5`));
			});
		}

		await test.step("HR Manager: Home Evaluations lists the candidate as Ready to decide", async () => {
			await widenHomeCards(managerPage);
			await managerHome.open();
			await expect(managerHome.evaluationLink(applicant.name)).toHaveText(/Ready to decide/);
		});

		await manager.close();
	});
});
