const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SettingsDialog } from "../../pageObjects/settingsDialog";
import { expectedTabs } from "../../helpers/settingsData";
import { credentialsFor } from "../../utils/roles";
import { gates } from "../../utils/gates";

const openSettings = async (page) => {
	const shell = new AppShell(page);
	const settings = new SettingsDialog(page);
	await shell.goto("/");
	await shell.waitForLoaded();
	await settings.open();
	return { shell, settings };
};

test.describe("Interviewer: Settings", () => {
	test.beforeEach(async () => {
		await allure.story("Settings");
	});

	test(
		"SET-07, SET-26, SET-27: The Settings item shows with the tabs Desk lets the Interviewer read",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			// The frontend doc says the Account tabs and Integrations are open to every user, so the
			// item shows. The workspace tabs need read on Next Hire Settings and the like.
			const shell = new AppShell(page);
			await shell.goto("/");
			await shell.waitForLoaded();
			await shell.accountMenu.click();
			await expect(shell.settingsItem).toBeVisible();
			await page.keyboard.press("Escape");
			const settings = new SettingsDialog(page);
			await settings.open();

			const names = await settings.tabNames();
			// A newer app has no Notifications tab: then it is not expected.
			expect(names).toEqual(
				await expectedTabs(api, { notifications: names.includes("Notifications") })
			);
			await expect(settings.tab("Profile")).toHaveAttribute("aria-selected", "true");
		}
	);

	test(
		"SET-18: The Profile, Notifications and Google Calendar of the Interviewer equal Desk",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const { settings } = await openSettings(page);
			const email = credentialsFor("interviewer").email;
			const user = await api.getDocument("User", email);

			await settings.openTab("Profile");
			await expect(settings.firstName).toHaveValue(user.first_name ?? "");
			await expect(settings.lastName).toHaveValue(user.last_name ?? "");
			await expect(settings.phone).toHaveValue(user.mobile_no ?? "");
			await expect(settings.email).toHaveValue(user.email);
			// Nothing is saved without Save changes.
			await expect(settings.save("Profile")).toBeDisabled();

			// Notifications (an app without that tab skips this): the in-app switch is Desk's Notification
			// Settings, or its default.
			const choice = await api.getDocument("Notification Settings", email);
			await settings.expectNotifications(choice ? Boolean(choice.enabled) : true);

			// Integrations: Google Calendar is connected when the user has an enabled calendar.
			await settings.openTab("Integrations");
			const calendars = await api.getDocList("Google Calendar", [["user", "=", email]], {
				fields: ["name", "enable"],
			});
			const connected = calendars.some((calendar) => calendar.enable);
			await expect(
				settings
					.panel("Integrations")
					.getByText(connected ? "Connected" : "Not connected", { exact: true })
			).toBeVisible();
		}
	);

	test("SET-17, SET-20: Profile: save a phone, put it back, and Escape closes the dialog", async ({
		page,
		api,
	}) => {
		// It changes the user's own phone, so it runs only where the site can be changed freely.
		test.skip(!gates.throwaway.ok, gates.throwaway.why);
		const email = credentialsFor("interviewer").email;
		const original = (await api.getDocument("User", email)).mobile_no ?? "";
		const { shell, settings } = await openSettings(page);
		await settings.openTab("Profile");

		try {
			await settings.phone.fill("9000000300");
			await settings.saveAndWait("Profile", "account.save_profile");
			await expect
				.poll(async () => (await api.getDocument("User", email)).mobile_no)
				.toBe("9000000300");
			await settings.phone.fill(original);
			await settings.saveAndWait("Profile", "account.save_profile");
			await expect
				.poll(async () => (await api.getDocument("User", email)).mobile_no ?? "")
				.toBe(original);
			await page.keyboard.press("Escape");
			await expect(settings.root).toBeHidden();
			await expect(shell.accountMenu).toBeFocused();
		} finally {
			await api.updateDocument("User", email, { mobile_no: original });
			expect((await api.getDocument("User", email)).mobile_no ?? "").toBe(original);
		}
	});
});
