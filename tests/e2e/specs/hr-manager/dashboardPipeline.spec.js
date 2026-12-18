const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import { deskPipeline, pipelineView } from "../../helpers/dashboardDataCards";
import { orderedStages } from "../../helpers/dashboardData";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueName } from "../../utils/names";

// The Job Pipeline card, with jobs and candidates these tests make themselves. A test finds its
// jobs by a search on its own unique title, so other tests' jobs never get in the way.

const query = (params) =>
	`?${Object.entries(params)
		.map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
		.join("&")}`;

test.describe("HR Manager: Job Pipeline", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		// The site is shared and a job with candidates takes a while to make.
		test.setTimeout(scaleTimeout(150000));
		dash = new DashboardPage(page);
	});

	test("D-13: Job pipeline counts match Desk", async ({ hiring, api }) => {
		const { stages } = await hiring.masters();
		const job = await hiring.createJob({ title: uniqueName("Pipeline counts") });
		await hiring.createApplicant({ job, stage: stages.applied });
		await hiring.createApplicant({ job, stage: stages.applied });
		await hiring.createApplicant({ job, stage: stages.screening });
		const rejected = await hiring.createApplicant({ job, stage: stages.interview });
		await hiring.rejectApplicant({ applicant: rejected });
		const hired = await hiring.createApplicant({ job, stage: stages.applied });
		await hiring.createOffer({ applicant: hired, status: "Accepted" });

		const picked = [stages.applied, stages.screening, stages.interview];
		await dash.open(
			query({ pipeline_q: job.job_title, pipeline_stages: JSON.stringify(picked) })
		);

		const { columns, rows } = await dash.pipeline.read();
		expect(columns).toEqual(picked);
		// Five candidates applied. Active is everyone except the rejected and the accepted one.
		expect(rows).toEqual([
			{
				title: job.job_title,
				department: (await hiring.masters()).department,
				applied: "5",
				active: "3",
				hired: "1",
				stages: {
					[stages.applied]: "2",
					[stages.screening]: "1",
					[stages.interview]: "-",
				},
			},
		]);
		const desk = await deskPipeline(api, { search: job.job_title });
		expect(rows).toEqual(pipelineView(desk, columns));
	});

	test("D-14: Job pipeline search", async ({ hiring, page }) => {
		const stem = uniqueName("Search");
		const alpha = await hiring.createJob({ title: `${stem} Alpha` });
		const beta = await hiring.createJob({ title: `${stem} Beta` });
		const closed = await hiring.createJob({ title: `${stem} Closed`, status: "Closed" });
		await dash.open();

		await dash.pipeline.search(stem);
		await expect.poll(() => dash.queryParam("pipeline_q")).toBe(stem);
		await dash.settle();
		// Only the open jobs that match, newest first. The closed job is not an open job.
		await expect
			.poll(async () => (await dash.pipeline.read()).rows.map((row) => row.title))
			.toEqual([beta.job_title, alpha.job_title]);
		await expect(dash.pipeline.row(closed.job_title)).toHaveCount(0);

		await dash.pipeline.searchBox.fill(alpha.job_title);
		await expect
			.poll(async () => (await dash.pipeline.read()).rows.map((row) => row.title))
			.toEqual([alpha.job_title]);

		// The search is in the URL, so a reload keeps it.
		await dash.reload();
		await expect(dash.pipeline.searchBox).toHaveValue(alpha.job_title);
		expect((await dash.pipeline.read()).rows.map((row) => row.title)).toEqual([
			alpha.job_title,
		]);
	});

	test("D-15: Job pipeline department filter", async ({ hiring, page }) => {
		const { department } = await hiring.masters();
		const stem = uniqueName("Department");
		const job = await hiring.createJob({ title: `${stem} Job` });
		await dash.open(query({ pipeline_q: stem }));

		await dash.pipeline.chooseDepartment(department);
		await expect.poll(() => dash.queryParam("pipeline_department")).toBe(department);
		await expect(dash.pipeline.row(job.job_title)).toHaveCount(1);
		expect((await dash.pipeline.read()).rows[0].department).toBe(department);

		// Two filters with no match show the empty message.
		await dash.pipeline.search(`${stem} nothing like this`);
		await expect(dash.pipeline.emptyTitle).toBeVisible();
		await expect(
			dash.pipeline.card.getByText("No open job matches these filters.")
		).toBeVisible();

		// A link keeps the filter.
		await dash.open(query({ pipeline_q: stem, pipeline_department: department }));
		await expect(dash.pipeline.departmentButton).toHaveText(department);
		await expect(dash.pipeline.row(job.job_title)).toHaveCount(1);
	});

	test("D-16: Job pipeline Columns picker", async ({ hiring, api, page }) => {
		const { stages } = await hiring.masters();
		const all = await orderedStages(api);
		await dash.open();

		// Every stage is listed in the order it was added, and the first five are ticked.
		await dash.pipeline.columnsButton.click();
		const options = page.getByRole("option");
		await expect(options).toHaveText(all);
		const ticked = all.slice(0, 5);
		await expect(page.getByRole("option", { selected: true })).toHaveText(ticked);
		await page.keyboard.press("Escape");
		expect(await dash.pipeline.stageColumns()).toEqual(ticked);

		// Pick one stage only. The choice is in the URL.
		await dash.pipeline.columnsButton.click();
		await page.getByRole("button", { name: "Clear All" }).click();
		await dash.pipeline.option(stages.interview).click();
		await page.keyboard.press("Escape");
		await expect
			.poll(() => dash.queryParam("pipeline_stages"))
			.toBe(JSON.stringify([stages.interview]));
		expect(await dash.pipeline.stageColumns()).toEqual([stages.interview]);

		// A link with picked stages shows them, in the order they were added. Hired stays last.
		const picked = [stages.interview, all[0]];
		await dash.open(query({ pipeline_stages: JSON.stringify(picked) }));
		expect(await dash.pipeline.headerNames()).toEqual([
			"Job Title",
			"Applied",
			"Active",
			...all.filter((stage) => picked.includes(stage)),
			"Hired",
		]);
	});

	test("D-17: Job pipeline lists newest jobs first", async ({ hiring, api }) => {
		const stem = uniqueName("Order");
		const oldest = await hiring.createJob({ title: `${stem} Oldest`, openedDay: -4 });
		const middle = await hiring.createJob({ title: `${stem} Middle`, openedDay: -2 });
		const newest = await hiring.createJob({ title: `${stem} Newest` });
		await dash.open(query({ pipeline_q: stem }));

		const titles = (await dash.pipeline.read()).rows.map((row) => row.title);
		expect(titles).toEqual([newest.job_title, middle.job_title, oldest.job_title]);
		const desk = await deskPipeline(api, { search: stem });
		expect(titles).toEqual(desk.rows.map((row) => row.title));
	});

	test("D-37: Job Pipeline search and department filter from a link equal Desk", async ({
		hiring,
		api,
	}) => {
		const { department } = await hiring.masters();
		const job = await hiring.createJob({ title: uniqueName("Filters") });
		await hiring.createApplicant({ job });
		await dash.open(query({ pipeline_q: job.job_title, pipeline_department: department }));

		const { columns, rows } = await dash.pipeline.read();
		expect(rows.map((row) => row.title)).toEqual([job.job_title]);
		const desk = await deskPipeline(api, { search: job.job_title, department });
		expect(rows).toEqual(pipelineView(desk, columns));
		expect(rows[0].applied).toBe("1");
	});

	test("D-N01: A search of only spaces shows the same jobs as no search", async ({ hiring }) => {
		const job = await hiring.createJob({ title: uniqueName("Spaces") });
		await dash.open();
		const before = (await dash.pipeline.read()).rows.map((row) => row.title);

		await dash.pipeline.search("   ");
		await dash.settle();
		// The server trims the text, so nothing is filtered out.
		await expect.poll(async () => (await dash.pipeline.read()).rows.length).toBeGreaterThan(0);
		expect((await dash.pipeline.read()).rows.map((row) => row.title)).toContain(job.job_title);
		expect(before).toContain(job.job_title);
	});

	test("D-N02: A search with no match shows the empty message and keeps the filter", async ({
		page,
	}) => {
		const text = uniqueName("Nothing like it");
		await dash.open();

		await dash.pipeline.search(text);
		await expect(dash.pipeline.emptyTitle).toBeVisible();
		await expect(
			dash.pipeline.card.getByText("No open job matches these filters.")
		).toBeVisible();
		await expect.poll(() => dash.queryParam("pipeline_q")).toBe(text);
		await expect(dash.pipeline.rows).toHaveCount(0);
	});

	test("D-N03: Wrong stage and department values in the link do not break the card", async () => {
		await dash.open(
			query({ pipeline_stages: "{not json", pipeline_department: "No such department" })
		);

		// A stage list that is not valid reads as the default columns, and the table says it is empty.
		await expect(dash.pipeline.emptyTitle).toBeVisible();
		await expect(dash.heading).toBeVisible();
		await expect(dash.shell.toasts.getByRole("listitem")).toHaveCount(0);
	});

	test("D-N06: Escape in the search box clears the search and closes the box", async ({
		hiring,
		page,
	}) => {
		const job = await hiring.createJob({ title: uniqueName("Escape") });
		await dash.open(query({ pipeline_q: job.job_title }));
		await expect(dash.pipeline.searchBox).toHaveValue(job.job_title);

		await dash.pipeline.searchBox.press("Escape");

		// The box turns back into the Search button, and the search leaves the URL.
		await expect(dash.pipeline.searchButton).toBeVisible();
		await expect.poll(() => dash.queryParam("pipeline_q")).toBeNull();
		await expect(page).not.toHaveURL(/pipeline_q/);
	});

	test("D-N08: A search with an underscore finds the text as typed", async ({ hiring }) => {
		test.fail(true, "B-NEW-1: the Dashboard search treats _ and % as wildcards");
		const stem = uniqueName("Wild");
		const exact = await hiring.createJob({ title: `${stem} a_b` });
		const other = await hiring.createJob({ title: `${stem} axb` });
		await dash.open(query({ pipeline_q: exact.job_title }));

		const titles = (await dash.pipeline.read()).rows.map((row) => row.title);

		// utils.like_pattern (used by the Jobs page) reads % and _ as characters. The job table
		// of the Dashboard sends the text with its wildcards, so "a_b" also finds "axb".
		expect(titles).toEqual([exact.job_title]);
		expect(titles).not.toContain(other.job_title);
	});
});
