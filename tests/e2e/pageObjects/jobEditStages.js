import { expect } from "@playwright/test";
import { searchAndPick } from "./jobEditPage";

/**
 * The stage editor that the job form's Stages tab, the Hiring plan's Edit stages and the pipeline
 * template form share (components/jobs/StagesEditor.vue). It is a list of stages with the settings of
 * the picked stage beside it. `root` is the dialog that holds it. Methods return locators or values.
 * The tests assert.
 *
 * A stage's settings show only while its row is picked: `select(position)` picks it, and the methods
 * that work on the settings (pickStage, setLimit, choose, details...) pick it first.
 */
export class StagesEditor {
	/** @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} root */
	constructor(page, root) {
		this.page = page;
		this.root = root;
		this.list = root.getByRole("list", { name: "Stages", exact: true });
		this.addStage = root.getByRole("button", { name: "Add stage", exact: true });
		this.selectAll = root.getByRole("checkbox", { name: "Select every stage" });
		// The bar that says what was removed (with Undo) and the one that refuses a removal.
		this.removedBar = root.getByRole("status").filter({ hasText: /^Removed / });
		this.undo = root.getByRole("button", { name: "Undo", exact: true });
		this.blockedAlert = root.getByRole("alert");
		this.empty = root.getByText("No stages yet", { exact: true });
		// Each stage row is marked by the app with data-stage-row.
		this.rows = this.list.locator("[data-stage-row]");
		// The settings of the picked stage.
		this.panel = root.getByRole("region", { name: /^Stage \d+: / });
		this.stageField = this.panel.getByRole("button", { name: "Stage", exact: true });
		this.interviewField = this.panel.getByRole("button", { name: "Interview", exact: true });
	}

	/** The row of the stage at `position` (1 based). */
	row(position) {
		return this.rows.nth(position - 1);
	}

	/** The button of a row that picks it: its number, its stage and its summary. */
	rowButton(position) {
		return this.row(position).getByRole("button", { name: /^\d+ / });
	}

	/** Picks the row at `position`, so its settings show. */
	async select(position) {
		await this.rowButton(position).click();
		await expect(this.panel).toHaveAccessibleName(new RegExp(`^Stage ${position}: `));
	}

	/** The names of the stages, in order: the first line of each row's pick button. */
	stageNames() {
		return this.rows.evaluateAll((rows) =>
			rows.map((row) => {
				const pick = [...row.querySelectorAll("button")].find(
					(button) => !button.hasAttribute("draggable") && !button.getAttribute("role")
				);
				return pick.children[1].children[0].textContent.trim();
			})
		);
	}

	/**
	 * The stage name of a row, as a locator to assert on. It is the row's own text, so it needs no
	 * click and shows "Pick a stage" while the row has no stage.
	 */
	stagePicker(position) {
		return this.rowButton(position)
			.locator(":scope > span")
			.nth(1)
			.locator(":scope > span")
			.first();
	}

	/** The drag handle of a row: the app moves the row on the up and down arrows. */
	handle(position) {
		return this.root.getByRole("button", {
			name: new RegExp(`\\(stage ${position}\\)\\. Drag`),
		});
	}

	/** The time limit choices of the picked stage (None, 3 days ... Custom). */
	limit(position) {
		return this.root.getByRole("group", {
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

	/** The count of candidates in the picked stage ("2 candidates now"). Empty on a form with no counts. */
	nowCell() {
		return this.panel.getByText(/\d+ candidates? now$/);
	}

	/**
	 * Picks a row and uses a button of its settings: "Move up", "Move down", "Duplicate" or "Remove stage".
	 * "Edit details" only picks the row, because the details always show beside it.
	 */
	async choose(position, item) {
		await this.select(position);
		if (item === "Edit details") return;
		await this.panel.getByRole("button", { name: item, exact: true }).click();
	}

	/** Picks `stage` in the Stage field of a row. */
	async pickStage(position, stage) {
		await this.select(position);
		await this.stageField.click();
		await searchAndPick(this.page, stage);
	}

	/** Picks an interview type in the Interview field of a row. */
	async pickInterview(position, type) {
		await this.select(position);
		await this.interviewField.click();
		await searchAndPick(this.page, type);
	}

	/** Sets a preset time limit ("5 days", "No time limit") or Custom with a number of days. */
	async setLimit(position, label, days) {
		await this.select(position);
		const choice = label === "No time limit" ? "None" : label;
		await this.limit(position).getByRole("radio", { name: choice, exact: true }).click();
		if (days !== undefined) await this.customDays(position).fill(String(days));
	}

	/** The details of the picked stage: team, candidate email and team email. */
	details(position) {
		return {
			teamInput: this.panel.getByRole("textbox", {
				name: new RegExp(`team of stage ${position}`),
			}),
			// A team member shows as a chip with a button that removes it (the chip says the name, or the email).
			member: (email) =>
				this.panel.getByRole("button", {
					name: `Remove ${email} from the team`,
					exact: true,
				}),
			candidateEmail: this.panel.getByRole("button", { name: "Candidate email" }),
			teamEmail: this.panel.getByRole("button", { name: "Team email" }),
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
