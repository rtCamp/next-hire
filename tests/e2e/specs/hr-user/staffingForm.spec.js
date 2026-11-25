const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import {
	createDesignation,
	createPlan,
	expectDocstatus,
	dateIn,
	deskCan,
	plansNamed,
} from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";

test.describe("HR User: Staffing plan form", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-10: Create and submit a plan as HR User, and a negative vacancy on a draft is refused", async ({
		api,
		seed,
		hiring,
	}) => {
		const designation = await createDesignation({ seed, api });
		const name = uniqueName("HRU plan");
		const { dialog } = staffing;
		await staffing.goto();
		await staffing.newButton.click();
		await dialog.waitForNewForm();
		await dialog.fillNew({
			name,
			from: await dateIn(api, 30),
			to: await dateIn(api, 120),
			rows: [{ designation, vacancies: 3 }],
		});
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(true);
		await seed.trackWhere("Staffing Plan", [["name", "=", name]]);
		await expect(dialog.submitButton).toBeVisible();
		// Submit asks first: the footer then shows a second button, also named Submit.
		await dialog.submitButton.click();
		await expect(dialog.root.getByText(`Submit ${name}?`)).toBeVisible();
		await dialog.submitButton.click();
		await expectDocstatus(api, name, 1);

		// A draft: the server refuses a negative vacancy and keeps the saved one.
		const draft = await createPlan({ seed, hiring, api }, { vacancies: 2 });
		await staffing.openByLink(draft.name);
		await dialog.vacancies(1).fill("-1");
		expect((await dialog.trySave(dialog.saveButton)).ok()).toBe(false);
		const kept = await api.getDocument("Staffing Plan", draft.name);
		expect(kept.staffing_details.map((row) => row.vacancies)).toEqual([2]);
	});

	test("SP-16: Edit and save a draft plan: Number Of Positions follows, and Submit is offered", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api }, { vacancies: 2 });
		const { dialog } = staffing;
		await staffing.openByLink(plan.name);
		await expect(dialog.submitButton).toBeVisible();
		for (const vacancies of [3, 2]) {
			await dialog.vacancies(1).fill(String(vacancies));
			await expect(dialog.hint).toHaveText("Unsaved changes");
			await dialog.save();
			await expect
				.poll(
					async () =>
						(
							await api.getDocument("Staffing Plan", plan.name)
						).staffing_details[0].vacancies
				)
				.toBe(vacancies);
			// A new designation has no employees, so the positions are the vacancies.
			await expect(dialog.positions(1)).toHaveValue(String(vacancies));
			await expect(dialog.submitButton).toBeVisible();
		}
	});

	test("SP-18, SP-N08: A plan with an empty row, or no designation, is refused and not saved", async ({
		api,
		seed,
	}) => {
		const designation = await createDesignation({ seed, api });
		const name = uniqueName("HRU empty row");
		const { dialog } = staffing;
		await staffing.goto();
		await staffing.newButton.click();
		await dialog.waitForNewForm();
		await dialog.nameBox.fill(name);
		await dialog.setDate(dialog.fromDate, await dateIn(api, 60));
		await dialog.setDate(dialog.toDate, await dateIn(api, 150));
		await dialog.addRow();
		// The row is empty: the server drops it, so the plan has no rows.
		await expect(dialog.createButton).toBeEnabled();
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(false);
		expect(await plansNamed(api, name)).toEqual([]);

		// A row with vacancies but no designation: the form marks the designation required, so Create waits.
		await dialog.vacancies(1).fill("2");
		await expect(dialog.createButton).toBeDisabled();
		await expect(dialog.hint).toContainText("Designation");
		expect(await plansNamed(api, name)).toEqual([]);

		// With its designation the same form saves.
		await dialog.pickDesignation(1, designation);
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(true);
		await seed.trackWhere("Staffing Plan", [["name", "=", name]]);
		expect(await plansNamed(api, name)).toHaveLength(1);
	});

	test("SP-19: Create a plan with a designation and vacancies: a Draft shows in the list", async ({
		page,
		api,
		seed,
	}) => {
		const designation = await createDesignation({ seed, api });
		const name = uniqueName("HRU new plan");
		const { dialog } = staffing;
		await staffing.goto();
		await staffing.newButton.click();
		await dialog.waitForNewForm();
		await dialog.nameBox.fill(name);
		await dialog.setDate(dialog.fromDate, await dateIn(api, 60));
		await dialog.setDate(dialog.toDate, await dateIn(api, 150));
		await dialog.addRow();

		// The picker offers "Create a new Designation" to whoever may create one, as Desk says.
		await dialog.designationButton(1).click();
		await expect(page.getByRole("option", { name: /^Create a new Designation/ })).toHaveCount(
			Number(await deskCan(api, "create", "", "Designation"))
		);
		await page.keyboard.press("Escape");
		await dialog.pickDesignation(1, designation);
		await dialog.vacancies(1).fill("2");
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(true);
		await seed.trackWhere("Staffing Plan", [["name", "=", name]]);

		// The list shows the plan: Positions are the vacancies (the dialog's Number Of Positions adds the employees).
		await dialog.closeButton.click();
		await staffing.goto(`?q=${encodeURIComponent(name)}`);
		const [row] = await staffing.rows();
		expect(row).toMatchObject({
			name,
			designations: designation,
			positions: "2",
			status: "Draft",
		});
	});

	test("SP-20: A To Date before the From Date is refused, a valid one is saved", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		const { dialog } = staffing;
		await staffing.openByLink(plan.name);

		await dialog.setDate(dialog.toDate, await dateIn(api, -60));
		expect((await dialog.trySave(dialog.saveButton)).ok()).toBe(false);
		await expect(
			staffing.shell.toast(/From Date cannot be greater than To Date/)
		).toBeVisible();
		expect((await api.getDocument("Staffing Plan", plan.name)).to_date).toBe(plan.to_date);

		const valid = await dateIn(api, 200);
		await dialog.setDate(dialog.toDate, valid);
		await dialog.save();
		await expect
			.poll(async () => (await api.getDocument("Staffing Plan", plan.name)).to_date)
			.toBe(valid);
	});

	test("SP-22: Change the Department of a draft plan: it is saved and the rows stay", async ({
		api,
		seed,
		hiring,
	}) => {
		const { department } = await hiring.masters();
		const plan = await createPlan({ seed, hiring, api });
		const { dialog } = staffing;
		await staffing.openByLink(plan.name);
		await dialog.pick(dialog.department, department);
		await expect(dialog.department).toHaveText(department);
		await dialog.save();
		await expect
			.poll(async () => (await api.getDocument("Staffing Plan", plan.name)).department)
			.toBe(department);
		const saved = await api.getDocument("Staffing Plan", plan.name);
		expect(saved.staffing_details.map((row) => row.designation)).toEqual(
			plan.staffing_details.map((row) => row.designation)
		);
	});
});
