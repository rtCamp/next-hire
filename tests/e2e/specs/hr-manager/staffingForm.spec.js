const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import {
	createDesignation,
	createPlan,
	dateIn,
	deskCan,
	formRights,
	plansNamed,
} from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Staffing plan form", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test(
		"SP-05: Create a plan: the required fields, and the server refuses a negative vacancy",
		{ tag: "@pr" },
		async ({ page, api, seed }) => {
			const designation = await createDesignation({ seed, api });
			const name = uniqueName("Created plan");
			const { dialog } = staffing;

			await staffing.goto();
			await staffing.newButton.click();
			await dialog.waitForNewForm();

			// Create stays disabled while a required field is empty, and the hint names the fields.
			await expect(dialog.createButton).toBeDisabled();
			await expect(dialog.hint).toContainText("Required:");
			await dialog.nameBox.fill(name);
			await dialog.setDate(dialog.fromDate, await dateIn(api, 30));
			await dialog.setDate(dialog.toDate, await dateIn(api, 120));
			await expect(dialog.createButton).toBeDisabled();
			await expect(dialog.hint).toHaveText("Required: Staffing Details");

			// A negative vacancy passes the form. HRMS refuses it with its own message.
			await dialog.addRow();
			await dialog.pickDesignation(1, designation);
			await dialog.vacancies(1).fill("-1");
			await expect(dialog.createButton).toBeEnabled();
			const refused = await dialog.trySave(dialog.createButton);
			expect(refused.ok()).toBe(false);
			await expect(staffing.shell.toast(/Subsidiary companies/)).toBeVisible();
			// The dialog stays open with its values, and nothing was saved.
			await expect(dialog.nameBox).toHaveValue(name);
			await expect(dialog.createButton).toBeEnabled();
			expect(await plansNamed(api, name)).toEqual([]);

			// A valid vacancy saves the plan as a draft.
			await dialog.vacancies(1).fill("3");
			const saved = await dialog.trySave(dialog.createButton);
			expect(saved.ok()).toBe(true);
			await seed.trackWhere("Staffing Plan", [["name", "=", name]]);
			await expect(dialog.title).toHaveText(name);
			// After a reload the plan is a draft with the designation and its vacancies.
			await staffing.openByLink(name);
			await expect(dialog.submitButton).toBeVisible();
			await expect(dialog.root.getByText(designation, { exact: true })).toBeVisible();
			await expect(dialog.vacancies(1)).toHaveValue("3");
			// Number Of Positions is the vacancies plus the current employees, which a new designation has none of.
			await expect(dialog.positions(1)).toHaveValue("3");
			await expect(page).not.toHaveURL(/open=/);
			await expect(dialog.submitButton).toBeVisible();
		}
	);

	test(
		"SP-06: Submit makes a plan read only, and Cancel asks first",
		{ tag: "@pr" },
		async ({ page, api, seed, hiring }) => {
			const plan = await createPlan({ seed, hiring, api });
			const { dialog } = staffing;
			await staffing.openByLink(plan.name);
			await expect(dialog.vacancies(1)).toBeEnabled();
			await expect(dialog.cancelPlanButton).toHaveCount(0);

			// Submit asks first. Keep it leaves the plan a draft.
			const prompt = `Submit ${plan.name}? It can then only be cancelled, not changed.`;
			await dialog.submitButton.click();
			await expect(dialog.root.getByText(prompt)).toBeVisible();
			await dialog.keepIt.click();
			await expect(dialog.root.getByText(prompt)).toHaveCount(0);
			// A reload shows the plan still a draft: Submit is offered and the vacancy can change.
			await staffing.openByLink(plan.name);
			await expect(dialog.submitButton).toBeVisible();
			await expect(dialog.vacancies(1)).toBeEnabled();

			// The confirm button of the footer is also named Submit.
			await dialog.submitButton.click();
			await dialog.submitButton.click();
			await staffing.openByLink(plan.name);
			// Read only: no Save or Submit, the fields are disabled, and Cancel Staffing Plan is offered.
			await expect(dialog.cancelPlanButton).toBeVisible();
			await expect(dialog.submitButton).toHaveCount(0);
			await expect(dialog.saveButton).toHaveCount(0);
			await expect(dialog.vacancies(1)).toBeDisabled();
			await expect(dialog.root.getByText("Submitted", { exact: true })).toBeVisible();

			// Cancel asks first. Keep it leaves the plan submitted.
			await dialog.cancelPlanButton.click();
			await expect(dialog.root.getByText(`Cancel ${plan.name}?`)).toBeVisible();
			await dialog.keepIt.click();
			await expect(dialog.root.getByText(`Cancel ${plan.name}?`)).toHaveCount(0);
			// A reload shows the plan still submitted: Cancel Staffing Plan is offered.
			await staffing.openByLink(plan.name);
			await expect(dialog.cancelPlanButton).toBeVisible();

			await dialog.cancelPlanButton.click();
			await dialog.cancelIt.click();
			// The plan is opened again only after Desk has it cancelled: docstatus 2.
			await expect
				.poll(async () => (await api.getDocument("Staffing Plan", plan.name)).docstatus)
				.toBe(2);
			await staffing.openByLink(plan.name);
			await expect(dialog.root.getByText("Cancelled", { exact: true })).toBeVisible();
			await expect(dialog.cancelPlanButton).toHaveCount(0);
			await expect(dialog.saveButton).toHaveCount(0);
			await expect(page).not.toHaveURL(/open=/);
		}
	);

	test("SP-32: Change the company of a draft plan and save: the rows stay", async ({
		api,
		seed,
		hiring,
	}) => {
		const { company } = await hiring.masters();
		const companies = (await api.getDocList("Company", [], { fields: ["name"] })).map(
			(row) => row.name
		);
		const other = companies.find((name) => name !== company);
		test.skip(!other, "needs a second Company on the site");
		const plan = await createPlan({ seed, hiring, api });
		const { dialog } = staffing;

		await staffing.openByLink(plan.name);
		await dialog.pick(dialog.company, other);
		await expect(dialog.company).toHaveText(other);
		await dialog.save();
		await expect
			.poll(async () => (await api.getDocument("Staffing Plan", plan.name)).company)
			.toBe(other);
		const saved = await api.getDocument("Staffing Plan", plan.name);
		expect(saved.staffing_details.map((row) => row.designation)).toEqual(
			plan.staffing_details.map((row) => row.designation)
		);
	});

	test("SP-41: What HR Manager may do with a draft plan", async ({ api, seed, hiring }) => {
		const plan = await createPlan({ seed, hiring, api });
		// The form call and Desk agree: HR Manager may write, submit and delete a draft, and not cancel it.
		expect(await formRights(api, plan.name)).toEqual({
			write: true,
			delete: true,
			submit: true,
			cancel: false,
			docstatus: 0,
		});
		for (const kind of ["read", "create", "write", "delete", "submit"]) {
			expect(await deskCan(api, kind, plan.name), `Desk: ${kind}`).toBe(true);
		}
		// The dialog offers what the form call says.
		await staffing.openByLink(plan.name);
		await expect(staffing.dialog.deleteButton).toBeVisible();
		await expect(staffing.dialog.submitButton).toBeVisible();
		await expect(staffing.dialog.cancelPlanButton).toHaveCount(0);
	});

	test("SP-N04: A plan with no designation row, an end before the start and a duplicate name are refused", async ({
		api,
		seed,
		hiring,
	}) => {
		const taken = await createPlan({ seed, hiring, api });
		const designation = await createDesignation({ seed, api });
		const name = uniqueName("Refused plan");
		const { dialog } = staffing;
		await staffing.goto();
		await staffing.newButton.click();
		await dialog.waitForNewForm();

		// An empty row is dropped by the server, so the plan has no rows: refused, nothing saved.
		await dialog.nameBox.fill(name);
		await dialog.setDate(dialog.fromDate, await dateIn(api, 30));
		await dialog.setDate(dialog.toDate, await dateIn(api, 120));
		await dialog.addRow();
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(false);
		expect(await plansNamed(api, name)).toEqual([]);

		// To Date before From Date.
		await dialog.pickDesignation(1, designation);
		await dialog.vacancies(1).fill("1");
		await dialog.setDate(dialog.toDate, await dateIn(api, 10));
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(false);
		await expect(
			staffing.shell.toast(/From Date cannot be greater than To Date/)
		).toBeVisible();
		expect(await plansNamed(api, name)).toEqual([]);

		// A name that is already taken.
		await dialog.setDate(dialog.toDate, await dateIn(api, 120));
		await dialog.nameBox.fill(taken.name);
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(false);
		expect(await plansNamed(api, taken.name)).toHaveLength(1);
	});

	test("SP-N14: A double click on Create saves one plan", async ({ api, seed }) => {
		const designation = await createDesignation({ seed, api });
		const name = uniqueName("Double click plan");
		const { dialog } = staffing;
		await staffing.goto();
		await staffing.newButton.click();
		await dialog.waitForNewForm();
		await dialog.fillNew({
			name,
			from: await dateIn(api, 30),
			to: await dateIn(api, 120),
			rows: [{ designation, vacancies: 1 }],
		});
		const saves = [];
		staffing.page.on("response", (response) => {
			if (response.url().includes("records.save_record")) saves.push(response.status());
		});
		await dialog.createButton.dblclick();
		await expect.poll(() => saves.length, { timeout: scaleTimeout(15000) }).toBeGreaterThan(0);
		await seed.trackWhere("Staffing Plan", [["name", "=", name]]);
		// The second click finds a plan with that name (or a button that is busy): one plan exists.
		await expect
			.poll(async () => (await plansNamed(api, name)).length, {
				timeout: scaleTimeout(15000),
			})
			.toBe(1);
	});

	test("SP-N15: A plan name over 140 characters is refused and nothing is saved", async ({
		api,
		seed,
	}) => {
		const designation = await createDesignation({ seed, api });
		const name = `${uniqueName("Long name")} ${"x".repeat(150)}`;
		const { dialog } = staffing;
		await staffing.goto();
		await staffing.newButton.click();
		await dialog.waitForNewForm();
		await dialog.fillNew({
			name,
			from: await dateIn(api, 30),
			to: await dateIn(api, 120),
			rows: [{ designation, vacancies: 1 }],
		});
		expect((await dialog.trySave(dialog.createButton)).ok()).toBe(false);
		expect(await plansNamed(api, name.slice(0, 140))).toEqual([]);
		await expect(dialog.nameBox).toHaveValue(name);
	});
});
