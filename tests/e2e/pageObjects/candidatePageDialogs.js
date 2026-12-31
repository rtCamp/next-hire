import { reasonPicker } from "../utils/rejectReason";

/** The dialogs of the Candidate page: Reject, the stage email question, Skills and match, Send email. */

export class RejectDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: /^Reject / });
		this.reason = reasonPicker(this.root);
		this.cancel = this.root.getByRole("button", { name: "Cancel", exact: true });
		this.rejectOnly = this.root.getByRole("button", { name: "Reject only", exact: true });
		this.rejectAndEmail = this.root.getByRole("button", { name: /^Reject and email/ });
		this.emailBox = this.root.getByText("Application update email");
	}

	/** Picks a reason from the list. */
	async pickReason(name) {
		await this.reason.click();
		await this.page.getByRole("option", { name, exact: true }).click();
	}
}

/** "Send the stage emails?", asked before a move to a stage that has email templates. */
export class StageEmailDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Send the stage emails?" });
		this.withEmails = this.root.getByRole("button", {
			name: "Move and send emails",
			exact: true,
		});
		this.withoutEmails = this.root.getByRole("button", {
			name: "Move without emails",
			exact: true,
		});
		this.close = this.root.getByRole("button", { name: "Close" });
	}
}

export class SkillsMatchDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: "Skills and match" });
		this.meets = this.root.getByText(/Meets \d+ of \d+ requirements?/);
		this.readAgain = this.root.getByRole("button", { name: "Read resume again", exact: true });
		this.close = this.root.getByRole("button", { name: "Close", exact: true }).last();
	}

	/** One match provider's block ("Skills", "AI assessment"). */
	provider(label) {
		return this.root.locator("section").filter({
			has: this.page.getByRole("heading", { name: label, level: 3 }),
		});
	}

	/** The words of the "In the resume" or "Missing" list of a provider, in order. */
	async words(provider, list) {
		const block = this.provider(provider);
		const column = block
			.locator("div")
			.filter({ hasText: new RegExp(`^${list} \\(\\d+\\)`) })
			.last();
		return column
			.locator(
				"[class*=badge], span:has(> span.lucide-check), span:has(> span.lucide-minus)"
			)
			.allInnerTexts();
	}
}

/** Send email (the header button) and Reply, the page's composer. */
export class EmailDialog {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.root = page.getByRole("dialog", { name: /^Email / });
		this.subject = this.root.getByRole("textbox", { name: "Subject" });
		this.ccButton = this.root.getByRole("button", { name: "Cc", exact: true });
		this.bccButton = this.root.getByRole("button", { name: "Bcc", exact: true });
		this.discard = this.root.getByRole("button", { name: "Discard", exact: true });
		this.send = this.root.getByRole("button", { name: "Send", exact: true });
		// The rich text body is the last textbox of the dialog.
		this.body = this.root.getByRole("textbox").last();
	}

	/** The chips already in the To row (their remove buttons). */
	get toChips() {
		return this.root.getByRole("button", { name: /^Remove / });
	}
}
