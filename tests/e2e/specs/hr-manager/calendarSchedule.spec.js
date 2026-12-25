const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import { SchedulePanel } from "../../pageObjects/calendarActions";
import {
	eventsOf,
	hhmm,
	longDate,
	overlaps,
	quietSlot,
	seedInterview,
	timeLabel,
	trackEvents,
	trackInterviewsOf,
	weekdayOf,
} from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

const hour = (value) => `${String(value).padStart(2, "0")}:00`;
const CALENDAR_API = "next_hire.api.calendar.";

test.describe("HR Manager: Schedule interview", () => {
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

	test("CAL-11: The panel shows the job's stages, the free times, and strikes out a taken time", async ({
		hiring,
		seed,
		api,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const masters = await hiring.masters();
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		// Interviewer Two is busy from 11:00 to 12:00 that day.
		await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: 11, panel: ["interviewer2"], label: "Busy" }
		);
		await schedule.openFor(applicant.name, slot.iso);

		// The stages with an Interview Type, each titled with its type.
		await expect(schedule.stage(masters.stages.screening)).toHaveAttribute(
			"title",
			masters.interviewTypes.screening
		);
		await expect(schedule.stage(masters.stages.interview)).toHaveAttribute(
			"title",
			masters.interviewTypes.interview
		);
		await expect(
			schedule.root.getByRole("button", { name: new RegExp(masters.stages.applied) })
		).toHaveCount(0);
		await expect(schedule.root).toContainText(applicant.applicant_name);

		// The picked day is the strip's first day, and Schedule waits for a time.
		await expect(
			schedule.root.getByRole("button", {
				pressed: true,
				name: new RegExp(`^${weekdayLabel(slot.iso)}`),
			})
		).toBeVisible();
		await expect(schedule.scheduleButton).toBeDisabled();

		await schedule.add(credentialsFor("interviewer2").name);
		await schedule.allTimes.click();
		// Every start time of the office hours, from Next Hire Settings (9 AM to 7 PM every 30 minutes by default).
		const hours = await api.callMethod(
			`${CALENDAR_API}get_schedule_hours`,
			{},
			{ v2: true, httpMethod: "GET" }
		);
		const starts = [];
		for (let start = hours.start; start + 60 <= hours.end; start += hours.step)
			starts.push(start);
		const label = (start) =>
			timeLabel(`${Math.floor(start / 60)}:${String(start % 60).padStart(2, "0")}`);
		const cards = schedule.root.getByRole("button", { name: /^\d{1,2}:\d{2}\s?[AP]M$/ });
		await expect(cards).toHaveCount(starts.length);
		await expect(cards.first()).toHaveText(label(starts[0]));
		await expect(cards.last()).toHaveText(label(starts[starts.length - 1]));
		// The times that overlap 11:00 to 12:00 are struck through, the others are not.
		for (const start of starts) {
			const taken = overlaps(start, 60, 11 * 60, 12 * 60);
			const card = schedule.root.getByRole("button", { name: label(start), exact: true });
			await expect(card).toHaveClass(
				{ true: /line-through/, false: /^((?!line-through).)*$/ }[taken]
			);
		}
		await schedule.freeOnly.click();
		await expect(schedule.time("11:00", "12:00")).toHaveCount(0);
		await expect(schedule.time("12:00", "13:00")).toBeVisible();
	});

	test(
		"CAL-12: Schedule creates the interview and its Event, moves the candidate and opens it",
		{ tag: "@pr" },
		async ({ hiring, seed, api }, testInfo) => {
			const slot = quietSlot(tz, testInfo.title);
			const masters = await hiring.masters();
			const job = await hiring.createJob();
			const applicant = await hiring.createApplicant({ job });
			// Interviewer 2: the Interviewer account is a real person, and the panel counts leave as busy.
			const user = await hiring.userOf("interviewer2");
			await schedule.openFor(applicant.name, slot.iso);

			await schedule.stage(masters.stages.interview).click();
			await expect(schedule.root).toContainText(
				`This moves ${applicant.applicant_name} to ${masters.stages.interview}`
			);
			await schedule.time(hour(slot.hour), hour(slot.hour + 1)).click();
			await expect(schedule.missing).toHaveText("Add an interviewer");
			await expect(schedule.scheduleButton).toBeDisabled();
			await schedule.add(credentialsFor("interviewer2").name);
			await expect(schedule.scheduleButton).toBeEnabled();

			const answer = await schedule.submit();
			expect(answer.ok()).toBe(true);
			const [name] = await trackInterviewsOf(seed, applicant.name);
			const made = await api.getDocument("Interview", name);
			expect([
				made.scheduled_on,
				hhmm(made.from_time),
				hhmm(made.to_time),
				made.interview_type,
			]).toEqual([
				slot.iso,
				hour(slot.hour),
				hour(slot.hour + 1),
				masters.interviewTypes.interview,
			]);
			expect(made.interview_details.map((row) => row.interviewer)).toEqual([user]);
			expect((await api.getDocument("Job Applicant", applicant.name)).custom_nh_stage).toBe(
				masters.stages.interview
			);
			const [event] = await eventsOf(api, name);
			expect(event.starts_on).toContain(`${slot.iso} ${hour(slot.hour)}`);

			// The calendar opens the new interview, and the panel is gone.
			await expect(cal.panelHeading()).toHaveText(applicant.applicant_name);
			await expect.poll(() => cal.query().event).toBe(name);
			await expect(cal.schedulePanel).toHaveCount(0);
		}
	);

	test("CAL-13: Dragging on the grid starts a new interview with that day and span", async ({
		page,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		await cal.goto(`?date=${slot.iso}`);
		await expect(cal.scheduleButton).toHaveAttribute("aria-pressed", "false");

		// The hour labels sit on their lines: 1 PM and 3 PM give the two heights.
		const labelBox = async (text) => cal.grid.getByText(text, { exact: true }).boundingBox();
		const [from, to] = [await labelBox("1 PM"), await labelBox("3 PM")];
		const column = cal.grid
			.locator("[title='Drag to schedule an interview']")
			.nth((weekdayOf(slot.iso) + 6) % 7);
		const box = await column.boundingBox();
		const x = box.x + box.width / 2;
		// A few pixels under the line: on the line itself the press would land on the line, not the day.
		const [top, bottom] = [from.y + from.height / 2 + 3, to.y + to.height / 2 + 3];
		await page.mouse.move(x, top);
		await page.mouse.down();
		await page.mouse.move(x, (top + bottom) / 2, { steps: 4 });
		await page.mouse.move(x, bottom, { steps: 4 });
		await page.mouse.up();

		await expect(cal.schedulePanel).toBeVisible();
		await expect(cal.schedulePanel).toContainText(`${longDate(slot.iso)} · 1:00 PM – 3:00 PM`);
		await expect(cal.grid.getByText("New interview")).toBeVisible();
		await expect(cal.scheduleButton).toHaveAttribute("aria-pressed", "true");
		// The header button closes the panel again.
		await cal.scheduleButton.click();
		await expect(cal.schedulePanel).toHaveCount(0);
		await expect(cal.scheduleButton).toHaveAttribute("aria-pressed", "false");
	});

	test("CAL-N10: Schedule for a candidate in a job with no Interview Type says so", async ({
		hiring,
	}) => {
		const job = await hiring.createJob({
			stages: [{ stage: (await hiring.masters()).stages.applied }],
		});
		const applicant = await hiring.createApplicant({ job });
		await cal.goto(`?new=1&applicant=${applicant.name}`);
		await expect(cal.schedulePanel).toContainText(
			"No stage of this candidate's job has an Interview Type"
		);
		await expect(schedule.scheduleButton).toBeDisabled();
	});

	test("CAL-N11: A candidate that does not exist leaves Schedule off", async () => {
		await cal.goto("?new=1&applicant=JA-NOT-THERE-0");
		await expect(cal.schedulePanel).toBeVisible();
		await expect(schedule.scheduleButton).toBeDisabled();
	});
});

const weekdayLabel = (iso) =>
	new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" });
