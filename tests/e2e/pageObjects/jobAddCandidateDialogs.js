import { TargetFields } from "./jobAddCandidate";

/** The "Upload resumes" dialog. */
export class UploadResumesDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Upload resumes" });
		this.target = new TargetFields(page, this.root);
		this.fileInput = this.root.locator('input[type="file"]');
		this.add = this.root.getByRole("button", { name: /^Add \d+ candidate/ });
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.limits = this.root.getByText("PDF or DOCX · up to 50 files, 10 MB each");
		this.list = this.root.getByRole("list").filter({ has: this.root.getByRole("listitem") });
	}

	/** The line under the drop box: "2 files · 1 ready · 1 duplicate". */
	get summary() {
		return this.root.getByText(/^\d+ files? ·|^\d+ files?$/);
	}

	/** The row of a file, found by its file name. */
	fileRow(fileName) {
		return this.root.getByRole("listitem").filter({
			has: this.page.getByRole("button", { name: `Remove ${fileName}`, exact: true }),
		});
	}
}

/** The "Add from talent pool" dialog. */
export class TalentPoolDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Add from talent pool" });
		this.target = new TargetFields(page, this.root);
		this.search = this.root.getByRole("textbox", { name: "Search the talent pool" });
		this.groups = this.root.getByRole("radiogroup", { name: "Who" });
		this.add = this.root.getByRole("button", { name: /^Add( \d+)?( to .*)?$/ });
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.empty = this.root.getByText(/^Nobody (matches|in this group)/);
	}

	/** One of the four groups by its name ("All", "Silver medalists", "Past applicants", "Referrals"). */
	group(name) {
		return this.groups.getByRole("radio", { name: new RegExp(`^${name} · \\d+$`) });
	}

	/** The number after the dot in a group's label. */
	async count(name) {
		const label = await this.group(name).innerText();
		return Number(label.match(/(\d+)\s*$/)[1]);
	}

	/** The row of a person, found by the checkbox that carries their name. */
	person(name) {
		return this.root.getByRole("checkbox", { name: new RegExp(name) });
	}
}

/** The "Ask the team for referrals" dialog. */
export class ReferralDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Ask the team for referrals" });
		this.departments = this.root.getByRole("group", { name: "Departments" });
		this.employees = this.root.getByRole("group", { name: "Also send to" });
		this.message = this.root.getByRole("textbox", { name: "Message (required)" });
		this.send = this.root.getByRole("button", { name: /^Send/ });
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
	}
}
