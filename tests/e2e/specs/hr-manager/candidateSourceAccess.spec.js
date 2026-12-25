const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateSourcePage } from "../../pageObjects/candidateSourcePage";
import {
	darkModeCheckSeesFaults,
	expectDarkContrast,
	openInDarkMode,
	failedRequestShowsError,
	keyboardWorks,
	shareCopiesTheLink,
	shareOpensTheSameView,
	sourcesExport,
} from "../../helpers/analyticsDataFlows";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Candidate source tips, share, export, keyboard and dark mode", () => {
	/** @type {CandidateSourcePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Candidate source");
		p = new CandidateSourcePage(page);
	});

	test(
		"SRC-06: Every tip explains its number and a failed request shows an error",
		{ tag: "@readonly" },
		async ({ page }) => {
			await p.goto();
			const tips = await p.tipTexts(page.locator("body"));
			const expected = [
				/an employee record links to them/,
				/largest share of its applicants into hires/,
				/resumes match the job/,
				/fewest days from applying to joining/,
				/campaign \(UTM\) source/,
				/Each column counts the applicants of the period/,
				/Moved past the job's first stage/,
				/at least one interview that was not cancelled/,
				/Got a submitted job offer/,
				/Hires as a share of the source's applicants/,
				/Days from applying to joining/,
			];
			expect(tips).toHaveLength(expected.length);
			expected.forEach((pattern, index) =>
				expect(tips[index], `tip ${index + 1}`).toMatch(pattern)
			);

			await failedRequestShowsError(p);
		}
	);

	test("SRC-07, SRC-24: The whole page works by keyboard", async () => {
		const stops = await keyboardWorks(p, 40);
		// The weekly chart is on the path: its arrow keys read each week.
		expect(stops.some((stop) => stop.label.startsWith("Applicants per week by source"))).toBe(
			true
		);
	});

	test(
		"SRC-14: A tooltip explains Avg. match when its ? is hovered or focused",
		{ tag: "@readonly" },
		async ({ page }) => {
			await p.goto();
			const text =
				"How well resumes match the job, averaged over the applicants that have a match score.";
			const tip = p.tipIn(p.tile("Avg. match"), text);
			await tip.hover();
			await expect(page.getByRole("tooltip").first()).toContainText(text);
			await page.mouse.move(0, 0);
			await expect(page.getByRole("tooltip")).toHaveCount(0);
			await tip.focus();
			await expect(page.getByRole("tooltip").first()).toContainText(text);
		}
	);

	test(
		"SRC-23: Share copies a link that opens the same view",
		{ tag: "@readonly" },
		async ({ page }) => {
			const link = await shareCopiesTheLink(p, { period: "30" });
			const { second, answer } = await shareOpensTheSameView(
				p,
				link,
				(tab) => new CandidateSourcePage(tab)
			);
			expect(answer.status).toBe(200);
			await expect(second.description).toContainText("last 30 days");
			expect(second.page.url()).toBe(page.url());
		}
	);

	test("SRC-29: In dark mode the text keeps its contrast and no large light block is left", async () => {
		// Measured: the Ctrl K hint 2.31 to 4.18, the subtitle 4.18, the pickers 3.39, the tile captions 3.62.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (Ctrl K hint, subtitle, pickers, tile captions) is under 4.5:1"
		);
		await openInDarkMode(p);
		await expectDarkContrast(p);
	});

	test("SRC-N03: Dark mode applies, the page still fits and the contrast check sees planted faults", async () => {
		await openInDarkMode(p);
		await darkModeCheckSeesFaults(p);
	});

	test(
		"SRC-32: Export (CSV) equals the Source quality table and the Desk total",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { ui, rows } = await sourcesExport(p, api, { stable: true });
			expect(rows.length).toBeGreaterThan(0);
			// Applied in the file adds up to the applicants Desk has.
			expect(rows.reduce((sum, row) => sum + Number(row[1]), 0)).toBe(ui.totals.applied);
		}
	);
});
