import { expect } from "@playwright/test";
import { SetupPage } from "../pageObjects/setupPage";
import { gates } from "../utils/gates";
import { deskRights, setupPage } from "./setupData";

// Helpers of the planning and setup flows (flowsPlanning.spec.js). Builders live in hiringData.js.

/** The Setup page of a key ("skill", "interview-type"). */
export const setupOf = (page, key) => new SetupPage(page, setupPage(key));

/**
 * Makes a record on its Setup page the way a person does: New, the name, Create. The record is
 * tracked for the cleanup at once, so it is deleted when the test ends. `role` is who deletes it.
 */
export const createInSetup = async ({ page, seed }, key, name, role = "hr-manager") => {
	const setup = setupOf(page, key);
	await setup.goto();
	await setup.openNew();
	await setup.dialog.create(setup.entity, name);
	await expect(setup.dialog.title).toHaveText(name);
	await seed.trackWhere(setup.entity.doctype, [["name", "=", name]], { role });
	await setup.dialog.closeButton.click();
	return setup;
};

/** True when this site lets HR Manager make a Designation (stock HRMS does, the shared site does not). */
export const managerMakesDesignations = async (api) =>
	(await deskRights(api, "Designation", ["create"])).create;

/**
 * A Designation. Made on the Setup page when Desk lets HR Manager create one, else by the
 * Administrator (the page then has to list it, which the test checks the same way).
 */
export const createDesignation = async (ctx, name) => {
	if (await managerMakesDesignations(ctx.api)) {
		await createInSetup(ctx, "designation", name, gates.admin.ok ? "admin" : "hr-manager");
		return;
	}
	await ctx.seed.create("Designation", { designation_name: name }, { role: "admin" });
};
