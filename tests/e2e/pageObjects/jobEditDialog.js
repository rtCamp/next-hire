import { StagesEditor } from "./jobEditStages";
import { pickOption, searchAndPick } from "./jobEditPage";

/** The Edit job dialog (components/jobs/JobFormDialog.vue): five tabs and a footer. Methods return locators or act. */
export class JobEditDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Edit job" });
		this.save = this.root.getByRole("button", { name: "Save changes", exact: true });
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.close = this.root.getByRole("button", { name: "Close", exact: true });
		this.unsaved = this.root.getByText("Unsaved changes", { exact: true });
		// Escape, a click outside and Cancel ask this in the footer before they drop changes.
		this.discardQuestion = this.root.getByText("Discard changes?", { exact: true });
		this.keepEditing = this.root.getByRole("button", { name: "Keep editing", exact: true });
		this.discard = this.root.getByRole("button", { name: "Discard", exact: true });
		this.stages = new StagesEditor(page, this.root);
	}

	tab(name) {
		return this.root.getByRole("tab", { name, exact: true });
	}

	/** Waits for the form to load: the title box has its value once the job has come in. */
	async waitForForm() {
		await this.root.waitFor();
		await this.titleBox.waitFor();
	}

	async goTo(name) {
		await this.tab(name).click();
	}

	// ---- Details ----

	get titleBox() {
		return this.root.getByRole("textbox", { name: "Job Title (required)" });
	}

	get priority() {
		return this.root.getByRole("combobox", { name: "Priority", exact: true });
	}

	/** Picks a Priority such as "Medium". */
	pickPriority(label) {
		return pickOption(this.page, this.priority, label);
	}

	/** Picks a type for an application question. */
	pickQuestionType(position, label) {
		return pickOption(this.page, this.questionType(position), label);
	}

	jobType(type) {
		return this.root.getByRole("radio", { name: type, exact: true });
	}

	get closesOn() {
		return this.root.getByRole("combobox", { name: "Closes On", exact: true });
	}

	get addManager() {
		return this.root.getByRole("group", { name: "Hiring Managers" }).getByRole("button", {
			name: "Add a hiring manager",
		});
	}

	get managerChips() {
		return this.root.getByRole("group", { name: "Hiring Managers" });
	}

	get requiredSkills() {
		return this.root.getByRole("group", { name: "Required Skills" });
	}

	removeSkill(skill) {
		return this.requiredSkills.getByRole("button", { name: `Remove ${skill}`, exact: true });
	}

	get addSkill() {
		return this.requiredSkills.getByRole("button", { name: "Add a skill", exact: true });
	}

	/** Picks a skill in the Details tab: opens the list and clicks the option. */
	async pickSkill(skill) {
		await this.addSkill.click();
		await searchAndPick(this.page, skill);
	}

	// ---- Description ----

	get summary() {
		return this.root.getByRole("textbox", { name: /^Summary/ });
	}

	/** The description editor: the second textbox of the tab (Summary comes first, Benefits is in its own group). */
	get description() {
		return this.root.getByRole("tabpanel").getByRole("textbox").nth(1);
	}

	get benefits() {
		return this.root.getByRole("group", { name: "Benefits" }).getByRole("textbox");
	}

	// ---- Application form ----

	get addQuestion() {
		return this.root.getByRole("button", { name: "Add question", exact: true });
	}

	question(position) {
		return this.root.getByRole("textbox", { name: `Question ${position}`, exact: true });
	}

	questionType(position) {
		return this.root.getByRole("combobox", {
			name: `Type of question ${position}`,
			exact: true,
		});
	}

	/** The red line under a question that cannot be saved. */
	get questionProblem() {
		return this.root.getByRole("alert");
	}

	// ---- Assignment ----

	get assignmentRequired() {
		return this.root.getByRole("checkbox", { name: "Assignment Required" });
	}

	get assignmentLink() {
		return this.root.getByRole("textbox", { name: /Assignment Link/ });
	}

	get assignmentDays() {
		return this.root.getByRole("spinbutton", { name: /Days to Complete/ });
	}

	get assignmentInstructions() {
		return this.root
			.getByRole("group", { name: "Assignment Instructions" })
			.getByRole("textbox");
	}

	/**
	 * Types into a rich text editor. The editor rewrites its own HTML when it takes focus, so the
	 * text is typed key by key: only a real keystroke counts as an edit.
	 */
	async typeInto(editor, text) {
		await editor.click();
		await editor.pressSequentially(text);
	}
}
