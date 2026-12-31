import { expect } from "@playwright/test";
import { FlowShell } from "./flowShell";
import { pageHeader } from "../utils/pageHeader";

/** Jobs list, the Create job dialog, the Job page and its Add candidate dialog. */
export class FlowJobs {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new FlowShell(page);

		this.listHeading = page.getByRole("heading", { name: "All jobs" });
		this.createButton = pageHeader(page).getByRole("button", { name: "Create job" });
		this.search = page.getByRole("textbox", { name: "Search jobs" });

		this.dialog = page.getByRole("dialog", { name: "Create job" });
		this.titleField = this.dialog.getByRole("textbox", { name: /Job Title/ });
		this.designationButton = this.dialog.getByRole("button", { name: /Designation/ });
		this.departmentButton = this.dialog.getByRole("button", { name: "Department" });
		this.workMode = (mode) => this.dialog.getByRole("radio", { name: mode });
		this.detailsTab = this.dialog.getByRole("tab", { name: "Details" });
		this.stagesTab = this.dialog.getByRole("tab", { name: "Stages" });
		this.templateButton = this.dialog.getByRole("button", { name: /Pipeline Template/ });
		this.saveButton = this.dialog.getByRole("button", { name: "Create job", exact: true });
		this.cancelButton = this.dialog.getByRole("button", { name: "Cancel" });
	}

	async open() {
		await this.shell.goto("/jobs");
		await expect(this.listHeading).toBeVisible();
		await this.shell.waitForLoaded();
	}

	async openCreateDialog() {
		await this.createButton.click();
		await expect(this.dialog).toBeVisible();
	}

	/** Picks an option of a searchable picker (Designation, Department): opens it, types, clicks the exact option. */
	async pick(button, text, option = text) {
		await button.click();
		await this.page.keyboard.type(text);
		const choice = this.page.getByRole("option", { name: option, exact: true });
		await expect(choice).toBeVisible();
		await choice.click();
		return option;
	}

	/** Opens a picker and takes its first real record, not "Create a new ..." or "Not set": what any site offers. Returns its name. */
	async pickFirst(button) {
		await button.click();
		const options = this.page
			.getByRole("option")
			.filter({ hasNotText: /^(Create a new|Not set)/ });
		await expect(options.first()).toBeVisible();
		const name = (await options.first().innerText()).split("\n")[0].trim();
		await options.first().click();
		return name;
	}

	/**
	 * Fills the Create job form. `designation` and `department` are { search, option }, or "first" for the
	 * first record the picker offers. Returns the designation and department that were picked.
	 */
	async fillDetails({ title, designation, department, mode }) {
		await this.titleField.fill(title);
		const chosen = {};
		if (designation) {
			chosen.designation =
				designation === "first"
					? await this.pickFirst(this.designationButton)
					: await this.pick(
							this.designationButton,
							designation.search,
							designation.option
					  );
		}
		if (department) {
			chosen.department =
				department === "first"
					? await this.pickFirst(this.departmentButton)
					: await this.pick(this.departmentButton, department.search, department.option);
		}
		if (mode) await this.workMode(mode).check();
		return chosen;
	}

	/** The list row (a link) of a job by its title. */
	rowLink(title) {
		return this.page.getByRole("table").getByRole("link", { name: title, exact: true });
	}

	row(title) {
		return this.page
			.getByRole("row")
			.filter({ has: this.page.getByRole("link", { name: title, exact: true }) });
	}

	/** Job page parts. */
	jobHeading(title) {
		return this.page.getByRole("heading", { name: title, level: 1 });
	}

	get addCandidateButton() {
		return this.page.getByRole("button", { name: "Add candidate" });
	}

	/** A tile of the job's summary strip: its text holds the label and the number. */
	get summary() {
		return this.page.getByRole("tabpanel").first();
	}

	boardColumn(status) {
		return this.page.getByRole("region", { name: status, exact: true });
	}

	// ---- Add candidate ----

	get addMenu() {
		return this.page.getByRole("menu", { name: "Add candidate" });
	}

	get addDialog() {
		return this.page.getByRole("dialog", { name: "Add candidate" });
	}

	/** Fields of the Add candidate dialog. */
	get addFields() {
		const dialog = this.addDialog;
		return {
			first: dialog.getByRole("textbox", { name: /First name/ }),
			last: dialog.getByRole("textbox", { name: "Last name" }),
			email: dialog.getByRole("textbox", { name: /^Email/ }),
			phone: dialog.getByRole("textbox", { name: "Phone" }),
			stage: dialog.getByRole("combobox", { name: "Add to stage" }),
			source: dialog.getByRole("button", { name: /^Source/ }),
			owner: dialog.getByRole("button", { name: /^Owner/ }),
			submit: dialog.getByRole("button", { name: "Add candidate", exact: true }),
		};
	}

	async openAddCandidate() {
		await this.addCandidateButton.click();
		await this.page.getByRole("menuitem", { name: /^Add a candidate/ }).click();
		await expect(this.addDialog).toBeVisible();
	}

	/** Fills the dialog. `source` and `owner` are option names. */
	async fillCandidate({ first, last = "", email, phone = "", source, owner }) {
		const f = this.addFields;
		await f.first.fill(first);
		await f.last.fill(last);
		await f.email.fill(email);
		await f.phone.fill(phone);
		if (source) await this.pickFrom(f.source, source);
		if (owner) await this.pickFrom(f.owner, new RegExp(owner), owner);
	}

	/** Opens a picker, types `search` when given (long lists show the top 10 only) and clicks the option. */
	async pickFrom(button, option, search) {
		await button.click();
		await this.page.keyboard.type(search ?? "");
		const choice = this.page
			.getByRole("option", { name: option, exact: typeof option === "string" })
			.first();
		await expect(choice).toBeVisible();
		await choice.click();
	}
}
