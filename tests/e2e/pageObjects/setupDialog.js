import { expect } from "@playwright/test";
import { scaleTimeout } from "../utils/timeouts";

/** The record dialog of a Setup page: a new record or an open one. Methods return locators or act. */
export class SetupDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog");

		this.createButton = this.root.getByRole("button", { name: "Create", exact: true });
		this.saveButton = this.root.getByRole("button", { name: "Save", exact: true });
		this.deleteButton = this.root.getByRole("button", { name: "Delete", exact: true });
		// The header has a "Close" X as well. The footer button is the last one.
		this.closeButton = this.root.getByRole("button", { name: "Close", exact: true }).last();
		this.keepIt = this.root.getByRole("button", { name: "Keep it", exact: true });
		// "Required: Reason" or "Unsaved changes", under the form.
		this.hint = this.root.locator('[aria-live="polite"]');
		this.title = this.root.getByRole("heading", { level: 3 }).first();
		this.loading = page.getByRole("status", { name: /^Loading the / });
	}

	/** A textbox of the form by its label (a string or a RegExp). */
	textbox(name) {
		return this.root.getByRole("textbox", { name });
	}

	/** A checkbox of the form by its label. */
	checkbox(name) {
		return this.root.getByRole("checkbox", { name, exact: true });
	}

	/** The question under the Delete button: "Delete <name>?". */
	deleteQuestion(name) {
		return this.root.getByText(`Delete ${name}?`, { exact: true });
	}

	/** The rich text box of a Text Editor field ("Hints", "Response"). */
	editor(groupName) {
		return this.root.getByRole("group", { name: groupName }).getByRole("textbox");
	}

	/** Waits until the form has loaded (a spinner shows while it does). */
	async waitForForm() {
		await this.root.waitFor();
		await this.loading.waitFor({ state: "detached" });
	}

	/**
	 * Fills the form of a new record of a Setup page: its name and what the doctype needs
	 * on top (an Email Template needs a Subject and a Response, a pipeline template a stage).
	 */
	async fillNew(entity, name, { stage } = {}) {
		await this.textbox(entity.nameLabel).fill(name);
		if (entity.key === "email-template") {
			await this.textbox(/^Subject \(required\)/).fill(`${name} subject`);
			await this.editor(/^Response/).fill("E2E body");
		}
		if (entity.key === "interview-type") {
			// A new site asks for an Expected Skillset: one row with a skill. The form can reload and wipe it (see
			// submitChange), so a row is added only when the table is empty, and a skill picked only when it is not set.
			const skills = this.root.getByRole("group", { name: /^Expected Skillset/ });
			if (await skills.getByText("No rows yet").isVisible()) {
				await skills.getByRole("button", { name: "Add row", exact: true }).click();
			}
			const skill = skills.getByRole("button", { name: "Not set", exact: true });
			if (await skill.isVisible()) {
				await skill.click({ timeout: 3000 });
				await this.page.getByRole("option").first().click({ timeout: 3000 });
			}
		}
		if (entity.key === "pipeline-template") {
			await this.pickStage(stage);
		}
	}

	/**
	 * Makes a change in the form and clicks `button` (Create or Save) until the app has saved.
	 * The app loads the form again a moment after it opens, and that wipes what was typed
	 * before, so a click can find nothing to save. The change is made again until a
	 * save_record call has been answered.
	 */
	async submitChange(change, button) {
		await expect(async () => {
			await change();
			const answered = this.page.waitForResponse(
				(response) => response.url().includes("records.save_record"),
				{ timeout: 5000 }
			);
			// When the click fails, nobody awaits `answered`: keep its timeout from becoming an unhandled error.
			answered.catch(() => {});
			await button.click({ timeout: 3000 });
			expect((await answered).ok()).toBe(true);
		}).toPass({ timeout: scaleTimeout(30000) });
	}

	/** Creates a record from the open, empty form. */
	async create(entity, name, options) {
		await this.submitChange(() => this.fillNew(entity, name, options), this.createButton);
	}

	/** Changes an open record with `change` and clicks Save. */
	async edit(change) {
		await this.submitChange(change, this.saveButton);
	}

	/** Adds a stage row to a pipeline template and picks the stage by its name. */
	async pickStage(stage) {
		// This runs again when the form reloads and wipes the change (see submitChange): add a row only when none is there.
		// The Stage picker is the button named "Stage" in the stage panel; the row on the left also says "Pick a stage".
		const picker = this.root.getByRole("button", { name: "Stage", exact: true });
		if (!(await picker.isVisible())) {
			await this.root.getByRole("button", { name: "Add stage", exact: true }).click();
		}
		await picker.click({ timeout: 3000 });
		await this.page.keyboard.type(stage);
		// A short timeout, so a picker the reload closed fails fast and submitChange starts again.
		await this.page.getByRole("option", { name: stage }).click({ timeout: 3000 });
	}
}
