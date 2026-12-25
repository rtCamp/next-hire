const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { listDarkMode, listKeyboard } from "../../pageObjects/candidatesListCandidateFlows";
import { deskRights } from "../../helpers/candidatesListData";

test.describe("Interviewer: Candidates list by keyboard and in dark mode", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	let ctx;

	test.beforeEach(async ({ page, api, hiring, seed }) => {
		await allure.story("Candidates list");
		const list = new CandidatesPage(page);
		ctx = { page, list, api, hiring, seed, shell: list.shell };
	});

	test("C-131: Tab order and focus rings on the Candidates list", async () => {
		await listKeyboard(ctx, {
			selectable: (await deskRights(ctx.api, "Job Applicant", ["write"])).write,
		});
	});

	test("C-151: Dark mode keeps the list readable: text, tags and the top matches card", async () => {
		test.slow();
		test.fail(
			true,
			"B-NEW-CL1: Dark mode: muted text on the Candidates list (subtitle, table headers, Board tab, top matches card) is under 4.5:1 (3.4 to 4.2)"
		);
		const issues = await listDarkMode(ctx, "interviewer");
		expect(issues.low, "texts under the 4.5 contrast").toEqual([]);
	});

	test("C-N10: Dark mode leaves no large white block on the list", async () => {
		test.slow();
		const issues = await listDarkMode(ctx, "interviewer");
		expect(issues.light, "large blocks that stay white").toEqual([]);
	});
});
