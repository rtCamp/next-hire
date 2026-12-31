const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import { SchedulePanel } from "../../pageObjects/calendarActions";
import {
	eventsOf,
	hhmm,
	quietSlot,
	trackEvents,
	trackInterviewsOf,
} from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

const hour = (value) => `${String(value).padStart(2, "0")}:00`;

test.describe("HR User: Schedule interview", () => {
	/** @type {CalendarPage} */ let cal;
	/** @type {SchedulePanel} */ let schedule;
	let tz;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Calendar");
		cal = new CalendarPage(page);
		schedule = new SchedulePanel(cal);
		tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
	});

	test.afterEach(async ({ seed }) => {
		await trackEvents(seed);
	});

	test("CAL-26, CAL-37, CAL-38: Schedule needs a time and an interviewer, then dates the waiting interview", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		// A candidate in the Interview stage already has an interview that waits for its date.
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		const [waiting] = await api.getDocList(
			"Interview",
			[["job_applicant", "=", applicant.name]],
			{
				fields: ["name", "scheduled_on", "docstatus"],
			}
		);
		expect(waiting.scheduled_on).toBeNull();

		await schedule.openFor(applicant.name, slot.iso);
		await expect(schedule.stage(masters.stages.interview)).toHaveAttribute(
			"aria-pressed",
			"true"
		);
		// Nothing picked yet: Schedule is off and says what it needs.
		await expect(schedule.scheduleButton).toBeDisabled();
		await expect(schedule.missing).toHaveText("Pick a time");
		await schedule.time(hour(slot.hour), hour(slot.hour + 1)).click();
		// A time alone is not enough: the waiting interview has no panel.
		await expect(schedule.scheduleButton).toBeDisabled();
		await expect(schedule.missing).toHaveText("Add an interviewer");
		await schedule.add(credentialsFor("interviewer").name);
		await expect(schedule.scheduleButton).toBeEnabled();

		const answer = await schedule.submit();
		expect(answer.ok()).toBe(true);
		const names = await trackInterviewsOf(seed, applicant.name);
		// The same interview got the date, time and panel: none was added.
		expect(names).toEqual([waiting.name]);
		const done = await api.getDocument("Interview", waiting.name);
		expect([done.scheduled_on, hhmm(done.from_time), hhmm(done.to_time)]).toEqual([
			slot.iso,
			hour(slot.hour),
			hour(slot.hour + 1),
		]);
		expect(done.interview_details.map((row) => row.interviewer)).toEqual([
			await hiring.userOf("interviewer"),
		]);
		expect(await eventsOf(api, waiting.name)).toHaveLength(1);
		await expect(cal.panelHeading()).toHaveText(applicant.applicant_name);
	});

	test("CAL-N12: An interviewer can be removed again, and Schedule goes off with the last one", async ({
		hiring,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		await schedule.openFor(applicant.name, slot.iso);
		await schedule.time(hour(slot.hour), hour(slot.hour + 1)).click();
		const name = credentialsFor("interviewer").name;
		await schedule.add(name);
		await expect(schedule.scheduleButton).toBeEnabled();
		await schedule.root.getByRole("button", { name: `Remove ${name}` }).click();
		await expect(schedule.scheduleButton).toBeDisabled();
		await expect(schedule.missing).toHaveText("Add an interviewer");
	});
});
