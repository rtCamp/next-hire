import { CandidateEvaluationPage } from "./candidateEvaluationPage";

/** The Evaluate modal (the panelist's form) and the Set up evaluation form dialog. */
export class CandidateEvaluationDialog extends CandidateEvaluationPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		super(page);
		this.modal = page.getByRole("dialog");
		this.title = this.modal.getByRole("heading", { level: 3 });
		this.sections = this.modal.getByRole("navigation", { name: "Sections" });
		this.comment = this.modal.getByRole("textbox", { name: /^Comments/ });
		this.recommendation = this.modal.getByRole("radiogroup", {
			name: "Overall recommendation",
		});
		this.note = this.modal.locator("div.flex-wrap").getByText(/./).last();
		this.next = this.modal.getByRole("button", {
			name: /^(Next: |Submit evaluation$|Update evaluation$)/,
		});
		this.submit = this.modal.getByRole("button", {
			name: /^(Submit evaluation|Update evaluation)$/,
		});
		this.editForm = this.modal.getByRole("button", { name: "Edit form" });
		this.done = this.modal.getByRole("button", { name: "Done" });
		this.editFeedback = this.modal.getByRole("button", { name: "Edit feedback" });
		this.couldNotLoad = this.modal.getByText("Could not load this evaluation.");
		this.blocker = this.modal.getByText(
			/^(Only the interview panel|This interview is|You can evaluate this interview from)/
		);
		this.loading = this.modal.getByRole("status", { name: /Loading/ });
	}

	/** Opens a scorecard link (?evaluate=): the modal opens at once, so the page behind it is hidden from roles. */
	async gotoScorecard(candidate, interview, tab = "evaluation") {
		await this.shell.goto(`/candidates/${candidate}?tab=${tab}&evaluate=${interview}`);
		await this.ready();
	}

	/** Waits until the modal has its form. */
	async ready() {
		await this.modal.waitFor();
		await this.shell.waitForLoaded();
	}

	section(name) {
		return this.sections.getByRole("button", {
			name: new RegExp(`^${name}(?: \\d+| Done)?$`),
		});
	}

	/** The tick of a question of the open section, by the question's text. */
	asked(question) {
		return this.modal.getByRole("checkbox", { name: `Asked: ${question}` });
	}

	/** The rating buttons of a question. */
	ratingOf(question) {
		return this.modal.getByRole("radiogroup", { name: question });
	}

	async rate(question, verdict) {
		const box = this.asked(question);
		if (!(await box.isChecked())) await box.check();
		await this.ratingOf(question).getByRole("radio", { name: verdict, exact: true }).click();
	}

	async recommend(verdict, text) {
		await this.recommendation.getByRole("radio", { name: verdict, exact: true }).click();
		await this.comment.fill(text);
	}

	/** The skill form's steps (Set up the evaluation form). */
	step(name) {
		return this.modal
			.getByRole("list", { name: "Steps" })
			.getByRole("button", { name: new RegExp(name) });
	}
}
