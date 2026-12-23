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
		// The same link also sits in the Evaluations card of a held interview: read the Pending feedback card.
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ has: this.page.getByRole("heading", { name: /^Pending feedback/ }) })
			.getByRole("link", { name: `Open the evaluation of ${candidateName}` });
	}

	/** Evaluations card: the row link of a candidate by its Job Applicant id. Its badge is the link's name. */
	evaluationLink(applicantName) {
		// Older apps have one link per row, with the badge inside. Newer ones have the row link and, after it, a
		// separate badge link: the last one is the badge in both.
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ has: this.page.getByRole("heading", { name: "Evaluations", exact: true }) })
			.locator(`a[href^="/next-hire/candidates/${applicantName}?tab=evaluation"]`)
			.last();
	}

	/** Jobs card row. */
	jobLink(title) {
		return this.page.getByRole("link", { name: title, exact: true });
	}

	offerButton(candidateName) {
		return this.page.getByRole("button", { name: `Open the offer to ${candidateName}` });
	}
}
