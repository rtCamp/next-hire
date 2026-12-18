const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";
import { uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR Manager: Setup, create a record", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-04: Rejection Reason: create, save and search", async ({ page, seed, api }) => {
		const setup = pageOf(page, "rejection-reason");
		const taken = (await seedRecord(seed, "rejection-reason", "Taken Reason")).name;
		const name = uniqueName("Talent Reason & Co");
		seed.track("Rejection Reason", name);
		await setup.goto();
		await setup.openNew();
		const reason = setup.dialog.textbox(/^Reason \(required\)/);

		// Empty: Create is off and the form says what is missing.
		await expect(setup.dialog.createButton).toBeDisabled();
		await expect(setup.dialog.hint).toHaveText("Required: Reason");

		// Only spaces, a name that exists and an HTML name are each refused by the server.
		for (const [text, refusal] of [
			["   ", "Reason is required"],
			[taken, "already exists"],
			["<b>E2E html</b>", "special characters"],
		]) {
			await reason.fill(text);
			await setup.dialog.createButton.click();
			await expect(setup.shell.toasts).toContainText(refusal);
			await expect(setup.dialog.title).toHaveText("New Rejection Reason");
		}
		expect(await api.getDocument("Rejection Reason", "<b>E2E html</b>")).toBeNull();

		// A good name is saved as typed.
		await reason.fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved name is in the dialog, with Talent pool off.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(/^Reason \(required\)/)).toHaveValue(name);
		await expect(setup.dialog.checkbox("Talent pool")).not.toBeChecked();

		// Tick Talent pool and Save; after a reload the box is ticked.
		await setup.dialog.checkbox("Talent pool").check();
		const saved = page.waitForResponse((response) =>
			response.url().includes("records.save_record")
		);
		await setup.dialog.saveButton.click();
		await saved;
		await setup.dialog.closeButton.click();
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.checkbox("Talent pool")).toBeChecked();
		await setup.dialog.closeButton.click();

		// Search finds it by a word of its name, and the count equals Desk's.
		await setup.search("Talent Reason");
		await expect(setup.row(name)).toBeVisible();
		await expect
			.poll(
				async () =>
					(await setup.total()) -
					(await api.getCount("Rejection Reason", [["name", "like", "%Talent Reason%"]]))
			)
			.toBe(0);
	});

	test("SU-13: Branch: create stays off until Branch is filled", async ({ page, seed }) => {
		const setup = pageOf(page, "branch");
		const name = uniqueName("Branch");
		seed.track("Branch", name);
		await setup.goto();
		await setup.openNew();

		await expect(setup.dialog.createButton).toBeDisabled();
		await expect(setup.dialog.hint).toHaveText("Required: Branch");

		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await expect(setup.dialog.createButton).toBeEnabled();
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved record opens with its name.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
	});

	test("SU-14: Interview Question: the Question is required and is saved as typed", async ({
		page,
		seed,
	}) => {
		const setup = pageOf(page, "interview-question");
		const name = uniqueName("Question: what is a test?");
		seed.track("Interview Question", name);
		await setup.goto();
		await setup.openNew();

		await expect(setup.dialog.createButton).toBeDisabled();
		await expect(setup.dialog.hint).toHaveText("Required: Question");

		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved Question is in the dialog.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
	});

	test("SU-15: Interview Type: create it and walk the Evaluation form wizard", async ({
		page,
		seed,
	}) => {
		const setup = pageOf(page, "interview-type");
		const name = uniqueName("Round");
		seed.track("Interview Type", name);
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		await setup.dialog.closeButton.click();
		// After a reload the new record is in the list.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await expect(setup.row(name)).toBeVisible();

		// The wizard goes Skills, Questions, Review. It needs two to five skills, taken from
		// the first two the site offers, so no skill name is fixed.
		await setup.search(name);
		await setup.row(name).getByRole("button", { name: "Evaluation form" }).click();
		const wizard = page.getByRole("dialog", { name: "Set up the evaluation form" });
		await expect(wizard).toBeVisible();
		await expect(wizard.getByRole("button", { name: "Skills" })).toBeVisible();
		await expect(wizard.getByRole("button", { name: /Next: Questions/ })).toBeDisabled();
		await wizard.getByRole("checkbox").nth(0).check();
		await wizard.getByRole("checkbox").nth(1).check();
		await expect(wizard.getByText("2 skills selected")).toBeVisible();
		await wizard.getByRole("button", { name: /Next: Questions/ }).click();
		await expect(wizard.getByRole("navigation", { name: "Skills you picked" })).toBeVisible();
		await wizard.getByRole("button", { name: /^Next: Review/ }).click();
		await expect(wizard.getByRole("button", { name: "Save form" })).toBeVisible();
		await wizard.getByRole("button", { name: "Back" }).click();
		await expect(wizard.getByRole("navigation", { name: "Skills you picked" })).toBeVisible();
	});

	test("SU-16: Interview Pipeline Template: Template Name and Stages are required", async ({
		page,
		seed,
	}) => {
		const setup = pageOf(page, "pipeline-template");
		const stage = (await seed.create("Interview Stage", { stage_name: uniqueName("Stage") }))
			.name;
		const name = uniqueName("Pipeline");
		seed.track("Interview Pipeline Template", name);
		await setup.goto();
		await setup.openNew();

		await expect(setup.dialog.createButton).toBeDisabled();
		await expect(setup.dialog.hint).toHaveText("Required: Template Name, Stages");
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await expect(setup.dialog.hint).toHaveText("Required: Stages");
		await expect(setup.dialog.createButton).toBeDisabled();

		await setup.dialog.pickStage(stage);
		await expect(setup.dialog.createButton).toBeEnabled();
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved template has the one stage that was picked.
		await setup.dialog.closeButton.click();
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		const table = setup.dialog.root.getByRole("table", { name: "Stages" });
		await expect(table.getByRole("row")).toHaveCount(2);
		await expect(table.getByRole("button", { name: stage, exact: true })).toBeVisible();
	});

	test("SU-17: Email Template: Subject and Response are required, then it is saved", async ({
		page,
		seed,
	}) => {
		const setup = pageOf(page, "email-template");
		const name = uniqueName("Template");
		seed.track("Email Template", name);
		await setup.goto();
		await setup.openNew();

		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await expect(setup.dialog.hint).toHaveText("Required: Subject, Response");
		await expect(setup.dialog.createButton).toBeDisabled();
		await setup.dialog.textbox(/^Subject \(required\)/).fill(`${name} subject`);
		await expect(setup.dialog.hint).toHaveText("Required: Response");
		await expect(setup.dialog.createButton).toBeDisabled();
		await setup.dialog.editor(/^Response/).fill("Hello from E2E");
		await expect(setup.dialog.createButton).toBeEnabled();

		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved Subject and Response are in the dialog.
		await setup.dialog.closeButton.click();
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(/^Subject \(required\)/)).toHaveValue(`${name} subject`);
		await expect(setup.dialog.editor(/^Response/)).toContainText("Hello from E2E");
	});
});
