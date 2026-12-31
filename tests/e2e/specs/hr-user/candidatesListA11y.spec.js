const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { listDarkMode, listKeyboard } from "../../pageObjects/candidatesListCandidateFlows";

test.describe("HR User: Candidates list by keyboard and in dark mode", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	let ctx;

	test.beforeEach(async ({ page, api, hiring, seed }) => {
		await allure.story("Candidates list");
		const list = new CandidatesPage(page);
		ctx = { page, list, api, hiring, seed, shell: list.shell };
	});

	test("C-78: The list by keyboard: Tab reaches every control in order with a focus ring, and dark mode stays readable", async () => {
		test.slow();
		await listKeyboard(ctx);
		const issues = await listDarkMode(ctx, "hr-user");
		expect(issues.light, "large blocks that stay white").toEqual([]);
	});
});
