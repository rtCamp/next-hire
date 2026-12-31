const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import {
	filterEqualsDesk,
	firstRowsEqualDesk,
	headerEqualsDesk,
	sortsEqualDesk,
} from "../../pageObjects/candidatesListSiteChecks";
import { callCandidates } from "../../helpers/candidatesListData";

// Numbers that cover the whole site: only the read-only phase compares them with Desk.
test.describe("Interviewer: Candidates list against Desk", () => {
	/** @type {CandidatesPage} */ let list;
	let ctx;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		ctx = { list, api };
	});

	test(
		"C-141, C-167: Header counts equal Desk; email, phone and salary stay hidden on the list",
		{ tag: "@readonly" },
		async ({ api }) => {
			await headerEqualsDesk(ctx);
			await expect(
				list.table.getByRole("columnheader", { name: /Email|Phone|Salary/ })
			).toHaveCount(0);
			const { rows } = await callCandidates(api, "get_candidates", { limit: 20 });
			expect(rows.every((row) => !("email_id" in row) && !("phone_number" in row))).toBe(
				true
			);
		}
	);

	test(
		"C-139: First 50 rows, all 8 sorts in both directions and the Country Not Equals total equal Desk",
		{ tag: "@readonly" },
		async () => {
			test.setTimeout(420000);
			await firstRowsEqualDesk(ctx, 50);
			await sortsEqualDesk(ctx);
			await filterEqualsDesk(ctx, ["country", "!=", "India"]);
		}
	);
});
