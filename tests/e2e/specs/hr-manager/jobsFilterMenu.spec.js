const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage } from "../../pageObjects/jobsPage";
import { compareFilterMatrix, filterFields } from "../../helpers/jobsData";
import { uniqueName } from "../../utils/names";
import { siteDate } from "../../utils/dateUtils";

test.describe("HR Manager: Jobs Filter menu", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test(
		"J-12: A filter is added, changed and cleared; the list narrows, the URL keeps it and the x clears everything",
		{ tag: "@pr" },
		async ({ page, api, hiring }) => {
			const term = uniqueName("Filter");
			const urgent = await hiring.createJob({
				title: `${term} Urgent`,
				priority: "Urgent",
				vacancies: 0,
			});
			await hiring.createJob({ title: `${term} Low`, priority: "Low", vacancies: 2 });
			await jobs.goto();

			const menu = await jobs.openFilterMenu();
			await expect(menu.getByText("No filters. Choose a field to filter by.")).toBeVisible();
			await menu.getByRole("button", { name: "Add filter" }).click();
			await page.keyboard.press("Escape");
			await jobs.search(term);
			await jobs.addPickedFilter("Priority", "Equals", "Urgent");

			await expect.poll(() => jobs.titles()).toEqual([`${term} Urgent`]);
			expect(jobs.filtersInUrl()).toEqual([["custom_nh_priority", "=", "Urgent"]]);
			await expect(jobs.filterButton).toContainText("2");
			// The operator menu offers Desk's operators for a select field.
			await menu.getByRole("combobox", { name: "Operator" }).last().click();
			for (const operator of ["Equals", "Not Equals", "In", "Not In", "Is"]) {
				await expect(
					page.getByRole("option", { name: operator, exact: true })
				).toBeVisible();
			}
			await page.getByRole("option", { name: "Not Equals", exact: true }).click();
			await expect.poll(() => jobs.titles()).toEqual([`${term} Low`]);

			// A second filter narrows further, and the x next to Filter clears all of them, search included.
			await jobs.addTypedFilter("Vacancies", "Less Than", "1", "spinbutton");
			await expect.poll(() => jobs.titles()).toEqual([]);
			await jobs.clearFilters.click();
			expect(jobs.filtersInUrl()).toEqual([]);
			expect(jobs.query("q")).toBeNull();
			await expect(jobs.filterButton).toHaveText("Filter");
			expect(urgent.name).toBeTruthy();
			void api;
		}
	);

	test("J-23: Not Equals and Not In keep the jobs whose field is empty, as Desk does", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Empty");
		await hiring.createJob({ title: `${term} High`, priority: "High" });
		await hiring.createJob({ title: `${term} None` });
		await hiring.createJob({ title: `${term} Low`, priority: "Low" });
		const rows = [
			[
				["custom_nh_priority", "!=", "High"],
				["None", "Low"],
			],
			[
				["custom_nh_priority", "not in", "High"],
				["None", "Low"],
			],
			[
				["employment_type", "!=", "Probation"],
				["High", "None", "Low"],
			],
		];

		for (const [row, expected] of rows) {
			await jobs.goto(
				`?q=${encodeURIComponent(term)}&filters=${encodeURIComponent(
					JSON.stringify([row])
				)}`
			);
			await expect
				.poll(async () => (await jobs.titles()).sort(), { message: row.join(" ") })
				.toEqual(expected.map((name) => `${term} ${name}`).sort());
			const wrap = { "not in": ["High"], "not like": "%Hig%" }[row[1]] ?? row[2];
			const desk = await api.getCount("Job Opening", [
				["job_title", "like", `%${term}%`],
				[row[0], row[1], wrap],
			]);
			expect(desk).toBe(expected.length);
		}
	});

	test("J-81, J-83: The Filter menu does not offer Comments", async ({ api }) => {
		await jobs.goto();

		expect(await jobs.filterFieldNames("comm")).not.toContain("Comments");
		expect((await jobs.filterFieldNames()).filter((name) => /comment/i.test(name))).toEqual(
			[]
		);
		expect((await filterFields(api)).map((field) => field.fieldname)).not.toContain(
			"_comments"
		);
	});

	test("J-88, J-90, J-91: Posted On Before, After and Between a typed date match the days Desk holds", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Posted");
		const tz = await api.getSiteTimeZone();
		const days = [-4, -3, -2, -1];
		for (const day of days)
			await hiring.createJob({ title: `${term} D${-day}`, openedDay: day });
		const day = (offset) => siteDate(tz, offset);
		// A typed day is a midnight, compared as it is, as in Desk: Before keeps what was posted earlier,
		// After keeps what was posted later, so that day's own job (posted at 09:00) is in After.
		const cases = [
			["Before", day(-3), [`${term} D4`]],
			["After", day(-3), [`${term} D3`, `${term} D2`, `${term} D1`]],
		];
		await jobs.gotoSearch(term);

		for (const [operator, date, expected] of cases) {
			await jobs.addDateFilter("Posted On", operator, date);
			await expect
				.poll(async () => (await jobs.titles()).sort())
				.toEqual([...expected].sort());
			// The app may write the date with a time ("2026-11-22 00:00:00"): the typed day is the date part.
			const [, urlOperator, urlValue] = jobs.filtersInUrl().at(-1);
			expect([urlOperator, String(urlValue).slice(0, 10)]).toEqual([
				operator === "Before" ? "<" : ">",
				date,
			]);
			await jobs.clearFilters.click();
			await jobs.search(term);
		}

		// The range picker takes no typing: Between comes in through the link, as the menu writes it.
		const range = [["posted_on", "between", `${day(-3)},${day(-2)}`]];
		await jobs.goto(
			`?q=${encodeURIComponent(term)}&filters=${encodeURIComponent(JSON.stringify(range))}`
		);
		await expect
			.poll(async () => (await jobs.titles()).sort())
			.toEqual([`${term} D3`, `${term} D2`].sort());
		expect(jobs.filtersInUrl()).toEqual(range);
	});

	test(
		"J-63: The page's own count equals Desk's count for fields of every kind and their operators",
		{ tag: "@readonly" },
		async ({ api }) => {
			// Reads every job and asks Desk about each: slow on a busy site.
			test.slow();
			const wanted = [
				"job_title",
				"status",
				"custom_nh_priority",
				"department",
				"designation",
				"vacancies",
				"employment_type",
			];

			const { compared, mismatches } = await compareFilterMatrix(api, wanted);

			expect(mismatches).toEqual([]);
			// Fewer than this would mean the matrix did not run.
			expect(compared).toBeGreaterThan(15);
		}
	);
});
