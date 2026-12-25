const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { deskOrder, seedRecord, setupPage } from "../../helpers/setupData";
import { uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR Manager: Setup, delete", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-05: Rejection Reason: sort by ID, and the Delete confirm names the record", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "rejection-reason");
		const token = uniqueName("Order");
		const first = (await seedRecord(seed, "rejection-reason", `${token} A`)).name;
		const second = (await seedRecord(seed, "rejection-reason", `${token} B`)).name;
		await setup.goto(`?q=${encodeURIComponent(token)}`);

		// ID goes A to Z, and the flip goes Z to A. Desk's order for the same search is the same.
		await setup.sortBy("ID");
		await expect.poll(() => setup.names()).toEqual([first, second]);
		await setup.flipSort();
		await expect.poll(() => setup.names()).toEqual([second, first]);
		const desk = await api.getDocList("Rejection Reason", [["name", "like", `%${token}%`]], {
			orderBy: deskOrder("name", "desc"),
		});
		expect(desk.map((row) => row.name)).toEqual([second, first]);

		// Delete asks first, names the record, and Keep them deletes nothing.
		await setup.askBulkDelete(first);
		await expect(setup.confirm).toContainText(first);
		await expect(setup.confirm).toContainText("deleted for good");
		await setup.keepThem.click();
		await expect(setup.confirm).toBeHidden();
		await expect(setup.row(first)).toBeVisible();
		// After a reload the record is still in the list.
		await setup.goto(`?q=${encodeURIComponent(token)}`);
		await expect(setup.row(first)).toBeVisible();
	});

	test(
		"SU-20: Delete of a saved record asks first, Keep it keeps it and Delete removes it",
		{ tag: "@pr" },
		async ({ page, seed }) => {
			const setup = pageOf(page, "branch");
			const { name } = await seedRecord(seed, "branch", "Delete me");
			await setup.openByLink(name);

			await setup.dialog.deleteButton.click();
			await expect(setup.dialog.deleteQuestion(name)).toBeVisible();
			await setup.dialog.keepIt.click();
			await expect(setup.dialog.deleteQuestion(name)).toBeHidden();
			// Keep it left the record in place: after a reload its row is still in the list.
			await setup.goto(`?q=${encodeURIComponent(name)}`);
			await expect(setup.row(name)).toBeVisible();

			await setup.openByLink(name);
			await setup.dialog.deleteButton.click();
			await setup.dialog.deleteButton.click();
			await expect(setup.dialog.root).toBeHidden();
			// After a reload the record is gone from the list.
			await setup.goto(`?q=${encodeURIComponent(name)}`);
			await expect(setup.row(name)).toHaveCount(0);
		}
	);

	test("SU-61: Real delete of an Interview Type from the list", async ({ page, seed }) => {
		const setup = pageOf(page, "interview-type");
		const { name } = await seedRecord(seed, "interview-type", "Delete type");
		await setup.goto(`?q=${encodeURIComponent(name)}`);

		await setup.askBulkDelete(name);
		await expect(setup.confirm).toContainText(name);
		await setup.confirmDelete.click();
		await expect(setup.confirm).toBeHidden();
		await expect(setup.row(name)).toHaveCount(0);
		// After a reload the record is still gone.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await expect(setup.row(name)).toHaveCount(0);
	});

	test("SU-62: Real delete of a Rejection Reason from the list", async ({ page, seed }) => {
		const setup = pageOf(page, "rejection-reason");
		const { name } = await seedRecord(seed, "rejection-reason", "Delete reason");
		await setup.goto(`?q=${encodeURIComponent(name)}`);

		await setup.askBulkDelete(name);
		await setup.confirmDelete.click();
		await expect(setup.confirm).toBeHidden();
		await expect(setup.row(name)).toHaveCount(0);
		// After a reload the record is still gone.
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await expect(setup.row(name)).toHaveCount(0);
	});

	test("SU-63: The selection bar clears after a bulk delete", async ({ page, seed }) => {
		// BS-05 was fixed and retested on 16 Nov: the bar must not say "1 record selected" any more.
		for (const key of ["rejection-reason", "interview-type"]) {
			const setup = pageOf(page, key);
			const { name } = await seedRecord(seed, key, "Bar clears");
			await setup.goto(`?q=${encodeURIComponent(name)}`);
			await setup.askBulkDelete(name);
			await setup.confirmDelete.click();

			await expect(setup.row(name)).toHaveCount(0);
			await setup.goto(`?q=${encodeURIComponent(name)}`);
			await expect(setup.row(name)).toHaveCount(0);
			await expect(setup.bar).toHaveCount(0);
		}
	});
});
