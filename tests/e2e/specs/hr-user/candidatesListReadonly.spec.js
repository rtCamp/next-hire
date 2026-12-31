const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import {
	boardEqualsDesk,
	filterEqualsDesk,
	firstRowsEqualDesk,
	headerEqualsDesk,
	poll,
	sortsEqualDesk,
} from "../../pageObjects/candidatesListSiteChecks";
import {
	deskColumns,
	deskCount,
	deskRows,
	listScope,
	stable,
} from "../../helpers/candidatesListData";

// Numbers that cover the whole site: only the read-only phase compares them with Desk.
test.describe("HR User: Candidates list against Desk", () => {
	/** @type {CandidatesPage} */ let list;
	let ctx;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		ctx = { list, api };
	});

	test(
		"C-38, C-172: Header counts and the first 20 rows equal Desk",
		{ tag: "@readonly" },
		async () => {
			await headerEqualsDesk(ctx);
			await firstRowsEqualDesk(ctx, 20);
		}
	);

	test("C-49: All 8 sort keys in both directions equal Desk", { tag: "@readonly" }, async () => {
		test.setTimeout(300000);
		await sortsEqualDesk(ctx);
	});

	test(
		"C-51: Load More, page size 100 and the exact count equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			const total = await deskCount(api, "Job Applicant", (await listScope(api)).filters);
			test.skip(
				total <= 1000,
				"needs more than 1000 active candidates to show 1000+ and the exact count"
			);
			let names = [];
			await poll(() =>
				stable(
					async () =>
						(
							await deskRows(api, {
								filters: (await listScope(api)).filters,
								limit: 40,
							})
						).map((row) => row.name),
					async () => {
						await list.goto();
						await list.loadMore.click();
						await expect.poll(() => list.shownCount()).toBeGreaterThan(20);
						names = (await list.readRows(40)).map((row) => row.name);
						return names;
					}
				)
			).toBe("equal");
			// Names can repeat (two people, one name): the id in the link tells the rows apart.
			const ids = (await list.rowIds()).slice(0, 40);
			expect(new Set(ids).size, "no row is listed twice").toBe(40);

			await list.pageSizes.getByRole("radio", { name: "100", exact: true }).click();
			await list.loadMore.click();
			await expect.poll(() => list.shownCount()).toBeGreaterThan(100);
			// The count stops at 1000: a click gives the exact number, which is Desk's.
			await list.exactCount.click();
			await poll(() =>
				stable(
					async () =>
						String(
							await deskCount(api, "Job Applicant", (await listScope(api)).filters)
						),
					() => list.footerTotal()
				)
			).toBe("equal");
		}
	);

	test(
		"C-55: Board of all open jobs: column counts equal Desk and Show more loads more cards without repeats",
		{ tag: "@readonly" },
		async ({ api }) => {
			const open = (await deskColumns(api)).find((column) => column.status === "Open").count;
			test.skip(open <= 10, "needs more than 10 candidates in the Open column to show more");
			await boardEqualsDesk(ctx);
			const before = await list
				.cards("Open")
				.evaluateAll((cards) => cards.map((card) => card.getAttribute("aria-label")));
			await list.page
				.locator('section[aria-label="Open"]')
				.getByRole("button", { name: /^Show \d+ more$/ })
				.click();
			await expect.poll(() => list.cards("Open").count()).toBeGreaterThan(before.length);
			const after = await list
				.cards("Open")
				.evaluateAll((cards) => cards.map((card) => card.getAttribute("aria-label")));
			expect(after.slice(0, before.length)).toEqual(before);
			// Names can repeat (two people, one name): the id in the link tells the cards apart.
			const ids = await list.cardIds("Open");
			expect(new Set(ids).size, "no card is listed twice").toBe(ids.length);
		}
	);

	test(
		"C-81: Country Equals gives the count Desk has for the same scope",
		{ tag: "@readonly" },
		async () => {
			await filterEqualsDesk(ctx, ["country", "=", "India"]);
		}
	);

	test(
		"C-82, C-138: Country Not Equals total follows the filter, and the first 50 rows equal Desk (BC-06)",
		{ tag: "@readonly" },
		async () => {
			test.setTimeout(300000);
			await filterEqualsDesk(ctx, ["country", "!=", "India"]);
			await firstRowsEqualDesk(ctx, 50);
			await headerEqualsDesk(ctx);
		}
	);
});
