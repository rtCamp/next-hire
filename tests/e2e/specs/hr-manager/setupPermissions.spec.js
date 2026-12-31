const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import {
	CORE_PAGES,
	SETUP_PAGES,
	deskRights,
	seedRecord,
	setupPage,
} from "../../helpers/setupData";
import { gates } from "../../utils/gates";
import { uniqueName } from "../../utils/names";

test.describe("HR Manager: Setup, what the role may do", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test(
		"SU-03, SU-60: New and the row checkboxes follow Desk's rights on each page",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			// The checkboxes follow the delete right of the eight core pages. The two Appointment
			// pages only get the New check: the app reads their delete right from the role list,
			// and Desk adds its own check for each record, so there is no single right to compare.
			for (const entity of CORE_PAGES) {
				const setup = new SetupPage(page, entity);
				const rights = await deskRights(api, entity.doctype);
				await setup.goto();
				await expect(setup.newButton, `${entity.doctype}: New`).toHaveCount(
					Number(rights.create)
				);
				await expect(setup.selectAll, `${entity.doctype}: Select all`).toHaveCount(
					Number(rights.delete)
				);
			}
			for (const entity of SETUP_PAGES.filter((entry) => !CORE_PAGES.includes(entry))) {
				const setup = new SetupPage(page, entity);
				const rights = await deskRights(api, entity.doctype, ["create"]);
				await setup.goto();
				await expect(setup.newButton, `${entity.doctype}: New`).toHaveCount(
					Number(rights.create)
				);
			}
		}
	);

	test("SU-09: Designation shows Save and Delete only as far as Desk's rights allow", async ({
		page,
		seed,
		api,
	}) => {
		// On the shared site HR Manager can only read Designation (Staffing Plans pick them), so
		// the dialog has no Save and no Delete and Desk refuses the writes. The stock rights differ
		// by site, so the expectation is Desk's own answer. The record comes from the Administrator.
		test.skip(!gates.admin.ok, gates.admin.why);
		const setup = new SetupPage(page, setupPage("designation"));
		const rights = await deskRights(api, "Designation", ["create", "write", "delete"]);
		const { name } = await seedRecord(seed, "designation", "Read only", { role: "admin" });

		await setup.openByLink(name);
		await expect(setup.dialog.saveButton).toHaveCount(Number(rights.write));
		await expect(setup.dialog.deleteButton).toHaveCount(Number(rights.delete));
		// The name of a saved record is locked, so the box that follows write is the Description.
		await expect(setup.dialog.textbox(/^Description/)).toBeEnabled({
			enabled: rights.write,
		});
		await setup.dialog.closeButton.click();
		await expect(setup.newButton).toHaveCount(Number(rights.create));

		// Desk answers the same three writes the way the rights say: 403 when refused.
		const other = uniqueName("Refused");
		seed.track("Designation", other, "admin");
		const create = await api.callApi("/api/resource/Designation", {
			method: "POST",
			data: { designation_name: other },
		});
		const edit = await api.callApi(`/api/resource/Designation/${encodeURIComponent(name)}`, {
			method: "PUT",
			data: { description: "E2E must not save" },
		});
		expect([create.ok, edit.ok]).toEqual([rights.create, rights.write]);
	});
});
