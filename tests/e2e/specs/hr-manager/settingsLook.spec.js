const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SettingsDialog } from "../../pageObjects/settingsDialog";
import { darkModeIssues, tabThrough } from "../../helpers/setupDataChecks";
import { credentialsFor } from "../../utils/roles";

const openSettings = async (page) => {
	const shell = new AppShell(page);
	const settings = new SettingsDialog(page);
	await shell.goto("/");
	await shell.waitForLoaded();
	await settings.open();
	return { shell, settings };
};

test.describe("HR Manager: Settings, dark mode and keyboard", () => {
	test.beforeEach(async () => {
		await allure.story("Settings");
	});

	test("SET-24: Dark mode: the General tab keeps contrast and has no large white block", async ({
		page,
	}) => {
		// Measured: help texts and labels of the dialog are under 4.5:1 in dark mode (see SU-56).
		test.fail(
			true,
			"B-NEW-SU1: Dark mode: muted text (headers, help text, page sizes, required star) is under 4.5:1"
		);
		const shell = new AppShell(page);
		await shell.goto("/jobs");
		await shell.userMenu(credentialsFor("hr-manager").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		const settings = new SettingsDialog(page);
		await settings.open();

		const issues = await darkModeIssues(page, "[role=dialog]");
		expect(issues).toEqual({ low: [], light: [] });
	});

	test("SET-N10: Dark mode leaves no large white block in the Settings dialog", async ({
		page,
	}) => {
		const shell = new AppShell(page);
		await shell.goto("/jobs");
		await shell.userMenu(credentialsFor("hr-manager").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
		const settings = new SettingsDialog(page);
		await settings.open();

		expect((await darkModeIssues(page, "[role=dialog]")).light).toEqual([]);
	});

	test("SET-25: The Settings dialog by keyboard: focus stays inside, arrows move the tabs, Escape closes", async ({
		page,
	}) => {
		test.slow();
		// The panel's scroll area is a Tab stop with no visible ring: its outline is clipped.
		test.fail(
			true,
			"B-NEW-SU3: A scroll area is a Tab stop and shows no focus ring (sidebar, Settings panel)"
		);
		const { settings } = await openSettings(page);
		await expect(settings.tab("General")).toBeFocused();

		const { stops } = await tabThrough(page, { limit: 40 });
		expect(stops.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);
	});

	test("SET-N11: Settings by keyboard: Tab stays in the dialog, arrows move the tabs, Escape closes it", async ({
		page,
	}) => {
		test.slow();
		const { settings } = await openSettings(page);
		await expect(settings.tab("General")).toBeFocused();

		// Tab goes round inside the dialog and never to the page behind it.
		const { stops, wrapped } = await tabThrough(page, { limit: 40, rings: false });
		expect(wrapped).toBe(true);
		expect(stops.filter((stop) => !stop.inside).map((stop) => stop.label)).toEqual([]);

		// The down arrow moves along the tab list.
		await settings.tab("General").focus();
		await page.keyboard.press("ArrowDown");
		await expect(settings.tab("Hiring stages")).toBeFocused();
		await page.keyboard.press("ArrowUp");
		await expect(settings.tab("General")).toBeFocused();

		// Escape closes from a tab and from a field.
		await page.keyboard.press("Escape");
		await expect(settings.root).toBeHidden();
		await settings.open();
		await settings.newFor.focus();
		await page.keyboard.press("Escape");
		await expect(settings.root).toBeHidden();
	});

	test("SET-N20: Escape on Settings gives the focus back to the account menu button", async ({
		page,
	}) => {
		// Measured: Settings opens from a menu item, which is gone when the dialog closes, so the focus falls
		// to the top of the page (the Skip link is the next Tab stop) and the keyboard user loses their place.
		test.fail(
			true,
			"B-NEW-SET1: Closing Settings leaves the focus on the page body, not on the account menu button"
		);
		const { shell, settings } = await openSettings(page);
		await page.keyboard.press("Escape");
		await expect(settings.root).toBeHidden();
		await expect(shell.accountMenu).toBeFocused();
	});
});
