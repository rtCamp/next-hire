const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import {
	deskInterviews,
	deskPanelCount,
	seedInterview,
	shiftDay,
	trackEvents,
	weekStart,
	workday,
} from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

test.describe("HR Manager: Calendar filters", () => {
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

	test("CAL-05: Who filter: My interviews, and a picked interviewer replaces All and Mine", async ({
		hiring,
		seed,
		api,
	}) => {
		const when = workday(tz, 4);
		const first = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 11, panel: ["interviewer"], label: "Who A" }
		);
		const second = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 14, panel: ["interviewer2"], label: "Who B" }
		);
		await cal.goto(`?date=${when.iso}`);
		await expect(cal.chip(first.candidate)).toBeVisible();
		await expect(cal.chip(second.candidate)).toBeVisible();

		await cal.whoButton("All interviews").click();
		await cal.people.getByRole("radio", { name: /^My interviews/ }).click();
		await expect.poll(() => cal.query().who).toBe("mine");
		// The HR Manager is on neither panel.
		await expect(cal.chip(first.candidate)).toHaveCount(0);
		await expect(cal.chip(second.candidate)).toHaveCount(0);

		const person = credentialsFor("interviewer");
		const optionOf = () => cal.people.locator("label").filter({ hasText: person.name });
		await optionOf().getByRole("checkbox").check();
		await expect(cal.chip(first.candidate)).toBeVisible();
		await expect(cal.chip(second.candidate)).toHaveCount(0);
		// A picked person replaces All and Mine in the menu and in the button.
		await expect(cal.people.getByRole("radio", { name: /^My interviews/ })).not.toBeChecked();
		await expect(cal.people.getByRole("radio", { name: /^All interviews/ })).not.toBeChecked();
		expect(JSON.parse(cal.query().people)).toEqual([await hiring.userOf("interviewer")]);

		// The count beside the person is the week's interviews on their panel in Desk (Monday to Friday).
		const from = weekStart(when.iso);
		await expect
			.poll(async () => {
				await cal.refresh();
				// Refresh closes the menu, so it is opened again to read the count.
				await cal.whoButton().click();
				const shown = Number((await optionOf().innerText()).trim().split(/\s+/).pop());
				await cal.page.keyboard.press("Escape");
				return (
					shown -
					(await deskPanelCount(
						api,
						await hiring.userOf("interviewer"),
						from,
						shiftDay(from, 4)
					))
				);
			})
			.toBe(0);

		await cal.whoButton().click();
		await cal.people.getByRole("button", { name: "Reset" }).click();
		await expect(cal.chip(first.candidate)).toBeVisible();
		await expect(cal.chip(second.candidate)).toBeVisible();
		await expect.poll(() => cal.query().people).toBeUndefined();
	});

	test("CAL-06: Round checkboxes hide a round, and search matches name, job, round and type", async ({
		page,
		hiring,
		seed,
	}) => {
		const when = workday(tz, 5);
		const masters = await hiring.masters();
		const tango = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 10, panel: [], label: "Tango" }
		);
		const screen = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 13, panel: [], label: "Hotel", stage: "screening" }
		);
		await cal.goto(`?date=${when.iso}`);
		await expect(cal.chip(tango.candidate)).toBeVisible();
		await expect(cal.chip(screen.candidate)).toBeVisible();

		// A round hides its interviews, and the URL keeps it.
		await cal.round(tango.round).click();
		await expect(cal.chip(tango.candidate)).toHaveCount(0);
		await expect(cal.chip(screen.candidate)).toBeVisible();
		await expect(cal.round(tango.round)).toHaveAttribute("aria-checked", "false");
		await expect.poll(() => JSON.parse(cal.query().hide)).toEqual([tango.round]);
		await cal.round(tango.round).click();
		await expect(cal.chip(tango.candidate)).toBeVisible();
		await expect.poll(() => cal.query().hide).toBeUndefined();

		// Search matches the candidate, the job title, the round and the Interview Type.
		const dialogs = [];
		page.on("dialog", (dialog) => dialogs.push(dialog.message()));
		const searchFor = async (text) => {
			await cal.search.fill(text);
			await expect.poll(() => cal.query().q).toBe(text);
		};
		await searchFor(tango.candidate);
		await expect(cal.chip(tango.candidate)).toBeVisible();
		await expect(cal.chip(screen.candidate)).toHaveCount(0);
		await expect(cal.count).toHaveText("1 interview");

		await searchFor(tango.job.job_title);
		await expect(cal.chip(tango.candidate)).toBeVisible();
		await expect(cal.chip(screen.candidate)).toHaveCount(0);

		await searchFor(masters.stages.screening);
		await expect(cal.chip(screen.candidate)).toBeVisible();
		await expect(cal.chip(tango.candidate)).toHaveCount(0);

		// The Interview Type of the Interview stage: only its candidate matches.
		await searchFor(masters.interviewTypes.interview);
		await expect(cal.chip(tango.candidate)).toBeVisible();
		await expect(cal.chip(screen.candidate)).toHaveCount(0);

		await searchFor("zzzxqq");
		await expect(cal.count).toHaveText("0 interviews");
		await expect(cal.chip(tango.candidate)).toHaveCount(0);

		// HTML is text, not markup: it matches nothing and runs nothing.
		await searchFor("<img src=x onerror=alert(1)>");
		await expect(cal.count).toHaveText("0 interviews");
		await expect(cal.search).toHaveValue("<img src=x onerror=alert(1)>");
		await expect(page.locator("img[src='x']")).toHaveCount(0);
		expect(dialogs).toEqual([]);
	});

	test("CAL-22: Month view shows three interviews and +N more, and overlapping blocks share the width", async ({
		hiring,
		seed,
		api,
	}) => {
		const when = workday(tz, 12);
		const job = await hiring.createJob();
		// No panel on these: HRMS refuses two interviews of one interviewer at the same time.
		const early = [];
		for (const label of ["Over A", "Over B", "Over C"]) {
			early.push(
				await seedInterview(
					{ hiring, seed },
					{ day: when.offset, hour: 10, panel: [], label, job }
				)
			);
		}
		const late = await seedInterview(
			{ hiring, seed },
			{ day: when.offset, hour: 14, panel: [], label: "Over D", job }
		);

		await cal.goto(`?view=month&date=${when.iso}`);
		await expect
			.poll(async () => {
				await cal.refresh();
				const chips = await cal.monthChips(when.iso).count();
				const more = await cal.monthMore(when.iso).allInnerTexts();
				return JSON.stringify({ chips, more });
			})
			.toBe(
				JSON.stringify({
					chips: 3,
					more: [`+${(await deskInterviews(api, when.iso, when.iso)).length - 3} more`],
				})
			);

		// +N more opens the day.
		await cal.monthMore(when.iso).click();
		await expect.poll(() => cal.query()).toMatchObject({ view: "day", date: when.iso });
		const names = [...early, late].map((made) => made.candidate);
		for (const name of names) await expect(cal.chip(name)).toBeVisible();

		const boxes = [];
		for (const made of early) boxes.push(await cal.chip(made.candidate).boundingBox());
		const wide = await cal.chip(late.candidate).boundingBox();
		// Three blocks at the same time sit side by side with equal widths, and the lone one is full width.
		const sorted = [...boxes].sort((a, b) => a.x - b.x);
		for (let index = 1; index < sorted.length; index++) {
			expect(sorted[index].x).toBeGreaterThanOrEqual(
				sorted[index - 1].x + sorted[index - 1].width - 1
			);
		}
		for (const box of boxes) expect(Math.abs(box.width - boxes[0].width)).toBeLessThan(2);
		expect(wide.width).toBeGreaterThan(boxes[0].width * 2.5);
	});
});
