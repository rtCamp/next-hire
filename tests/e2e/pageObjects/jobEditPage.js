import { AppShell } from "./appShell";
import { pageHeader } from "../utils/pageHeader";

/** A list picker (stage, skill, user, interview type) shows only the first options: type to search, then click the option. */
export const searchAndPick = async (page, name) => {
	const list = page.getByRole("listbox");
	await list.getByRole("combobox").fill(name);
	await list.getByRole("option", { name, exact: true }).click();
};

/** A value on the Hiring plan tab: the definition (dd) that follows the term (dt) with this label. */
export const planField = (page, label) =>
	page.locator("dt", { hasText: label }).locator("xpath=following-sibling::dd[1]");

/** A frappe-ui Select is a button with role combobox, not a native select: click it, then click the option. */
export const pickOption = async (page, combobox, name) => {
	await combobox.click();
	await page.getByRole("option", { name, exact: true }).click();
};

/**
 * The Job page (/next-hire/jobs/:name) seen from its edit side: the header buttons, the tabs,
 * the Hiring plan and Posting cards and the small dialogs they open. Methods return locators
 * or values. The tests assert.
 */
export class JobEditPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		// The page header is the first banner: every dialog adds its own banner after it.
		this.header = pageHeader(page);
		this.title = page.getByRole("heading", { level: 1 });
		this.notFound = page.getByRole("heading", { name: "Could not open this job" });
		this.editButton = this.header.getByRole("button", { name: "Edit", exact: true });
		this.addCandidateButton = this.header.getByRole("button", {
			name: "Add candidate",
			exact: true,
		});
		this.moreButton = this.header.getByRole("button", { name: "More actions" });

		this.candidatesTab = page.getByRole("tab", { name: /^Candidates/ });
		this.planTab = page.getByRole("tab", { name: "Hiring plan", exact: true });
		this.postingTab = page.getByRole("tab", { name: "Posting", exact: true });

		// Hiring plan
		this.stagesTable = page.getByRole("table", { name: "Stages and time limits" });
		this.editStagesButton = page.getByRole("button", { name: "Edit stages", exact: true });
		this.editSkillsButton = page.getByRole("button", { name: "Edit skills", exact: true });
		this.noStages = page.getByText("No stages yet", { exact: true });
		this.skillsCard = this.card("Required skills");
		this.teamCard = this.card("Hiring team");

		// Posting
		this.descriptionCard = this.card("Job description");
		this.descriptionEditButton = this.descriptionCard.getByRole("button", {
			name: "Edit",
			exact: true,
		});
		this.assignmentCard = this.card("Assignment");
		this.applicationCard = this.card("Application form");
	}

	/** A card of the Hiring plan or Posting tab, found by its heading. */
	card(heading) {
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ has: this.page.getByRole("heading", { name: heading }) });
	}

	/** Opens a job by its name, with a query string such as "?tab=plan", and waits for its title. */
	async goto(job, query = "") {
		await this.shell.goto(`/jobs/${job}${query}`);
		await this.title.waitFor();
		await this.shell.waitForLoaded();
	}

	async openPlan() {
		await this.planTab.click();
		await this.stagesTable.waitFor();
		await this.shell.waitForLoaded();
	}

	async openPosting() {
		await this.postingTab.click();
		await this.descriptionCard.waitFor();
		await this.shell.waitForLoaded();
	}

	/** The name of a job's address: the last part of the path. */
	jobFromUrl() {
		return new URL(this.page.url()).pathname.split("/").filter(Boolean).pop();
	}

	// ---- Stages and time limits (read) ----

	/** The body rows of the Stages and time limits table (the header row is left out). */
	get stageRows() {
		return this.stagesTable.getByRole("row").filter({ has: this.page.getByRole("cell") });
	}

	/** The row of one stage. */
	stageRow(stage) {
		return this.stageRows.filter({
			has: this.page.getByRole("cell", { name: stage, exact: true }),
		});
	}

	/** Every row as { stage, interview, team, limit, count } read from its cells. */
	async readStages() {
		const rows = await this.stageRows.all();
		const result = [];
		for (const row of rows) {
			const [, stage, interview, team, limit, count] = await row
				.getByRole("cell")
				.allInnerTexts();
			result.push({
				stage: stage.trim(),
				interview: interview.trim(),
				team: team.trim(),
				limit: limit.trim(),
				// The cell holds an "N overdue" badge before the count, when there is one.
				count: Number(count.trim().split(/\s+/).pop()),
				overdue: /overdue/.test(count) ? Number(count.match(/(\d+)\s*overdue/)[1]) : 0,
			});
		}
		return result;
	}

	/** The skills of the Required skills card, in order. */
	skillChips() {
		return this.skillsCard.getByRole("listitem");
	}

	// ---- Stage dialog (a click on a stage row) ----

	get stageDialog() {
		return this.page.getByRole("dialog");
	}

	/** The time limit select of the stage dialog. */
	get stageLimit() {
		return this.stageDialog.getByRole("combobox", { name: "Time limit", exact: true });
	}

	/** Picks a time limit in the stage dialog: "No time limit", "5 days" or "Custom". */
	pickLimit(label) {
		return pickOption(this.page, this.stageLimit, label);
	}

	get stageCustomDays() {
		return this.stageDialog.getByRole("spinbutton", { name: "Time limit in days" });
	}

	get stageSave() {
		return this.stageDialog.getByRole("button", { name: "Save", exact: true });
	}

	// ---- Edit skills dialog ----

	get skillsDialog() {
		return this.page.getByRole("dialog", { name: "Edit skills" });
	}

	skillRemove(skill) {
		return this.skillsDialog.getByRole("button", { name: `Remove ${skill}`, exact: true });
	}

	get skillsAdd() {
		return this.skillsDialog.getByRole("button", { name: "Add a skill", exact: true });
	}

	get skillsSave() {
		return this.skillsDialog.getByRole("button", { name: "Save", exact: true });
	}

	/** Picks a skill from the open "Add a skill" list. */
	async addSkill(skill) {
		await this.skillsAdd.click();
		await searchAndPick(this.page, skill);
	}
}
