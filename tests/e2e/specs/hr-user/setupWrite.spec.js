const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";
import { uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR User: Setup, create and edit", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-24: Create and edit on Branch, Designation, Interview Type and Rejection Reason", async ({
		page,
		seed,
		api,
	}) => {
		test.slow();
		// Branch: a name that exists is refused, a new name is saved.
		const branches = pageOf(page, "branch");
		const taken = (await seedRecord(seed, "branch", "Taken")).name;
		const branch = uniqueName("HRU Branch");
		seed.track("Branch", branch);
		await branches.goto();
		await branches.openNew();
		await branches.dialog.textbox(branches.entity.nameLabel).fill(taken);
		await branches.dialog.createButton.click();
		await expect(branches.shell.toasts).toContainText("already exists");
		await branches.dialog.textbox(branches.entity.nameLabel).fill(branch);
		await branches.dialog.createButton.click();
		await expect(branches.dialog.title).toHaveText(branch);
		await expect.poll(() => api.getDocument("Branch", branch)).toMatchObject({ branch });

		// Designation: saved as typed.
		const designations = pageOf(page, "designation");
		const designation = uniqueName("HRU Designation");
		seed.track("Designation", designation);
		await designations.goto();
		await designations.openNew();
		await designations.dialog.textbox(designations.entity.nameLabel).fill(designation);
		await designations.dialog.createButton.click();
		await expect(designations.dialog.title).toHaveText(designation);
		await expect
			.poll(() => api.getDocument("Designation", designation))
			.toMatchObject({ designation_name: designation });

		// Interview Type: created, then a description is saved.
		const types = pageOf(page, "interview-type");
		const type = uniqueName("HRU Round");
		seed.track("Interview Type", type);
		await types.goto();
		await types.openNew();
		await types.dialog.textbox(types.entity.nameLabel).fill(type);
		await types.dialog.createButton.click();
		await expect(types.dialog.title).toHaveText(type);
		await types.dialog.edit(() =>
			types.dialog.textbox(/^Description/).fill("E2E round notes")
		);
		await expect
			.poll(async () => (await api.getDocument("Interview Type", type)).description)
			.toBe("E2E round notes");

		// Rejection Reason: spaces are refused, a good name is saved, Talent pool is saved.
		const reasons = pageOf(page, "rejection-reason");
		const reason = uniqueName("HRU Reason & Co");
		seed.track("Rejection Reason", reason);
		await reasons.goto();
		await reasons.openNew();
		await reasons.dialog.textbox(reasons.entity.nameLabel).fill("   ");
		await reasons.dialog.createButton.click();
		await expect(reasons.shell.toasts).toContainText("Reason is required");
		await reasons.dialog.textbox(reasons.entity.nameLabel).fill(reason);
		await reasons.dialog.createButton.click();
		await expect(reasons.dialog.title).toHaveText(reason);
		await reasons.dialog.edit(() => reasons.dialog.checkbox("Talent pool").check());
		await expect
			.poll(async () => (await api.getDocument("Rejection Reason", reason)).talent_pool)
			.toBe(1);
	});

	test("SU-34: Designation: edit and save a description", async ({ page, seed, api }) => {
		const setup = pageOf(page, "designation");
		const { name } = await seedRecord(seed, "designation", "Describe");
		await setup.openByLink(name);
		await setup.dialog.edit(() =>
			setup.dialog.textbox(/^Description/).fill("E2E designation text")
		);
		await expect
			.poll(async () => (await api.getDocument("Designation", name)).description)
			.toBe("E2E designation text");
	});

	test("SU-37: Interview Type: an empty name is refused, an empty question row is dropped", async ({
		page,
		seed,
		api,
	}) => {
		// The name is not marked required on this form, so Create stays on and the server refuses.
		const setup = pageOf(page, "interview-type");
		const name = uniqueName("HRU Round Two");
		seed.track("Interview Type", name);
		await setup.goto();
		await setup.openNew();
		await expect(setup.dialog.createButton).toBeEnabled();
		await setup.dialog.createButton.click();
		await expect(setup.shell.toasts).toContainText(/required/i);
		await expect(setup.dialog.title).toHaveText("New Interview Type");

		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.root.getByRole("button", { name: "Add row" }).click();
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		await expect
			.poll(async () => (await api.getDocument("Interview Type", name)).custom_nh_questions)
			.toEqual([]);
	});

	test("SU-42: Email Template: each field appears once for the HR User (BS-01)", async ({
		page,
		seed,
	}) => {
		const setup = pageOf(page, "email-template");
		const { name } = await seedRecord(seed, "email-template", "Once", { role: "hr-manager" });
		await setup.openByLink(name);

		// HR User may not see the fields that only HR Manager reads (Enabled, Doctype), so each
		// is there once at most. The form is loaded when its Subject shows.
		await expect(setup.dialog.textbox(/^Subject/)).toBeVisible();
		expect(await setup.dialog.checkbox("Enabled").count()).toBeLessThanOrEqual(1);
		expect(
			await setup.dialog.root.getByRole("button", { name: "Doctype", exact: true }).count()
		).toBeLessThanOrEqual(1);
		await expect(setup.dialog.textbox(/^Subject/)).toHaveCount(1);
	});

	test("SU-64: A Designation is deleted for good from its dialog", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "designation");
		const name = uniqueName("HRU Delete Designation");
		seed.track("Designation", name);
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		await expect.poll(() => api.getDocument("Designation", name)).not.toBeNull();
		await setup.dialog.closeButton.click();

		await setup.openRow(name);
		await setup.dialog.deleteButton.click();
		await expect(setup.dialog.deleteQuestion(name)).toBeVisible();
		await setup.dialog.deleteButton.click();
		await expect(setup.dialog.root).toBeHidden();
		await expect.poll(() => api.getDocument("Designation", name)).toBeNull();
		await expect(setup.row(name)).toHaveCount(0);
	});

	test("SU-65: A Designation that another record uses is refused and kept, then deleted", async ({
		page,
		seed,
		api,
	}) => {
		// An Interview Type links the Designation (a job would too, with the same refusal).
		const setup = pageOf(page, "designation");
		const designation = (await seedRecord(seed, "designation", "In use")).name;
		const type = await seed.create("Interview Type", {
			interview_type_name: uniqueName("Uses a designation"),
			designation,
		});
		await setup.openByLink(designation);
		await setup.dialog.deleteButton.click();
		await setup.dialog.deleteButton.click();

		await expect(setup.shell.toasts).toContainText("linked");
		expect(await api.getDocument("Designation", designation)).not.toBeNull();
		await expect(setup.dialog.deleteQuestion(designation)).toBeVisible();

		// Once nothing links it, the same Delete works.
		await api.updateDocument("Interview Type", type.name, { designation: null });
		await setup.dialog.deleteButton.click();
		await expect(setup.dialog.root).toBeHidden();
		await expect.poll(() => api.getDocument("Designation", designation)).toBeNull();
	});
});
