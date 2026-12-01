import { expect } from "@playwright/test";
import { FlowShell } from "./flowShell";
import { chooseReason } from "../utils/rejectReason";

/** The Candidate page (/candidates/<name>): header, side panel, tabs, Reject and Evaluate. */
export class FlowCandidate {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new FlowShell(page);

		this.side = page.getByRole("complementary");
		this.moveButton = page.getByRole("button", { name: "Move to stage" });
		this.statusButton = page.getByRole("button", { name: "Change status" });
		this.rejectButton = page.getByRole("button", { name: "Reject", exact: true });
		this.journeyCurrent = page.getByRole("listitem").filter({ hasText: "(current)" });
		this.scheduleLink = page.getByRole("link", { name: "Schedule interview" });
		this.activityRows = page.getByRole("tabpanel", { name: "Activity" }).getByRole("listitem");
		this.errorToast = page.getByRole("region", { name: /Notifications/ });
	}

	/** Opens a candidate, with a tab if given ("interview", "evaluation", "activity"). */
	async open(name, tab) {
		await this.shell.goto(`/candidates/${name}${tab ? `?tab=${tab}` : ""}`);
		await expect(this.page.getByRole("tablist")).toBeVisible();
		await this.shell.waitForLoaded();
	}

	/**
	 * Opens the Evaluate dialog of an interview by its link: the Evaluation tab with
	 * `evaluate=<interview>`, the same address a Pending feedback row opens.
	 */
	async openEvaluate(applicantName, interview) {
		await this.shell.goto(`/candidates/${applicantName}?tab=evaluation&evaluate=${interview}`);
		await expect(this.evaluateDialog).toBeVisible();
		await this.shell.waitForLoaded();
	}

	heading(fullName) {
		return this.page.getByRole("heading", { name: fullName, level: 1 });
	}

	tab(name) {
		return this.page.getByRole("tab", { name });
	}

	/** Moves with the "Move to stage" menu. */
	async moveTo(stage) {
		await this.moveButton.click();
		await this.page.getByRole("menuitem", { name: stage, exact: true }).click();
	}

	/** A section of the side panel by its heading ("Profile info", "Campaign"). */
	profileSection(heading) {
		return this.side
			.locator("section")
			.filter({ has: this.page.getByRole("heading", { name: heading, exact: true }) });
	}

	/** The value of a row in a section: its label (a term) is followed by the value (a definition). */
	profileFact(heading, label) {
		return this.profileSection(heading)
			.locator("dt")
			.filter({ hasText: new RegExp(`^${label}$`) })
			.locator("xpath=following-sibling::dd[1]");
	}

	/** The "Stage <name> · N days" line of the side panel. */
	stageLine(stage) {
		return this.side
			.locator("p")
			.filter({ hasText: new RegExp(`Stage ${stage}\\s*·\\s*\\d+ days?`) });
	}

	/** Reject dialog. */
	get rejectDialog() {
		return this.page.getByRole("dialog", { name: /^Reject / });
	}

	async reject({ reason, emailToo = false }) {
		await this.rejectButton.click();
		await expect(this.rejectDialog).toBeVisible();
		await chooseReason(this.page, this.rejectDialog, reason);
		const label = emailToo ? /^Reject and email/ : "Reject only";
		await this.rejectDialog.getByRole("button", { name: label }).click();
	}

	/** An activity entry by its text. */
	activity(text) {
		return this.activityRows.filter({ hasText: text });
	}

	// ---- Evaluate ----

	get evaluateDialog() {
		return this.page.getByRole("dialog", { name: /^Evaluate / });
	}

	get submitEvaluation() {
		return this.evaluateDialog.getByRole("button", { name: "Submit evaluation" });
	}

	/** The overall recommendation radio of the Overall section. */
	recommendation(verdict) {
		return this.evaluateDialog
			.getByRole("radiogroup", { name: "Overall recommendation" })
			.getByRole("radio", { name: verdict, exact: true });
	}

	/** Goes to a section of the Evaluate dialog by its name ("E2E Skill", "Overall"). */
	async section(name) {
		await this.evaluateDialog
			.getByRole("navigation", { name: "Sections" })
			.getByRole("button", { name: new RegExp(`^${name}( |$)`) })
			.first()
			.click();
	}

	/** Rates one question: ticks "Asked" and picks the verdict. */
	async rate({ skill, question, verdict }) {
		await this.section(skill);
		await this.evaluateDialog.getByRole("checkbox", { name: `Asked: ${question}` }).check();
		await this.evaluateDialog
			.getByRole("radiogroup", { name: question })
			.getByRole("radio", { name: verdict, exact: true })
			.check();
	}

	/** Fills the Overall section. Does not submit. */
	async fillOverall({ recommendation, comment }) {
		await this.section("Overall");
		if (recommendation) await this.recommendation(recommendation).check();
		await this.evaluateDialog.getByRole("textbox", { name: /^Comments/ }).fill(comment);
	}
}
