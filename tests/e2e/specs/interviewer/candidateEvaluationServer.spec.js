const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { panelCase, refusalText } from "../../helpers/candidateEvaluationData";

const SUBMIT = "/api/v2/method/next_hire.api.evaluation.submit_evaluation";
const answerA = (verdict) => [
	{ skill: "E2E Skill", question: "E2E Question A", verdict, note: "" },
];

test.describe("Interviewer: direct calls and rights", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate evaluation");
	});

	test(
		"C-125: Evaluate: server refusals when posted directly",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const own = await panelCase(hiring, { panel: ["interviewer"] });
			// The panel is someone else's: the Interviewer is not on it.
			const other = await panelCase(hiring, { panel: ["interviewer2"] });
			const refused = [
				[
					"not on the panel",
					other.interview.name,
					{ recommendation: "Yes", comment: "ok", answers: answerA("Yes") },
					"Only the interview panel can evaluate this interview.",
				],
				[
					"recommendation Maybe",
					own.interview.name,
					{ recommendation: "Maybe", comment: "ok", answers: answerA("Yes") },
					"Pick an overall recommendation",
				],
				[
					"blank comment",
					own.interview.name,
					{ recommendation: "Yes", comment: "   ", answers: answerA("Yes") },
					"Add a comment that explains your recommendation",
				],
				[
					"no answers",
					own.interview.name,
					{ recommendation: "Yes", comment: "ok", answers: [] },
					"Rate at least one question you asked",
				],
				[
					"answer Great",
					own.interview.name,
					{ recommendation: "Yes", comment: "ok", answers: answerA("Great") },
					"Great is not a valid answer",
				],
			];
			for (const [label, interview, data, message] of refused) {
				const result = await api.callApi(SUBMIT, {
					method: "POST",
					data: { interview, ...data },
				});
				expect(result.ok, label).toBe(false);
				expect(refusalText(result), label).toContain(message);
			}
			// Nothing was saved for either interview.
			for (const { interview } of [own, other]) {
				expect(
					await api
						.as("hr-manager")
						.getDocList("Interview Feedback", [["interview", "=", interview.name]])
				).toEqual([]);
			}
		}
	);

	test(
		"C-129: Stage changes only through the app: a direct write and a stage outside the job are refused",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const masters = await hiring.masters();
			// The job has two stages only: Applied and Interview. Screening is not one of its stages.
			const job = await hiring.createJob({
				stages: [{ stage: masters.stages.applied }, { stage: masters.stages.interview }],
			});
			const applicant = await hiring.createApplicant({ job });
			const stage = async () =>
				(await api.as("hr-manager").getDocument("Job Applicant", applicant.name))
					.custom_nh_stage;
			const before = await stage();

			const direct = await api.callApi("/api/method/frappe.client.set_value", {
				method: "POST",
				data: {
					doctype: "Job Applicant",
					name: applicant.name,
					fieldname: "custom_nh_stage",
					// Not one of the job's stages. (A stage of the job is accepted here: the board's drag uses this call.)
					value: masters.stages.screening,
				},
			});
			// Refused for the stage rule, not for another reason (no right, a wrong call, a server error)
			const reason = /is not in the interview pipeline of job/;
			expect(direct.ok).toBe(false);
			expect(refusalText(direct)).toMatch(reason);
			expect(await stage()).toBe(before);

			const setStage = (to) =>
				api.callApi("/api/v2/method/next_hire.api.candidate.set_stage", {
					method: "POST",
					data: { name: applicant.name, stage: to },
				});
			const outside = await setStage(masters.stages.screening);
			expect(outside.ok).toBe(false);
			expect(refusalText(outside)).toMatch(reason);
			expect(await stage()).toBe(before);

			// The same call with a stage of the job works, so the refusals above are about the stage
			const inside = await setStage(masters.stages.interview);
			expect(inside.ok).toBe(true);
			expect(await stage()).toBe(masters.stages.interview);
		}
	);

	test("C-164: Interviewer: Desk rights on the main doctypes", async ({ page, hiring, api }) => {
		const { applicant, interview } = await panelCase(hiring, { panel: ["interviewer"] });
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);
		const rights = await page.evaluate(() => ({
			read: window.can_read,
			create: window.can_create,
			delete: window.can_delete,
		}));
		// An Interviewer reads what a panel needs and creates no job, candidate, offer or employee.
		for (const doctype of ["Job Applicant", "Interview", "Interview Feedback"]) {
			expect(rights.read, `read ${doctype}`).toContain(doctype);
		}
		expect(rights.read).not.toContain("Job Offer");
		for (const doctype of ["Job Opening", "Job Applicant", "Job Offer", "Employee"]) {
			expect(rights.create, `create ${doctype}`).not.toContain(doctype);
			expect(rights.delete, `delete ${doctype}`).not.toContain(doctype);
		}
		// Desk agrees: the Interview and the candidate open, a Job Offer list is refused.
		expect((await api.callApi(`/api/resource/Job Applicant/${applicant.name}`)).ok).toBe(true);
		expect((await api.callApi(`/api/resource/Interview/${interview.name}`)).ok).toBe(true);
		expect((await api.callApi("/api/resource/Job Offer")).ok).toBe(false);
	});
});
