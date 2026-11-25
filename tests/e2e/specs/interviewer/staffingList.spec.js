const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import {
	createManyPlans,
	createPlan,
	deskCan,
	deskPlans,
	diffRows,
	formRights,
} from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("Interviewer: Staffing plans list", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-14: Search finds one plan and the Interviewer opens it", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const base = uniqueName("Interviewer plan");
		const plan = await createPlan(ctx, { name: `${base} Draft` });
		await createPlan(ctx, { name: `${base} Other` });
		await staffing.goto();
		await staffing.search(`${base} Draft`);
		await expect.poll(() => staffing.names()).toEqual([plan.name]);
		await expect(page).toHaveURL(/[?&]q=/);

		await staffing.openRow(plan.name);
		await expect(staffing.dialog.title).toHaveText(plan.name);
		// The fields are editable only with the write right (Q-C9): the form call and Desk say which.
		const form = await formRights(api, plan.name);
		expect(form.write).toBe(await deskCan(api, "write", plan.name));
		await expect(staffing.dialog.vacancies(1)).toBeEnabled({ enabled: form.write });
		await expect(staffing.dialog.deleteButton).toHaveCount(0);
		await expect(staffing.dialog.submitButton).toHaveCount(0);
	});

	test("SP-28: Every plan row link has a name for a screen reader (Interviewer)", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.rowLinks).toHaveCount(1);
		await expect(staffing.rowLinks).toHaveAttribute("aria-label", plan.name);
		await expect(
			staffing.page.getByRole("link", { name: plan.name, exact: true })
		).toBeVisible();

		await staffing.goto();
		const rows = await staffing.rows();
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			expect(row.name, `row ${row.plan}`).not.toBe("");
			expect(row.plan.startsWith(row.name)).toBe(true);
		}
	});

	test("SP-37: The Interviewer sees the Budget column, equal to Desk", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		// Q-C9 (should an Interviewer see budgets at all?) is a team decision: this asserts what shows today.
		const plan = await createPlan({ seed, hiring, api }, { vacancies: 3 });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(page.getByRole("columnheader", { name: /^Budget/ })).toBeVisible();
		const [row] = await staffing.rows();
		expect(row.budget).toMatch(/^[A-Z]{3} 3,000$/);
		expect(
			diffRows([row], await deskPlans(api, { filters: [["name", "=", plan.name]] }))
		).toBe("same");
	});

	test("SP-42: Load More shows the 21st plan, with no plan twice and the button gone (Interviewer)", async ({
		api,
		seed,
		hiring,
	}) => {
		const base = uniqueName("Interviewer paging plan");
		const names = await createManyPlans({ seed, hiring, api }, base, 21);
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
		expect(shown.at(-1)).toBe(names[0]);
	});
});
