const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { TimeToHirePage } from "../../pageObjects/timeToHirePage";
import { makeDepartment, queryFor } from "../../helpers/analyticsData";
import {
	darkModeCheckSeesFaults,
	expectDarkContrast,
	openInDarkMode,
	keyboardWorks,
	shareCopiesTheLink,
	shareOpensTheSameView,
} from "../../helpers/analyticsDataFlows";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Time to hire keyboard, dark mode and share", () => {
	/** @type {TimeToHirePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Time to hire");
		p = new TimeToHirePage(page);
	});

	test("TTH-18: The whole page works by keyboard", async () => {
		const stops = await keyboardWorks(p);
		expect(stops.slice(7).some((stop) => stop.tag === "a")).toBe(true);
	});

	test("TTH-22: In dark mode the text keeps its contrast and no large light block is left", async () => {
		// Measured: the Ctrl K hint 2.31 to 4.18, the subtitle 4.18, the pickers 3.39, the tile captions 3.62.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (Ctrl K hint, subtitle, pickers, tile captions) is under 4.5:1"
		);
		await openInDarkMode(p);
		await expectDarkContrast(p);
	});

	test("TTH-N07: Dark mode applies, the page still fits and the contrast check sees planted faults", async () => {
		await openInDarkMode(p);
		await darkModeCheckSeesFaults(p);
	});

	test(
		"TTH-N04: Share copies the link and it opens the same view in a new tab",
		{ tag: "@readonly" },
		async ({ page }) => {
			const link = await shareCopiesTheLink(p, { period: "year" });
			const { second } = await shareOpensTheSameView(
				p,
				link,
				(tab) => new TimeToHirePage(tab)
			);
			expect(second.page.url()).toBe(page.url());
			await expect(second.description).toContainText("this year");
		}
	);

	test("TTH-N05: Export is off when a department has no hires, and the hires cards are empty", async ({
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		await p.goto(queryFor({ department: [dept.name] }));
		await expect(p.exportButton).toBeDisabled();
		await expect(p.departmentsCard.getByText("No hires")).toBeVisible();
	});
});
