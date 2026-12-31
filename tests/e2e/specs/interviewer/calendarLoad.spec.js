const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import {
	deskFeedbackDue,
	deskInterviews,
	deskPanelCount,
	eventRows,
	gridDiff,
	pageActions,
	pageEvents,
	sameRows,
	shiftDay,
	viewDiff,
	viewRange,
} from "../../helpers/calendarData";
import { minutesToMidnight, siteDate } from "../../utils/dateUtils";
import { scaleTimeout } from "../../utils/timeouts";
import { trackRequests } from "../../utils/requests";

// Desk and the page are read together on a site other people write to, so a mismatch can last a while.
const patient = expect.configure({ timeout: scaleTimeout(45000) });

test.describe("Interviewer: Calendar", () => {
	/** @type {CalendarPage} */ let cal;
	let tz;
	let today;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Calendar");
		cal = new CalendarPage(page);
		tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		// Each test reads the page and Desk several times.
		test.slow();
		today = siteDate(tz, 0);
	});

	test(
		"CAL-31, CAL-60: The week shows the interviews of Desk, and Needs your action is the user's own feedback",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const user = await api.getLoggedUser();
			const watcher = trackRequests(page);
			await cal.goto();
			await watcher.settled();
			expect(watcher.failures).toEqual([]);
			await expect(cal.grid).toBeVisible();

			const { from } = viewRange("week", today);
			const weekdays = [0, 1, 2, 3, 4].map((step) => shiftDay(from, step));
			// An Interviewer sees only the interviews they are on (PR 61), not all the role may read.
			await patient
				.poll(async () => {
					await cal.refresh();
					const rows = await deskInterviews(api, from, shiftDay(from, 6), {
						onPanel: user,
					});
					return gridDiff(await cal.readGrid(), rows, weekdays);
				})
				.toBe("same");
			// Needs your action: the feedback this user owes, never another person's.
			await patient
				.poll(async () => {
					await cal.refresh();
					const shown = await cal.feedbackDueNames();
					const desk = await deskFeedbackDue(api, tz, user);
					return JSON.stringify(shown) === JSON.stringify(desk)
						? "same"
						: `page ${JSON.stringify(shown)}\ndesk ${JSON.stringify(desk)}`;
				})
				.toBe("same");
		}
	);

	test(
		"CAL-32: Day, Week, Month, Agenda and My interviews equal Desk",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const user = await api.getLoggedUser();
			await cal.goto(`?view=day&date=${today}`);
			await patient
				.poll(() => viewDiff(cal, api, "day", today, { onPanel: user }))
				.toBe("same");
			for (const view of ["week", "month", "agenda"]) {
				await cal.viewTab(view).click();
				await expect(cal.viewTab(view)).toBeChecked();
				await patient
					.poll(() => viewDiff(cal, api, view, today, { onPanel: user }))
					.toBe("same");
			}
			// My interviews: the week's interviews with this user on the panel.
			await cal.goto("?who=mine");
			const { from } = viewRange("week", today);
			await patient
				.poll(async () => {
					await cal.refresh();
					return (
						(await cal.totalCount()) -
						(await deskPanelCount(api, user, from, shiftDay(from, 4)))
					);
				})
				.toBe(0);
			await expect(cal.whoButton("My interviews")).toBeVisible();
		}
	);

	test(
		"CAL-47, CAL-50: Five date ranges and Needs your action equal Desk (Interviewer)",
		{ tag: "@readonly" },
		async ({ api }) => {
			const user = await api.getLoggedUser();
			const ranges = [
				viewRange("week", today),
				viewRange("week", shiftDay(today, -7)),
				viewRange("week", shiftDay(today, 7)),
				viewRange("month", today),
				viewRange("agenda", shiftDay(today, -7)),
			];
			for (const { from, to } of ranges) {
				await patient
					.poll(async () =>
						sameRows(
							eventRows(await pageEvents(api, from, to)),
							await deskInterviews(api, from, to, { onPanel: user })
						)
					)
					.toBe("same");
			}
			await patient
				.poll(async () => {
					const rows = (await pageActions(api)).rows.filter(
						(row) => row.kind === "feedback"
					);
					const shown = rows.map((row) => row.applicant_name);
					const desk = await deskFeedbackDue(api, tz, user);
					return JSON.stringify(shown) === JSON.stringify(desk)
						? "same"
						: `${shown}\n${desk}`;
				})
				.toBe("same");
		}
	);
});
