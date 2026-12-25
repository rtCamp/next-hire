import { expect } from "@playwright/test";
import { APP_PATH } from "../utils/env";
import { gotoWithRetry } from "../utils/navigation";

/** What every page of the app shares, for the flows: the sidebar, the waits and the toasts. */
export class FlowShell {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.nav = page.getByRole("navigation", { name: "Main" });
		this.toasts = page.getByRole("region", { name: /Notifications/ });
		this.loading = page.getByRole("status", { name: "Loading" });
		this.noAccess = page.getByRole("heading", { name: /no access/i });
		this.notFound = page.getByRole("heading", { name: /not found/i });
	}

	/** Opens a path of the app: "/jobs", "/" is Home. */
	goto(path = "/") {
		return gotoWithRetry(this.page, `${APP_PATH}${path}`);
	}

	/** Every wait in the app shows a Loading status. */
	async waitForLoaded() {
		await expect(this.loading).toHaveCount(0);
	}

	/** The sidebar link names, in order. */
	sidebarLinks() {
		return this.nav.getByRole("link").allInnerTexts();
	}

	toast(text) {
		return this.toasts.getByText(text);
	}
}
