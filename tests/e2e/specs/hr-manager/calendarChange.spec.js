const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import { CalendarActions } from "../../pageObjects/calendarActions";
import {
	eventsOf,
	hhmm,
	quietSlot,
	reschedule,
	seedInterview,
	trackEvents,
} from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";
import { gates } from "../../utils/gates";
import { clearMail, waitForMail } from "../../helpers/mail";

const hour = (value) => `${String(value).padStart(2, "0")}:00`;

test.describe("HR Manager: Reschedule and Cancel", () => {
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

	test(
		"CAL-14: Reschedule moves the interview and its Event, and Undo moves them back",
		{ tag: "@pr" },
		async ({ hiring, seed, api }, testInfo) => {
			const slot = quietSlot(tz, testInfo.title);
			const made = await seedInterview(
				{ hiring, seed },
				{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "Move" }
			);
			const later = slot.hour + 3;
			await act.open(made);
			const answer = await act.reschedule({ from: hour(later), to: hour(later + 1) });
			expect(answer.ok()).toBe(true);

			const moved = await api.getDocument("Interview", made.name);
			expect([moved.scheduled_on, hhmm(moved.from_time), hhmm(moved.to_time)]).toEqual([
				made.date,
				hour(later),
				hour(later + 1),
			]);
			const [event] = await eventsOf(api, made.name);
			expect(event.starts_on).toContain(`${made.date} ${hour(later)}`);
			// The toast offers Undo, and says where the interview was.
			await expect(cal.shell.toast("Interview rescheduled")).toBeVisible();
			await expect(cal.shell.toasts).toContainText(made.candidate);

			const undone = await act.undo("reschedule_interview");
			expect(undone.ok()).toBe(true);
			const back = await api.getDocument("Interview", made.name);
			expect([back.scheduled_on, hhmm(back.from_time), hhmm(back.to_time)]).toEqual([
				made.date,
				made.from,
				made.to,
			]);
			const [again] = await eventsOf(api, made.name);
			expect(again.starts_on).toContain(`${made.date} ${made.from}`);
			// The calendar shows the interview where it was and opens it.
			await expect(cal.panelHeading()).toHaveText(made.candidate);
		}
	);

	test(
		"CAL-15: Cancel needs a reason, deletes the Event, and Undo restores both",
		{ tag: "@pr" },
		async ({ hiring, seed, api }, testInfo) => {
			const slot = quietSlot(tz, testInfo.title);
			const made = await seedInterview(
				{ hiring, seed },
				{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "Cancel" }
			);
			// An Event to delete: the page makes it when an interview moves.
			await reschedule(api, made);
			expect(await eventsOf(api, made.name)).toHaveLength(1);

			await act.open(made);
			await act.openCancel();
			// A reason is required: spaces are not one.
			await expect(act.cancelConfirm).toBeDisabled();
			await act.cancelReason.fill("   ");
			await expect(act.cancelConfirm).toBeDisabled();
			const answer = await act.cancel("E2E: the candidate withdrew");
			expect(answer.ok()).toBe(true);

			expect((await api.getDocument("Interview", made.name)).status).toBe("Cancelled");
			expect(await eventsOf(api, made.name)).toHaveLength(0);
			await expect(cal.shell.toast("Interview cancelled")).toBeVisible();
			await expect(cal.chip(made.candidate)).toHaveCount(0);

			const restored = await act.undo("restore_interview");
			expect(restored.ok()).toBe(true);
			expect((await api.getDocument("Interview", made.name)).status).toBe("Pending");
			expect(await eventsOf(api, made.name)).toHaveLength(1);
			await expect(cal.chip(made.candidate)).toBeVisible();
		}
	);

	test("CAL-63, CAL-62: Cancel two past-dated interviews: a reason is asked and the toast offers Undo", async ({
		hiring,
		seed,
		api,
	}) => {
		const job = await hiring.createJob();
		const first = await seedInterview(
			{ hiring, seed },
			{ day: -4, hour: 9, panel: [], label: "Past A", job }
		);
		const second = await seedInterview(
			{ hiring, seed },
			{ day: -5, hour: 9, panel: [], label: "Past B", job }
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

	test("CAL-N04: Reschedule needs a time, a reason and a meeting link when one is chosen", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "Valid" }
		);
		await act.open(made);
		await act.openReschedule();
		// No time yet: nothing to save.
		await expect(act.saveButton).toBeDisabled();
		await expect(act.dialog).toContainText("Pick a time");
		await act.timeCard(hour(slot.hour + 3), hour(slot.hour + 4)).click();
		await expect(act.saveButton).toBeEnabled();

		await act.choose(act.reason, "Other");
		await expect(act.saveButton).toBeDisabled();
		await act.dialog.getByRole("textbox", { name: "Tell us more" }).fill("   ");
		await expect(act.saveButton).toBeDisabled();
		await act.dialog
			.getByRole("textbox", { name: "Tell us more" })
			.fill("Panel is at a client visit");
		await expect(act.saveButton).toBeEnabled();

		// A meeting type needs its link.
		await act.choose(act.dialog.getByRole("combobox", { name: "Meeting type" }), "Other link");
		await expect(act.dialog).toContainText("Add appropriate meeting link");
		await expect(act.saveButton).toBeDisabled();
		await act.dialog
			.getByRole("textbox", { name: "Meeting link" })
			.fill("https://example.com/e2e");
		await expect(act.saveButton).toBeEnabled();

		// Closing the dialog saves nothing.
		await act.dialog.getByRole("button", { name: "Cancel", exact: true }).click();
		await expect(act.dialog).toHaveCount(0);
		const same = await api.getDocument("Interview", made.name);
		expect([hhmm(same.from_time), same.status]).toEqual([made.from, "Pending"]);
	});

	test("CAL-N05: Keep it closes the Cancel dialog and leaves the interview as it was", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: [], label: "Keep" }
		);
		await act.open(made);
		await act.openCancel();
		await act.cancelReason.fill("E2E: typed, then changed my mind");
		await cal.cancelDialog.getByRole("button", { name: "Keep it" }).click();
		await expect(cal.cancelDialog).toHaveCount(0);
		await expect(cal.panelHeading()).toHaveText(made.candidate);
		expect((await api.getDocument("Interview", made.name)).status).toBe("Pending");
		// The next time the dialog opens, the old reason is gone.
		await act.openCancel();
		await expect(act.cancelReason).toHaveValue("");
	});

	test("CAL-N06: Reschedule with the email box ticked mails the panel and the candidate", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "Notify" }
		);
		await clearMail();
		await act.open(made);
		const answer = await act.reschedule({
			from: hour(slot.hour + 3),
			to: hour(slot.hour + 4),
			notify: true,
		});
		expect(answer.ok()).toBe(true);
		// The queue sends the mail about ten seconds later.
		for (const to of [made.applicant.email_id, credentialsFor("interviewer").email]) {
			const mail = await waitForMail({ to, subject: "Interview rescheduled" });
			expect(mail.Subject).toContain("Interview rescheduled");
		}
		expect(hhmm((await api.getDocument("Interview", made.name)).from_time)).toBe(
			hour(slot.hour + 3)
		);
	});

	test("CAL-N07: Remind the panel mails the other panelists", async ({
		hiring,
		seed,
		page,
	}, testInfo) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{
				day: slot.offset,
				hour: slot.hour,
				panel: ["interviewer", "interviewer2"],
				label: "Remind",
			}
		);
		await clearMail();
		await act.open(made);
		await cal.panel.getByRole("button", { name: "More actions" }).click();
		await page.getByRole("menuitem", { name: "Remind the panel" }).click();
		await cal.remindDialog.getByRole("button", { name: "Send reminder" }).click();
		for (const role of ["interviewer", "interviewer2"]) {
			await waitForMail({ to: credentialsFor(role).email, subject: "" });
		}
	});
});
