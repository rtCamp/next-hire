const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { darkModeIssues, tabThrough } from "../../pageObjects/staffingChecks";
import { createPlan } from "../../helpers/staffingData";
import { credentialsFor } from "../../utils/roles";

/** The index of the first label that starts with each text, in the order given. */
const positions = (labels, texts) =>
	texts.map((text) => labels.findIndex((label) => label.startsWith(text)));
const increasing = (numbers) => numbers.every((n, i) => n >= 0 && (i === 0 || n > numbers[i - 1]));

test.describe("HR Manager: Staffing plans by keyboard and in dark mode", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-08: The whole page by keyboard: every control in order, with a visible focus", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.rowLinks).toHaveCount(1);

		const { stops, wrapped } = await tabThrough(page, { limit: 60 });
		const labels = stops.map((stop) => stop.label);
		const order = stops.map((stop) => stop.order);

		// Focus reaches the end of the page and leaves it: nothing traps the keyboard.
		expect(wrapped).toBe(true);
		// The order follows the page: the Skip link, the account menu, the sidebar, New, the toolbar left to right, then the table and the footer.
		expect(order).toEqual([...order].sort((a, b) => a - b));
		expect(new Set(order).size).toBe(order.length);
		expect(
			increasing(
				positions(labels, [
					"Skip to content",
					"NextHire",
					"Search",
					"Home",
					"New Staffing Plan",
					"Refresh",
					"Search Staffing Plan",
					"All plans",
					"Filter",
					plan.name,
					`Select ${plan.name}`,
				])
			),
			labels.join(" | ")
		).toBe(true);
		// Every stop shows a focus ring. The sidebar's scroll area is left out here: SP-N06 holds it.
		expect(
			stops
				.filter((stop) => !stop.ring && stop.label !== "scroll area")
				.map((stop) => stop.label)
		).toEqual([]);
	});

	test("SP-N06: The sidebar's scroll area, a keyboard stop, shows a focus ring", async ({
		page,
	}) => {
		// The sidebar list of an HR role is longer than its box, so Chrome makes the box a keyboard stop.
		// Measured: its focus shows no ring and no outline (the pixels do not change).
		test.fail(
			true,
			"B-NEW-SP1: The sidebar's scroll area takes keyboard focus with no visible focus ring"
		);
		await staffing.goto();
		const { stops } = await tabThrough(page, { limit: 12 });
		const scroller = stops.filter((stop) => stop.label === "scroll area");
		expect(scroller.length).toBeGreaterThan(0);
		expect(scroller.filter((stop) => !stop.ring)).toEqual([]);
	});

	test("SP-35: Dark mode keeps the text readable and leaves no large white block", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		// Measured: table headers, the plan's company, the Ctrl+K hint and the unselected page sizes are
		// 2.3 to 4.2 against the 4.5 needed. The Setup lists have the same shared cause.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (table headers, page sizes, Ctrl+K hint) is under 4.5:1"
		);
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await staffing.shell.userMenu(credentialsFor("hr-manager").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(staffing.rowLinks).toHaveCount(1);

		// Text under 4.5:1 (3:1 for large text), and blocks of near white, in the whole page.
		expect(await darkModeIssues(page)).toEqual({ low: [], light: [] });
	});

	test("SP-N07: Dark mode is applied and leaves no large white block on the list or the dialog", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await staffing.shell.userMenu(credentialsFor("hr-manager").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(staffing.rowLinks).toHaveCount(1);
		expect((await darkModeIssues(page)).light).toEqual([]);
		// The dialog and its table are dark too.
		await staffing.openRow(plan.name);
		expect((await darkModeIssues(page)).light).toEqual([]);
	});
});
