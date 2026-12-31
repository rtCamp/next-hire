import { expect } from "@playwright/test";
import { FlowShell } from "./flowShell";

/** The Setup pages for the flows: a toast, an Interview Type's evaluation form and the delete question. */
export class FlowSetup {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new FlowShell(page);
		this.form = page.getByRole("dialog", { name: "Set up the evaluation form" });
		this.search = this.form.getByRole("textbox", { name: "Search skills" });
	}

	/** The "Evaluation form" button in the row of an Interview Type. */
	formButton(type) {
		return this.page.getByRole("button", { name: `Evaluation form for ${type}`, exact: true });
	}

	/** Ticks skills of the evaluation form: each is found by its name, the ticks stay while the search changes. */
	async pickSkills(skills) {
		for (const skill of skills) {
			await this.search.fill(skill);
			await this.form.getByRole("checkbox", { name: skill }).check();
		}
	}

	/** Goes through Questions and Review, saves the form and returns once the server has answered. */
	async saveForm() {
		await this.form.getByRole("button", { name: /^Next: Questions/ }).click();
		await this.form.getByRole("button", { name: /^Next: Review/ }).click();
		const saved = this.page.waitForResponse((response) =>
			response.url().includes("evaluation.save_form")
		);
		await this.form.getByRole("button", { name: "Save form" }).click();
		expect((await saved).ok()).toBe(true);
	}
}
