import { pickOption, searchAndPick } from "./jobEditPage";

/**
 * The stage editor that the job form's Stages tab and the Hiring plan's Edit stages share
 * (components/jobs/StagesEditor.vue). `root` is the dialog that holds it. Methods return
 * locators or values. The tests assert.
 */
export class StagesEditor {
	/** @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} root */
	constructor(page, root) {
		this.page = page;
		this.root = root;
		this.table = root.getByRole("table", { name: "Stages", exact: true });
		this.addStage = root.getByRole("button", { name: "Add stage", exact: true });
		this.selectAll = root.getByRole("checkbox", { name: "Select every stage" });
		// The bar that says what was removed (with Undo) and the one that refuses a removal.
		this.removedBar = root.getByRole("status").filter({ hasText: /^Removed / });
		this.undo = root.getByRole("button", { name: "Undo", exact: true });
		this.blockedAlert = root.getByRole("alert");
		this.empty = root.getByText("No stages yet", { exact: true });
		// Each stage row is marked by the app with data-stage-row.
		this.rows = this.table.locator("[data-stage-row]");
	}

	/** The row of the stage at `position` (1 based). */
	row(position) {
		return this.rows.nth(position - 1);
	}

	/** The names of the stages, in order. The fourth cell of a row is the stage picker. */
	stageNames() {
		return this.rows.locator(':scope > [role="cell"]:nth-child(4)').allInnerTexts();
	}

	/** The stage picker button of a row. */
	stagePicker(position) {
		return this.row(position).getByRole("cell").nth(3).getByRole("button").first();
	}

	actions(position) {
		return this.root.getByRole("button", {
			name: `Actions for stage ${position}`,
			exact: true,
		});
	}

	/** The drag handle of a row: the app moves the row on the up and down arrows. */
	handle(position) {
		return this.root.getByRole("button", {
			name: new RegExp(`\\(stage ${position}\\)\\. Drag`),
		});
	}

	limit(position) {
		return this.root.getByRole("combobox", {
			name: `Time limit of stage ${position}`,
			exact: true,
		});
	}

	customDays(position) {
		return this.root.getByRole("spinbutton", {
			name: `Time limit of stage ${position}, in days`,
			exact: true,
		});
	}

	/** The Now column of a row: the candidates in the stage. Empty on a form with no counts. */
	nowCell(position) {
		return this.row(position).getByRole("cell").nth(6);
	}

	/** Opens the "..." menu of a row and picks an item: "Move up", "Duplicate", "Remove stage", "Edit details". */
	async choose(position, item) {
		await this.actions(position).click();
		await this.page.getByRole("menuitem", { name: item, exact: true }).click();
	}

	/** Picks `stage` in the stage picker of a row. */
	async pickStage(position, stage) {
		await this.stagePicker(position).click();
		await searchAndPick(this.page, stage);
	}

	/** Picks an interview type in the row's interview picker. */
	async pickInterview(position, type) {
		await this.row(position).getByRole("cell").nth(4).getByRole("button").first().click();
		await searchAndPick(this.page, type);
	}

	/** Sets a preset time limit ("5 days", "No time limit") or Custom with a number of days. */
	async setLimit(position, label, days) {
		await pickOption(this.page, this.limit(position), label);
		if (days !== undefined) await this.customDays(position).fill(String(days));
	}

	/** The details row under a stage (team, candidate email, team email), once "Edit details" is open. */
	details(position) {
		const row = this.row(position);
		return {
			teamInput: row.getByRole("textbox", { name: new RegExp(`team of stage ${position}`) }),
			chips: row.getByRole("group", { name: "Team" }),
			candidateEmail: row.getByRole("button", { name: "Candidate email" }),
			teamEmail: row.getByRole("button", { name: "Team email" }),
		};
	}
}

/** The Hiring plan's Edit stages dialog. */
export class EditStagesDialog extends StagesEditor {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		super(page, page.getByRole("dialog", { name: "Edit stages" }));
		this.dialog = this.root;
		this.save = this.root.getByRole("button", { name: "Save", exact: true });
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.unsaved = this.root.getByText("Unsaved changes", { exact: true });
	}
}
