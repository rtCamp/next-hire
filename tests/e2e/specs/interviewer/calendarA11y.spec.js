const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CalendarPage } from "../../pageObjects/calendarPage";
import { darkModeIssues, increasing, tabThrough } from "../../pageObjects/calendarChecks";
import { quietSlot, seedInterview, trackEvents } from "../../helpers/calendarData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

test.describe("Interviewer: Calendar keyboard and dark mode", () => {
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

	test("CAL-44, CAL-52: Tab order and focus rings on the whole Calendar, every control reachable, no trap", async ({
		page,
		hiring,
		seed,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: ["interviewer"], label: "InterKeys" }
		);
		await cal.goto(`?date=${slot.iso}`);
		await expect(cal.chip(made.candidate)).toBeVisible();
		const { stops, wrapped } = await tabThrough(page);
		const labels = stops.map((stop) => stop.label);
		expect(wrapped).toBe(true);
		const at = (text) => labels.findIndex((label) => label === text);
		// The Interviewer has the same toolbar as HR, so the order is the same.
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
		expect(stops.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);
	});

	test("CAL-53: Dark mode keeps the week grid and its text readable", async ({ page }) => {
		test.fail(
			true,
			"B-NEW-CAL1: Dark mode: the Day, Month and Agenda tabs (3.4:1), the mini calendar weekday letters and out-of-month days (4.2:1) and the Ctrl K hint (2.3 to 4.2:1) are under 4.5:1"
		);
		await cal.goto();
		await cal.shell.userMenu(credentialsFor("interviewer").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(cal.grid).toBeVisible();
		const issues = await darkModeIssues(page);
		expect(issues, "unreadable text or white blocks in dark mode").toEqual({
			low: [],
			light: [],
		});
	});
});
