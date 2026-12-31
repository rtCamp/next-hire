import { CandidateEvaluationPage } from "./candidateEvaluationPage";

/** The Evaluation tab of the Candidate page: the numbers, who is waited on and each evaluation. */
export class CandidateEvaluationTab extends CandidateEvaluationPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		super(page);
		this.panel = page.getByRole("tabpanel", { name: "Evaluation" });
		this.heading = this.panel.getByRole("heading", { name: "Evaluation", exact: true });
		this.addEvaluation = this.panel.getByRole("button", { name: "Add evaluation" });
		this.noFeedback = this.panel.getByText("No feedback yet");
		this.submittedNote = this.panel.getByText("Your feedback is in.");
		this.waitingHeading = this.panel.getByRole("heading", { name: "Waiting on" });
		this.sendReminder = this.panel.getByRole("button", { name: "Send reminder" });
		this.copyLink = this.panel.getByRole("button", { name: "Copy scorecard link" });
		this.formNote = this.panel
			.getByRole("status")
			.filter({ hasText: "has no evaluation form yet" });
		this.setUpForm = this.panel.getByRole("button", { name: "Set up evaluation form" });
		this.gauge = this.panel.getByRole("img", { name: /^Overall score/ });
		this.skillRows = this.panel.getByRole("row").filter({ hasText: "out of 5" });
		this.evaluations = this.panel.getByRole("article");
		this.breakdown = this.panel.getByRole("img", {
			name: /^(Strong no|No|Yes|Strong yes|No answers)/,
		});
		// The strip of four numbers: the one section that holds the "Overall score" label.
		this.numbers = this.panel
			.locator("section")
			.filter({ has: page.getByText("Overall score", { exact: true }) });
	}

	async goto(candidate, query = "") {
		await super.goto(candidate, "evaluation", query);
		await this.heading.waitFor();
	}

	/** A cell of the number strip by its label: "Overall score", "Recommended", "Agreement", "Who gave feedback". */
	cell(label) {
		return this.numbers
			.locator("div")
			.filter({ has: this.page.getByText(label, { exact: true }) })
			.last();
	}

	/** The overall score text, for example "3.7/5". */
	overall() {
		return this.cell("Overall score").getByText(/^[\d.]+\/5$|^—\/5$/);
	}

	percent() {
		return this.cell("Overall score").getByText(/^\d+%$|^—$/);
	}

	/** A row of "Waiting on": a panel member who owes feedback. */
	waitingRow(name) {
		return this.panel
			.locator("section")
			.filter({ has: this.page.getByRole("heading", { name: "Waiting on" }) })
			.locator(":scope > div")
			.filter({ hasText: name });
	}

	/** The skill grid row of a skill: its first cell says "<skill> Close" or "<skill> Disagree". */
	skillRow(skill) {
		return this.panel.getByRole("row").filter({
			has: this.page.getByRole("cell", { name: new RegExp(`^${skill} (Close|Disagree)`) }),
		});
	}
}
