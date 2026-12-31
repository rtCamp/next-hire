import { expect } from "@playwright/test";

/** The job form dialog (components/jobs/JobFormDialog.vue): "Create job" on the Jobs list, "Edit job" on the Job page. Methods return locators or act. */
export class JobsFormDialog {
	/** @param {import('@playwright/test').Page} page @param {"Create job" | "Edit job"} title */
	constructor(page, title = "Create job") {
		this.page = page;
		this.root = page.getByRole("dialog", { name: title });
		this.saveButton = this.root.getByRole("button", { name: "Save changes", exact: true });
		this.titleBox = this.root.getByRole("textbox", { name: "Job Title (required)" });
		this.designationButton = this.root.getByRole("button", { name: "Designation (required)" });
		this.companyButton = this.root.getByRole("button", { name: "Company (required)" });
		this.priority = this.root.getByRole("combobox", { name: "Priority", exact: true });
		this.closesOn = this.root.getByRole("combobox", { name: "Closes On", exact: true });
		this.vacancies = this.root.getByRole("spinbutton", { name: /^Vacancies/ });
		this.skills = this.root.getByRole("group", { name: "Required Skills" });
		this.staffingPlan = this.root.getByRole("button", { name: /^Staffing Plan/ });
		this.managers = this.root.getByRole("group", { name: "Hiring Managers" });

		this.createButton = this.root.getByRole("button", { name: "Create job", exact: true });
		this.cancelButton = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.closeButton = this.root.getByRole("button", { name: "Close", exact: true });
		// The footer says "Unsaved changes", or what stops the save.
		this.hint = this.root.locator('[aria-live="polite"]');
		this.discardQuestion = this.root.getByText("Discard changes?", { exact: true });
		this.keepEditing = this.root.getByRole("button", { name: "Keep editing", exact: true });
		this.discard = this.root.getByRole("button", { name: "Discard", exact: true });

		this.stageRows = this.root.locator("[data-stage-row]");
		this.addStageButton = this.root.getByRole("button", { name: "Add stage", exact: true });
		this.addQuestionButton = this.root.getByRole("button", {
			name: "Add question",
			exact: true,
		});
	}

	tab(name) {
		return this.root.getByRole("tab", { name, exact: true });
	}

	startFrom(label) {
		return this.root.getByRole("radio", { name: label, exact: true });
	}

	jobType(label) {
		return this.root.getByRole("radio", { name: label, exact: true });
	}

	workMode(label) {
		return this.root.getByRole("radio", { name: label, exact: true });
	}

	/** Waits until the form is on screen with its title box. */
	async waitForForm() {
		await this.root.waitFor();
		await this.titleBox.waitFor();
	}

	/** Picks a priority: the field is a menu, not a native select. */
	async pickPriority(label) {
		await this.priority.click();
		await this.page.getByRole("option", { name: label, exact: true }).click();
	}

	/** Picks a designation: the picker lists some, so the name is typed to find it. */
	async pickDesignation(name) {
		await this.designationButton.click();
		await this.page.getByRole("combobox", { name: "Pick a designation" }).fill(name);
		await this.page.getByRole("option", { name, exact: true }).click();
	}

	/** Picks a pipeline template on the Stages tab and waits until its stages are in. */
	async pickTemplate(name) {
		await this.tab("Stages").click();
		await this.root.getByRole("button", { name: /^Pipeline Template/ }).click();
		await this.page.getByRole("combobox", { name: "No template" }).fill(name);
		await this.page.getByRole("option", { name, exact: true }).click();
		await expect(this.stageRows.first()).toBeVisible();
	}

	/** Fills what a valid job needs: the title, a designation and the stages of a template. */
	async fillValid({ title, designation, template }) {
		await this.titleBox.fill(title);
		await this.pickDesignation(designation);
		await this.pickTemplate(template);
	}

	/** Clicks Create job and returns the answer of the create_job call. */
	async submit() {
		const answered = this.page.waitForResponse((response) =>
			response.url().includes("jobs.create_job")
		);
		await this.createButton.click();
		return answered;
	}

	/** Picks the job to copy in the Copy a job start. */
	async pickJobToCopy(title) {
		await this.startFrom("Copy a job").click();
		await this.root.getByRole("button", { name: /^Job to copy/ }).click();
		await this.page.getByRole("combobox", { name: "Pick a job" }).fill(title);
		await this.page.getByRole("option", { name: title }).first().click();
		// The copy loads after the pick and then replaces every value: the designation (a required field a
		// blank form lacks) shows when it is in, so a title typed before that would be wiped.
		await expect(this.designationButton).toHaveAccessibleName(/Open .+ in Next Hire/);
	}

	/** The text of a rich text editor on the Description tab, by its place: Summary, description and Benefits. */
	get summary() {
		return this.root.getByRole("textbox", { name: /^Summary/ });
	}

	get description() {
		return this.root.getByRole("tabpanel").getByRole("textbox").nth(1);
	}

	get benefits() {
		return this.root.getByRole("group", { name: "Benefits" }).getByRole("textbox");
	}

	/** Types key by key into a rich text editor: only real keystrokes count as an edit. */
	async typeInto(editor, text) {
		await editor.click();
		await editor.pressSequentially(text);
	}

	/** The editor of the Assignment tab's instructions: the first textbox, before the link. */
	get assignmentInstructions() {
		return this.root
			.getByRole("tabpanel", { name: "Assignment" })
			.getByRole("textbox")
			.first();
	}

	question(position) {
		return this.root.getByRole("textbox", { name: `Question ${position}`, exact: true });
	}
}
