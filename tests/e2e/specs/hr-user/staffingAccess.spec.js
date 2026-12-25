const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { createPlan, deskCan, deskRights, formRights } from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";

// The docs (access-control.md) say New, Save, Submit, Cancel plan and Delete follow the create,
// write, submit, cancel and delete permissions. So the page is compared with Desk's own answer.
test.describe("HR User: Staffing plans, what the role may do", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-11, SP-34: New, the bulk bar and a submitted plan's buttons follow Desk's rights for HR User", async ({
		api,
		seed,
		hiring,
	}) => {
		const base = uniqueName("HRU rights plan");
		const submitted = await createPlan(
			{ seed, hiring, api },
			{ name: `${base} Submitted`, state: "Submitted" }
		);
		const rights = await deskRights(api);
		const form = await formRights(api, submitted.name);

		// Stock HRMS gives HR User read, write, create and submit on a Staffing Plan.
		expect(rights).toMatchObject({ read: true, create: true, write: true, submit: true });
		await staffing.goto(`?q=${encodeURIComponent(base)}`);
		await expect(staffing.newButton).toHaveCount(Number(rights.create));
		// The checkboxes and the bar show because Submit is allowed.
		await expect(staffing.selectAll).toHaveCount(1);
		await staffing.selectPlans(submitted.name);
		await staffing.bulkMenu.click();
		await expect(staffing.bulkItem("Submit")).toHaveCount(Number(rights.submit));
		await expect(staffing.bulkItem("Cancel")).toHaveCount(Number(rights.cancel));
		await expect(staffing.bulkItem("Delete")).toHaveCount(Number(rights.delete));
		await staffing.page.keyboard.press("Escape");

		// The submitted plan opens read only. Cancel Staffing Plan shows only with the cancel right, and
		// a submitted plan has no Delete for anyone.
		await staffing.openRow(submitted.name);
		await expect(staffing.dialog.cancelPlanButton).toHaveCount(Number(form.cancel));
		await expect(staffing.dialog.deleteButton).toHaveCount(0);
		await expect(staffing.dialog.saveButton).toHaveCount(0);
		await expect(staffing.dialog.submitButton).toHaveCount(0);
		await expect(staffing.dialog.vacancies(1)).toBeDisabled();
	});

	test("SP-39: A draft plan has Delete only when HR User may delete it", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		const form = await formRights(api, plan.name);
		expect(form.delete, "the form call and Desk agree").toBe(
			await deskCan(api, "delete", plan.name)
		);
		await staffing.openByLink(plan.name);
		await expect(staffing.dialog.deleteButton).toHaveCount(Number(form.delete));
		await expect(staffing.dialog.submitButton).toHaveCount(Number(form.submit));
		await expect(staffing.dialog.cancelPlanButton).toHaveCount(0);
	});

	test("SP-N09: The server refuses a delete the role has no right to, and keeps the plan", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		const mayDelete = await deskCan(api, "delete", plan.name);
		const answer = await api.callApi("/api/method/frappe.client.delete", {
			method: "POST",
			data: { doctype: "Staffing Plan", name: plan.name },
		});
		expect(answer.ok).toBe(mayDelete);
		expect((await api.getDocument("Staffing Plan", plan.name)) === null).toBe(mayDelete);
	});
});
