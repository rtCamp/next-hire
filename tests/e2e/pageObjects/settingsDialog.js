import { expect } from "@playwright/test";
import { AppShell } from "./appShell";

/** The Settings dialog. It opens from the sidebar button and is not a route. */
export class SettingsDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);
		this.root = page.getByRole("dialog", { name: "Settings" });
		this.tabList = this.root.getByRole("tablist");
		this.loading = page.getByRole("status", { name: /^Loading (the settings|your )/ });
	}

	/** A tab by its start ("General", "Hiring stages"; "Hiring stages" also has a count). */
	tab(name) {
		return this.root.getByRole("tab", { name: new RegExp(`^${name}`) });
	}

	/** The panel of a tab. Panels of other tabs stay mounted but hidden. */
	panel(name) {
		return this.root.getByRole("tabpanel", { name: new RegExp(`^${name}`) });
	}

	/** Cancel and Save changes of a panel. */
	cancel(panelName) {
		return this.panel(panelName).getByRole("button", { name: "Cancel", exact: true });
	}

	save(panelName) {
		return this.panel(panelName).getByRole("button", { name: "Save changes", exact: true });
	}

	/** Every tab name the dialog lists, in order, without the Hiring stages count. */
	async tabNames() {
		const names = await this.root.getByRole("tab").allInnerTexts();
		return names.map((name) => name.replace(/\s*\d+$/, "").trim());
	}

	/** Opens the dialog from the sidebar and waits until a panel has loaded. */
	async open() {
		await this.shell.openSettings();
		await expect(this.root).toBeVisible();
		await expect(this.loading).toHaveCount(0);
	}

	async openTab(name) {
		await this.tab(name).click();
		await expect(this.tab(name)).toHaveAttribute("aria-selected", "true");
		await expect(this.loading).toHaveCount(0);
	}

	// Panel fields, by the label a person reads. Next Hire Settings is split over the General, Jobs,
	// Interviews and Offers tabs; a field is found only while its tab is open (openTab).
	get newFor() {
		return this.panel("General").getByRole("spinbutton", {
			name: /^New for \(working days\)/,
		});
	}

	get offerExpiry() {
		return this.panel("Offers").getByRole("spinbutton", { name: /^Offer expiry \(days\)/ });
	}

	get dayStarts() {
		return this.panel("Interviews").getByRole("combobox", { name: /^Day starts/ });
	}

	get dayEnds() {
		return this.panel("Interviews").getByRole("combobox", { name: /^Day ends/ });
	}

	get slotInterval() {
		return this.panel("Interviews").getByRole("combobox", { name: /^Start times every/ });
	}

	get stageEmails() {
		return this.panel("General").getByRole("combobox", { name: /^Stage emails/ });
	}

	get phone() {
		return this.panel("Profile").getByRole("textbox", { name: "Phone", exact: true });
	}

	/** The stage names of the Hiring stages tab, in order (the rows loaded so far). */
	stageNames() {
		return this.panel("Hiring stages")
			.getByRole("button", { name: /^Delete / })
			.evaluateAll((buttons) =>
				buttons.map((button) => button.getAttribute("aria-label").slice(7))
			);
	}

	/** The funnel steps as shown: the name of each step and how many stages it holds. */
	async funnelSteps() {
		const panel = this.panel("Recruitment funnel");
		const names = await panel
			.getByRole("textbox", { name: /^Name of step/ })
			.evaluateAll((boxes) => boxes.map((box) => box.value));
		const stages = await panel
			.getByRole("listitem")
			.filter({ has: this.page.getByRole("textbox", { name: /^Name of step/ }) })
			.evaluateAll((items) =>
				items.map((item) => {
					const picker = [...item.querySelectorAll("button")].find(
						(button) => !/^(Move|Remove)/.test(button.getAttribute("aria-label") ?? "")
					);
					const text = picker.innerText.trim();
					return Number(text.match(/^(\d+) selected$/)?.[1] ?? 1);
				})
			);
		return names.map((name, index) => ({ name, stages: stages[index] }));
	}

	get firstName() {
		return this.panel("Profile").getByRole("textbox", { name: /^First name/ });
	}

	get lastName() {
		return this.panel("Profile").getByRole("textbox", { name: "Last name", exact: true });
	}

	get email() {
		return this.panel("Profile").getByRole("textbox", { name: "Email", exact: true });
	}

	get inAppSwitch() {
		return this.panel("Notifications").getByRole("switch", { name: "In-app notifications" });
	}

	/** The Notifications tab shows the in-app switch as `checked` and nothing to save. An app without that tab passes. */
	async expectNotifications(checked) {
		if (!(await this.tabNames()).includes("Notifications")) return;
		await this.openTab("Notifications");
		await expect(this.inAppSwitch).toBeChecked({ checked });
		await expect(this.save("Notifications")).toBeDisabled();
	}

	/** Saves the open panel and waits for the answer. `method` is the end of the API method name. */
	async saveAndWait(panelName, method) {
		const answered = this.page.waitForResponse((response) => response.url().includes(method));
		await this.save(panelName).click();
		expect((await answered).ok()).toBe(true);
	}

	/** Hiring stages: types a new stage (and its description) and clicks Add. The write is the click. */
	async addStage(name, description = "") {
		const panel = this.panel("Hiring stages");
		await panel.getByRole("button", { name: "Add stage" }).click();
		await panel.getByRole("textbox", { name: "New stage name" }).fill(name);
		await panel.getByRole("textbox", { name: "New stage description" }).fill(description);
		await panel.getByRole("button", { name: "Add", exact: true }).click();
	}

	/** Hiring stages: the x button of a stage row. */
	deleteStageButton(name) {
		return this.panel("Hiring stages").getByRole("button", {
			name: `Delete ${name}`,
			exact: true,
		});
	}

	/** Recruitment funnel: removes a step from the form (it is saved with Save changes). */
	async removeStep(name) {
		await this.panel("Recruitment funnel")
			.getByRole("button", { name: `Remove ${name}`, exact: true })
			.click();
	}

	/** Recruitment funnel: adds a step with the stages given, picked from the list of free stages. */
	async addStep(name, stages) {
		const panel = this.panel("Recruitment funnel");
		const count = await panel.getByRole("textbox", { name: /^Name of step/ }).count();
		await panel.getByRole("button", { name: "Add step" }).click();
		await panel.getByRole("textbox", { name: `Name of step ${count + 1}` }).fill(name);
		await panel.getByRole("button", { name: "Pick its stages" }).click();
		for (const stage of stages) {
			// Type the name, so the stage shows however many stages the site has.
			await this.page.keyboard.type(stage);
			await this.page.getByRole("option", { name: stage, exact: true }).click();
		}
		await this.page.keyboard.press("Escape");
	}

	/** Match scoring: the "Job fields sent" chips (the field labels), in order. */
	jobFieldChips() {
		return this.panel("Match scoring")
			.getByRole("region", { name: "Job fields sent" })
			.getByRole("button", { name: /^Stop sending / });
	}
}
