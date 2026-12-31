const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR User: Setup, delete asks first", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-33: Branch: Delete asks first, Keep it keeps it and Delete removes it", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "branch");
		const { name } = await seedRecord(seed, "branch", "HRU Delete Branch");
		await setup.openByLink(name);

		await setup.dialog.deleteButton.click();
		await expect(setup.dialog.deleteQuestion(name)).toBeVisible();
		await setup.dialog.keepIt.click();
		await expect(setup.dialog.deleteQuestion(name)).toBeHidden();
		expect(await api.getDocument("Branch", name)).not.toBeNull();

		await setup.dialog.deleteButton.click();
		await setup.dialog.deleteButton.click();
		await expect(setup.dialog.root).toBeHidden();
		await expect.poll(() => api.getDocument("Branch", name)).toBeNull();
	});

	test("SU-39: Interview Type: Delete asks first and Keep it changes nothing", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "interview-type");
		const { name } = await seedRecord(seed, "interview-type", "HRU Round Two");
		const before = await api.getDocument("Interview Type", name);
		await setup.openByLink(name);

		await setup.dialog.deleteButton.click();
		await expect(setup.dialog.deleteQuestion(name)).toBeVisible();
		await setup.dialog.keepIt.click();
		await expect(setup.dialog.deleteQuestion(name)).toBeHidden();
		await expect(setup.dialog.deleteButton).toBeVisible();
		const after = await api.getDocument("Interview Type", name);
		expect(after.modified).toBe(before.modified);
	});

	// The bar's Delete asks first, names the record and says it is deleted for good.
	// Keep them deletes nothing.
	for (const [id, key] of [
		["SU-48", "designation"],
		["SU-49", "rejection-reason"],
		["SU-50", "interview-type"],
	]) {
		const entity = setupPage(key);

		test(`${id}: ${entity.doctype}: the Delete confirm names the record and Keep them keeps it`, async ({
			page,
			seed,
			api,
		}) => {
			const setup = pageOf(page, key);
			const { name } = await seedRecord(seed, key, `HRU confirm`);
			await setup.goto(`?q=${encodeURIComponent(name)}`);
			await setup.askBulkDelete(name);

			await expect(setup.confirm).toContainText(name);
			await expect(setup.confirm).toContainText("deleted for good");
			await expect(setup.confirm).toContainText("still link to is kept");
			await setup.keepThem.click();
			await expect(setup.confirm).toBeHidden();
			await expect(setup.row(name)).toBeVisible();
			expect(await api.getDocument(entity.doctype, name)).not.toBeNull();
		});
	}
});
