const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import {
	createDesignation,
	createPlan,
	dateIn,
	deskPlans,
	diffRows,
	planNames,
} from "../../helpers/staffingData";
import { minutesToMidnight } from "../../utils/dateUtils";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Staffing plans filters and paging", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-26: The Timespan filter on From Date keeps this month's plans, and the URL keeps it", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const timeZone = await api.getSiteTimeZone();
		test.skip(
			minutesToMidnight(timeZone) < 20,
			"too close to midnight in the site's time zone"
		);
		const ctx = { seed, hiring, api };
		const base = uniqueName("Month plan");
		// A start 40 days back or ahead is always in another month.
		const now = await createPlan(ctx, { name: `${base} Now`, from: 0 });
		await createPlan(ctx, { name: `${base} Past`, from: -40, to: 100 });
		await createPlan(ctx, { name: `${base} Future`, from: 40, to: 200 });

		await staffing.goto(`?q=${encodeURIComponent(base)}`);
		await expect(staffing.rowLinks).toHaveCount(3);
		await staffing.addPickedFilter("From Date", "Timespan", "This Month");
		await expect.poll(() => staffing.names()).toEqual([now.name]);
		await expect(page).toHaveURL(
			/filters=.*timespan.*this%20month|filters=.*timespan.*this\+month/
		);
		// Desk's count of the same filter, on the same plans.
		expect(
			await api.getCount("Staffing Plan", [
				["name", "like", `%${base}%`],
				["from_date", "timespan", "this month"],
			])
		).toBe(1);
		// A reload keeps the filter: it lives in the URL.
		await page.reload();
		await staffing.waitForList();
		await expect(staffing.filterButton).toHaveText(/Filter\s*2/);
		await expect.poll(() => staffing.names()).toEqual([now.name]);
	});

	test("SP-17: Filter fields and operators give the same plans as Desk", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const base = uniqueName("Filter plans");
		const { company, department } = await hiring.masters();
		const [past, today, soon, ahead] = await Promise.all(
			[-10, 0, 100, 60].map((day) => dateIn(api, day))
		);
		const [early, late] = await Promise.all([-20, 25].map((day) => dateIn(api, day)));
		// Newest period first: One ends at +180, Two at +100, Three at +60.
		const one = await createPlan(ctx, {
			name: `${base} One`,
			from: -30,
			to: 180,
			vacancies: 2,
			department,
		});
		const two = await createPlan(ctx, {
			name: `${base} Two`,
			from: -10,
			to: 100,
			vacancies: 5,
			state: "Submitted",
		});
		const three = await createPlan(ctx, {
			name: `${base} Three`,
			from: 20,
			to: 60,
			vacancies: 1,
			state: "Cancelled",
		});
		const only = (plans) => plans.map((plan) => plan.name);
		// [field, operator, value as typed in the menu, the same filter as Desk sends it, the plans it keeps]
		const cases = [
			["docstatus", "=", "0", ["docstatus", "=", 0], [one]],
			["docstatus", "!=", "0", ["docstatus", "!=", 0], [two, three]],
			["docstatus", ">=", "1", ["docstatus", ">=", 1], [two, three]],
			["company", "=", company, ["company", "=", company], [one, two, three]],
			["company", "!=", company, ["company", "!=", company], []],
			["department", "=", department, ["department", "=", department], [one]],
			["department", "is", "set", ["department", "is", "set"], [one]],
			["department", "is", "not set", ["department", "is", "not set"], [two, three]],
			["from_date", ">=", past, ["from_date", ">=", past], [two, three]],
			["from_date", "<", today, ["from_date", "<", today], [one, two]],
			[
				"from_date",
				"between",
				`${early},${late}`,
				["from_date", "between", [early, late]],
				[two, three],
			],
			["to_date", "<=", soon, ["to_date", "<=", soon], [two, three]],
			["to_date", "=", ahead, ["to_date", "=", ahead], [three]],
			[
				"total_estimated_budget",
				">",
				"1500",
				["total_estimated_budget", ">", 1500],
				[one, two],
			],
			// A field of the Staffing Details rows.
			[
				"Staffing Plan Detail.designation",
				"=",
				one.staffing_details[0].designation,
				["Staffing Plan Detail", "designation", "=", one.staffing_details[0].designation],
				[one],
			],
			[
				"Staffing Plan Detail.vacancies",
				">",
				"3",
				["Staffing Plan Detail", "vacancies", ">", 3],
				[two],
			],
		];
		const scope = ["name", "like", `%${base}%`];

		for (const [field, operator, value, deskFilter, plans] of cases) {
			const filters = JSON.stringify([scope, [field, operator, value]]);
			await staffing.goto(`?filters=${encodeURIComponent(filters)}`);
			const label = `${field} ${operator} ${value}`;
			await expect
				.poll(
					async () =>
						diffRows(
							await staffing.rows(),
							await deskPlans(api, { filters: [scope, deskFilter] })
						),
					{ message: label, timeout: scaleTimeout(30000), intervals: [1000] }
				)
				.toBe("same");
			expect(await staffing.names(), label).toEqual(only(plans));
			expect(await staffing.total(), label).toBe(
				await api.getCount("Staffing Plan", [scope, deskFilter])
			);
		}
		await expect(page.getByText("Unknown filter")).toHaveCount(0);
	});

	test("SP-40: Load More shows the 21st plan, with no plan twice and the button gone", async ({
		api,
		seed,
		hiring,
	}) => {
		const base = uniqueName("Paging plan");
		// Drafts may share one designation: HRMS refuses a second SUBMITTED plan only.
		const designation = await createDesignation({ seed, api });
		const names = planNames(base, 21);
		for (const name of names) {
			await createPlan(
				{ seed, hiring, api },
				{ name, rows: [{ designation, vacancies: 1 }] }
			);
		}
		const scope = [["name", "like", `%${base}%`]];

		await staffing.goto(`?q=${encodeURIComponent(base)}`);
		await expect(staffing.dataRows).toHaveCount(20);
		await expect(staffing.footer).toHaveText("20 of 21");
		expect(diffRows(await staffing.rows(), await deskPlans(api, { filters: scope }))).toBe(
			"same"
		);

		await staffing.loadMore.click();
		await expect(staffing.dataRows).toHaveCount(21, { timeout: scaleTimeout(15000) });
		await expect(staffing.loadMore).toHaveCount(0);
		await expect(staffing.footer).toHaveText("21 of 21");
		const shown = await staffing.names();
		expect(new Set(shown).size).toBe(21);
		expect(
			diffRows(await staffing.rows(), await deskPlans(api, { filters: scope, limit: 50 }))
		).toBe("same");
		// Newest name first, so the 21st plan (the oldest name) is the one Load More added.
		expect(shown.at(-1)).toBe(names[0]);
	});
});
