const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { seedJobWith, pageSummary, deskTiles, siteSettings } from "../../helpers/jobViewData";
import {
	emptyJob,
	failedRequestToast,
	headerButtons,
	headerFacts,
	jobDoesNotExist,
	loadsWithoutErrors,
	tilesMatchDesk,
	canWriteJob,
} from "../../helpers/jobViewDataChecks";
import { deskRights } from "../../helpers/setupData";

test.describe("HR Manager: Job page header and tiles", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-01: Job page loads without errors", loadsWithoutErrors);

	test("JP-02: Header shows the job facts", headerFacts);

	test("JP-03: The four summary tiles match Desk", tilesMatchDesk);

	test("JP-04: Header buttons and the ... menu", headerButtons);

	test("JP-112: Careers page button opens the careers site in a new tab", async ({
		page,
		hiring,
		api,
	}) => {
		const { job } = await seedJobWith(hiring, 1);
		const { careers } = await pageSummary(api, job.name);
		test.skip(!careers, "Next Hire Settings has no careers site");
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		// The careers host is replaced by a stub: this test checks the button, not the site.
		await page.context().route(`${new URL(careers.url).origin}/**`, (route) =>
			route.fulfill({
				status: 200,
				contentType: "text/html",
				body: "<title>stub</title>",
			})
		);

		await expect(jobPage.careersButton).toHaveAttribute("href", careers.url);
		await expect(jobPage.careersButton).toHaveAttribute("target", "_blank");
		await expect(jobPage.careersButton).toHaveAttribute("rel", /noopener/);
		const popup = page.waitForEvent("popup");
		await jobPage.careersButton.click();
		expect((await popup).url()).toBe(careers.url);
		await expect(page).toHaveURL(new RegExp(`/jobs/${job.name}$`));
	});

	test("JP-13: Closed job", async ({ page, hiring, api }) => {
		const job = await hiring.createJob({ vacancies: 2 });
		await hiring.createApplicant({ job });
		await hiring.createApplicant({ job });
		await hiring.setJobStatus({ job, status: "Closed" });
		const jobPage = new JobPage(page);
		const settings = await siteSettings(api);
		const desk = await deskTiles(api, job.name, { settings });

		await jobPage.goto(job.name);
		await jobPage.candidatesReady();

		await expect(jobPage.stateBadge).toHaveText("Closed");
		await expect(jobPage.careersButton).toHaveCount(0);
		await expect(jobPage.addCandidateButton).toBeDisabled();
		const shown = await jobPage.tileNumbers();
		expect(shown.active).toBe(desk.active);
		expect(shown.daysOpen).toBe(desk.daysOpen);
		await jobPage.moreButton.click();
		// Reopen job follows write on the job, Delete job follows the delete right (both as Desk says).
		const write = await canWriteJob(api, job.name);
		const { delete: canDelete } = await deskRights(api, "Job Opening", ["delete"]);
		await expect(page.getByRole("menuitem")).toHaveText([
			...(write ? ["Reopen job"] : []),
			"View in Candidates",
			"Open in Desk",
			...(canDelete ? ["Delete job"] : []),
		]);
	});

	test("JP-14: Job with no candidates", emptyJob);

	test("JP-16: A job that does not exist", jobDoesNotExist);

	test("JP-17: A failed request shows an error toast", failedRequestToast);
});
