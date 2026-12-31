import { pickOption } from "./jobEditPage";
import { pageHeader } from "../utils/pageHeader";

/**
 * The Add candidate menu and the "Add a candidate" dialog (components/candidates/add/). The
 * fields at the foot (designation, stage, source, owner, stage emails) are shared by every
 * add dialog, so the other dialogs reuse `TargetFields`. Methods return locators or act.
 */

/** The fields every add dialog has at its foot. `root` is the dialog. */
export class TargetFields {
	/** @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} root */
	constructor(page, root) {
		this.page = page;
		this.root = root;
		this.stage = root.getByRole("combobox", { name: "Add to stage", exact: true });
		this.designation = root.getByRole("button", { name: /^Designation/ });
		this.source = root.getByRole("button", { name: /^Source/ });
		this.owner = root.getByRole("button", { name: /^Owner/ });
		this.referredBy = root.getByRole("button", { name: /^Referred by/ });
		this.campaign = root.getByRole("textbox", { name: "Campaign" });
		// The label names the stage: "Send the HR Screening stage emails".
		this.emails = root.getByRole("checkbox", { name: /^Send the .*stage emails/ });
	}

	/** Picks a stage in the "Add to stage" select. */
	chooseStage(stage) {
		return pickOption(this.page, this.stage, stage);
	}

	/** Picks an option of a LinkCombobox button: opens it, types to search and clicks the option. */
	async pick(button, text, option = text) {
		await button.click();
		// The open list has its own search box, named after the value shown before it opened.
		const list = this.page.getByRole("listbox");
		await list.getByRole("combobox").fill(text);
		await list.getByRole("option", { name: option }).first().click();
	}
}

export class AddCandidateDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Add candidate" });
		this.target = new TargetFields(page, this.root);
		this.firstName = this.root.getByRole("textbox", { name: "First name (required)" });
		this.lastName = this.root.getByRole("textbox", { name: "Last name", exact: true });
		this.email = this.root.getByRole("textbox", { name: "Email (required)" });
		this.phone = this.root.getByRole("textbox", { name: "Phone", exact: true });
		this.currentTitle = this.root.getByRole("textbox", { name: "Current title", exact: true });
		this.currentCompany = this.root.getByRole("textbox", {
			name: "Current company",
			exact: true,
		});
		this.add = this.root.getByRole("button", { name: "Add candidate", exact: true });
		this.addAnother = this.root.getByRole("button", {
			name: "Save and add another",
			exact: true,
		});
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.resumeInput = this.root.locator('input[type="file"]');
	}

	async fill({ first, last, email, phone, title, company }) {
		if (first !== undefined) await this.firstName.fill(first);
		if (last !== undefined) await this.lastName.fill(last);
		if (email !== undefined) await this.email.fill(email);
		if (phone !== undefined) await this.phone.fill(phone);
		if (title !== undefined) await this.currentTitle.fill(title);
		if (company !== undefined) await this.currentCompany.fill(company);
	}
}

/** The "Add candidate" button of the page header and its menu. */
export class AddCandidateMenu {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.button = pageHeader(page).getByRole("button", {
			name: "Add candidate",
			exact: true,
		});
		this.menu = page.getByRole("menu", { name: "Add candidate" });
	}

	item(name) {
		return this.menu.getByRole("menuitem", { name: new RegExp(`^${name}`) });
	}

	async open() {
		await this.button.click();
		await this.menu.waitFor();
	}

	/** Opens the menu and picks an item such as "Add a candidate" or "Import from spreadsheet". */
	async choose(name) {
		await this.open();
		await this.item(name).click();
	}
}
