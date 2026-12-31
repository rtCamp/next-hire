const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { applicantsOf, seedRichJob, siteSettings } from "../../helpers/jobViewData";
import {
	boardMatchesDesk,
	boardPaging,
	listSearchSort,
	moveCandidate,
	tilesFollowMove,
} from "../../helpers/jobViewDataBoard";
import { cardOpensCandidate } from "../../helpers/jobViewDataMore";
import {
	rejectAsksForReason,
	rejectDialogRules,
	rejectFailsCleanly,
	tilesAfterReject,
} from "../../helpers/jobViewDataReject";

test.describe("HR User: Job page board and list", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-106: Job page board has one column per status (HR User)", boardMatchesDesk);

	test(
		"JP-62: Board, list, status menu, search, sort and the view switch (HR User)",
		listSearchSort
	);

	test("JP-74: Move a candidate with the Move menu and by dragging (HR User)", moveCandidate);

	test("JP-75: Summary tiles and the tab count follow a move (HR User)", async ({
		page,
		hiring,
		api,
	}) => {
		await tilesFollowMove({ page, hiring, api }, 2);
	});

	test("JP-78: Board paging with many candidates (HR User)", boardPaging);

	test("JP-79: A card opens the candidate with its list (HR User)", cardOpensCandidate);

	test("JP-52: Reject: reason is required, Reject only works", rejectDialogRules);

	test("JP-139: Job page board: Move > Rejected opens the Reject dialog", rejectAsksForReason);

	test("JP-53: Tiles and Candidates tab count after a Reject", tilesAfterReject);

	test("JP-N01: A failed Reject changes nothing and shows an error toast", rejectFailsCleanly);

	test("JP-44: View in Candidates and the Candidates page match the job", async ({
		page,
		hiring,
		api,
	}) => {
		const { job, people } = await seedRichJob(hiring);
		await hiring.setApplicantStatus({ applicant: people.open, status: "Accepted" });
		const jobPage = new JobPage(page);
		const settings = await siteSettings(api);
		const rows = await applicantsOf(api, job.name);
		const active = rows
			.filter((row) => !settings.closed.includes(row.status))
			.map((row) => row.applicant_name);

		await jobPage.goto(job.name);
		await jobPage.candidatesReady();
		await jobPage.viewInCandidates.click();

		await expect(page).toHaveURL(new RegExp(`/next-hire/candidates\\?job=${job.name}$`));
		await expect(page.getByRole("heading", { level: 1, name: job.job_title })).toBeVisible();
		// The header counts the active people: Accepted and Rejected are left out.
		await expect(page.getByText(`One job · ${active.length} active`)).toBeVisible();
		// One name per row: a newer app puts more links in a row (the name again, the job), the first one names it.
		const rowsOfList = page
			.getByRole("table")
			.getByRole("row")
			.filter({ has: page.getByRole("link") });
		await expect(rowsOfList).toHaveCount(rows.length);
		const shown = await rowsOfList.evaluateAll((rows) =>
			rows.map((row) => {
				const a = row.querySelector("a");
				return a.getAttribute("aria-label") || a.textContent.trim();
			})
		);
		expect([...shown].sort()).toEqual(rows.map((row) => row.applicant_name).sort());
	});
});
