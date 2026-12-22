const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { AppShell } from "../../pageObjects/appShell";
import { SettingsDialog } from "../../pageObjects/settingsDialog";
import { deskSettings, expectedGeneral, shownGeneral } from "../../helpers/settingsData";
import { credentialsFor } from "../../utils/roles";
import { trackRequests } from "../../utils/requests";

const openSettings = async (page) => {
	const shell = new AppShell(page);
	const settings = new SettingsDialog(page);
	await shell.goto("/");
	await shell.waitForLoaded();
	await settings.open();
	return { shell, settings };
};

test.describe("HR Manager: Settings, what is shown", () => {
	test.beforeEach(async () => {
		await allure.story("Settings");
	});

	test(
		"SET-01, SET-19: Settings opens as a dialog and the General tab equals Desk",
		{ tag: ["@readonly", "@pr"] },
		async ({ page, api }) => {
			const { settings } = await openSettings(page);
			await expect(settings.root).toBeVisible();
			await expect(page).toHaveURL(/\/next-hire\/?$/);

			const desk = await deskSettings(api);
			const expected = expectedGeneral(desk);
			expect(await shownGeneral(settings, expected)).toEqual(expected);
		}
	);

	test(
		"SET-02: Hiring stages, Recruitment funnel and Profile equal Desk",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			test.slow();
			const { settings } = await openSettings(page);
			const desk = await deskSettings(api);

			// Hiring stages: the count in the tab, and the first rows in the order they were added.
			await expect(settings.tab("Hiring stages")).toContainText(String(desk.stages.length));
			await settings.openTab("Hiring stages");
			await expect
				.poll(async () => (await settings.stageNames()).join("|"))
				.toBe(
					desk.stages
						.slice(0, 20)
						.map((stage) => stage.name)
						.join("|")
				);

			// Recruitment funnel: each step with the number of its stages.
			await settings.openTab("Recruitment funnel");
			const steps = (desk.funnel?.steps ?? []).map((step) => ({
				name: step.step_name,
				stages: step.stages.split(",").filter((stage) => stage.trim()).length,
			}));
			await expect.poll(() => settings.funnelSteps()).toEqual(steps);

			// Profile: the user's own record.
			await settings.openTab("Profile");
			const user = await api.getDocument("User", credentialsFor("hr-manager").email);
			await expect(settings.firstName).toHaveValue(user.first_name ?? "");
			await expect(settings.lastName).toHaveValue(user.last_name ?? "");
			await expect(settings.phone).toHaveValue(user.mobile_no ?? "");
			await expect(settings.email).toHaveValue(user.email);
		}
	);

	test("SET-03, SET-22: The fields are editable for HR Manager and Save is off until a change", async ({
		page,
		api,
	}) => {
		const { settings } = await openSettings(page);
		const watcher = trackRequests(page);
		const rights = await api.callApi("/api/method/frappe.client.has_permission", {
			params: { doctype: "Next Hire Settings", docname: "", perm_type: "write" },
		});

		await expect(settings.tab("General")).toHaveAttribute("aria-selected", "true");
		await expect(settings.newFor).toBeEnabled({ enabled: rights.body.message.has_permission });
		await expect(settings.save("General")).toBeDisabled();
		await expect(settings.cancel("General")).toBeDisabled();
		// Typing a value turns Save on, putting it back turns it off. Nothing is sent.
		const shown = await settings.newFor.inputValue();
		await settings.newFor.fill(String(Number(shown) + 1));
		await expect(settings.save("General")).toBeEnabled();
		await settings.newFor.fill(shown);
		await expect(settings.save("General")).toBeDisabled();
		// The Offers tab has its own field and its own Save.
		await settings.openTab("Offers");
		await expect(settings.offerExpiry).toBeEnabled({
			enabled: rights.body.message.has_permission,
		});
		await expect(settings.save("Offers")).toBeDisabled();
		expect(watcher.failures).toEqual([]);
	});

	test("SET-04: The Notifications tab lists the channels", async ({ page }) => {
		const { settings } = await openSettings(page);
		test.skip(
			!(await settings.tabNames()).includes("Notifications"),
			"This app has no Notifications tab."
		);
		await settings.openTab("Notifications");

		const channels = settings.panel("Notifications").getByRole("listitem");
		await expect(channels).toHaveCount(3);
		await expect(channels.nth(0)).toContainText("Email");
		await expect(channels.nth(0)).toContainText("Always on");
		await expect(settings.inAppSwitch).toBeEnabled();
		await expect(
			settings.panel("Notifications").getByRole("switch", { name: "Slack notifications" })
		).toBeDisabled();
	});

	test("SET-06: A negative number is not kept and Cancel drops the edit", async ({
		page,
		api,
	}) => {
		const { settings } = await openSettings(page);
		let saves = 0;
		page.on("request", (request) => {
			saves += Number(request.url().includes("settings.save_settings"));
		});
		const original = await settings.newFor.inputValue();

		// The field turns a negative into 0, as "0 turns New off" says nothing about below zero.
		await settings.newFor.fill("-3");
		await expect(settings.newFor).toHaveValue("0");
		await settings.cancel("General").click();
		await expect(settings.newFor).toHaveValue(original);
		await expect(settings.save("General")).toBeDisabled();
		expect(saves).toBe(0);
		expect(
			String(
				(await api.getDocument("Next Hire Settings", "Next Hire Settings")).fresh_days ??
					""
			)
		).toBe(original);
	});

	test("SET-11: Day starts after Day ends cannot be saved and Cancel drops it", async ({
		page,
		api,
	}) => {
		const { settings } = await openSettings(page);
		let saves = 0;
		page.on("request", (request) => {
			saves += Number(request.url().includes("settings.save_settings"));
		});
		await settings.openTab("Interviews");
		const start = await settings.dayStarts.inputValue();

		await settings.dayStarts.click();
		await page.getByRole("option", { name: "19:30", exact: true }).click();
		await expect(
			settings.panel("Interviews").getByText("Day ends must be after Day starts")
		).toBeVisible();
		await expect(settings.save("Interviews")).toBeDisabled();
		await settings.cancel("Interviews").click();
		await expect(settings.dayStarts).toHaveValue(start);
		expect(saves).toBe(0);
		const saved = await api.getDocument("Next Hire Settings", "Next Hire Settings");
		expect(String(saved.interview_day_start).slice(0, 5)).toBe(start);
	});

	test("SET-21: Match scoring: the AI switch changes nothing else and Cancel puts the form back", async ({
		page,
		api,
	}) => {
		// The code disables Provider and API base URL for a user who is not a System Manager,
		// not because the switch is off: Model, API key and Daily limit stay editable either way.
		const me = await api.getDocument("User", credentialsFor("hr-manager").email);
		const isSystemManager = me.roles.some((row) => row.role === "System Manager");
		const { settings } = await openSettings(page);
		await settings.openTab("Match scoring");
		const panel = settings.panel("Match scoring");
		const toggle = panel.getByRole("switch", { name: /^Score candidates with AI/ });
		const model = panel.getByRole("textbox", { name: /^Model/ });
		const before = await toggle.isChecked();
		let saves = 0;
		page.on("request", (request) => {
			saves += Number(request.url().includes("scoring.save"));
		});

		await toggle.click();
		await expect(toggle).toBeChecked({ checked: !before });
		await expect(settings.cancel("Match scoring")).toBeEnabled();
		await expect(model).toBeEnabled();
		await expect(panel.getByRole("textbox", { name: /^API key/ })).toBeEnabled();
		await expect(panel.getByRole("spinbutton", { name: /^Daily limit/ })).toBeEnabled();
		await expect(panel.getByRole("combobox", { name: /^Provider/ })).toBeEnabled({
			enabled: isSystemManager,
		});

		await settings.cancel("Match scoring").click();
		await expect(toggle).toBeChecked({ checked: before });
		await expect(settings.save("Match scoring")).toBeDisabled();
		expect(saves).toBe(0);
		const doc = await api.getDocument("Next Hire Settings", "Next Hire Settings");
		expect(Boolean(doc.ai_match)).toBe(before);
	});

	test("SET-N12: A Settings save that fails shows the error and keeps the edit", async ({
		page,
		api,
	}) => {
		// The request is answered by the test, so it never reaches the server and nothing is saved.
		const { settings } = await openSettings(page);
		const original = (await api.getDocument("Next Hire Settings", "Next Hire Settings"))
			.fresh_days;
		await page.route("**/*settings.save_settings*", (route) =>
			route.fulfill({
				status: 417,
				contentType: "application/json",
				body: JSON.stringify({
					exc_type: "ValidationError",
					_server_messages: JSON.stringify([
						JSON.stringify({ message: "E2E forced settings failure" }),
					]),
				}),
			})
		);

		await settings.newFor.fill(String(Number(original) + 1));
		await settings.save("General").click();
		await expect(settings.shell.toasts).toContainText("E2E forced settings failure");
		await expect(settings.newFor).toHaveValue(String(Number(original) + 1));
		await expect(settings.save("General")).toBeEnabled();
		expect(
			(await api.getDocument("Next Hire Settings", "Next Hire Settings")).fresh_days
		).toBe(original);
	});

	test("SET-N13: Profile: the First name is required and Cancel restores the form", async ({
		page,
		api,
	}) => {
		const { settings } = await openSettings(page);
		await settings.openTab("Profile");
		const first = await settings.firstName.inputValue();

		await settings.firstName.fill("");
		await expect(settings.save("Profile")).toBeDisabled();
		await settings.firstName.fill("   ");
		await expect(settings.save("Profile")).toBeDisabled();
		await settings.firstName.fill("E2E not saved");
		await expect(settings.save("Profile")).toBeEnabled();
		await settings.cancel("Profile").click();
		await expect(settings.firstName).toHaveValue(first);
		expect(
			(await api.getDocument("User", credentialsFor("hr-manager").email)).first_name
		).toBe(first);
	});
});
