const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { pipelineMatchesDesk } from "../../helpers/analyticsDataMatch";
import { scaleTimeout } from "../../utils/timeouts";
import { JobPipelinePage } from "../../pageObjects/jobPipelinePage";
import { makeDepartment, periodRange, queryFor } from "../../helpers/analyticsData";
import { allowClipboard, clipboardText, tabStops } from "../../helpers/analyticsDataChecks";
import {
	darkModeCheckSeesFaults,
	expectDarkContrast,
	openInDarkMode,
	keyboardWorks,
	pipelineExport,
} from "../../helpers/analyticsDataFlows";

test.describe("HR Manager: Job pipeline export, share, keyboard and dark mode", () => {
	/** @type {JobPipelinePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Job pipeline");
		p = new JobPipelinePage(page);
	});

	test(
		"PL-09: Export gives a CSV of the Pipeline by job table",
		{ tag: "@readonly" },
		async ({ api }) => {
			await pipelineExport(p, api, { stable: true });
		}
	);

	test("PL-10: The whole page works by keyboard, in order, with a visible focus and no sideways scroll", async () => {
		// A job row that the totals row covers is left to PL-N20.
		const stops = await keyboardWorks(p, 45, { coveredOk: true });
		// After the filters come the info tips, then the job links.
		expect(stops.slice(7).some((stop) => stop.tag === "a")).toBe(true);
		// The jobs table scrolls inside its own box, so the page does not grow sideways.
		const box = await p.table.evaluate((table) => ({
			holder: table.parentElement.getBoundingClientRect().width,
			window: window.innerWidth,
		}));
		expect(box.holder).toBeLessThanOrEqual(box.window);
	});

	test(
		"PL-29: Share keeps the 30 days filter in a new tab, which shows the same numbers",
		{ tag: "@readonly" },
		async ({ page, context, api }) => {
			const tz = await api.getSiteTimeZone();
			await p.goto();
			await p.choosePeriod("30 days");
			await allowClipboard(page);
			await p.shareButton.click();
			await expect.poll(() => clipboardText(page)).toBe(page.url());
			const link = new URL(await clipboardText(page));
			expect(link.searchParams.get("period")).toBe("30");

			const tab = await context.newPage();
			const second = new JobPipelinePage(tab);
			const answer = await second.goto(link.search);
			const range = periodRange(tz, "30");
			expect([answer.from, answer.to]).toEqual([range.from, range.to]);
			await expect(second.period("30 days")).toBeChecked();
			await expect(second.description).toContainText("last 30 days");
			// The new tab shows what Desk says for 30 days, the same as this tab (other people may change data
			// between two loads, so each tab is compared with Desk, not with the other).
			await pipelineMatchesDesk(second, api, { period: "30" });
			await pipelineMatchesDesk(p, api, { period: "30" });
		}
	);

	test("PL-34: In dark mode the text keeps its contrast and no large light block is left", async () => {
		// Measured: the Ctrl K hint 2.31 to 4.18, the subtitle 4.18, the pickers 3.39, the tile captions 3.62.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (Ctrl K hint, subtitle, pickers, tile captions) is under 4.5:1"
		);
		await openInDarkMode(p);
		await expectDarkContrast(p);
	});

	test("PL-N10: Dark mode applies, the page still fits and the contrast check sees planted faults", async () => {
		await openInDarkMode(p);
		await darkModeCheckSeesFaults(p);
	});

	test("PL-N20: A job row that takes the focus is not hidden under the totals row", async ({
		page,
		seed,
		hiring,
	}) => {
		// Measured: the totals row ("All open jobs") sticks to the bottom of the page, and the browser
		// scrolls a focused row only to the edge, so the row lies under it (nothing of the ring shows).
		test.fail(
			true,
			"B-NEW-PL1: a focused job row is covered by the sticky totals row of Pipeline by job"
		);
		const dept = await makeDepartment({ seed, hiring });
		// Five rows on a short screen: the focus goes down the rows, and the last ones lie under the totals.
		for (let job = 0; job < 5; job += 1) await hiring.createJob({ department: dept.name });
		await page.setViewportSize({ width: 1440, height: 420 });
		await p.goto(queryFor({ department: [dept.name] }));
		await expect(p.jobsCard.getByRole("link")).toHaveCount(5);

		const stops = await tabStops(page, 30);
		const rows = stops.filter((stop) => stop.tag === "a");
		expect(rows).toHaveLength(5);
		expect(rows.filter((stop) => stop.covered).map((stop) => stop.label)).toEqual([]);
	});

	test("PL-N06: Export is off while the filters leave no job", async ({ page }) => {
		await p.goto(queryFor({ department: ["E2E no such department"] }));
		await expect(p.exportButton).toBeDisabled();
		await expect(p.jobsCard.getByText("No open jobs")).toBeVisible();
		await expect(page.getByText("Could not load the data")).toHaveCount(0);
	});
});
