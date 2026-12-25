const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import { deskPipeline, pipelineView } from "../../helpers/dashboardDataCards";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueName } from "../../utils/names";

// The Job Pipeline columns, with a job these tests make themselves (found by its unique title).

const query = (params) =>
	`?${Object.entries(params)
		.map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
		.join("&")}`;

test.describe("HR User: Job Pipeline", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		// The site is shared and a job with candidates takes a while to make.
		test.setTimeout(scaleTimeout(150000));
		dash = new DashboardPage(page);
	});

	test("D-35: Job pipeline Columns picker adds a stage column with the right counts", async ({
		hiring,
		api,
		page,
	}) => {
		const { stages } = await hiring.masters();
		const job = await hiring.createJob({ title: uniqueName("Columns") });
		await hiring.createApplicant({ job, stage: stages.interview });
		await hiring.createApplicant({ job, stage: stages.interview });
		await hiring.createApplicant({ job, stage: stages.applied });
		await dash.open(query({ pipeline_q: job.job_title }));

		// Clear the columns, search the stage in the menu and tick it.
		await dash.pipeline.columnsButton.click();
		await page.getByRole("button", { name: "Clear All" }).click();
		await page.getByRole("combobox", { name: "Search stages" }).fill(stages.interview);
		await dash.pipeline.option(stages.interview).click();
		await page.keyboard.press("Escape");

		// The stage is a column, its count is the two candidates in it, and the choice is in the URL.
		await expect
			.poll(() => dash.queryParam("pipeline_stages"))
			.toBe(JSON.stringify([stages.interview]));
		const { columns, rows } = await dash.pipeline.read();
		expect(columns).toEqual([stages.interview]);
		expect(rows[0].stages[stages.interview]).toBe("2");
		expect(rows).toEqual(
			pipelineView(await deskPipeline(api, { search: job.job_title }), columns)
		);
	});

	test("D-N05: Clearing every stage column keeps them cleared after a reload", async ({
		page,
	}) => {
		await dash.open();

		await dash.pipeline.columnsButton.click();
		await page.getByRole("button", { name: "Clear All" }).click();
		await page.keyboard.press("Escape");

		// An empty list in the URL means no stage column, not the default five.
		await expect.poll(() => dash.queryParam("pipeline_stages")).toBe("[]");
		expect(await dash.pipeline.headerNames()).toEqual([
			"Job Title",
			"Applied",
			"Active",
			"Hired",
		]);
		await dash.reload();
		expect(await dash.pipeline.headerNames()).toEqual([
			"Job Title",
			"Applied",
			"Active",
			"Hired",
		]);
	});
});
