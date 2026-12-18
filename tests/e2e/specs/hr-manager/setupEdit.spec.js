const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR Manager: Setup, open and edit a record", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-21: Edit and save on Email Template, Pipeline Template and Interview Type", async ({
		page,
		seed,
	}) => {
		// Each page: open the record, change one field, Save. After a reload the dialog shows the change.
		const cases = [
			["email-template", /^Subject \(required\)/, "E2E subject edited"],
			["pipeline-template", /^Description/, "E2E description edited"],
			["interview-type", /^Description/, "E2E description edited"],
		];
		for (const [key, label, value] of cases) {
			const setup = pageOf(page, key);
			const { name } = await seedRecord(seed, key, "Edit");
			await setup.openByLink(name);
			await setup.dialog.edit(() => setup.dialog.textbox(label).fill(value));
			await setup.dialog.closeButton.click();
			await setup.goto(`?q=${encodeURIComponent(name)}`);
			await setup.openRow(name);
			await expect(setup.dialog.textbox(label)).toHaveValue(value);
			await setup.dialog.closeButton.click();
		}
	});

	test("SU-22: Edit and save on Interview Question and Branch", async ({ page, seed }) => {
		const questions = pageOf(page, "interview-question");
		const { name } = await seedRecord(seed, "interview-question", "Edit question");
		await questions.openByLink(name);
		await questions.dialog.edit(() => questions.dialog.editor("Hints").fill("E2E hint typed"));
		await questions.dialog.closeButton.click();
		// After a reload the saved hint shows in the dialog.
		await questions.goto(`?q=${encodeURIComponent(name)}`);
		await questions.openRow(name);
		await expect(questions.dialog.editor("Hints")).toContainText("E2E hint typed");
		await questions.dialog.closeButton.click();

		// A Branch has one field, its name, which is its ID: there is nothing else to change,
		// so the open record has Save off until the name is typed over.
		const branches = pageOf(page, "branch");
		const branch = await seedRecord(seed, "branch", "Edit branch");
		await branches.openByLink(branch.name);
		await expect(branches.dialog.textbox(branches.entity.nameLabel)).toHaveValue(branch.name);
		await expect(branches.dialog.saveButton).toBeDisabled();
	});

	test("SU-52: Interview Question: type in the Question and in Hints and save", async ({
		page,
		seed,
	}) => {
		// The save request carries the new Question and Desk answers 200, but Desk keeps the old
		// Question: Frappe does not change the field a record is named after. The dialog says "Saved".
		test.fail(
			true,
			"B-NEW-SU2: A Question edited in the dialog is saved but Desk keeps the old text"
		);
		const setup = pageOf(page, "interview-question");
		const { name } = await seedRecord(seed, "interview-question", "What is a regression test");
		await setup.openByLink(name);
		await setup.dialog.edit(async () => {
			const question = setup.dialog.textbox(setup.entity.nameLabel);
			await question.press("End");
			await question.pressSequentially(" edit");
			await setup.dialog.editor("Hints").pressSequentially("hint typed by hand");
		});
		await setup.dialog.closeButton.click();

		// After a reload the dialog shows the saved Question and Hints.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(`${name} edit`);
		await expect(setup.dialog.editor("Hints")).toContainText("hint typed by hand");
	});

	test("SU-53: Interview Question: a saved hint can be cleared", async ({ page, seed, api }) => {
		// BS-04 (Low): clearing the Hints text keeps Save off, so the hint cannot be removed.
		const setup = pageOf(page, "interview-question");
		const { name } = await seedRecord(seed, "interview-question", "Hint to clear");
		await api.updateDocument("Interview Question", name, { hints: "<p>E2E saved hint</p>" });
		await setup.openByLink(name);
		await expect(setup.dialog.editor("Hints")).toContainText("E2E saved hint");

		const hints = setup.dialog.editor("Hints");
		await hints.click();
		await page.keyboard.press("ControlOrMeta+A");
		await page.keyboard.press("Delete");
		await expect(setup.dialog.saveButton).toBeEnabled();
		// Wait for the save to be answered before the page is reloaded, so the save is not cut off.
		const saved = page.waitForResponse((response) =>
			response.url().includes("records.save_record")
		);
		await setup.dialog.saveButton.click();
		await saved;
		await setup.dialog.closeButton.click();

		// After a reload the cleared hint is not in the dialog.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.editor("Hints")).toBeVisible();
		await expect(setup.dialog.editor("Hints")).not.toContainText("E2E saved hint");
	});

	test("SU-45: Email Template: Use HTML shows a code editor and closing changes nothing", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "email-template");
		const { name } = await seedRecord(seed, "email-template", "Use HTML");
		// Kept in Desk: "closing changes nothing" is about the saved record's modified time, which the screen does not show.
		const before = await api.getDocument("Email Template", name);
		await setup.openByLink(name);

		await setup.dialog.checkbox("Use HTML").check();
		// The Response is now a code editor (no rich text toolbar).
		await expect(
			setup.dialog.root.getByRole("group", { name: "Response" }).locator(".cm-editor")
		).toBeVisible();
		await expect(setup.dialog.root.getByRole("button", { name: "Bold" })).toHaveCount(0);
		await setup.dialog.checkbox("Use HTML").uncheck();
		await expect(setup.dialog.root.getByRole("button", { name: "Bold" })).toBeVisible();
		await setup.dialog.closeButton.click();
		await expect(setup.dialog.root).toBeHidden();

		const after = await api.getDocument("Email Template", name);
		expect([after.use_html, after.response_html, after.response, after.modified]).toEqual([
			before.use_html,
			before.response_html,
			before.response,
			before.modified,
		]);
	});

	test("SU-06: Interview Type: the dialog follows Desk and the Evaluation form wizard opens", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "interview-type");
		const { name } = await seedRecord(seed, "interview-type", "Round");
		await api.updateDocument("Interview Type", name, { description: "E2E round description" });
		const desk = await api.getDocument("Interview Type", name);

		await setup.openByLink(name);
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(
			desk.interview_type_name
		);
		await expect(setup.dialog.textbox(/^Description/)).toHaveValue("E2E round description");
		await setup.dialog.closeButton.click();
		await expect(setup.dialog.root).toBeHidden();

		await setup.search(name);
		await setup.row(name).getByRole("button", { name: "Evaluation form" }).click();
		const wizard = page.getByRole("dialog", { name: "Set up the evaluation form" });
		await expect(wizard).toBeVisible();
		await expect(wizard.getByText(name)).toBeVisible();
		await expect(
			wizard.getByRole("list", { name: "Steps" }).getByRole("listitem")
		).toHaveCount(3);
	});

	test("SU-07: Interview Pipeline Template: the stages table follows Desk", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "pipeline-template");
		const { name, stage } = await seedRecord(seed, "pipeline-template", "Stages");
		// The template was made with one stage (checked in Desk), so the table has one stage row.
		const desk = await api.getDocument("Interview Pipeline Template", name);
		expect(desk.stages.map((row) => row.stage)).toEqual([stage]);

		await setup.openByLink(name);
		const table = setup.dialog.root.getByRole("table", { name: "Stages" });
		// The header row, then the one stage row the template was made with.
		await expect(table.getByRole("row")).toHaveCount(2);
		await expect(table.getByRole("button", { name: stage, exact: true })).toBeVisible();
	});

	test("SU-08: Email Template: each field appears once in the dialog (BS-01)", async ({
		page,
		seed,
	}) => {
		const setup = pageOf(page, "email-template");
		const { name } = await seedRecord(seed, "email-template", "Fields once");
		await setup.openByLink(name);

		// Desk's form lists reference_doctype twice (a custom field repeats it). The dialog shows it once.
		await expect(setup.dialog.checkbox("Enabled")).toHaveCount(1);
		await expect(
			setup.dialog.root.getByRole("button", { name: "Doctype", exact: true })
		).toHaveCount(1);
		await expect(setup.dialog.root.getByRole("checkbox", { name: "Use HTML" })).toHaveCount(1);
		await expect(setup.dialog.root.getByRole("textbox", { name: /^Subject/ })).toHaveCount(1);
		expect(name).toBeTruthy();
	});
});
