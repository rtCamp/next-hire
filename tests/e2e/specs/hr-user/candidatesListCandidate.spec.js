const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { CandidateView } from "../../pageObjects/candidatesListCandidate";
import { POLL } from "../../pageObjects/candidatesListFlows";
import {
	cancelledInterviewOwesNothing,
	evaluationTabKeyboard,
} from "../../pageObjects/candidatesListCandidateFlows";
import { deskList } from "../../helpers/candidatesListData";
import { applicantOf, seedJobWithCandidates } from "../../pageObjects/candidatesListSeeds";
import { trackRequests } from "../../utils/requests";

test.describe("HR User: Candidates list and the Candidate page", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	/** @type {CandidatesPage} */ let list;
	/** @type {CandidateView} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		candidate = new CandidateView(page);
	});

	test("C-162: The Candidates list and a Candidate page open without a failed request", async ({
		page,
		hiring,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 2 });
		const watcher = trackRequests(page);
		await list.goto({ job: job.name });
		await expect(list.rows).toHaveCount(2);
		await list.row(applicants[0].applicant_name).getByRole("link").click();
		await expect(candidate.heading).toHaveText(applicants[0].applicant_name);
		await candidate.shell.waitForLoaded();
		await expect(candidate.error).toHaveCount(0);
		await watcher.settled();
		expect(watcher.failures).toEqual([]);
	});

	test("C-152: Each row checkbox says which row it is, as Select all says what it does", async ({
		hiring,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 3 });
		await list.goto({ job: job.name });
		await expect(list.selectAll).toHaveAttribute("aria-label", "Select all");
		const labels = await list.rowCheckboxes.evaluateAll((boxes) =>
			boxes.map((box) => box.getAttribute("aria-label"))
		);
		expect(labels.sort()).toEqual(
			applicants.map((row) => `Select ${row.applicant_name}`).sort()
		);
		expect(await list.names().then((names) => names.sort())).toEqual(
			applicants.map((row) => row.applicant_name).sort()
		);
	});

	test("C-120: Change status on the Candidate page saves each change and the Activity tab lists them", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		const [applicant] = applicants;
		await candidate.goto(applicant.name, {}, applicant.applicant_name);
		for (const status of ["Hold", "Open"]) {
			await page.getByRole("button", { name: "Change status" }).click();
			await page.getByRole("menuitem", { name: status, exact: true }).click();
			await expect
				.poll(async () => (await applicantOf(api, applicant.name)).status, POLL)
				.toBe(status);
		}
		await candidate.openTab("Activity");
		await page.getByRole("radio", { name: "Stage and status" }).click();
		await expect(candidate.panel.getByText("Hold").first()).toBeVisible();
		// Applied, Open to Hold and Hold to Open.
		await expect(candidate.panel.getByRole("listitem")).toHaveCount(3);
	});

	test("C-84: Interview tab filters: All rounds, Panel rounds and Needs attention show the counts Desk has", async ({
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		// Round one: a panel of two that has ended with no feedback. Round two: one panelist who has given feedback.
		await hiring.createInterview({
			applicant,
			panel: ["interviewer", "interviewer2"],
			day: -2,
			hour: 10,
		});
		const solo = await hiring.createInterview({
			applicant,
			panel: ["interviewer"],
			day: -1,
			hour: 10,
			type: masters.interviewTypes.screening,
		});
		await hiring.submitFeedback({ interview: solo, as: "interviewer", verdict: "Yes" });

		const interviews = await deskList(api, "Interview", {
			fields: ["name", "status"],
			filters: [
				["job_applicant", "=", applicant.name],
				["status", "!=", "Cancelled"],
			],
		});
		const full = await Promise.all(
			interviews.map((row) => api.getDocument("Interview", row.name))
		);
		const feedback = await deskList(api, "Interview Feedback", {
			fields: ["interview", "interviewer"],
			filters: [
				["interview", "in", interviews.map((row) => row.name)],
				["docstatus", "=", 1],
			],
		});
		const counts = {
			all: full.length,
			panel: full.filter((row) => row.interview_details.length > 1).length,
			attention: full.filter(
				(row) =>
					["Pending", "Under Review"].includes(row.status) &&
					row.interview_details.some(
						(member) =>
							!feedback.some(
								(given) =>
									given.interview === row.name &&
									given.interviewer === member.interviewer
							)
					)
			).length,
		};
		await candidate.goto(applicant.name, {}, applicant.applicant_name);
		await candidate.openTab(/^Interview/);
		const rounds = candidate.page.getByRole("radiogroup", { name: "Rounds" });
		await expect(rounds.getByRole("radio")).toHaveText([
			`All rounds · ${counts.all}`,
			`Panel rounds · ${counts.panel}`,
			`Needs attention · ${counts.attention}`,
		]);
		expect(counts).toEqual({ all: 2, panel: 1, attention: 1 });
		for (const [name, count] of [
			["Panel rounds", counts.panel],
			["Needs attention", counts.attention],
			["All rounds", counts.all],
		]) {
			await rounds.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
			await expect(candidate.page.getByRole("button", { name: /^Round \d/ })).toHaveCount(
				count
			);
		}
	});

	test("C-194: A cancelled interview with a panelist owes no feedback on the Interview and Evaluation tabs", async ({
		page,
		hiring,
	}) => {
		test.fail(
			true,
			"BC-15: the Interview tab still shows a cancelled interview's panelist as owing feedback, with Send reminder"
		);
		await cancelledInterviewOwesNothing({ page, hiring }, { evaluation: true });
	});

	test("C-196: Evaluation tab by keyboard: every control is reachable in order with a visible focus ring", async ({
		page,
		hiring,
	}) => {
		test.slow();
		await evaluationTabKeyboard({ page, hiring });
	});
});
