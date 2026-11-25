const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { createManyPlans, createPlan, deskPlans, diffRows } from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR User: Staffing plans list", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-15: The Filter menu by hand: Document Status Equals 0 keeps the drafts", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const base = uniqueName("HRU status plan");
		const draft = await createPlan(ctx, { name: `${base} Draft` });
		await createPlan(ctx, { name: `${base} Submitted`, state: "Submitted" });
		await staffing.goto(`?q=${encodeURIComponent(base)}`);
		await expect(staffing.rowLinks).toHaveCount(2);

		// The value box takes the raw number (0 Draft, 1 Submitted, 2 Cancelled), not the words.
		const menu = await staffing.addFilter("Document Status", "Equals", "0");
		await expect(menu.getByRole("spinbutton", { name: "Document Status" })).toHaveValue("0");
		await expect.poll(() => staffing.names()).toEqual([draft.name]);
		await expect(page).toHaveURL(/filters=.*docstatus/);
		await expect(staffing.filterButton).toHaveText(/Filter\s*2/);
		expect(
			await api.getCount("Staffing Plan", [
				["name", "like", `%${base}%`],
				["docstatus", "=", 0],
			])
		).toBe(1);
	});

	test("SP-29: Every plan row link and checkbox has a name for a screen reader (HR User)", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(
			staffing.page.getByRole("link", { name: plan.name, exact: true })
		).toBeVisible();
		await expect(staffing.rowCheckbox(plan.name)).toBeVisible();

		await staffing.goto();
		const rows = await staffing.rows();
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			expect(row.name, `row ${row.plan}`).not.toBe("");
			expect(row.plan.startsWith(row.name)).toBe(true);
		}
	});

	test("SP-38: Load More shows the 21st plan, with no plan twice and the button gone (HR User)", async ({
		api,
		seed,
		hiring,
	}) => {
		const base = uniqueName("HRU paging plan");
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
