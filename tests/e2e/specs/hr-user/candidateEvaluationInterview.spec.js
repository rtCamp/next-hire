const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateInterviewTab } from "../../pageObjects/candidateInterviewTab";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { CandidateEvaluationDialog } from "../../pageObjects/candidateEvaluationDialog";
import {
	panelCase,
	roundOf,
	shortDateLabel,
	timeRangeLabel,
	weekdayLabel,
} from "../../helpers/candidateEvaluationData";
import { credentialsFor } from "../../utils/roles";

const interviewerSecondPending = (hiring, extra = {}) =>
	panelCase(hiring, {
		panel: ["interviewer", "interviewer2"],
		feedback: [{ as: "interviewer", verdict: "Yes" }],
		...extra,
	});

test.describe("HR User: Candidate Interview and Evaluation tabs", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate interview");
	});

	test("C-45: Interview status badge is read only for HR User", async ({
		page,
		hiring,
		api,
	}) => {
		// No hiring manager on the job, and HR User is not the owner: only the badge shows.
		const { applicant, interview } = await interviewerSecondPending(hiring);
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.row(interview.name)).toContainText("Pending");
		await expect(tab.statusButtons).toHaveCount(0);

		const desk = await api.callMethod(
			"next_hire.api.candidate.get_interviews",
			{ name: applicant.name },
			{ v2: true, httpMethod: "GET" }
		);
		expect(desk.interviews.map((row) => row.can_set_status)).toEqual([false]);
	});

	test("C-N88: A hiring manager of the job may change the status (the badge is a menu)", async ({
		page,
		hiring,
		api,
	}) => {
		// The control for C-45: with HR User as the job's hiring manager the same page offers the menu.
		const { applicant, interview } = await interviewerSecondPending(hiring, {
			hiringManagers: ["hr-user"],
		});
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.statusButtons).toHaveCount(1);
		await tab.statusButtons.first().click();
		await tab.statusItem("Cleared").click();
		await expect
			.poll(async () => (await api.getDocument("Interview", interview.name)).status)
			.toBe("Cleared");
		expect((await api.getDocument("Interview", interview.name)).docstatus).toBe(0);
	});

	test("C-46: Send reminder asks before it sends for HR User too", async ({ page, hiring }) => {
		const { applicant } = await interviewerSecondPending(hiring);
		const calls = [];
		page.on("request", (request) => {
			if (request.url().includes("remind_feedback")) calls.push(request.url());
		});
		const tab = new CandidateEvaluationTab(page);
		await tab.goto(applicant.name);
		await tab.sendReminder.click();
		const name = credentialsFor("interviewer2").name;
		const dialog = page.getByRole("dialog", { name: `Remind ${name}?` });
		await expect(dialog).toBeVisible();
		expect(calls).toEqual([]);
		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		expect(calls).toEqual([]);
	});

	test("C-75: Interview tab shows the scheduled interview (HR User)", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicant, interview, job } = await interviewerSecondPending(hiring);
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);

		const desk = await api.getDocument("Interview", interview.name);
		const round = await roundOf(api, job, desk.interview_type);
		const row = tab.row(interview.name);
		await expect(row).toHaveCount(1);
		await expect(row).toContainText(round.stage);
		await expect(row).toContainText(
			`${weekdayLabel(desk.scheduled_on)} · ${timeRangeLabel(desk.from_time, desk.to_time)}`
		);
		await expect(row).toContainText("1 of 2 feedback in");
		await expect(row).toContainText(desk.status);
		await expect(
			tab.roundCard(
				new RegExp(`^Round ${round.number} · ${shortDateLabel(desk.scheduled_on)}`)
			)
		).toBeVisible();
	});

	test("C-48: Evaluate preview and Edit form for HR User", async ({ page, hiring, api }) => {
		const { applicant, interview } = await interviewerSecondPending(hiring);
		const dialog = new CandidateEvaluationDialog(page);
		await dialog.gotoScorecard(applicant.name, interview.name);
		await expect(dialog.modal).toContainText("preview");
		await expect(dialog.blocker).toHaveText(
			"Only the interview panel can evaluate this interview."
		);
		await expect(dialog.section("E2E Skill")).toBeVisible();
		// HR User may edit Interview Types, so the form can be edited.
		await expect(dialog.editForm).toBeVisible();
		await dialog.editForm.click();
		await expect(
			dialog.modal.getByRole("heading", { name: "Set up the evaluation form" })
		).toBeVisible();
		await dialog.modal.getByRole("button", { name: "Close" }).click();
		const own = await api.getDocList("Interview Feedback", [
			["interview", "=", interview.name],
			["interviewer", "=", credentialsFor("hr-user").email],
		]);
		expect(own).toEqual([]);
	});
});
