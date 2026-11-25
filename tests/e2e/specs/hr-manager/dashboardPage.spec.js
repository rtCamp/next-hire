const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CARD_REQUESTS, DashboardPage } from "../../pageObjects/dashboardPage";
import { RANGES } from "../../pageObjects/dashboardFormat";
import {
	expectInfoTexts,
	expectLaptopLayout,
	expectPipelineFits,
	expectTabOrder,
} from "../../pageObjects/dashboardChecks";
import { rangeFor } from "../../helpers/dashboardData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { scaleTimeout } from "../../utils/timeouts";
import { trackRequests } from "../../utils/requests";

// How the page loads, how its controls and tooltips behave, and how it is laid out (HR Manager).

test.describe("HR Manager: Dashboard page", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		// The shared site can be slow, and a card waits for its own request.
		test.setTimeout(scaleTimeout(160000));
		dash = new DashboardPage(page);
	});

	test("D-01: Dashboard loads without errors", async ({ page }) => {
		// Watching starts before the page opens, so its first requests are seen too.
		const watcher = trackRequests(page);

		await dash.open();
		await watcher.settled();

		expect(watcher.failures).toEqual([]);
		// One request for each card, and the tiles and the header line share get_summary.
		expect(dash.requestCounts()).toEqual(
			Object.fromEntries(CARD_REQUESTS.map((name) => [name, 1]))
		);
	});

	test("D-05: Date range menu and URL", { tag: "@pr" }, async ({ page, api }) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		await dash.open();

		await dash.rangeButton.click();
		await expect(page.getByRole("menuitem")).toHaveText(RANGES.map((range) => range.label));
		await page.keyboard.press("Escape");

		// The range lives in the URL, the captions follow it, and the requests use its dates.
		for (const range of [RANGES[2], RANGES[1], RANGES[0]]) {
			await dash.chooseRange(range.label);
			await expect(dash.rangeButton).toHaveText(range.label);
			await expect(dash.subtitle).toContainText(`· ${range.span} ·`);
			await dash.settle();
			expect(await dash.captions()).toEqual([range.caption]);
			await expect(dash.card("Total applications")).toContainText(range.caption);
			expect(dash.lastRange()).toEqual(rangeFor(Number(range.value), tz));
		}
		// The default range is not written to the URL.
		await expect(page).not.toHaveURL(/range=/);
		await dash.chooseRange(RANGES[1].label);
		await expect(page).toHaveURL(/range=90/);
	});

	test("D-20: Whole Dashboard by keyboard", async () => {
		await dash.open();
		await expectTabOrder(dash);
	});

	test("D-21: Info icons explain the cards", async () => {
		await dash.open();
		await expectInfoTexts(dash);
	});

	test("D-22: Layout at MacBook laptop size (1440 x 900)", async () => {
		await expectLaptopLayout(dash);
	});

	test("D-52, D-18: Job Pipeline fits, Hired is last and every column can be reached by keyboard", async () => {
		await expectPipelineFits(dash);
	});

	test("D-66: Dark mode keeps the text readable and leaves no large light block", async ({
		page,
	}) => {
		test.fail(true, "B-NEW-2: dark mode text of the cards has a contrast of 3.6, under 4.5");
		await page.context().addInitScript(() => window.localStorage.setItem("theme", "dark"));
		await dash.open();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		const { low, blocks } = await dash.darkAudit();

		// Text keeps a contrast of 4.5 (3 for large text) and no large white block is left.
		expect(low).toEqual([]);
		expect(blocks).toEqual([]);
	});
});
