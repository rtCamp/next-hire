import { expect } from "@playwright/test";
import { FlowShell } from "./flowShell";

/** Home: the cards the flows read. Rows are found by the candidate's unique name. */
export class FlowHome {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new FlowShell(page);
		this.greeting = page.getByRole("heading", { name: /^Hey / });
	}

	/** Opens Home. `query` is for example "?schedule=day&day=2026-11-18". */
	async open(query = "") {
		await this.shell.goto(`/${query}`);
		await expect(this.greeting).toBeVisible();
		await this.shell.waitForLoaded();
	}

	/** Schedule card: the link of an interview with the candidate. */
	scheduleLink(candidateName) {
		return this.page.getByRole("link", { name: `Open the interview with ${candidateName}` });
	}

	get scheduleTabs() {
		return {
			today: this.page.getByRole("radio", { name: "Today" }),
			week: this.page.getByRole("radio", { name: "This week" }),
		};
	}

	/** Pending feedback card: the row of a candidate (the link is under the row). */
	pendingRow(candidateName) {
		return this.page.getByRole("link", { name: `Open the evaluation of ${candidateName}` });
	}

	/** Evaluations card: the row link of a candidate by its Job Applicant id. Its badge is the link's name. */
	evaluationLink(applicantName) {
		return this.page.locator(
			`a[href^="/next-hire/candidates/${applicantName}?tab=evaluation"]`
		);
	}

	/** Jobs card row. */
	jobLink(title) {
		return this.page.getByRole("link", { name: title, exact: true });
	}

	offerButton(candidateName) {
		return this.page.getByRole("button", { name: `Open the offer to ${candidateName}` });
	}
}
