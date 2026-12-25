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

// The page asks for its interviews here (the glob needs the module prefix, so a pattern matches the name).
const GET_EVENTS = /calendar\.get_events/;

// Frappe's v2 error answer, so the page shows a message of its own.
const FAILURE = JSON.stringify({
	errors: [{ type: "ValidationError", message: "E2E forced failure" }],
});

test.describe("HR Manager: Calendar errors, keyboard, layout and dark mode", () => {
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

	test("CAL-18: A failed request shows a loading state, then an error toast", async ({
		page,
	}) => {
		await cal.goto();
		let release;
		const held = new Promise((resolve) => (release = resolve));
		await page.route(GET_EVENTS, async (route) => {
			// Held until the loading state has been seen.
			await held;
			await route.fulfill({ status: 417, contentType: "application/json", body: FAILURE });
		});
		await cal.nextButton.click();
		await expect(page.getByRole("status", { name: "Loading" }).first()).toBeVisible();
		release();
		await expect(cal.shell.toasts).toContainText("E2E forced failure");
		await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
		// The page is still there: the toolbar works and the next click asks again.
		await expect(cal.nextButton).toBeEnabled();
	});

	test("CAL-N08: When the first load fails the page says so and offers Refresh", async ({
		page,
	}) => {
		await page.route(GET_EVENTS, (route) =>
			route.fulfill({ status: 417, contentType: "application/json", body: FAILURE })
		);
		await cal.goto();
		await expect(cal.emptyTitle).toBeVisible();
		await expect(page.getByText("E2E forced failure").first()).toBeVisible();
		await expect(cal.shell.toasts).toContainText("E2E forced failure");
		// Once the server answers again, Refresh brings the calendar back.
		await page.unroute(GET_EVENTS);
		await cal.refresh();
		await expect(cal.emptyTitle).toHaveCount(0);
	});

	test("CAL-19: The whole Calendar is reachable by keyboard in order, with a focus ring and no trap", async ({
		page,
		hiring,
		seed,
	}, testInfo) => {
		const slot = quietSlot(tz, testInfo.title);
		const made = await seedInterview(
			{ hiring, seed },
			{ day: slot.offset, hour: slot.hour, panel: [], label: "Keys" }
		);
		await cal.goto(`?date=${slot.iso}`);
		await expect(cal.chip(made.candidate)).toBeVisible();
		const { stops, wrapped } = await tabThrough(page);
		const labels = stops.map((stop) => stop.label);

		// Focus leaves the end of the page: nothing traps it.
		expect(wrapped).toBe(true);
		expect(stops.map((stop) => stop.order)).toEqual(
			[...stops.map((stop) => stop.order)].sort((a, b) => a - b)
		);
		// The order follows the page: sidebar, header, toolbar left to right, mini calendar, grid.
		const at = (text) => labels.findIndex((label) => label === text);
		const chip = labels.findIndex((label) => label.startsWith(made.candidate));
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
				chip,
			])
		).toBe(true);
		expect(labels.some((label) => label.startsWith("Open "))).toBe(true);
		// Every stop shows a ring.
		expect(stops.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);
	});

	test("CAL-20: At 1440 x 900 nothing is cut off and the page does not scroll sideways", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await cal.goto();
		const report = await overflowReport(page);
		expect(report).toEqual({ sideways: false, bodySideways: false, out: [] });
		// The toolbar controls are all inside the window.
		for (const control of [
			cal.scheduleButton,
			cal.nextButton,
			cal.search,
			cal.weekendsButton,
			cal.viewTab("agenda"),
		]) {
			const box = await control.boundingBox();
			expect(box.x + box.width).toBeLessThanOrEqual(1440);
			expect(box.x).toBeGreaterThanOrEqual(0);
		}
		await expect(cal.sidebar).toBeVisible();
	});

	test("CAL-59: Dark mode keeps contrast and leaves no large white block", async ({ page }) => {
		test.fail(
			true,
			"B-NEW-CAL1: Dark mode: the Day, Month and Agenda tabs (3.4:1), the mini calendar weekday letters and out-of-month days (4.2:1) and the Ctrl K hint (2.3 to 4.2:1) are under 4.5:1"
		);
		await cal.goto();
		await cal.shell.userMenu(credentialsFor("hr-manager").name).click();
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
