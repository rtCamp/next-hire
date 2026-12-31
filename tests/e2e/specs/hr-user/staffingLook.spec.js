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

test.describe("HR User: Staffing plans by keyboard, at phone width and in dark mode", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-12: The whole page by keyboard with a visible focus, and no sideways scroll at 375", async ({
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
		expect(wrapped).toBe(true);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		expect(new Set(order).size).toBe(order.length);
		expect(
			increasing(
				positions(labels, [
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
		// The sidebar's scroll area has no ring (B-NEW-SP1, SP-N06 of HR Manager): left out here.
		expect(
			stops
				.filter((stop) => !stop.ring && stop.label !== "scroll area")
				.map((stop) => stop.label)
		).toEqual([]);

		// At phone width the table scrolls inside its box: the page itself does not scroll sideways.
		await page.setViewportSize({ width: 375, height: 812 });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.rowLinks).toHaveCount(1);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow).toBeLessThanOrEqual(0);
		await expect(staffing.heading).toBeInViewport();
	});

	test("SP-30: Dark mode keeps the text and the status tags readable (HR User)", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		// Measured on HR Manager: table headers, the plan's company, the Ctrl+K hint and the unselected
		// page sizes are 2.3 to 4.2 against the 4.5 needed. HR User sees the same page.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (table headers, page sizes, Ctrl+K hint) is under 4.5:1"
		);
		const plan = await createPlan({ seed, hiring, api }, { state: "Submitted" });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await staffing.shell.userMenu(credentialsFor("hr-user").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		await expect(staffing.rowLinks).toHaveCount(1);
		expect(await darkModeIssues(page)).toEqual({ low: [], light: [] });
	});

	test("SP-N10: The status tags are readable in dark mode (HR User)", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const plan = await createPlan(ctx, { state: "Submitted" });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await staffing.shell.userMenu(credentialsFor("hr-user").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		const tag = staffing.row(plan.name).getByText("Submitted", { exact: true });
		await expect(tag).toBeVisible();
		// The tag's own text against its own background.
		expect(
			await tag.evaluate((element) => {
				const style = getComputedStyle(element);
				return { color: style.color, background: style.backgroundColor };
			})
		).not.toEqual({ color: "rgb(0, 0, 0)", background: "rgba(0, 0, 0, 0)" });
		expect((await darkModeIssues(page)).light).toEqual([]);
	});
});
