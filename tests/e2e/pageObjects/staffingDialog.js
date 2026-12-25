import { expect } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";

/** The record dialog of the Staffing plans page: a new plan or an open one. Methods return locators or act. */
export class StaffingDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog");

		this.createButton = this.root.getByRole("button", { name: "Create", exact: true });
		this.saveButton = this.root.getByRole("button", { name: "Save", exact: true });
		this.submitButton = this.root.getByRole("button", { name: "Submit", exact: true });
		this.deleteButton = this.root.getByRole("button", { name: "Delete", exact: true });
		this.cancelPlanButton = this.root.getByRole("button", {
			name: "Cancel Staffing Plan",
			exact: true,
		});
		this.keepIt = this.root.getByRole("button", { name: "Keep it", exact: true });
		this.cancelIt = this.root.getByRole("button", { name: "Cancel it", exact: true });
		// The header has a "Close" X as well. The footer button is the last one.
		this.closeButton = this.root.getByRole("button", { name: "Close", exact: true }).last();
		// "Required: To Date, Staffing Details" or "Unsaved changes", under the form.
		this.hint = this.root.locator('[aria-live="polite"]');
		this.title = this.root.getByRole("heading", { level: 3 }).first();
		this.loading = page.getByRole("status", { name: "Loading the Staffing Plan" });

		this.nameBox = this.root.getByRole("textbox", { name: "Name (required)" });
		this.company = this.root.getByRole("button", { name: "Company (required)" });
		this.department = this.root.getByRole("button", { name: "Department", exact: true });
		this.fromDate = this.root.getByRole("combobox", { name: "From Date (required)" });
		this.toDate = this.root.getByRole("combobox", { name: "To Date (required)" });
		this.details = this.root.getByRole("table", { name: "Staffing Details" });
		this.addRowButton = this.root.getByRole("button", { name: "Add row", exact: true });
		this.fields = this.root.getByRole("textbox").or(this.root.getByRole("spinbutton"));
	}

	/** Waits until the form has loaded (a spinner shows while it does). */
	async waitForForm() {
		await this.root.waitFor();
		await this.loading.waitFor({ state: "detached" });
	}

	/**
	 * Waits for the empty form of a new plan. The dialog first shows the plan it last held, with
	 * its Delete button, until the new form has loaded, so the form counts as new once the name box
	 * is empty and Delete is gone.
	 */
	async waitForNewForm() {
		await this.waitForForm();
		await expect(this.nameBox).toHaveValue("");
		await expect(this.deleteButton).toHaveCount(0);
	}

	/** Row `index` (1 is the first row) of the Staffing Details table. */
	row(index) {
		// The header is the first row of the table.
		return this.details.getByRole("row").nth(index);
	}

	vacancies(index) {
		return this.row(index).getByRole("spinbutton", { name: "Vacancies" });
	}

	positions(index) {
		return this.row(index).getByRole("spinbutton", { name: "Number Of Positions" });
	}

	/** The button that shows the designation of a row ("Not set" while empty). */
	designationButton(index) {
		return this.row(index).getByRole("cell").nth(1).getByRole("button").first();
	}

	/** The row of a table as the Desk-style texts of its designation and vacancies. */
	async rowValues() {
		return this.details.getByRole("row").evaluateAll((rows) =>
			rows.slice(1).map((row) => ({
				designation: row
					.querySelectorAll('[role="cell"]')[1]
					?.innerText.split("\n")[0]
					.trim(),
				vacancies: row.querySelector('input[aria-label="Vacancies"]')?.value,
				positions: row.querySelector('input[aria-label="Number Of Positions"]')?.value,
			}))
		);
	}

	/** Types a date into a date field and confirms it. */
	async setDate(field, iso) {
		await field.fill(iso);
		await field.press("Enter");
	}

	async addRow() {
		await this.addRowButton.click();
	}

	/** Picks a designation for row `index` from the picker (the search finds it by its name). */
	async pickDesignation(index, designation) {
		await this.designationButton(index).click();
		await this.page.keyboard.type(designation);
		await this.page.getByRole("option", { name: designation, exact: true }).click();
	}

	/** Picks an option of a picker button (Company or Department) by typing part of its name. */
	async pick(button, text, optionName = text) {
		await button.click();
		await this.page.keyboard.type(text);
		await this.page.getByRole("option", { name: optionName, exact: true }).click();
	}

	/**
	 * Makes a change and clicks `button` (Create or Save) until the app has saved. The app loads the
	 * form again a moment after it opens, and that can wipe what was typed, so a click may find
	 * nothing to save: the change is made again until a save_record call has been answered.
	 */
	async submitChange(change, button) {
		await expect(async () => {
			await change();
			const answered = this.page.waitForResponse(
				(response) => response.url().includes("records.save_record"),
				{ timeout: 5000 }
			);
			await button.click({ timeout: 3000 });
			expect((await answered).ok()).toBe(true);
		}).toPass({ timeout: scaleTimeout(30000) });
	}

	/**
	 * Clicks `button` once and returns the answer of save_record, for a save the server may refuse.
	 * Nothing is retried, so a refusal is not sent twice.
	 */
	async trySave(button) {
		const answered = this.page.waitForResponse((response) =>
			response.url().includes("records.save_record")
		);
		await button.click();
		return answered;
	}

	/** Clicks Save and checks that the server took it. */
	async save() {
		expect((await this.trySave(this.saveButton)).ok()).toBe(true);
	}

	/** Fills the form of a new plan with a name, two dates and the rows `[{ designation, vacancies }]`. */
	async fillNew({ name, from, to, rows = [] }) {
		await this.nameBox.fill(name);
		await this.setDate(this.fromDate, from);
		await this.setDate(this.toDate, to);
		for (const [index, row] of rows.entries()) {
			await this.addRow();
			if (row.designation) await this.pickDesignation(index + 1, row.designation);
			if (row.vacancies !== undefined) {
				await this.vacancies(index + 1).fill(String(row.vacancies));
			}
		}
	}
}
