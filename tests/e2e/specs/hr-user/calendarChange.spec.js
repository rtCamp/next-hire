const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import { CalendarActions } from "../../pageObjects/calendarActions";
import { eventsOf, hhmm, quietSlot, seedInterview, trackEvents } from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

const hour = (value) => `${String(value).padStart(2, "0")}:00`;

test.describe("HR User: Reschedule and Cancel", () => {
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

	test("CAL-27, CAL-39: Reschedule needs a new time, saves without the email, and Undo reverts it", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "UserMove" }
		);
		await act.open(made);
		await act.openReschedule();
		// The button waits for a new time.
		await expect(act.saveButton).toBeDisabled();
		await expect(act.dialog).toContainText("Pick a time");
		await act.dialog.getByRole("button", { name: "Cancel", exact: true }).click();

		const later = slot.hour + 3;
		const answer = await act.reschedule({ from: hour(later), to: hour(later + 1) });
		expect(answer.ok()).toBe(true);
		expect(hhmm((await api.getDocument("Interview", made.name)).from_time)).toBe(hour(later));
		await expect(cal.shell.toast("Interview rescheduled")).toBeVisible();
		const undone = await act.undo("reschedule_interview");
		expect(undone.ok()).toBe(true);
		const back = await api.getDocument("Interview", made.name);
		expect([hhmm(back.from_time), hhmm(back.to_time)]).toEqual([made.from, made.to]);
		// The Event moved with it (HR User reads Events through the HR Manager here).
		expect((await eventsOf(api, made.name))[0].starts_on).toContain(
			`${made.date} ${made.from}`
		);
	});

	test("CAL-28, CAL-40, CAL-41: Cancel needs a reason and Undo restores it; Remind and Email ask first", async ({
		hiring,
		seed,
		api,
		page,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{
				day: slot.offset,
				hour: slot.hour,
				panel: ["interviewer", "interviewer2"],
				label: "UserCancel",
			}
		);
		const sent = [];
		page.on("request", (request) => {
			if (request.url().includes("calendar.remind_panel")) sent.push(request.url());
		});
		await act.open(made);

		// Remind names the panel and sends nothing until Send reminder.
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Remind the panel" }).click();
		for (const role of ["interviewer", "interviewer2"]) {
			await expect(cal.remindDialog).toContainText(credentialsFor(role).name);
		}
		await cal.remindDialog.getByRole("button", { name: "Cancel" }).click();
		await expect(cal.remindDialog).toHaveCount(0);
		expect(sent).toEqual([]);

		// Email: a bad address cannot be added.
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: /^Email / }).click();
		const email = page.getByRole("dialog", { name: `Email ${made.candidate}` });
		await email.getByRole("button", { name: "Cc", exact: true }).click();
		await email.getByText("Add an address").first().click();
		await page.keyboard.type("not-an-email");
		await page.keyboard.press("Enter");
		await expect(email.getByRole("button", { name: "Remove not-an-email" })).toHaveCount(0);
		await page.keyboard.press("Escape");
		await email.getByRole("button", { name: "Discard" }).click();

		// Cancel: no reason, no button.
		await act.openCancel();
		await expect(act.cancelConfirm).toBeDisabled();
		await act.cancelReason.fill("  ");
		await expect(act.cancelConfirm).toBeDisabled();
		expect((await act.cancel("E2E: duplicate booking")).ok()).toBe(true);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Cancelled");
		await expect(cal.shell.toast("Interview cancelled")).toBeVisible();
		expect((await act.undo("restore_interview")).ok()).toBe(true);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Pending");
	});

	test("CAL-62: Cancel two past-dated interviews: a reason is asked and the toast offers Undo", async ({
		hiring,
		seed,
		api,
	}) => {
		const job = await hiring.createJob();
		const first = await seedInterview(
			{ hiring, seed },
			{ day: -4, hour: 9, panel: [], label: "UserPast A", job }
		);
		const second = await seedInterview(
			{ hiring, seed },
			{ day: -5, hour: 9, panel: [], label: "UserPast B", job }
		);
		for (const made of [first, second]) {
			await act.open(made);
			await act.openCancel();
			await expect(act.cancelConfirm).toBeDisabled();
			expect((await act.cancel("E2E: clean-up of an old interview")).ok()).toBe(true);
			await expect(act.undoButton).toBeVisible();
			expect((await api.getDocument("Interview", made.name)).status).toBe("Cancelled");
		}
	});
});
