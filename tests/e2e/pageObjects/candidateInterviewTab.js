import { CandidateEvaluationPage } from "./candidateEvaluationPage";

/** The Interview tab of the Candidate page: the schedule, the rounds and the open round's feedback. */
export class CandidateInterviewTab extends CandidateEvaluationPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		super(page);
		this.panel = page.getByRole("tabpanel", { name: /^Interview/ });
		this.scheduleHeading = this.panel.getByRole("heading", { name: "Schedule", exact: true });
		// The first list of the panel is the schedule: the rounds are buttons, the feedback is articles.
		this.rows = this.panel.getByRole("list").first().getByRole("listitem");
		this.noInterviews = this.panel.getByText("No interviews yet");
		this.roundFilter = this.panel.getByRole("radiogroup", { name: "Rounds" });
		this.noRoundMatches = this.panel.getByText("No round matches.");
		this.roundCards = this.panel.getByRole("button", {
			name: /^(Round \d+ · )?(No date|[A-Z][a-z]{2} \d+)/,
		});
		this.openHeading = this.panel.getByRole("heading", { level: 3 });
		this.average = this.panel.getByText(/^Average\s/);
		this.expandAll = this.panel.getByRole("button", { name: "Expand all" });
		this.collapseAll = this.panel.getByRole("button", { name: "Collapse all" });
		this.feedbackCards = this.panel.getByRole("article");
		this.evaluate = this.panel.getByRole("button", { name: /^(Evaluate|Edit evaluation)$/ });
		this.sendReminder = this.panel.getByRole("button", { name: "Send reminder" });
		this.notSubmitted = this.panel.getByText("Not submitted");
		this.statusButtons = this.panel.getByRole("button", { name: /^Status: .*\. Change it$/ });
	}

	async goto(candidate, query = "") {
		await super.goto(candidate, "interview", query);
		await this.scheduleHeading.waitFor();
	}

	/** The schedule row of an interview: its link carries the interview's name. */
	row(interview) {
		return this.rows.filter({ has: this.page.locator(`a[href*="event=${interview}"]`) });
	}

	filter(label) {
		return this.roundFilter.getByRole("radio", { name: new RegExp(`^${label}`) });
	}

	/** The round card of the open filter that holds this text. */
	roundCard(text) {
		return this.panel.getByRole("button", { name: text });
	}

	/** The status menu item of the open menu. */
	statusItem(status) {
		return this.page.getByRole("menuitem", { name: status, exact: true });
	}

	feedbackOf(person) {
		return this.feedbackCards.filter({ hasText: person });
	}
}
