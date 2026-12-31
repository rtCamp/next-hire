const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import {
	longDate,
	pageEvents,
	reschedule,
	seedInterview,
	shortDate,
	timeRangeText,
	trackEvents,
	workday,
} from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

const MEETING = "https://example.com/meet/e2e-panel";

test.describe("HR Manager: Calendar side panel", () => {
	/** @type {CalendarPage} */ let cal;
	let tz;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Calendar");
		cal = new CalendarPage(page);
		tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
	});

	test.afterEach(async ({ seed }) => {
		await trackEvents(seed);
	});

	test("CAL-09: The side panel shows the round, candidate, status, date, place, job, panel and menu", async ({
		hiring,
		seed,
		api,
	}) => {
		const when = workday(tz, 6);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 10, panel: ["interviewer", "interviewer2"], label: "Panel" }
		);
		await reschedule(api, made, { meeting_type: "link", location: MEETING });
		await cal.goto(`?view=day&date=${when.iso}&event=${made.name}`);

		const { panel } = cal;
		await expect(cal.panelHeading()).toHaveText(made.candidate);
		await expect(panel).toContainText(made.round);
		await expect(panel).toContainText("Pending");
		await expect(panel).toContainText(
			`${longDate(when.iso)} · ${timeRangeText("10:00", "11:00")}`
		);
		await expect(panel).toContainText("example.com/meet/e2e-panel");
		await expect(panel).toContainText(made.job.job_title);
		// Before the interview ends the main button joins the meeting.
		await expect(panel.getByRole("link", { name: "Join meeting" })).toHaveAttribute(
			"href",
			MEETING
		);
		await expect(panel.getByRole("button", { name: "Reschedule", exact: true })).toBeVisible();

		// The panel: each interviewer with Pending, and the line under it.
		await expect(panel).toContainText("0 of 2 accepted");
		for (const role of ["interviewer", "interviewer2"]) {
			await expect(panel).toContainText(credentialsFor(role).name);
		}
		await expect(panel.getByText("Pending", { exact: true })).toHaveCount(3);
		await expect(panel).toContainText("Feedback opens after the interview");

		// The candidate card opens the candidate.
		await expect(
			panel.getByRole("link", { name: new RegExp(made.candidate) })
		).toHaveAttribute("href", `/next-hire/candidates/${made.applicant.name}`);

		await panel.getByRole("button", { name: "More actions" }).click();
		await expect(cal.page.getByRole("menuitem")).toHaveText([
			"Remind the panel",
			/^Email /,
			"Cancel interview",
			"Copy meeting link",
			"Open candidate",
		]);
	});

	test("CAL-10, CAL-56: Submit feedback opens the candidate's Evaluation tab", async ({
		page,
		hiring,
		seed,
	}) => {
		const made = await seedInterview(
			{ hiring, seed },
			{ day: -1, hour: 9, panel: ["hr-manager", "interviewer"], label: "Feedback" }
		);
		await cal.goto(`?view=day&date=${made.date}&event=${made.name}`);
		const link = cal.panel.getByRole("link", { name: "Submit feedback" });
		await expect(link).toHaveAttribute(
			"href",
			`/next-hire/candidates/${made.applicant.name}?tab=evaluation&evaluate=${made.name}`
		);
		await link.click();
		// The Candidate page takes `evaluate` to open the Evaluate modal, and may drop it from the URL.
		await expect(page).toHaveURL(
			new RegExp(
				`/next-hire/candidates/${made.applicant.name}\\?tab=evaluation(&evaluate=${made.name})?$`
			)
		);
		await expect(page.getByRole("heading", { name: made.candidate }).first()).toBeVisible();
		await expect(page.getByText("Could not load")).toHaveCount(0);
	});

	test("CAL-55: A past interview with no feedback shows Overdue, a recent one Feedback due", async ({
		hiring,
		seed,
		api,
	}) => {
		const old = await seedInterview(
			{ hiring, seed },
			{ day: -3, hour: 9, panel: ["hr-manager", "interviewer"], label: "Old" }
		);
		const recent = await seedInterview(
			{ hiring, seed },
			{ day: -1, hour: 9, panel: ["hr-manager", "interviewer"], label: "Recent" }
		);
		// HRMS may email the reminder every day (HR Settings): the line under a panelist says which.
		// An interview of an earlier day names its date: "Due since Nov 14, 10:00 AM".
		const emails = (await pageEvents(api, old.date, old.date)).feedback_reminder;
		const line = {
			true: "HRMS emails a reminder every day",
			false: `Due since ${shortDate(old.date)}, 10:00 AM`,
		}[Boolean(emails)];

		await cal.goto(`?view=day&date=${old.date}&event=${old.name}`);
		await expect(cal.panel).toContainText("0 of 2 feedback in");
		await expect(cal.panel.getByText("Overdue", { exact: true })).toHaveCount(3);
		await expect(cal.panel.getByText(line)).toHaveCount(2);
		await expect(cal.panel).toContainText("Waiting on 2 feedback");
		await expect(cal.panel).toContainText("Two days without feedback");

		await cal.goto(`?view=day&date=${recent.date}&event=${recent.name}`);
		await expect(cal.panel.getByText("Feedback due", { exact: true })).toHaveCount(2);
		await expect(cal.panel.getByText("Overdue", { exact: true })).toHaveCount(1);
		await expect(cal.panel).toContainText("If still missing after 2 days");
	});

	test("CAL-16: Remind the panel asks first and names the panel", async ({
		page,
		hiring,
		seed,
	}) => {
		const when = workday(tz, 7);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 11, panel: ["interviewer", "interviewer2"], label: "Remind" }
		);
		const sent = [];
		page.on("request", (request) => {
			if (request.url().includes("calendar.remind_panel")) sent.push(request.url());
		});
		await cal.goto(`?view=day&date=${when.iso}&event=${made.name}`);
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Remind the panel" }).click();

		await expect(cal.remindDialog).toBeVisible();
		for (const role of ["interviewer", "interviewer2"]) {
			await expect(cal.remindDialog).toContainText(credentialsFor(role).name);
		}
		await expect(
			cal.remindDialog.getByRole("button", { name: "Send reminder" })
		).toBeEnabled();
		// Cancel sends nothing.
		await cal.remindDialog.getByRole("button", { name: "Cancel" }).click();
		await expect(cal.remindDialog).toHaveCount(0);
		expect(sent).toEqual([]);
	});

	test("CAL-17: Email the candidate: To is the candidate and a bad address is refused", async ({
		page,
		hiring,
		seed,
	}) => {
		const when = workday(tz, 8);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 12, panel: ["interviewer"], label: "Email" }
		);
		await cal.goto(`?view=day&date=${when.iso}&event=${made.name}`);
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: /^Email / }).click();

		const dialog = page.getByRole("dialog", { name: `Email ${made.candidate}` });
		await expect(dialog).toBeVisible();
		await expect(
			dialog.getByRole("button", { name: `Remove ${made.applicant.email_id}` })
		).toBeVisible();

		await dialog.getByRole("button", { name: "Cc", exact: true }).click();
		await dialog.getByText("Add an address").first().click();
		await page.keyboard.type("not-an-email");
		// Only a full address can be added.
		await expect(page.getByText("Type a full address to add it")).toBeVisible();
		await page.keyboard.press("Enter");
		await expect(dialog.getByRole("button", { name: "Remove not-an-email" })).toHaveCount(0);
	});

	test("CAL-N03: A chip opens the panel, Close shuts it and the URL follows", async ({
		hiring,
		seed,
	}) => {
		const when = workday(tz, 9);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 15, panel: [], label: "Chip" }
		);
		await cal.goto(`?date=${when.iso}`);
		await cal.chip(made.candidate).click();
		await expect(cal.panelHeading()).toHaveText(made.candidate);
		await expect.poll(() => cal.query().event).toBe(made.name);
		await expect(cal.panel).toContainText("No panel yet");
		await cal.panel.getByRole("button", { name: "Close" }).click();
		await expect(cal.panel).toHaveCount(0);
		await expect.poll(() => cal.query().event).toBeUndefined();
	});
});
