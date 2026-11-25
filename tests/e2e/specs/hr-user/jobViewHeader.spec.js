const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { uniqueName } from "../../utils/names";
import {
	failedRequestToast,
	headerButtons,
	headerFacts,
	jobDoesNotExist,
	loadsWithoutErrors,
	tilesMatchDesk,
} from "../../helpers/jobViewDataChecks";
import {
	closedPlanAndLink,
	listFitsAt1440,
	teamNamesTellApart,
} from "../../helpers/jobViewDataPlan";
import { darkModeReadable, keyboardOrder, tilesOnEveryJob } from "../../helpers/jobViewDataMore";

test.describe("HR User: Job page header, tiles and look", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-58: Job page loads without errors (HR User)", loadsWithoutErrors);

	test("JP-59: Header facts and the four tiles match Desk (HR User)", async ({
		page,
		hiring,
		api,
	}) => {
		await headerFacts({ page, hiring, api });
		await tilesMatchDesk({ page, hiring, api });
	});

	test("JP-56: Job page tiles after the day's changes (HR User)", tilesMatchDesk);

	test("JP-60: Header buttons and the ... menu (HR User)", headerButtons);

	test("JP-67: A job that does not exist (HR User)", jobDoesNotExist);

	test("JP-68: A failed request shows an error toast (HR User)", failedRequestToast);

	test(
		"JP-66: Closed job's Hiring plan and the Staffing plan link (HR User)",
		closedPlanAndLink
	);

	test(
		"JP-70: Candidates list fits at MacBook laptop size (1440 x 900) (HR User)",
		listFitsAt1440
	);

	test("JP-71: Hiring team names can be told apart (HR User)", teamNamesTellApart);

	test("JP-72: Dark mode (HR User)", darkModeReadable);

	test("JP-69: Whole page by keyboard (HR User)", async ({ page, hiring }) => {
		await keyboardOrder({ page, hiring }, 55);
	});

	test("JP-43: Summary text with an ampersand shows as typed", async ({ page, hiring, api }) => {
		const job = await hiring.createJob({ as: "hr-user" });
		const prefix = uniqueName("summary");
		const summary = `${prefix}: Tom & Jerry "test" <b>not bold</b>`;
		// Saved through the app's own endpoint, as the job form does: it turns Frappe's &amp; back into &.
		await api.callMethod(
			"next_hire.api.jobs.update_job",
			{ name: job.name, values: { custom_nh_summary: summary } },
			{ v2: true }
		);
		const jobPage = new JobPage(page);

		await jobPage.goto(job.name, { tab: "posting" });
		await expect(page.getByRole("heading", { name: "Job description" })).toBeVisible();
		// The summary is a plain text field (`plain_text` in utils.py): "&" and quotes stay as typed,
		// and the tags are removed on save, so nothing is drawn bold.
		const expected = `${prefix}: Tom & Jerry "test" not bold`;
		await expect(jobPage.panel.getByText(expected, { exact: true })).toBeVisible();
		await expect(jobPage.panel.locator("b")).toHaveCount(0);
	});

	test(
		"JP-97: The four tiles equal Desk on all jobs (HR User)",
		{ tag: "@readonly" },
		async ({ api }) => {
			test.setTimeout(600000);
			await tilesOnEveryJob({ api });
		}
	);
});
