const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";
import { uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

// A server answer in the shape the app turns into a toast or an error message.
const refusal = (message) => ({
	status: 417,
	contentType: "application/json",
	body: JSON.stringify({
		exc_type: "ValidationError",
		_server_messages: JSON.stringify([JSON.stringify({ message })]),
	}),
});

test.describe("HR Manager: Setup, what a person can get wrong", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-N01: A required field keeps Create off and the form says what is missing", async ({
		page,
	}) => {
		const hints = [
			["branch", "Required: Branch"],
			["interview-question", "Required: Question"],
			["pipeline-template", "Required: Template Name, Stages"],
			["email-template", "Required: Subject, Response"],
			["rejection-reason", "Required: Reason"],
		];
		for (const [key, hint] of hints) {
			const setup = pageOf(page, key);
			await setup.goto();
			await setup.openNew();
			await expect(
				setup.dialog.createButton,
				`${setup.entity.doctype}: Create`
			).toBeDisabled();
			await expect(setup.dialog.hint).toHaveText(hint);
		}
	});

	test("SU-N02: A name of only spaces is refused and nothing is saved", async ({
		page,
		api,
	}) => {
		const setup = pageOf(page, "branch");
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill("     ");
		await setup.dialog.createButton.click();

		await expect(setup.shell.toasts).toContainText("required");
		await expect(setup.dialog.title).toHaveText("New Branch");
		expect(await api.getCount("Branch", [["name", "=", ""]])).toBe(0);
	});

	test("SU-N03: A name that exists is refused and the record stays once", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "branch");
		const { name } = await seedRecord(seed, "branch", "Twice");
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();

		await expect(setup.shell.toasts).toContainText("already exists");
		await expect(setup.dialog.title).toHaveText("New Branch");
		expect(await api.getCount("Branch", [["name", "=", name]])).toBe(1);
	});

	test("SU-N04: A name over 140 characters is refused and nothing is saved", async ({
		page,
		api,
	}) => {
		const setup = pageOf(page, "branch");
		const name = `${uniqueName("Long")} ${"x".repeat(200)}`;
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();

		await expect(setup.shell.toasts).toContainText("140");
		await expect(setup.dialog.title).toHaveText("New Branch");
		expect(await api.getCount("Branch", [["name", "like", `${name.slice(0, 40)}%`]])).toBe(0);
	});

	test("SU-N05: Special characters are saved as typed, and an HTML name is refused", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "rejection-reason");
		const name = uniqueName(`Reason & Co 'q' "d" ünï ✓`);
		seed.track("Rejection Reason", name);
		await setup.goto();

		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill("<script>E2E</script>");
		await setup.dialog.createButton.click();
		await expect(setup.shell.toasts).toContainText("special characters");

		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved name is in the dialog, as typed.
		await setup.dialog.closeButton.click();
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
		await setup.dialog.closeButton.click();

		// The list and the search show it exactly as typed.
		await setup.search(name);
		await expect(setup.row(name)).toBeVisible();
	});

	test("SU-N06: Close throws away a new record and an edit", async ({ page, seed, api }) => {
		const branches = pageOf(page, "branch");
		const typed = uniqueName("Discard");
		await branches.goto();
		await branches.openNew();
		await branches.dialog.textbox(branches.entity.nameLabel).fill(typed);
		await branches.dialog.closeButton.click();
		await expect(branches.dialog.root).toBeHidden();
		await branches.openNew();
		await expect(branches.dialog.textbox(branches.entity.nameLabel)).toHaveValue("");
		expect(await api.getDocument("Branch", typed)).toBeNull();

		const types = pageOf(page, "interview-type");
		const { name } = await seedRecord(seed, "interview-type", "Keep text");
		await types.openByLink(name);
		await types.dialog.textbox(/^Description/).fill("E2E typed but not saved");
		await types.dialog.closeButton.click();
		await expect(types.dialog.root).toBeHidden();
		await types.openByLink(name);
		// The dialog opens from the saved record, so an empty Description here means nothing was saved.
		await expect(types.dialog.textbox(/^Description/)).toHaveValue("");
	});

	test("SU-N07: A record that another record uses is refused and stays", async ({
		page,
		seed,
		api,
	}) => {
		// A Rejection Reason points at an Email Template, so the template cannot be deleted.
		const setup = pageOf(page, "email-template");
		const template = (await seedRecord(seed, "email-template", "In use")).name;
		const reason = (await seedRecord(seed, "rejection-reason", "Uses a template")).name;
		await api.updateDocument("Rejection Reason", reason, { email_template: template });

		await setup.goto(`?q=${encodeURIComponent(template)}`);
		await setup.askBulkDelete(template);
		await setup.confirmDelete.click();
		await expect(setup.shell.toasts).toContainText("Could not delete");
		await expect(setup.confirm).toBeHidden();
		await expect(setup.row(template)).toBeVisible();
		// After a reload the template is still in the list.
		await setup.goto(`?q=${encodeURIComponent(template)}`);
		await expect(setup.row(template)).toBeVisible();

		// Once nothing uses it, the same delete works.
		await api.updateDocument("Rejection Reason", reason, { email_template: null });
		await setup.askBulkDelete(template);
		await setup.confirmDelete.click();
		await expect(setup.row(template)).toHaveCount(0);
		// After a reload the template is gone from the list.
		await setup.goto(`?q=${encodeURIComponent(template)}`);
		await expect(setup.row(template)).toHaveCount(0);
	});

	test("SU-N08: A save that fails shows the error and keeps the form", async ({ page, api }) => {
		const setup = pageOf(page, "branch");
		const name = uniqueName("Fails");
		await page.route("**/*records.save_record*", (route) =>
			route.fulfill(refusal("E2E forced save failure"))
		);
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();

		await expect(setup.shell.toasts).toContainText("E2E forced save failure");
		await expect(setup.dialog.title).toHaveText("New Branch");
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
		expect(await api.getDocument("Branch", name)).toBeNull();
	});

	test("SU-N09: A list that fails to load shows the error", async ({ page }) => {
		const setup = pageOf(page, "skill");
		await page.route("**/*records.get_records?*", (route) =>
			route.fulfill(refusal("E2E forced list failure"))
		);
		await setup.shell.goto(`/setup/${setup.entity.path}`);
		// The table says it failed instead of staying on its loading rows.
		await expect(page.getByText("Could not load this table")).toBeVisible();
		await expect(setup.rowLinks).toHaveCount(0);
	});

	test("SU-N10: A double click on Create saves the record once", async ({ page, seed, api }) => {
		const setup = pageOf(page, "branch");
		const name = uniqueName("Double");
		seed.track("Branch", name);
		let saves = 0;
		page.on("request", (request) => {
			saves += Number(request.url().includes("records.save_record"));
		});
		await setup.goto();
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.dblclick();

		await expect(setup.dialog.title).toHaveText(name);
		await expect.poll(() => api.getCount("Branch", [["name", "=", name]])).toBe(1);
		expect(saves).toBe(1);
	});

	test("SU-N11: A link to a record that does not exist says so", async ({ page, api }) => {
		const setup = pageOf(page, "skill");
		const missing = uniqueName("Missing skill");
		await setup.openByLink(missing);

		await expect(setup.dialog.root.getByText("not found")).toBeVisible();
		await expect(setup.dialog.saveButton).toHaveCount(0);
		await setup.dialog.closeButton.click();
		expect(await api.getDocument("Skill", missing)).toBeNull();
	});

	test("SU-N12: A Setup address that does not exist shows the 404 page", async ({ page }) => {
		await page.goto("/next-hire/setup/does-not-exist");
		await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Return to Home" })).toBeVisible();
	});

	test("SU-N13: The keyboard opens the New dialog, and Escape closes it and returns focus", async ({
		page,
	}) => {
		const setup = pageOf(page, "branch");
		await setup.goto();
		await setup.newButton.focus();
		await page.keyboard.press("Enter");
		await setup.dialog.waitForForm();
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toBeVisible();

		await page.keyboard.press("Escape");
		await expect(setup.dialog.root).toBeHidden();
		await expect(setup.newButton).toBeFocused();
	});
});
