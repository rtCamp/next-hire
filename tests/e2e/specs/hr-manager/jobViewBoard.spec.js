const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { seedJobWith } from "../../helpers/jobViewData";
import {
	boardMatchesDesk,
	boardPaging,
	listSearchSort,
	moveCandidateOnScreen,
	tilesFollowMove,
} from "../../helpers/jobViewDataBoard";

test.describe("HR Manager: Job page board and list", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test(
		"JP-06, JP-105, JP-136: Board columns and counts match Desk",
		{ tag: "@pr" },
		boardMatchesDesk
	);

	test("JP-07: List view, status menu, search and sort", listSearchSort);

	test(
		"JP-24, JP-117: Move a candidate with the Move menu and by dragging, shown on the board",
		{ tag: "@pr" },
		moveCandidateOnScreen
	);

	test("JP-26: Summary tiles and tab count follow a move", async ({ page, hiring, api }) => {
		await tilesFollowMove({ page, hiring, api }, 1);
	});

	test("JP-30: Board paging and a job with many candidates", boardPaging);

	test("JP-31: Board with a status, a search and the view switch", async ({ page, hiring }) => {
		const { job, people } = await seedJobWith(hiring, 3);
		const jobPage = new JobPage(page);
		const target = people[1].applicant_name;

		// A status and a search show only that column and the cards that match.
		await jobPage.goto(job.name, { status: "Open", q: target });
		await jobPage.candidatesReady();
		await expect(jobPage.card_("Open", target)).toBeVisible();
		await expect(jobPage.cards("Open")).toHaveCount(1);
		expect(await jobPage.columnNames()).toEqual(["Open"]);

		// The view is in the URL for the list only: the board is the default.
		await jobPage.viewList.click();
		await expect(page).toHaveURL(/view=list/);
		await expect(page).toHaveURL(/status=Open/);
		await jobPage.viewBoard.click();
		await expect(page).not.toHaveURL(/view=/);
		await expect(page).toHaveURL(/q=/);

		// Arrow keys move between the tabs.
		await jobPage.tabs.candidates.focus();
		await page.keyboard.press("ArrowRight");
		await expect(jobPage.tabs.plan).toBeFocused();
		await expect(jobPage.tabs.plan).toHaveAttribute("aria-selected", "true");
		await page.keyboard.press("ArrowRight");
		await expect(jobPage.tabs.posting).toBeFocused();
		await page.keyboard.press("ArrowLeft");
		await expect(jobPage.tabs.plan).toBeFocused();
	});
});
