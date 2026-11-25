import { AppShell } from "./appShell";

/**
 * The Candidate page shell for the Interview and Evaluation tabs: opening a tab, the actions under
 * the candidate's name and the header. Methods return locators or values. The tests assert.
 */
export class CandidateEvaluationPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		this.tabList = page.getByRole("tablist");
		this.couldNotOpen = page.getByRole("heading", { name: "Could not open this candidate" });
		this.profile = page
			.locator("aside")
			.filter({ has: page.getByRole("heading", { level: 1 }) });
		this.name = this.profile.getByRole("heading", { level: 1 });
		this.changeStatus = this.profile.getByRole("button", { name: "Change status" });
		this.moveToStage = this.profile.getByRole("button", { name: "Move to stage" });
		this.reject = this.profile.getByRole("button", { name: "Reject", exact: true });
		this.scheduleLink = page.getByRole("link", { name: "Schedule interview" }).first();
		this.dialog = page.getByRole("dialog");
		// The Owner row of Profile info: a term with its value button after it.
		this.ownerButton = this.profile
			.locator("dt", { hasText: "Owner" })
			.locator("xpath=following-sibling::dd[1]")
			.getByRole("button")
			.first();
	}

	/** Opens a tab ("interview", "evaluation", ...) of a candidate and waits until it has loaded. */
	async goto(candidate, tab = "interview", query = "") {
		await this.shell.goto(`/candidates/${candidate}?tab=${tab}${query}`);
		await this.tabList.waitFor();
		await this.shell.waitForLoaded();
	}

	tab(name) {
		return this.tabList.getByRole("tab", { name: new RegExp(`^${name}`) });
	}

	/** An item of the Move to stage menu. */
	stageItem(stage) {
		return this.page.getByRole("menuitem", { name: new RegExp(`^${stage}`) });
	}
}
