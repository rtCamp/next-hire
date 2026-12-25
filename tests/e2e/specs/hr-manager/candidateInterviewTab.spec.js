const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateInterviewTab } from "../../pageObjects/candidateInterviewTab";
import {
	panelCase,
	readFeedback,
	roundOf,
	shortDateLabel,
	timeRangeLabel,
	weekdayLabel,
} from "../../helpers/candidateEvaluationData";
import { credentialsFor } from "../../utils/roles";
import { uniqueName } from "../../utils/names";

test.describe("HR Manager: Candidate Interview tab", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate interview");
	});

	test("C-25: Interview tab: schedule, rounds, feedback and status menu", async ({
		page,
		hiring,
		api,
	}) => {
		const yes = uniqueName("Yes comment");
		const no = uniqueName("No comment");
		const { applicant, interview, job } = await panelCase(hiring, {
			// A hiring manager of the job may change the interview's status.
			hiringManagers: ["hr-manager"],
			feedback: [
				{ as: "interviewer", verdict: "Yes", comment: yes },
				{ as: "interviewer2", verdict: "No", comment: no },
			],
		});
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);

		// The schedule row, round card and feedback match Desk.
		const desk = await api.getDocument("Interview", interview.name);
		const round = await roundOf(api, job, desk.interview_type);
		const row = tab.row(interview.name);
		await expect(row).toHaveCount(1);
		await expect(row.getByRole("link")).toHaveAttribute(
			"href",
			`/next-hire/calendar?view=day&date=${desk.scheduled_on}&event=${interview.name}`
		);
		await expect(row).toContainText(round.stage);
		await expect(row).toContainText("2 of 2 feedback in");
		await expect(row).toContainText(
			`${weekdayLabel(desk.scheduled_on)} · ${timeRangeLabel(desk.from_time, desk.to_time)}`
		);
		const date = shortDateLabel(desk.scheduled_on);
		const card = tab.roundCard(new RegExp(`^Round ${round.number} · ${date}`));
		await expect(card).toContainText(desk.interview_type);
		await expect(card).toContainText("1 yes, 1 no");
		const feedbackRows = await api.getDocList("Interview Feedback", [
			["interview", "=", interview.name],
			["docstatus", "=", 1],
		]);
		const scores = (
			await Promise.all(feedbackRows.map(({ name }) => readFeedback(api, name)))
		).map((item) => item.score);
		expect(scores.sort()).toEqual([2, 4]);
		// The round's average is the mean of the feedback scores.
		await expect(tab.average).toContainText(`Average ${(scores[0] + scores[1]) / 2} / 5`);

		// Expand all opens every feedback, with its comment.
		await tab.expandAll.click();
		await expect(tab.collapseAll).toBeVisible();
		await expect(tab.feedbackOf(credentialsFor("interviewer").name)).toContainText(yes);
		await expect(tab.feedbackOf(credentialsFor("interviewer2").name)).toContainText(no);

		// The status menu saves Cleared, then Pending, and never submits the interview.
		for (const status of ["Cleared", "Pending"]) {
			await tab.statusButtons.first().click();
			await tab.statusItem(status).click();
			await expect
				.poll(async () => (await api.getDocument("Interview", interview.name)).status)
				.toBe(status);
			expect((await api.getDocument("Interview", interview.name)).docstatus).toBe(0);
			await expect(
				tab.panel.getByRole("button", { name: `Status: ${status}. Change it` })
			).toBeVisible();
		}
	});

	test("C-191: After a cancelled interview the Interview tab shows one Cancelled row and no undated row", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicant, interview } = await panelCase(hiring, {
			day: 1,
			panel: ["interviewer"],
		});
		// The Calendar's Cancel interview calls this endpoint.
		await api.callMethod(
			"next_hire.api.calendar.cancel_interview",
			{ interview: interview.name, reason: uniqueName("Reason") },
			{ v2: true }
		);
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);

		// Desk holds one interview for the candidate: the cancelled one, no extra undated one.
		const desk = await api.getDocList("Interview", [["job_applicant", "=", applicant.name]], {
			fields: ["name", "status", "scheduled_on"],
		});
		expect(desk).toEqual([
			expect.objectContaining({ name: interview.name, status: "Cancelled" }),
		]);
		await expect(tab.rows).toHaveCount(1);
		await expect(tab.rows.first()).toContainText("Cancelled");
		await expect(tab.rows.first()).not.toContainText("No date set");
		// A cancelled row opens nothing: the Calendar does not list it.
		await expect(tab.rows.first().getByRole("link")).toHaveCount(0);
	});

	test("C-N81: Every round at a glance: the three filters count and filter the rounds", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicant, interview, masters } = await panelCase(hiring, {
			feedback: [{ as: "interviewer", verdict: "Yes" }],
		});
		// A second, single interviewer round that has not happened yet.
		const second = await hiring.createInterview({
			applicant,
			panel: ["interviewer3"],
			day: 1,
			type: masters.interviewTypes.screening,
		});
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.filter("All rounds")).toHaveAccessibleName("All rounds · 2");
		// The panel round has two members (the first one has not given feedback and it has ended).
		await expect(tab.filter("Panel rounds")).toHaveAccessibleName("Panel rounds · 1");
		await expect(tab.filter("Needs attention")).toHaveAccessibleName("Needs attention · 1");
		await expect(tab.roundCards).toHaveCount(2);

		await tab.filter("Panel rounds").click();
		await expect(page).toHaveURL(/rounds=panel/);
		await expect(tab.roundCards).toHaveCount(1);
		await expect(tab.roundCards.first()).toContainText("1 yes, 1 pending");

		await tab.filter("Needs attention").click();
		await expect(page).toHaveURL(/rounds=attention/);
		await expect(tab.roundCards).toHaveCount(1);

		// The filter is in the URL: a reload keeps it.
		await page.reload();
		await tab.scheduleHeading.waitFor();
		await expect(tab.filter("Needs attention")).toBeChecked();
		expect(second.name).not.toBe(interview.name);
	});

	test("C-N82: A round filter with no match says so", async ({ page, hiring }) => {
		// Everyone has given feedback: nothing needs attention.
		const { applicant } = await panelCase(hiring, {
			feedback: [
				{ as: "interviewer", verdict: "Yes" },
				{ as: "interviewer2", verdict: "Yes" },
			],
		});
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name, "&rounds=attention");
		await expect(tab.filter("Needs attention")).toHaveAccessibleName("Needs attention · 0");
		await expect(tab.noRoundMatches).toBeVisible();
		await tab.filter("All rounds").click();
		await expect(tab.roundCards).toHaveCount(1);
	});

	test("C-N83: A candidate with no interview shows the empty state and no round filter", async ({
		page,
		hiring,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.noInterviews).toBeVisible();
		await expect(tab.roundFilter).toHaveCount(0);
	});

	test("C-N84: A cancelled interview does not list its panelist as owing feedback", async ({
		page,
		hiring,
	}) => {
		const { applicant, interview } = await panelCase(hiring, {
			panel: ["interviewer", "interviewer2"],
		});
		await hiring.setInterviewStatus({ interview, status: "Cancelled" });
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.rows.first()).toContainText("Cancelled");
		// Nobody owes feedback for an interview that will not happen.
		await expect(tab.notSubmitted).toHaveCount(0);
		await expect(tab.sendReminder).toHaveCount(0);
	});
});
