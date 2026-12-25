const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SettingsDialog } from "../../pageObjects/settingsDialog";
import { deskRights } from "../../helpers/setupData";
import { deskSettings, expectedGeneral, shownGeneral } from "../../helpers/settingsData";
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

test.describe("HR User: Settings", () => {
	test.beforeEach(async () => {
		await allure.story("Settings");
	});

	test(
		"SET-05, SET-23: Settings shows Desk's values and the fields follow the role's rights",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			const { settings } = await openSettings(page);
			const desk = await deskSettings(api);
			const settingsRights = await deskRights(api, "Next Hire Settings", ["write"]);
			const stageRights = await deskRights(api, "Interview Stage", ["create", "delete"]);
			const funnelRights = await deskRights(api, "Recruitment Funnel", ["write"]);

			// General: the values are Desk's, and a field is on only where Desk lets the role write.
			const expected = expectedGeneral(desk);
			expect(await shownGeneral(settings, expected)).toEqual(expected);
			await expect(settings.newFor).toBeEnabled({ enabled: settingsRights.write });
			await settings.openTab("Offers");
			await expect(settings.offerExpiry).toBeEnabled({ enabled: settingsRights.write });
			await settings.openTab("Interviews");
			await expect(settings.dayStarts).toBeEnabled({ enabled: settingsRights.write });

			// Hiring stages: Add stage and the delete buttons follow Desk.
			await settings.openTab("Hiring stages");
			await expect(
				settings.panel("Hiring stages").getByRole("button", { name: "Add stage" })
			).toHaveCount(Number(stageRights.create));
			await expect(
				settings.panel("Hiring stages").getByRole("button", { name: /^Delete / })
			).toHaveCount(Number(stageRights.delete) * Math.min(desk.stages.length, 20));

			// Recruitment funnel: Add step follows the write right.
			await settings.openTab("Recruitment funnel");
			await expect(
				settings.panel("Recruitment funnel").getByRole("button", { name: "Add step" })
			).toHaveCount(Number(funnelRights.write));
		}
	);

	test("SET-08: Profile: change Phone, save, then put it back", async ({ page, api }) => {
		// It changes the user's own phone, so it runs only where the site can be changed freely.
		test.skip(!gates.throwaway.ok, gates.throwaway.why);
		const email = credentialsFor("hr-user").email;
		const original = (await api.getDocument("User", email)).mobile_no ?? "";
		const { settings } = await openSettings(page);
		await settings.openTab("Profile");

		try {
			await settings.phone.fill("9000000077");
			await settings.saveAndWait("Profile", "account.save_profile");
			await expect
				.poll(async () => (await api.getDocument("User", email)).mobile_no)
				.toBe("9000000077");
		} finally {
			await api.updateDocument("User", email, { mobile_no: original });
			expect((await api.getDocument("User", email)).mobile_no ?? "").toBe(original);
		}
	});
});
