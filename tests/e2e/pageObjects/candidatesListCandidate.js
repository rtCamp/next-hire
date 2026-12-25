import { expect } from "@playwright/test";
import { AppShell } from "./appShell";

/** The few parts of the Candidate page (/next-hire/candidates/:name) that the list tests open. Locators only. */
export class CandidateView {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);
		this.heading = page.getByRole("heading", { level: 1 });
		this.previous = page.getByRole("button", { name: /^(Previous candidate|Load previous)/ });
		this.next = page.getByRole("button", { name: /^(Next candidate|Load next)/ });
		this.more = page.getByRole("button", { name: "More actions" });
		this.tabs = page.getByRole("tablist");
		this.panel = page.getByRole("tabpanel");
		this.error = page.getByText(/Could not (open|load) this candidate/);
	}

	/** Opens a candidate (`query` is the URL's query as an object) and waits for the name. */
	async goto(name, query = {}, applicantName) {
		const text = new URLSearchParams(query).toString();
		await this.shell.goto(`/candidates/${name}${text ? `?${text}` : ""}`);
		if (applicantName) await expect(this.heading).toHaveText(applicantName);
		else await this.heading.waitFor();
		await this.shell.waitForLoaded();
	}

	tab(name) {
		return this.tabs.getByRole("tab", { name });
	}

	async openTab(name) {
		await this.tab(name).click();
		await expect(this.tab(name)).toHaveAttribute("aria-selected", "true");
		await this.shell.waitForLoaded();
	}

	/** The name of the candidate in the URL: /candidates/JA123?... */
	currentName() {
		return new URL(this.page.url()).pathname.split("/").pop();
	}

	/** Records every window.open call instead of opening it, so a Desk page is never loaded. */
	async recordWindowOpen() {
		await this.page.evaluate(() => {
			window.__opened = [];
			window.open = (...args) => {
				window.__opened.push(args);
				return null;
			};
		});
	}

	opened() {
		return this.page.evaluate(() => window.__opened);
	}
}
