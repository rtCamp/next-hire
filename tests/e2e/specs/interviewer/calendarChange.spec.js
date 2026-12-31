const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import { CalendarActions, SchedulePanel } from "../../pageObjects/calendarActions";
import {
	eventsOf,
	hhmm,
	pageEvents,
	quietSlot,
	seedInterview,
	trackEvents,
} from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";
import { gates } from "../../utils/gates";
import { clearMail, waitForMail } from "../../helpers/mail";

const hour = (value) => `${String(value).padStart(2, "0")}:00`;

test.describe("Interviewer: Reschedule, Cancel, Remind and the candidate's address", () => {
	/** @type {CalendarPage} */ let cal;
	/** @type {CalendarActions} */ let act;
	let tz;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Calendar");
		cal = new CalendarPage(page);
		act = new CalendarActions(cal);
		tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
	});

	test.afterEach(async ({ seed }) => {
		await trackEvents(seed);
	});

	test("CAL-33: Reschedule an interview of the panel, then Undo", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "InterMove" }
		);
		await act.open(made);
		const later = slot.hour + 3;
		expect((await act.reschedule({ from: hour(later), to: hour(later + 1) })).ok()).toBe(true);
		expect(hhmm((await api.getDocument("Interview", made.name)).from_time)).toBe(hour(later));
		await expect(cal.shell.toast("Interview rescheduled")).toBeVisible();
		expect((await act.undo("reschedule_interview")).ok()).toBe(true);
		expect(hhmm((await api.getDocument("Interview", made.name)).from_time)).toBe(made.from);
		expect((await eventsOf(api, made.name))[0].starts_on).toContain(
			`${made.date} ${made.from}`
		);
	});

	test("CAL-34: Cancel an interview of the panel with a reason, then Undo", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "InterCancel" }
		);
		await act.open(made);
		await act.openCancel();
		await expect(act.cancelConfirm).toBeDisabled();
		expect((await act.cancel("E2E: the room is taken")).ok()).toBe(true);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Cancelled");
		await expect(cal.shell.toast("Interview cancelled")).toBeVisible();
		expect((await act.undo("restore_interview")).ok()).toBe(true);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Pending");
	});

	test("CAL-35: The Email dialog is not offered, and no event carries the candidate's address", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "InterMail" }
		);
		// BCAL-01: the address is for users who may email candidates, and an Interviewer may not.
		await act.open(made);
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await expect(cal.page.getByRole("menuitem", { name: /^Email / })).toHaveCount(0);
		await expect(cal.page.getByRole("menuitem", { name: "Open candidate" })).toBeVisible();
		const { events } = await pageEvents(api, slot.iso, slot.iso);
		expect(events.length).toBeGreaterThan(0);
		expect(events.filter((event) => event.email !== null).map((event) => event.name)).toEqual(
			[]
		);
		await expect(cal.page.getByText(made.applicant.email_id)).toHaveCount(0);
	});

	test("CAL-45, CAL-49: The candidate picker of Schedule interview shows no email address", async ({
		page,
		hiring,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		await cal.goto();
		await cal.scheduleButton.click();
		const schedule = new SchedulePanel(cal);
		const answered = page.waitForResponse(
			(response) =>
				response.url().includes("search_candidates") &&
				new URL(response.url()).searchParams.get("txt") === applicant.applicant_name
		);
		await schedule.root.getByRole("button", { name: "Pick a candidate" }).click();
		await page.keyboard.type(applicant.applicant_name);
		const rows = (await (await answered).json()).data;
		expect(rows.map((row) => row.name)).toContain(applicant.name);
		// The answer has the email field empty for every candidate, and the list shows none.
		expect(rows.filter((row) => row.email).map((row) => row.name)).toEqual([]);
		const option = page.getByRole("option", { name: new RegExp(applicant.applicant_name) });
		await expect(option).toBeVisible();
		await expect(option).not.toContainText("@");
		await expect(page.getByRole("listbox")).not.toContainText(applicant.email_id);
	});

	test("CAL-46: Remind the panel asks first and names the others, not the user", async ({
		page,
		hiring,
		seed,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{
				day: slot.offset,
				hour: slot.hour,
				panel: ["interviewer", "interviewer2"],
				label: "InterRemind",
			}
		);
		const sent = [];
		page.on("request", (request) => {
			if (request.url().includes("calendar.remind_panel")) sent.push(request.url());
		});
		await act.open(made);
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Remind the panel" }).click();
		await expect(cal.remindDialog).toContainText(credentialsFor("interviewer2").name);
		await expect(cal.remindDialog).not.toContainText(credentialsFor("interviewer").name);
		await cal.remindDialog.getByRole("button", { name: "Cancel" }).click();
		await expect(cal.remindDialog).toHaveCount(0);
		expect(sent).toEqual([]);
	});

	test("CAL-N13: Remind the panel sends the reminder to the other panelist", async ({
		page,
		hiring,
		seed,
	}, testInfo) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{
				day: slot.offset,
				hour: slot.hour,
				panel: ["interviewer", "interviewer2"],
				label: "InterSend",
			}
		);
		await clearMail();
		await act.open(made);
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Remind the panel" }).click();
		await cal.remindDialog.getByRole("button", { name: "Send reminder" }).click();
		await waitForMail({ to: credentialsFor("interviewer2").email, subject: "" });
	});

	test("CAL-43, CAL-61: An Interviewer not on the panel sees, cancels and undoes an interview", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		// Q-C9 is open: should an Interviewer see and cancel interviews they are not on? Today they can.
		test.fixme(
			true,
			"Q-C9: should an Interviewer see and cancel an interview they are not on?"
		);
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer2"], label: "InterOther" }
		);
		await act.open(made);
		await act.openCancel();
		expect((await act.cancel("E2E: not mine, cancelled by an interviewer")).ok()).toBe(true);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Cancelled");
		await expect(act.undoButton).toBeVisible();
		expect((await act.undo("restore_interview")).ok()).toBe(true);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Pending");
	});
});
