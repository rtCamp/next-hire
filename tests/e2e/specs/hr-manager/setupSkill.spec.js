const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { nameSearchCount, seedRecord, setupPage } from "../../helpers/setupData";
import { runId, uniqueName } from "../../utils/names";

const pageOf = (page, key) => new SetupPage(page, setupPage(key));

test.describe("HR Manager: Setup, the Skill list controls", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-12: Skill: create, edit, search, filter and page sizes", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "skill");
		const name = uniqueName("Skill & Co");
		seed.track("Skill", name);
		await setup.goto();

		// Create with the name only: saved as typed and not disabled.
		await setup.openNew();
		await setup.dialog.textbox(setup.entity.nameLabel).fill(name);
		await setup.dialog.createButton.click();
		await expect(setup.dialog.title).toHaveText(name);
		// After a reload the saved name is in the dialog, with Disabled off.
		await setup.dialog.closeButton.click();
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.textbox(setup.entity.nameLabel)).toHaveValue(name);
		await expect(setup.dialog.checkbox("Disabled")).not.toBeChecked();

		// Tick Disabled and Save; after a reload the box is ticked.
		await setup.dialog.checkbox("Disabled").check();
		const saved = page.waitForResponse((response) =>
			response.url().includes("records.save_record")
		);
		await setup.dialog.saveButton.click();
		await saved;
		await setup.dialog.closeButton.click();
		await setup.goto(`?q=${encodeURIComponent(name)}`);
		await setup.openRow(name);
		await expect(setup.dialog.checkbox("Disabled")).toBeChecked();
		await setup.dialog.closeButton.click();

		// Search: the name finds the row, a word nobody uses finds nothing.
		await setup.search(name);
		await expect(setup.row(name)).toBeVisible();
		await setup.search(`${runId()}zzzxqq`);
		await expect(setup.emptyState).toBeVisible();
		await expect(setup.rowLinks).toHaveCount(0);

		// The filter link: disabled skills only. The count is Desk's, and our skill is in it.
		await setup.goto(`?filters=${encodeURIComponent('[["disabled","=","1"]]')}`);
		await expect
			.poll(
				async () =>
					(await setup.total()) - (await api.getCount("Skill", [["disabled", "=", 1]]))
			)
			.toBe(0);
		await setup.search(name);
		await expect(setup.row(name)).toBeVisible();

		// Page sizes: each shows as many rows as Desk has, up to the size.
		await setup.goto();
		// Other runs add and delete skills, and the list does not follow them by itself: each read
		// refreshes the list first, then reads both sides, so the count settles.
		const shown = async (size) => {
			await setup.refreshButton.click();
			await setup.shell.waitForLoaded();
			return (await setup.rowLinks.count()) - Math.min(size, await api.getCount("Skill"));
		};
		for (const size of [100, 2500, 20]) {
			await setup.pageSizes.getByRole("radio", { name: String(size), exact: true }).click();
			await expect.poll(() => shown(size)).toBe(0);
		}
		// Load More is there exactly when Desk has more than the 20 shown.
		await expect
			.poll(
				async () =>
					(await setup.loadMore.count()) - Number((await api.getCount("Skill")) > 20)
			)
			.toBe(0);
	});

	test("SU-N14: Search takes % and _ as characters, not wildcards", async ({ page, seed }) => {
		const setup = pageOf(page, "skill");
		const token = uniqueName("Wild");
		const underscore = (await seedRecord(seed, "skill", `${token} A_B`)).name;
		const letter = (await seedRecord(seed, "skill", `${token} AxB`)).name;
		const percent = (await seedRecord(seed, "skill", `${token} 100%`)).name;
		const digits = (await seedRecord(seed, "skill", `${token} 1000`)).name;

		await setup.goto(`?q=${encodeURIComponent(`${token} A_B`)}`);
		await expect(setup.row(underscore)).toBeVisible();
		await expect(setup.rowLinks).toHaveCount(1);
		await expect(setup.row(letter)).toHaveCount(0);

		await setup.search(`${token} 100%`);
		await expect(setup.row(percent)).toBeVisible();
		await expect(setup.rowLinks).toHaveCount(1);
		await expect(setup.row(digits)).toHaveCount(0);
	});

	test("SU-N15: A search with no match shows the empty state and no footer", async ({
		page,
	}) => {
		const setup = pageOf(page, "skill");
		await setup.goto(`?q=${runId()}nothingmatchesthis`);

		await expect(setup.emptyState).toBeVisible();
		await expect(page.getByText("No Skill matches these filters.")).toBeVisible();
		await expect(setup.footer).toHaveCount(0);
		await expect(setup.rowLinks).toHaveCount(0);
	});

	test("SU-N16: Load More adds the next rows and the count stays Desk's", async ({
		page,
		api,
	}) => {
		const total = await api.getCount("Email Template");
		test.skip(total <= 20, "needs more than 20 Email Templates");
		const setup = pageOf(page, "email-template");
		await setup.goto();
		await expect(setup.rowLinks).toHaveCount(20);

		await setup.loadMore.click();
		await expect(setup.rowLinks).toHaveCount(Math.min(40, total));
		await expect
			.poll(async () => (await setup.total()) - (await api.getCount("Email Template")))
			.toBe(0);
	});

	test("SU-N17: Search by a part of the name equals Desk's count", async ({
		page,
		seed,
		api,
	}) => {
		const setup = pageOf(page, "skill");
		const token = uniqueName("Part");
		await seedRecord(seed, "skill", `${token} one`);
		await seedRecord(seed, "skill", `${token} two`);

		await setup.goto(`?q=${encodeURIComponent(token)}`);
		await expect(setup.rowLinks).toHaveCount(2);
		await expect
			.poll(async () => (await setup.total()) - (await nameSearchCount(api, "Skill", token)))
			.toBe(0);
	});
});
