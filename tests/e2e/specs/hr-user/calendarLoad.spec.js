const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import {
	deskFeedbackDue,
	deskInterviews,
	gridDiff,
	longDate,
	otherWeekDay,
	quietSlot,
	seedInterview,
	shiftDay,
	trackEvents,
	trailingNumber,
	viewDiff,
	viewRange,
} from "../../helpers/calendarData";
import { minutesToMidnight, siteDate } from "../../utils/dateUtils";
import { scaleTimeout } from "../../utils/timeouts";
import { trackRequests } from "../../utils/requests";

const askedFor = (page, { from, to }) =>
	page.waitForRequest(
		(request) =>
			request.url().includes("calendar.get_events") &&
			request.url().includes(`from_date=${from}`) &&
			request.url().includes(`to_date=${to}`)
	);

// Desk and the page are read together on a site other people write to, so a mismatch can last a while.
const patient = expect.configure({ timeout: scaleTimeout(45000) });

test.describe("HR User: Calendar", () => {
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

	test.afterEach(async ({ seed }) => {
		await trackEvents(seed);
	});

	test(
		"CAL-23, CAL-51, CAL-58: Calendar loads clean and the week, rounds and Needs your action equal Desk",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const user = await api.getLoggedUser();
			const watcher = trackRequests(page);
			await cal.goto();
			await watcher.settled();
			expect(watcher.failures).toEqual([]);

			const { from } = viewRange("week", today);
			const weekdays = [0, 1, 2, 3, 4].map((step) => shiftDay(from, step));
			await patient
				.poll(async () => {
					await cal.refresh();
					const rows = await deskInterviews(api, from, shiftDay(from, 6));
					return gridDiff(await cal.readGrid(), rows, weekdays);
				})
				.toBe("same");
			// Every interview has a round, so the rounds add up to the interviews of the week.
			await patient
				.poll(async () => {
					const rounds = (await cal.rounds.allInnerTexts()).map(trailingNumber);
					return (
						rounds.reduce((sum, count) => sum + count, 0) - (await cal.totalCount())
					);
				})
				.toBe(0);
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

	test("CAL-24: Views, Today, Previous, Next, weekends, round, search and mini calendar work", async ({
		page,
		api,
		hiring,
		seed,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const tango = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: [], label: "Tango" }
		);
		const hotel = await seedInterview(
			{ hiring, seed },
			{
				day: slot.offset,
				hour: slot.hour + 3,
				panel: [],
				label: "Hotel",
				stage: "screening",
			}
		);
		await cal.goto();
		for (const view of ["day", "month", "agenda", "week"]) {
			const asked = askedFor(page, viewRange(view, today));
			await cal.viewTab(view).click();
			await asked;
			await patient.poll(() => cal.query().view).toBe(view === "week" ? undefined : view);
			await patient.poll(() => viewDiff(cal, api, view, today)).toBe("same");
		}

		await cal.nextButton.click();
		await cal.nextButton.click();
		await patient.poll(() => cal.query().date).toBe(shiftDay(today, 14));
		for (let count = 0; count < 3; count++) await cal.previousButton.click();
		await patient.poll(() => cal.query().date).toBe(shiftDay(today, -7));
		await cal.todayButton.click();
		await expect(cal.todayButton).toBeDisabled();
		await cal.weekendsButton.click();
		await patient.poll(() => cal.query().weekends).toBe("1");

		// Round filter and search, on the day of the two interviews.
		await cal.goto(`?date=${slot.iso}&weekends=1`);
		await cal.round(tango.round).click();
		await expect(cal.chip(tango.candidate)).toHaveCount(0);
		await expect(cal.chip(hotel.candidate)).toBeVisible();
		await patient.poll(() => JSON.parse(cal.query().hide)).toEqual([tango.round]);
		await cal.round(tango.round).click();
		await cal.search.fill(tango.candidate);
		await expect(cal.chip(hotel.candidate)).toHaveCount(0);
		await expect(cal.count).toHaveText("1 interview");
		await cal.search.fill("zzzxqq");
		await expect(cal.count).toHaveText("0 interviews");
		await cal.search.fill("<img src=x onerror=alert(1)>");
		await expect(cal.count).toHaveText("0 interviews");
		await expect(page.locator("img[src='x']")).toHaveCount(0);
		await cal.search.fill("");

		// The mini calendar opens the week of a day in another week.
		const other = otherWeekDay(slot.iso);
		const asked = askedFor(page, viewRange("week", other));
		await cal.miniDay(other).click();
		await asked;
		await patient.poll(() => cal.query().date).toBe(other);
	});

	test("CAL-25: The side panel and its menu follow the user's place on the panel", async ({
		hiring,
		seed,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const future = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "Ahead" }
		);
		// HR User's profile picture is a missing file on staging, so this test does not watch requests.
		const mine = await seedInterview(
			{ hiring, seed },
			{ day: -1, hour: 9, panel: ["hr-user", "interviewer"], label: "Mine" }
		);
		const theirs = await seedInterview(
			{ hiring, seed },
			{ day: -2, hour: 9, panel: ["interviewer"], label: "Theirs" }
		);
		const menu = async (made) => {
			await cal.goto(`?view=day&date=${made.date}&event=${made.name}`);
			await expect(cal.panelHeading()).toHaveText(made.candidate);
			await cal.panel.getByRole("button", { name: "More actions" }).click();
			return cal.page.getByRole("menuitem").allInnerTexts();
		};

		// Before the interview: Remind, Email, Cancel, Open. Reschedule is a button of the panel.
		expect(await menu(future)).toEqual([
			"Remind the panel",
			expect.stringMatching(/^Email /),
			"Cancel interview",
			"Open candidate",
		]);
		await cal.page.keyboard.press("Escape");
		await expect(
			cal.panel.getByRole("button", { name: "Reschedule", exact: true })
		).toBeVisible();
		await expect(cal.panel.getByRole("link", { name: /feedback/ })).toHaveCount(0);

		// After it, on the panel with no feedback: Submit feedback opens the Evaluate modal; no Remind.
		const items = await menu(mine);
		expect(items).not.toContain("Remind the panel");
		await cal.page.keyboard.press("Escape");
		await expect(cal.panel.getByRole("link", { name: "Submit feedback" })).toHaveAttribute(
			"href",
			`/next-hire/candidates/${mine.applicant.name}?tab=evaluation&evaluate=${mine.name}`
		);
		await expect(cal.panel).toContainText("(you)");

		// After it, off the panel: View feedback opens the Evaluation tab.
		await menu(theirs);
		await cal.page.keyboard.press("Escape");
		await expect(cal.panel.getByRole("link", { name: "View feedback" })).toHaveAttribute(
			"href",
			`/next-hire/candidates/${theirs.applicant.name}?tab=evaluation`
		);
		await expect(cal.panel).toContainText(longDate(theirs.date));
	});
});
