import { expect } from "@playwright/test";
import { APP_PATH } from "../utils/env";
import { gotoWithRetry } from "../utils/navigation";

/** The sidebar and the toasts, which every page shares. */
export class AppShell {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;

		this.nav = page.getByRole("navigation", { name: "Main" });
		this.searchButton = this.nav.getByRole("button", { name: "Search" });
		this.notificationsButton = this.nav.getByRole("button", {
			name: "Notifications",
		});
		// Settings is an item of the account menu at the top of the sidebar.
		this.accountMenu = this.nav.getByRole("button", { name: /^NextHire/ });
		this.settingsItem = page.getByRole("menuitem", { name: "Settings" });
		this.collapseButton = this.nav.getByRole("button", { name: "Collapse" });

		this.toasts = page.getByRole("region", { name: /Notifications/ });
	}

	/** Opens a path of the app, for example "/jobs". "/" is Home. */
	async goto(path = "/") {
		return gotoWithRetry(this.page, `${APP_PATH}${path}`);
	}

	/** A sidebar link by its exact name. */
	link(name) {
		return this.nav.getByRole("link", { name, exact: true });
	}

	/** A sidebar group button: "Planning", "Analytics" or "Setup". */
	group(name) {
		return this.nav.getByRole("button", { name, exact: true });
	}

	/** The button at the top of the sidebar that shows the user's name. */
	userMenu(fullName) {
		return this.nav.getByRole("button", { name: new RegExp(fullName) });
	}

	/** Opens the account menu and chooses Settings. */
	async openSettings() {
		await this.accountMenu.click();
		await this.settingsItem.click();
	}

	/** A toast with this text. Toasts disappear after a few seconds. */
	toast(text) {
		return this.toasts.getByText(text);
	}

	/** Every wait in the app shows a "Loading" status. Call this once the page's own heading is visible. */
	async waitForLoaded() {
		await expect(this.page.getByRole("status", { name: "Loading" })).toHaveCount(0);
	}
}
