import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { pageHeader } from "../utils/pageHeader";

/** The Candidate page (/next-hire/candidates/<name>), profile side. Methods return locators or values. The tests assert. */
export class CandidatePage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		this.header = pageHeader(page);
		this.panel = page.getByRole("complementary");
		this.main = page.getByRole("main");

		// Header
		this.breadcrumbLinks = this.header.getByRole("link");
		this.refreshButton = this.header.getByRole("button", { name: "Refresh", exact: true });
		this.sendEmailButton = this.header.getByRole("button", {
			name: "Send email",
			exact: true,
		});
		this.scheduleLink = this.header.getByRole("link", { name: "Schedule interview" });
		this.moreButton = this.header.getByRole("button", { name: "More actions", exact: true });
		this.previousButton = this.header.getByRole("button", { name: "Previous candidate" });
		this.nextButton = this.header.getByRole("button", { name: "Next candidate" });

		// Left column
		this.heading = this.panel.getByRole("heading", { level: 1 });
		this.changeStatusButton = this.panel.getByRole("button", { name: "Change status" });
		this.moveToStageButton = this.panel.getByRole("button", { name: "Move to stage" });
		this.rejectButton = this.panel.getByRole("button", { name: "Reject", exact: true });
		this.stageLine = this.panel
			.locator("p")
			.filter({ hasText: /^\s*Stage / })
			.first();
		this.stageBar = this.panel.getByRole("progressbar");
		this.skillsButton = this.panel.getByRole("button", { name: /^Skills and match of / });

		// Right column
		this.journey = this.main.getByRole("list").first();
		this.journeySteps = this.journey.getByRole("listitem");
		this.tabs = this.main.getByRole("tablist");
		this.tabPanel = this.main.getByRole("tabpanel");
		this.notFound = page.getByRole("heading", { name: "Could not open this candidate" });
		this.backToCandidates = page.getByRole("link", { name: "Back to Candidates" });
	}

	/** Opens the candidate and waits for the name, then for every wait to end. `query` is "?tab=documents". */
	async goto(name, query = "") {
		await this.shell.goto(`/candidates/${name}${query}`);
		await this.heading.waitFor();
		await this.shell.waitForLoaded();
	}

	/** Reloads and waits as `goto` does. */
	async reload() {
		await this.page.reload({ waitUntil: "domcontentloaded" });
		await this.heading.waitFor();
		await this.shell.waitForLoaded();
	}

	/** A tab of the right column by its name ("Documents"). The Interview tab's name carries its count. */
	tab(name) {
		return this.tabs.getByRole("tab", { name, exact: name !== "Interview" });
	}

	async openTab(name) {
		await this.tab(name).click();
		await expect(this.tab(name)).toHaveAttribute("aria-selected", "true");
		await this.shell.waitForLoaded();
	}

	// ---- Profile fields (left column) ----

	/** The value cell of a row by its label ("Owner", "Phone"). */
	cell(label) {
		return this.panel
			.locator("dt")
			.filter({ hasText: new RegExp(`^${label}$`) })
			.locator("xpath=following-sibling::dd[1]");
	}

	/** A text, email or phone field. */
	field(label) {
		return this.cell(label).getByRole("textbox");
	}

	/** The picker button of a link field (Owner, Country, Source ...). */
	picker(label) {
		return this.cell(label).getByRole("button").first();
	}

	/** Types into a text field and leaves it with Enter, which saves. */
	async edit(label, value) {
		const input = this.field(label);
		await input.fill(value);
		await input.press("Enter");
	}

	/** Opens a link field, searches and picks the option named `option` (exact). */
	async pick(label, search, option) {
		await this.picker(label).click();
		const box = this.page.getByRole("combobox", { name: label, expanded: true });
		await box.fill(search);
		await this.page.getByRole("option", { name: option }).first().click();
	}

	/** The expected salary range button, and its two fields once opened. */
	get salaryButton() {
		return this.panel.getByRole("button", { name: /^Expected salary: .*\. Edit$/ });
	}
	get salaryMin() {
		return this.panel.getByRole("textbox", { name: "Expected salary, minimum" });
	}
	get salaryMax() {
		return this.panel.getByRole("textbox", { name: "Expected salary, maximum" });
	}
	get salaryError() {
		return this.cell("Expected salary").getByRole("alert");
	}

	// ---- Menus ----

	/** A menu entry by its name (exact for text, a regex as given). */
	menuItem(name) {
		return this.page.getByRole("menuitem", { name, exact: typeof name === "string" });
	}

	/** Opens the "..." menu of the header. */
	async openMore() {
		await this.moreButton.click();
		await this.page.getByRole("menu", { name: "More actions" }).waitFor();
	}

	/** Opens Change status or Move to stage and clicks the entry. `entry` is a name or regex. */
	async chooseStatus(entry) {
		await this.changeStatusButton.click();
		await this.menuItem(entry).click();
	}

	async chooseStage(entry) {
		await this.moveToStageButton.click();
		await this.menuItem(entry).click();
	}

	// ---- Notes ----

	async addNote(text) {
		// The note composer is on the Activity tab.
		if (!(await this.noteBox.isVisible())) await this.openTab("Activity");
		await this.noteBox.fill(text);
		await this.addNoteButton.click();
	}

	/** The note composer of the Activity tab: a rich text box named "Note" (it has no value, so test it with toBeEmpty). */
	get noteBox() {
		return this.tabPanel.getByRole("textbox", { name: "Note", exact: true });
	}

	get addNoteButton() {
		return this.tabPanel.getByRole("button", { name: "Save note", exact: true });
	}

	// ---- Activity ----

	/** The activity category buttons (All, Emails, Notes, Stage and status, Interviews, Offers). */
	category(name) {
		return this.tabPanel.getByRole("radio", { name, exact: true });
	}

	/** The activity items, as listitems of the timeline (not the journey). */
	get activityItems() {
		return this.tabPanel.getByRole("listitem");
	}

	/** Opens Activity on a category and waits for its items or its empty state. */
	async openActivity(name = "All") {
		await this.openTab("Activity");
		await this.category(name).click();
		await expect(this.category(name)).toBeChecked();
		await this.shell.waitForLoaded();
		await expect(
			this.activityItems.first().or(this.tabPanel.getByText(/^No .+ yet$/))
		).toBeVisible();
	}

	// ---- Documents ----

	get documentRows() {
		return this.tabPanel
			.getByRole("row")
			.filter({ hasNot: this.page.getByRole("columnheader") });
	}

	// ---- Assignment ----

	get assignmentAdd() {
		return this.tabPanel.getByRole("button", { name: /^(Add|Edit)$/ });
	}
	get assignmentDialog() {
		return this.page.getByRole("dialog", { name: "Assignment" });
	}
	get assignmentLinks() {
		return this.assignmentDialog.getByRole("textbox", { name: "Links" });
	}
	get assignmentDeadline() {
		return this.assignmentDialog.getByRole("combobox", { name: /^Deadline/ });
	}
	get assignmentSave() {
		return this.assignmentDialog.getByRole("button", { name: "Save", exact: true });
	}

	/** Opens the dialog, replaces the links, saves. Returns nothing: the test reads the result. */
	async saveAssignmentLinks(text) {
		await this.assignmentAdd.click();
		await this.assignmentLinks.fill(text);
		await this.assignmentSave.click();
	}
}
