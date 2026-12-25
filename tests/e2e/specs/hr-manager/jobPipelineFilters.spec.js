const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { scaleTimeout } from "../../utils/timeouts";
import { JobPipelinePage } from "../../pageObjects/jobPipelinePage";
import { makeDepartment, queryFor } from "../../helpers/analyticsData";
import { failNextRequest, urlParam } from "../../helpers/analyticsDataChecks";
import { periodsFollow } from "../../helpers/analyticsDataFlows";
import { pageHeader } from "../../utils/pageHeader";

test.describe("HR Manager: Job pipeline filters", () => {
	/** @type {JobPipelinePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Job pipeline");
		p = new JobPipelinePage(page);
	});

	test(
		"PL-03: Period buttons keep the period in the URL and the numbers follow it",
		{ tag: "@readonly" },
		async ({ api }) => {
			await periodsFollow(p, api);
		}
	);

	test("PL-06: Department and hiring manager filters narrow the numbers and are kept in the URL", async ({
		page,
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const manager = await hiring.userOf("hr-manager");
		const mine = await hiring.createJob({
			department: dept.name,
			hiringManagers: ["hr-manager"],
		});
		const other = await hiring.createJob({
			department: dept.name,
			hiringManagers: ["hr-user"],
		});
		await hiring.createApplicant({ job: mine });
		await hiring.createApplicant({ job: mine });
		await hiring.createApplicant({ job: other });

		await p.goto();
		await expect(p.departmentButton).toHaveText("All departments");

		// The department: only its two jobs are left.
		const byDepartment = await p.pickDepartment(dept.name);
		expect(byDepartment.department).toBe(JSON.stringify([dept.name]));
		await expect.poll(() => urlParam(page, "department")).toBe(JSON.stringify([dept.name]));
		// The tiles redraw a moment after the answer: read them until they settle.
		await expect.poll(async () => (await p.readTiles()).openJobs).toBe(2);
		await expect.poll(async () => (await p.readTiles()).applied).toBe(3);
		await expect(p.row(mine.job_title)).toBeVisible();
		await expect(p.row(other.job_title)).toBeVisible();

		// The hiring manager: only the jobs where that person is a hiring manager.
		const byManager = await p.pickHiringManager(
			byDepartment.data.hiring_managers[manager].full_name
		);
		expect(byManager.hiringManager).toBe(manager);
		await expect.poll(() => urlParam(page, "hiring_manager")).toBe(manager);
		await expect(p.row(other.job_title)).toHaveCount(0);
		await expect.poll(async () => (await p.readTiles()).openJobs).toBe(1);
		const narrowed = await p.readSnapshot();
		expect(narrowed.tiles.applied).toBe(2);
		expect(Object.values(narrowed.rows).map((row) => row.title)).toEqual([mine.job_title]);
		expect(narrowed.rows[mine.name].applied).toBe(2);
	});

	test(
		"PL-07: Info tips explain their numbers, Share copies the link, a row opens its job and a failed request shows an error",
		{ tag: "@readonly" },
		async ({ page }) => {
			await p.goto();

			await test.step("every label has a tip that says how its number is counted", async () => {
				const tips = await p.tipTexts(page.locator("main, body").first());
				const expected = [
					/Candidates of the open jobs who are not hired or rejected/,
					/Days since each open job last opened/,
					/Candidates in a stage longer than its time limit/,
					/Job offers submitted in the period, not drafts or cancelled/,
					/Candidates who applied in the period and reached each stage/,
					/share of the step before/,
					/Average days from entering a stage to the next move/,
					/Each open job: who applied in the period/,
					/Since the job last opened/,
					/Candidates in a stage longer than its time limit\.$/,
					/Stalled: candidates wait and nobody moved stage in 14 days/,
				];
				expect(tips).toHaveLength(expected.length);
				expected.forEach((pattern, index) => expect(tips[index]).toMatch(pattern));
				// A tip shows on hover.
				await p.tipIn(page, tips[3]).hover();
				await expect(page.getByRole("tooltip").getByText(tips[3])).toBeVisible();
			});

			await test.step("Share copies the link with its filters", async () => {
				await p.choosePeriod("30 days");
				await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
				await p.shareButton.click();
				await expect
					.poll(() => page.evaluate(() => navigator.clipboard.readText()))
					.toBe(page.url());
				expect(page.url()).toContain("period=30");
			});

			await test.step("a job row links to the job", async () => {
				const link = p.table.getByRole("link").first();
				await expect(link).toHaveAttribute("href", /^\/next-hire\/jobs\/.+/);
			});

			await test.step("a failed request shows its error and the loading state meanwhile", async () => {
				const failing = await failNextRequest(page, "E2E forced failure");
				await p.period("This year").click();
				await expect(p.loading.first()).toBeVisible();
				failing.release();
				await expect(p.shell.toast("E2E forced failure")).toBeVisible();
				await failing.stop();
			});
		}
	);

	test("PL-08: Offers out counts the offers made, not a draft offer that was never submitted", async ({
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const applicant = await hiring.createApplicant({ job });
		await hiring.createOffer({ applicant, submit: false });

		await p.goto(queryFor({ department: [dept.name] }));
		const tiles = await p.readTiles();
		// The tip says "offers made in the period"; Home and the Job page count submitted offers only.
		expect(tiles.offers).toBe(0);
		expect(tiles.offersAwaiting).toBe(0);
	});

	test("PL-N01: The title, the description and the period buttons are on the page", async ({
		page,
	}) => {
		await p.goto();
		await expect(p.heading).toHaveText("Job pipeline");
		await expect(p.description).toHaveText(
			"How candidates move through every open job · last 90 days"
		);
		await expect(p.periods.getByRole("radio")).toHaveText(["30 days", "90 days", "This year"]);
		await expect(p.period("90 days")).toBeChecked();
		await expect(pageHeader(page).getByRole("button")).toHaveText([
			"Analytics",
			"Job pipeline",
			"Export",
			"Share",
		]);
	});

	test(
		"PL-N02: A period that is not allowed in the URL reads as the default",
		{ tag: "@readonly" },
		async ({ page }) => {
			await p.goto("?period=7");
			await expect(p.period("90 days")).toBeChecked();
			await expect(p.description).toContainText("last 90 days");
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test("PL-N03: A department with no open job shows empty cards and zero tiles", async ({
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		await p.goto(queryFor({ department: [dept.name] }));

		await expect(p.funnelCard.getByText("No candidates")).toBeVisible();
		await expect(p.jobsCard.getByText("No open jobs")).toBeVisible();
		await expect(p.exportButton).toBeDisabled();
		expect(await p.readTiles()).toMatchObject({
			openJobs: 0,
			active: 0,
			applied: 0,
			overdue: 0,
		});
	});

	test("PL-N05: Offers out is 0 for a role that may read offers when no job matches, not unavailable", async ({
		seed,
		hiring,
	}) => {
		// The API answers null when no job matches, so the tile says "Not available to you".
		test.fail(true, "B-NEW-1: Offers out says Not available to you when no job matches");
		const dept = await makeDepartment({ seed, hiring });
		await p.goto(queryFor({ department: [dept.name] }));
		const tiles = await p.readTiles();
		expect(tiles.offers).toBe(0);
		expect(tiles.offersAwaiting).toBe(0);
	});

	test("PL-N04: A failed first load shows the error on the page and in a toast", async ({
		page,
	}) => {
		await p.prepare();
		const failing = await failNextRequest(page, "E2E forced failure");
		failing.release();
		await p.shell.goto(p.config.path);
		await expect(p.shell.toast("E2E forced failure")).toBeVisible();
		await expect(page.getByText("E2E forced failure").first()).toBeVisible();
		await expect(p.tile("Open jobs")).toHaveCount(0);
	});
});
