const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { SetupPage } from "../../pageObjects/setupPage";
import { seedRecord, setupPage } from "../../helpers/setupData";
import { darkModeIssues } from "../../helpers/setupDataChecks";
import { credentialsFor } from "../../utils/roles";

const BUG =
	"B-NEW-SU1: Dark mode: muted text (headers, help text, page sizes, required star) is under 4.5:1";

/** Opens a record list in dark mode and returns the colour issues of the list and of a record dialog. */
const darkIssues = async (page, seed) => {
	const setup = new SetupPage(page, setupPage("rejection-reason"));
	const { name } = await seedRecord(seed, "rejection-reason", "Dark", { role: "hr-manager" });
	await setup.goto(`?q=${encodeURIComponent(name)}`);
	await setup.shell.userMenu(credentialsFor("interviewer").name).click();
	await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	await expect(setup.row(name)).toBeVisible();

	const list = await darkModeIssues(page);
	await setup.openRow(name);
	const dialog = await darkModeIssues(page, "[role=dialog]");
	return { list, dialog };
};

test.describe("Interviewer: Setup in dark mode", () => {
	test.beforeEach(async () => {
		await allure.story("Setup");
	});

	test("SU-47: Dark mode keeps the Rejection Reason list and a record readable", async ({
		page,
		seed,
	}) => {
		// Measured: table headers, the page sizes, the footer count and the Ctrl+K hint are 2.3 to
		// 4.2, the dialog's help text is 3.8 and its required star is 3.1. All are under 4.5.
		test.fail(true, BUG);
		const { list, dialog } = await darkIssues(page, seed);

		expect({ list: list.low, dialog: dialog.low }).toEqual({ list: [], dialog: [] });
	});

	test("SU-N50: Dark mode leaves no large white block on the Setup list or in a record", async ({
		page,
		seed,
	}) => {
		const { list, dialog } = await darkIssues(page, seed);

		expect({ list: list.light, dialog: dialog.light }).toEqual({ list: [], dialog: [] });
	});
});
