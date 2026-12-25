import { expect } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";

/** The Resume card of the Overview tab and its "..." menu. */
export class ResumeCard {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.card = page.getByRole("tabpanel", { name: "Overview" });
		this.menuButton = this.card.getByRole("button", {
			name: "Change the resume",
			exact: true,
		});
		this.openLink = this.card.getByRole("link", { name: /Open resume/ });
		this.frame = this.card.locator("iframe");
		this.noResume = this.card.getByText("No resume attached.");
		this.missing = this.card.getByText(/The resume file could not be found\./);
		this.newTab = this.card.getByText("The resume opens in a new tab.");
		this.linkNote = this.card.getByText(/Shown from the resume link, not stored/);

		// Dialogs the menu opens
		this.linkDialog = page.getByRole("dialog", { name: "Resume link" });
		this.linkInput = this.linkDialog.getByRole("textbox", { name: "Resume link" });
		this.linkSave = this.linkDialog.getByRole("button", { name: "Save", exact: true });
		this.linkCancel = this.linkDialog.getByRole("button", { name: "Cancel", exact: true });
		this.removeFileDialog = page.getByRole("dialog", { name: "Remove the resume file?" });
		this.removeLinkDialog = page.getByRole("dialog", { name: "Remove the resume link?" });
		this.keepIt = page.getByRole("button", { name: "Keep it", exact: true });
		this.confirmRemove = page.getByRole("dialog").getByRole("button", {
			name: "Remove",
			exact: true,
		});
	}

	/** The entries of the "..." menu, in order. */
	async menuEntries() {
		await this.menuButton.click();
		const menu = this.page.getByRole("menu", { name: "Change the resume" });
		await expect(menu).toBeVisible();
		const names = await menu.getByRole("menuitem").allInnerTexts();
		await this.page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		return names.map((name) => name.trim());
	}

	async chooseMenu(name) {
		// A short wait: if the card is not on screen, the test fails here instead of after the full test timeout
		await this.menuButton.click({ timeout: scaleTimeout(20000) });
		await this.page.getByRole("menuitem", { name, exact: true }).click();
	}

	/** Upload or Replace: picks the file in the real file chooser. `entry` is the menu entry's name. */
	async upload(entry, file) {
		const chooser = this.page.waitForEvent("filechooser");
		await this.chooseMenu(entry);
		await (await chooser).setFiles(file);
	}

	/** Add or Edit resume link: opens the dialog and types the address (Save is not clicked). */
	async typeLink(entry, address) {
		await this.chooseMenu(entry);
		await expect(this.linkDialog).toBeVisible();
		await this.linkInput.fill(address);
	}
}
