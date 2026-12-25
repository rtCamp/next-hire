const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage, pickMany } from "../../pageObjects/jobsPage";
import {
	SORTS,
	deskApplicants,
	REAL_JOBS,
	deskJobs,
	deskOrder,
	pickableDesignations,
	realJobsCount,
	seedSortJobs,
	siteToday,
} from "../../helpers/jobsData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Jobs list filters, sort and paging", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test("J-08: The status menu offers All jobs, Open and Closed with no counts; the title and the URL follow", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("State");
		await hiring.createJob({ title: `${term} Open` });
		await hiring.createJob({ title: `${term} Closed`, status: "Closed" });
		await jobs.gotoSearch(term);

		await jobs.statusMenu.click();
		await expect(page.getByRole("option")).toHaveText(["All jobs", "Open", "Closed"]);
		await page.getByRole("option", { name: "Open", exact: true }).click();
		await expect(jobs.heading).toHaveText("Open jobs");
		await jobs.waitForUrl("state", "open");
		await expect.poll(() => jobs.titles()).toEqual([`${term} Open`]);

		await jobs.pickStatus("Closed");
		await expect(jobs.heading).toHaveText("Closed jobs");
		await jobs.waitForUrl("state", "closed");
		await expect.poll(() => jobs.titles()).toEqual([`${term} Closed`]);
		const closedCount = await api.getCount("Job Opening", [
			["job_title", "like", `%${term}%`],
			["status", "=", "Closed"],
		]);
		await expect(jobs.footer).toHaveText(`${closedCount} of ${closedCount}`);

		await jobs.goto(`?state=closed&q=${encodeURIComponent(term)}`);
		await expect(jobs.heading).toHaveText("Closed jobs");
		await jobs.pickStatus("All jobs");
		await jobs.waitForUrl("state", null);
		await expect.poll(() => jobs.rows.count()).toBe(2);
	});

	test("J-09, J-64, J-108: Every sort field and both directions give the order of Desk's rule", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Sort");
		const seeded = await seedSortJobs(hiring, term);
		const names = Object.values(seeded).map((job) => job.name);
		await jobs.gotoSearch(term);
		const desk = await deskJobs(api, [["name", "in", names]]);
		const counts = await deskApplicants(api, names);
		const context = {
			today: await siteToday(api),
			last: Object.fromEntries(
				Object.entries(counts).map(([name, value]) => [name, value.last])
			),
		};

		for (const sort of SORTS) {
			const other = sort.flipped;
			await jobs.sortBy(sort.label);
			await expect(jobs.sortField).toHaveText(sort.label);
			// The URL keeps the sort, and the order only when it was flipped. The default sort stays out of it.
			await jobs.waitForUrl("sort", sort.url);
			await jobs.waitForUrl("order", null);
			await expect
				.poll(() => jobs.names(), { message: `${sort.label} ${sort.natural}` })
				.toEqual(deskOrder(desk, sort.key, sort.natural, context));

			await jobs.flipSort();
			await jobs.waitForUrl("order", other);
			await expect
				.poll(() => jobs.names(), { message: `${sort.label} ${other}` })
				.toEqual(deskOrder(desk, sort.key, other, context));
		}
	});

	test(
		"J-10, J-58: Search lives in the URL, survives a reload, leaves the page size out and shows odd text as plain text",
		{ tag: "@pr" },
		async ({ page, hiring }) => {
			const term = uniqueName("Find");
			await hiring.createJob({ title: `${term} Engineer` });
			await hiring.createJob({ title: `${term} Designer` });
			const dialogs = [];
			page.on("dialog", (dialog) => dialogs.push(dialog.message()));
			await jobs.goto();

			await jobs.search(`${term} Engineer`);
			await expect.poll(() => jobs.titles()).toEqual([`${term} Engineer`]);
			await page.reload();
			await jobs.waitForList();
			await expect(jobs.searchBox).toHaveValue(`${term} Engineer`);
			await expect.poll(() => jobs.titles()).toEqual([`${term} Engineer`]);

			// Nothing matches: the empty state, not an error.
			await jobs.search(`zzzxqq ${term}`);
			await expect(jobs.emptyState).toBeVisible();
			await expect(page.getByText("No job matches these filters.")).toBeVisible();

			const odd = "<img src=x onerror=alert(1)>";
			await jobs.search(odd);
			await expect(jobs.emptyState).toBeVisible();
			await expect(jobs.searchBox).toHaveValue(odd);
			expect(jobs.query("q")).toBe(odd);
			await expect(page.locator('img[src="x"]')).toHaveCount(0);
			expect(dialogs).toEqual([]);

			// Two searches in a row replace the address: the history does not grow, and the page size shows as `rows`.
			await jobs.search(`${term} Designer`);
			await jobs.pageSize(100);
			const history = await page.evaluate(() => window.history.length);
			await jobs.search(`${term} Engineer`);
			await jobs.search(`${term} Designer`);
			expect(await page.evaluate(() => window.history.length)).toBe(history);
			expect([...new URL(page.url()).searchParams.keys()].sort()).toEqual(["q", "rows"]);
			await page.reload();
			await jobs.waitForList();
			// The page size is in the address, so a reload keeps it.
			await expect(
				jobs.pageSizes.getByRole("radio", { name: "100", exact: true })
			).toBeChecked();
		}
	);

	test("J-11, J-110: The department and designation pickers narrow the list and live in the URL as lists", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Pick");
		const departments = (
			await api.getDocList(
				"Department",
				[
					["is_group", "=", 0],
					["name", "not like", "E2E%"],
				],
				{ fields: ["name"], limit: 3 }
			)
		).map((row) => row.name);
		const [one, two] = await pickableDesignations(api, 2);
		const a = await hiring.createJob({
			title: `${term} A`,
			department: departments[0],
			designation: one,
		});
		const b = await hiring.createJob({
			title: `${term} B`,
			department: departments[1],
			designation: one,
		});
		const c = await hiring.createJob({
			title: `${term} C`,
			department: departments[1],
			designation: two,
		});
		await jobs.gotoSearch(term);
		await expect.poll(() => jobs.rows.count()).toBe(3);

		await pickMany(jobs.page, jobs.departments, [departments[0]]);
		await expect.poll(() => jobs.names()).toEqual([a.name]);
		expect(JSON.parse(jobs.query("department"))).toEqual([departments[0]]);
		await pickMany(jobs.page, jobs.page.getByRole("button", { name: departments[0] }), [
			departments[1],
		]);
		await expect
			.poll(() => jobs.names().then((names) => names.sort()))
			.toEqual([a.name, b.name, c.name].sort());
		expect(JSON.parse(jobs.query("department"))).toEqual([departments[0], departments[1]]);

		await pickMany(jobs.page, jobs.designations, [one]);
		await expect
			.poll(() => jobs.names().then((names) => names.sort()))
			.toEqual([a.name, b.name].sort());
		expect(JSON.parse(jobs.query("designation"))).toEqual([one]);
		const deskCount = await api.getCount("Job Opening", [
			["job_title", "like", `%${term}%`],
			["department", "in", departments.slice(0, 2)],
			["designation", "=", one],
		]);
		await expect(jobs.footer).toHaveText(`${deskCount} of ${deskCount}`);
	});

	test(
		"J-13, J-114: Load More and the page size follow the footer count and no job repeats",
		{ tag: "@readonly" },
		async ({ api }) => {
			// The jobs the suite makes come and go, so the list is limited to the others.
			await jobs.goto(REAL_JOBS);
			await expect
				.poll(
					async () => (await jobs.footerCounts())?.total === (await realJobsCount(api)),
					{
						timeout: scaleTimeout(30000),
					}
				)
				.toBe(true);
			const total = (await jobs.footerCounts()).total;
			expect(total).toBeGreaterThan(60);
			expect((await jobs.footerCounts()).loaded).toBe(20);

			await jobs.loadMoreRows();
			await jobs.loadMoreRows();
			expect((await jobs.footerCounts()).loaded).toBe(60);
			// No job repeats: the names are as many as the rows the footer counts.
			expect(await jobs.readEveryRow()).toHaveLength(60);

			await jobs.pageSize(100);
			await expect
				.poll(async () => (await jobs.footerCounts())?.loaded)
				.toBe(Math.min(100, total));
			await jobs.pageSize(500);
			await jobs.pageSize(2500);
			await expect(jobs.loadMore).toHaveCount(0);
			const { loaded } = await jobs.footerCounts();
			expect(await jobs.readEveryRow()).toHaveLength(loaded);
			await jobs.pageSize(20);
			await expect.poll(async () => (await jobs.footerCounts())?.loaded).toBe(20);
			await expect(jobs.loadMore).toBeVisible();
		}
	);

	test("J-25, J-111: Odd values in the link fall back to the defaults; a wrong filter shows an error and a way out", async ({
		page,
	}) => {
		const dialogs = [];
		page.on("dialog", (dialog) => dialogs.push(dialog.message()));

		await jobs.goto("?state=bogus&sort=bogus&order=up");
		await expect(jobs.heading).toHaveText("All jobs");
		await expect(jobs.sortField).toHaveText("Last Updated On");
		await expect(jobs.sortDirection).toHaveAccessibleName("Descending, switch to ascending");
		await expect(jobs.rows.first()).toBeVisible();

		const script = `'"<script>alert(1)</script>`;
		await jobs.goto(`?sort=bogus&order=zzz&q=${script}&status=nope`);
		await expect(jobs.searchBox).toHaveValue(script);
		await expect(jobs.heading).toHaveText("All jobs");
		await expect(jobs.sortField).toHaveText("Last Updated On");
		expect(dialogs).toEqual([]);

		await jobs.goto(`?filters=${encodeURIComponent('[["nofield","=","x"]]')}`);
		await expect(jobs.errorState).toBeVisible();
		// The toast and the card both say it.
		await expect(page.getByText(/Unknown filter: nofield/).first()).toBeVisible();
		await jobs.clearFilters.click();
		await expect(jobs.rows.first()).toBeVisible();
		expect(jobs.query("filters")).toBeNull();
	});
});
