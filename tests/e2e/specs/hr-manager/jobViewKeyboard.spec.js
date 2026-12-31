const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { seedJobWith } from "../../helpers/jobViewData";

test.describe("HR Manager: Job page Edit stages keyboard", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-114: Focus stays in the dialog after a keyboard move", async ({ page, hiring }) => {
		const masters = await hiring.masters();
		const { job } = await seedJobWith(hiring, 0);
		const jobPage = new JobPage(page);
		const screening = masters.stages.screening;

		await jobPage.goto(job.name, { tab: "plan" });
		await expect(jobPage.stagesTable).toBeVisible();
		await jobPage.editStagesButton.click();
		const dialog = page.getByRole("dialog", { name: "Edit stages" });
		const handle = (place) =>
			dialog.getByRole("button", {
				name: new RegExp(`^Move ${screening} \\(stage ${place}\\)`),
			});
		await handle(2).focus();
		await page.keyboard.press("ArrowDown");

		// The stage moved down one place.
		await expect(handle(3)).toBeVisible();
		// The next arrow press needs focus to stay in the dialog (ideally on the moved handle).
		await expect(dialog.locator(":focus")).toHaveCount(1);
	});
});
