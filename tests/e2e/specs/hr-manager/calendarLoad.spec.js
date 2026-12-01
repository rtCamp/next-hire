const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import {
	deskFeedbackDue,
	deskInterviews,
	eventRows,
	gridDiff,
	pageActions,
	pageEvents,
	sameRows,
	seedInterview,
	otherWeekInMonth,
	shiftDay,
	stepDay,
	trackEvents,
	viewRange,
	weekStart,
	workday,
} from "../../helpers/calendarData";
import { minutesToMidnight, siteDate } from "../../utils/dateUtils";
import { scaleTimeout } from "../../utils/timeouts";
import { trackRequests } from "../../utils/requests";

const isEvents = (request) => request.url().includes("calendar.get_events");
const askedFor = (page, { from, to }) =>
	page.waitForRequest(
		(request) =>
			isEvents(request) &&
			request.url().includes(`from_date=${from}`) &&
			request.url().includes(`to_date=${to}`)
	);
const longMonth = (iso) =>
	new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" });

// Desk and the page are read together on a site other people write to, so a mismatch can last a while.
const patient = expect.configure({ timeout: scaleTimeout(45000) });

test.describe("HR Manager: Calendar load, views and ranges", () => {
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

	test("CAL-01: Calendar loads without errors", { tag: "@readonly" }, async ({ page }) => {
		// Watching starts before the page opens, so its first requests are seen too.
		const watcher = trackRequests(page);
		await cal.goto();
		await expect(cal.grid).toBeVisible();
		await watcher.settled();
		expect(watcher.failures).toEqual([]);
	});

	test(
		"CAL-02, CAL-42, CAL-57: The week (title, day counts, blocks) equals Desk",
		{ tag: "@pr" },
		async ({ api, hiring, seed }) => {
			const { from } = viewRange("week", today);
			const weekdays = [0, 1, 2, 3, 4].map((step) => shiftDay(from, step));
			// An interview on the week's first weekday: a week with no blocks would match on both sides.
			const offset = Math.round((Date.parse(weekdays[0]) - Date.parse(today)) / 86400000);
			const made = await seedInterview({ hiring, seed }, { day: offset, label: "Week" });
			await cal.goto();
			const wantedTitle = (name) =>
				new Date(`${name}T12:00:00`).toLocaleDateString("en-US", {
					month: "short",
					day: "numeric",
				});
			await expect(cal.title).toHaveText(
				`${wantedTitle(weekdays[0])} – ${wantedTitle(weekdays[4])}, ${weekdays[4].slice(
					0,
					4
				)}`
			);
			// The seeded interview is in Desk for this week, so the grid has data to compare.
			expect(
				(await deskInterviews(api, from, shiftDay(from, 6))).map((row) => row.name)
			).toContain(made.name);
			// Both sides are read inside the poll, so a change made by another run settles by itself.
			await patient
				.poll(async () => {
					await cal.refresh();
					const rows = await deskInterviews(api, from, shiftDay(from, 6));
					return gridDiff(await cal.readGrid(), rows, weekdays);
				})
				.toBe("same");
		}
	);

	test(
		"CAL-03: Day, Week, Month and Agenda views each ask for their own range",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			await cal.goto();
			for (const view of ["day", "month", "agenda", "week"]) {
				const range = viewRange(view, today);
				const asked = askedFor(page, range);
				await cal.viewTab(view).click();
				await asked;
				await expect(cal.viewTab(view)).toBeChecked();
				// Week is the default, so its URL has no view.
				await patient
					.poll(() => cal.query().view)
					.toBe(view === "week" ? undefined : view);
				await patient
					.poll(async () => {
						await cal.refresh();
						const rows = await deskInterviews(api, range.from, range.to);
						// Day and Week leave out the hidden weekends.
						const shown =
							view === "week"
								? rows.filter((row) => row.date <= shiftDay(range.from, 4))
								: rows;
						return (await cal.totalCount()) === shown.length
							? "same"
							: `page ${await cal.totalCount()}, desk ${shown.length}`;
					})
					.toBe("same");
			}
		}
	);

	test(
		"CAL-04: Today, Previous, Next and Show weekends move the range and the URL",
		{ tag: "@pr" },
		async ({ page }) => {
			await cal.goto();
			await expect(cal.todayButton).toBeDisabled();

			await cal.nextButton.click();
			const second = askedFor(page, viewRange("week", shiftDay(today, 14)));
			await cal.nextButton.click();
			await second;
			await patient.poll(() => cal.query().date).toBe(shiftDay(today, 14));
			await expect(cal.todayButton).toBeEnabled();

			for (let count = 0; count < 3; count++) await cal.previousButton.click();
			await patient.poll(() => cal.query().date).toBe(shiftDay(today, -7));
			const monday = weekStart(shiftDay(today, -7));
			await expect(cal.title).toContainText(
				new Date(`${monday}T12:00:00`).toLocaleDateString("en-US", {
					month: "short",
					day: "numeric",
				})
			);

			await cal.todayButton.click();
			await expect(cal.todayButton).toBeDisabled();
			await patient.poll(() => cal.query().date).toBeUndefined();

			await expect(cal.grid.getByRole("button", { name: /^Open / })).toHaveCount(5);
			await cal.weekendsButton.click();
			await expect(cal.weekendsButton).toHaveText("Hide weekends");
			await patient.poll(() => cal.query().weekends).toBe("1");
			await expect(cal.grid.getByRole("button", { name: /^Open / })).toHaveCount(7);
			await cal.weekendsButton.click();
			await expect(cal.grid.getByRole("button", { name: /^Open / })).toHaveCount(5);
			await patient.poll(() => cal.query().weekends).toBeUndefined();

			// Month steps by a month, and Show weekends belongs to Week only.
			await cal.chooseView("month");
			await expect(cal.weekendsButton).toHaveCount(0);
			await cal.nextButton.click();
			const nextMonth = stepDay("month", today, 1);
			await patient.poll(() => cal.query().date).toBe(nextMonth);
			await expect(cal.title).toHaveText(longMonth(nextMonth));
		}
	);

	test("CAL-07: The mini calendar opens the week of a day and dots the days with interviews", async ({
		hiring,
		seed,
		api,
	}) => {
		const when = workday(tz, 3);
		const made = await seedInterview({ hiring, seed }, { day: when.offset, label: "Mini" });
		await cal.goto(`?date=${when.iso}`);
		// The dot shows in the day's name too: "November 18, 2026, 1 interview".
		await expect(cal.miniDay(when.iso)).toHaveAccessibleName(/, \d+ interviews?$/);
		const desk = await deskInterviews(api, when.iso, when.iso);
		expect(desk.map((row) => row.name)).toContain(made.name);

		// Another day opens its week.
		// A day of another week in the same month, so the page asks for new data and the mini calendar shows it.
		const other = otherWeekInMonth(when.iso);
		const asked = askedFor(cal.page, viewRange("week", other));
		await cal.miniDay(other).click();
		await asked;
		await patient.poll(() => cal.query().date).toBe(other);

		// The arrows move the month shown, not the day.
		const label = cal.monthLabel;
		await expect(label).toHaveText(/^[A-Z][a-z]{2} \d{4}\s*$/);
		const month = (await label.textContent()).trim();
		await cal.nextMonth.click();
		await expect(label).not.toContainText(month);
		await cal.previousMonth.click();
		await expect(label).toContainText(month);
		await cal.previousMonth.click();
		await expect(label).not.toContainText(month);
		expect(cal.query().date).toBe(other);
	});

	test(
		"CAL-08: Needs your action equals Desk, newest first",
		{ tag: "@readonly" },
		async ({ api }) => {
			const user = await api.getLoggedUser();
			await cal.goto();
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
		"CAL-48: Five date ranges and Needs your action equal Desk (HR Manager)",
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
							await deskInterviews(api, from, to)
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

	test("CAL-54: No red now line in a past or a future week", async ({ page }) => {
		const past = askedFor(page, viewRange("week", shiftDay(today, -14)));
		await cal.goto(`?date=${shiftDay(today, -14)}`);
		await past;
		await expect(cal.dayHeader(weekStart(shiftDay(today, -14)))).toBeVisible();
		await expect(cal.nowLine).toHaveCount(0);

		await cal.nextButton.click();
		await cal.nextButton.click();
		await cal.nextButton.click();
		await cal.nextButton.click();
		await patient.poll(() => cal.query().date).toBe(shiftDay(today, 14));
		await expect(cal.dayHeader(weekStart(shiftDay(today, 14)))).toBeVisible();
		await expect(cal.nowLine).toHaveCount(0);
	});

	test("CAL-N01: A hand-edited URL with a bad view, date or interview falls back", async ({
		page,
	}) => {
		const watcher = trackRequests(page);
		await cal.goto("?view=nope&date=2026-99-99&who=everyone&event=HR-INT-NOPE-0000");
		// A view that does not exist is Week, a date that is no day is today, and no interview opens.
		await expect(cal.viewTab("week")).toBeChecked();
		await expect(cal.dayHeader(weekStart(today))).toBeVisible();
		await expect(cal.todayButton).toBeDisabled();
		await expect(cal.panel).toHaveCount(0);
		await expect(cal.emptyTitle).toHaveCount(0);
		await watcher.settled();
		expect(watcher.failures).toEqual([]);
	});

	test("CAL-N02: A far away week and an empty Agenda say there is nothing", async ({
		page,
		api,
	}) => {
		// About ten years from the site's today: a date that is never a real interview week.
		const far = siteDate(await api.getSiteTimeZone(), 3650);
		await cal.goto(`?view=agenda&date=${far}`);
		await expect(cal.noInterviews).toBeVisible();
		await expect(cal.count).toHaveText("0 interviews");
		await cal.chooseView("week");
		await expect(cal.count).toHaveText("0 interviews");
		expect(await cal.blockTitles()).toEqual([]);
		await expect(page.getByText("Could not load the calendar")).toHaveCount(0);
	});
});
