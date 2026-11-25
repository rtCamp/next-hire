const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { createPlan, expectDocstatus } from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Staffing plans bulk bar", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-07: The bulk bar's Submit, Cancel and Delete follow the state of the plans", async ({
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const base = uniqueName("Bulk plan");
		const draft = await createPlan(ctx, { name: `${base} Draft` });
		const submitted = await createPlan(ctx, { name: `${base} Submitted`, state: "Submitted" });
		const cancelled = await createPlan(ctx, { name: `${base} Cancelled`, state: "Cancelled" });
		await staffing.goto(`?q=${encodeURIComponent(base)}`);
		await expect(staffing.rowLinks).toHaveCount(3);

		// A cancelled plan cannot be submitted: the bar says so and asks nothing.
		await staffing.selectPlans(cancelled.name);
		await expect(staffing.bar).toHaveText(/1 record selected/);
		await staffing.bulkMenu.click();
		await staffing.bulkItem("Submit").click();
		await expect(staffing.shell.toast("Only drafts can be submitted.")).toBeVisible();
		await expect(staffing.confirm).toHaveCount(0);
		await expectDocstatus(api, cancelled.name, 2);

		// Delete asks first and names the plan. Keep them leaves it.
		await staffing.bulkMenu.click();
		await staffing.bulkItem("Delete").click();
		await expect(staffing.confirm).toBeVisible();
		await expect(staffing.confirm).toContainText(cancelled.name);
		await staffing.keepThem.click();
		await expect(staffing.confirm).toHaveCount(0);
		expect(await api.getDocument("Staffing Plan", cancelled.name)).not.toBeNull();

		// A draft and a submitted plan: Submit takes the draft only, and names only it.
		await staffing.rowCheckbox(cancelled.name).uncheck();
		await staffing.selectPlans(draft.name, submitted.name);
		await expect(staffing.bar).toHaveText(/2 records selected/);
		await staffing.bulkMenu.click();
		await staffing.bulkItem("Submit").click();
		await expect(staffing.confirm).toHaveAccessibleName("Submit 1 Staffing Plan?");
		await expect(staffing.confirm).toContainText(draft.name);
		await expect(staffing.confirm).not.toContainText(submitted.name);
		await staffing.confirm.getByRole("button", { name: "Submit", exact: true }).click();
		await expectDocstatus(api, draft.name, 1);
		expect((await api.getDocument("Staffing Plan", submitted.name)).docstatus).toBe(1);
	});

	test("SP-N05: Bulk Cancel and Bulk Delete work on the plans in the right state", async ({
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const base = uniqueName("Bulk change");
		const submitted = await createPlan(ctx, { name: `${base} Submitted`, state: "Submitted" });
		const draft = await createPlan(ctx, { name: `${base} Draft` });
		await staffing.goto(`?q=${encodeURIComponent(base)}`);
		await expect(staffing.rowLinks).toHaveCount(2);

		// A draft cannot be cancelled.
		await staffing.openBulkMenu(draft.name);
		await staffing.bulkItem("Cancel").click();
		await expect(
			staffing.shell.toast("Only submitted records can be cancelled.")
		).toBeVisible();
		await expect(staffing.confirm).toHaveCount(0);

		// A submitted plan can be cancelled after the question.
		await staffing.rowCheckbox(draft.name).uncheck();
		await staffing.rowCheckbox(submitted.name).check();
		await staffing.bulkMenu.click();
		await staffing.bulkItem("Cancel").click();
		await expect(staffing.confirm).toHaveAccessibleName("Cancel 1 Staffing Plan?");
		await staffing.confirm.getByRole("button", { name: "Cancel", exact: true }).click();
		await expectDocstatus(api, submitted.name, 2);

		// A submitted plan has no Delete: the one just cancelled is deleted, and the draft stays.
		await staffing.rowCheckbox(submitted.name).check();
		await staffing.bulkMenu.click();
		await staffing.bulkItem("Delete").click();
		await staffing.confirm.getByRole("button", { name: "Delete", exact: true }).click();
		await expect
			.poll(async () => await api.getDocument("Staffing Plan", submitted.name), {
				timeout: scaleTimeout(15000),
			})
			.toBeNull();
		expect(await api.getDocument("Staffing Plan", draft.name)).not.toBeNull();
		await expect(staffing.rowLinks).toHaveCount(1);
	});
});
