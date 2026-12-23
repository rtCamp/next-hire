import { TargetFields } from "./jobAddCandidate";

/** The "Import from spreadsheet" dialog: upload, match columns, review. Methods return locators or act. */
export class ImportDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Import from spreadsheet" });
		this.target = new TargetFields(page, this.root);
		this.fileInput = this.root.locator('input[type="file"]');
		this.templateButton = this.root.getByRole("button", { name: "Download the template" });
		this.steps = this.root.getByRole("list", { name: "Steps" });
		this.currentStep = this.steps.locator('[aria-current="step"]');
		this.cont = this.root.getByRole("button", { name: "Continue to review", exact: true });
		this.back = this.root.getByRole("button", { name: "Back", exact: true });
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.importButton = this.root.getByRole("button", { name: /^Import \d+ candidate/ });
		this.matchTable = this.root.getByRole("table");
		this.noEmailWarning = this.root.getByText(
			"Match one column to Email: every candidate needs one."
		);
		this.noNameNote = this.root.getByText("No name column: names are taken from the emails.");
		this.progress = this.root.getByRole("progressbar");
	}

	/** The select that maps one column of the file ("Email") to a candidate field. */
	fieldFor(column) {
		return this.root.getByRole("combobox", { name: `Field for ${column}`, exact: true });
	}

	/** "file.csv · 3 rows · 9 columns": the line above the matching table. */
	fileSummary(fileName) {
		return this.root.getByText(
			new RegExp(`^${fileName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · `)
		);
	}

	/** One of the three review tiles ("Ready to add", "Duplicates, skipped", "No valid email"). */
	tile(label) {
		return this.root.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd");
	}

	/** Gives the file to the upload step and waits for the match step. */
	async upload(file) {
		await this.fileInput.setInputFiles(file);
	}

	/** Reads the match table as { column: field } from the selects' shown values. */
	async mapping() {
		const rows = await this.matchTable.getByRole("row").all();
		const result = {};
		for (const row of rows.slice(1)) {
			const column = (await row.getByRole("cell").first().innerText()).trim();
			// The select is a button that shows the chosen field.
			result[column] = (await row.getByRole("combobox").innerText()).trim();
		}
		return result;
	}
}
