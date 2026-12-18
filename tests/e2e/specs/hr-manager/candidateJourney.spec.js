const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateInterviewTab } from "../../pageObjects/candidateInterviewTab";
import {
	CandidateInterviewSchedule,
	clockPair,
} from "../../pageObjects/candidateInterviewSchedule";
import { credentialsFor } from "../../utils/roles";
import { chooseReason, expectReasonRule } from "../../utils/rejectReason";

test.describe("HR Manager: the hiring journey on the Candidate page", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate hiring journey");
	});

	test("C-99: Moving to an interview stage makes the Interview", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.noInterviews).toBeVisible();

		await tab.moveToStage.click();
		await tab.stageItem(masters.stages.interview).click();

		// The stage has no email template, so the move asks nothing. Desk holds the new stage and the Interview.
		await expect
			.poll(
				async () =>
					(
						await api.getDocument("Job Applicant", applicant.name)
					).custom_nh_stage
			)
			.toBe(masters.stages.interview);
		const made = await seed.trackWhere("Interview", [["job_applicant", "=", applicant.name]], {
			fields: ["name", "interview_type", "status", "scheduled_on", "docstatus"],
		});
		expect(made).toHaveLength(1);
		expect(made[0]).toMatchObject({
			interview_type: masters.interviewTypes.interview,
			status: "Pending",
			scheduled_on: null,
			docstatus: 0,
		});
		// The tab reloads and lists it, not yet dated.
		await expect(tab.rows).toHaveCount(1);
		await expect(tab.rows.first()).toContainText("No date set");
		await expect(tab.tab("Interview")).toContainText("1");
	});

	test(
		"C-100: Schedule the interview from the Interview tab",
		{ tag: "@pr" },
		async ({ page, hiring, api, seed }) => {
			const masters = await hiring.masters();
			const job = await hiring.createJob();
			const applicant = await hiring.createApplicant({
				job,
				stage: masters.stages.interview,
			});
			// The stage made its Interview, with no date and no panel.
			const before = await api.getDocList("Interview", [
				["job_applicant", "=", applicant.name],
			]);
			expect(before).toHaveLength(1);
			const tab = new CandidateInterviewTab(page);
			const schedule = new CandidateInterviewSchedule(page);
			await tab.goto(applicant.name);
			await tab.scheduleLink.click();
			await schedule.ready();
			await expect(page).toHaveURL(new RegExp(`applicant=${applicant.name}`));

			const second = credentialsFor("interviewer2");
			await schedule.addPerson(second.name);
			// The next day is the second day of the strip, whatever the weekday. The first free time of that day.
			await schedule.dayButtons.nth(1).click();
			const slot = await schedule.timeButtons.first().innerText();
			await schedule.timeButtons.first().click();
			const day = await schedule.pickedDay();
			await schedule.schedule.click();

			// The same Interview got the date, the time and the panel: no second one. Scheduling made its calendar Event.
			const { from, to } = clockPair(slot);
			await expect
				.poll(
					async () => (await api.getDocument("Interview", before[0].name)).scheduled_on
				)
				.toBe(day);
			await seed.trackWhere("Event", [
				["reference_doctype", "=", "Interview"],
				["reference_docname", "=", before[0].name],
			]);
			const desk = await api.getDocument("Interview", before[0].name);
			// Desk sends "9:00:00" for nine o'clock.
			expect([desk.from_time, desk.to_time].map((time) => time.padStart(8, "0"))).toEqual([
				from,
				to,
			]);
			expect(desk.interview_details.map((row) => row.interviewer)).toEqual([second.email]);
			expect(
				await api.getDocList("Interview", [["job_applicant", "=", applicant.name]])
			).toHaveLength(1);

			await tab.goto(applicant.name);
			await expect(tab.rows).toHaveCount(1);
			await expect(tab.rows.first()).toContainText("0 of 1 feedback in");
			await expect(tab.rows.first()).not.toContainText("No date set");
		}
	);

	test(
		"C-103: Reject with a reason (Reject only)",
		{ tag: "@pr" },
		async ({ page, hiring, api }) => {
			const masters = await hiring.masters();
			const job = await hiring.createJob();
			const applicant = await hiring.createApplicant({
				job,
				stage: masters.stages.screening,
			});
			const tab = new CandidateInterviewTab(page);
			await tab.goto(applicant.name, "");
			await tab.reject.click();
			const dialog = page.getByRole("dialog", {
				name: `Reject ${applicant.applicant_name}`,
			});
			await expectReasonRule(dialog, api);
			await chooseReason(page, dialog, masters.rejectionReason);
			// The email the candidate would get, shown but not sent.
			await expect(dialog.getByText(`To ${applicant.email_id}`)).toBeVisible();
			await dialog.getByRole("button", { name: "Reject only" }).click();
			await expect(dialog).toBeHidden();

			// The candidate is Rejected with the reason and keeps the stage. The Reject button is gone.
			await expect
				.poll(async () => (await api.getDocument("Job Applicant", applicant.name)).status)
				.toBe("Rejected");
			const desk = await api.callMethod(
				"next_hire.api.candidate.get_candidate",
				{ name: applicant.name },
				{ v2: true, httpMethod: "GET" }
			);
			expect(desk.rejection_reason).toBe(masters.rejectionReason);
			expect(desk.stage).toBe(masters.stages.screening);
			await expect(tab.reject).toHaveCount(0);
		}
	);
});
