const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import {
	darkModeIssues,
	increasing,
	overflowReport,
	tabThrough,
} from "../../pageObjects/calendarChecks";
import { quietSlot, seedInterview, trackEvents } from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

const GET_EVENTS = /calendar\.get_events/;
const FAILURE = JSON.stringify({
	errors: [{ type: "ValidationError", message: "E2E forced failure" }],
});

test.describe("HR User: Calendar errors, keyboard, layout and dark mode", () => {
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

	test("CAL-29: A failed request shows an error toast, Month works by keyboard, 375 px does not scroll sideways", async ({
		page,
	}) => {
		// Two page loads and a walk through every stop of Month.
		test.slow();
		await cal.goto();
		await page.route(GET_EVENTS, (route) =>
			route.fulfill({ status: 417, contentType: "application/json", body: FAILURE })
		);
		await cal.nextButton.click();
		await expect(cal.shell.toasts).toContainText("E2E forced failure");
		await page.unroute(GET_EVENTS);

		await cal.goto("?view=month");
		const { stops, wrapped } = await tabThrough(page);
		expect(wrapped).toBe(true);
		expect(stops.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);

		await page.setViewportSize({ width: 375, height: 812 });
		await cal.goto();
		expect(await overflowReport(page)).toEqual({
			sideways: false,
			bodySideways: false,
			out: [],
		});
	});

	test("CAL-30: Dark mode keeps the Calendar readable", async ({ page }) => {
		test.fail(
			true,
			"B-NEW-CAL1: Dark mode: the Day, Month and Agenda tabs (3.4:1), the mini calendar weekday letters and out-of-month days (4.2:1) and the Ctrl K hint (2.3 to 4.2:1) are under 4.5:1"
		);
		await cal.goto();
		await cal.shell.userMenu(credentialsFor("hr-user").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(cal.grid).toBeVisible();
		const issues = await darkModeIssues(page);
		expect(issues, "unreadable text or white blocks in dark mode").toEqual({
			low: [],
			light: [],
		});
	});

	test("CAL-36: Tab order and focus rings on the Calendar, every control and event reachable, no trap", async ({
		page,
		hiring,
		seed,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: [], label: "UserKeys" }
		);
		await cal.goto(`?date=${slot.iso}`);
		await expect(cal.chip(made.candidate)).toBeVisible();
		const { stops, wrapped } = await tabThrough(page);
		const labels = stops.map((stop) => stop.label);
		expect(wrapped).toBe(true);
		const at = (text) => labels.findIndex((label) => label === text);
		expect(
			increasing([
				at("Search"),
				at("Schedule interview"),
				at("Previous"),
				at("Next"),
				at("Refresh"),
				at("Search interviews"),
				at("Show weekends"),
				at("All interviews"),
				at("Previous month"),
				at("Next month"),
				labels.findIndex((label) => label.startsWith(made.candidate)),
			])
		).toBe(true);
		// Every day of the mini calendar is a stop, so is every day heading.
		expect(
			labels.filter((label) => /^\w+ \d+, \d{4}/.test(label)).length
		).toBeGreaterThanOrEqual(28);
		expect(stops.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);
	});
});
