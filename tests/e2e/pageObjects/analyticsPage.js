import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { ANALYTICS, ANALYTICS_URL, bustCache } from "../helpers/analyticsData";
import { pageHeader } from "../utils/pageHeader";

/**
 * What the three Analytics pages share: the header (Export, Share, period, department, hiring
 * manager), the tiles, the info tips and the cards. Methods return locators or values, the tests assert.
 */
export class AnalyticsPage {
	/**
	 * @param {import('@playwright/test').Page} page
	 * @param {keyof typeof ANALYTICS} key
	 * @param {{ fresh?: boolean }} options `fresh` (default) asks the server for a new answer on every
	 *   request: it keeps each answer 10 minutes, so a number would lag behind Desk.
	 */
	constructor(page, key, { fresh = true } = {}) {
		this.page = page;
		this.key = key;
		this.config = ANALYTICS[key];
		this.fresh = fresh;
		this.shell = new AppShell(page);

		this.heading = page.getByRole("heading", {
			name: this.config.title,
			exact: true,
			level: 1,
		});
		this.description = page.locator("h1 + p");
		this.banner = pageHeader(page);
		this.exportButton = page.getByRole("button", { name: "Export", exact: true });
		this.shareButton = page.getByRole("button", { name: "Share", exact: true });
		this.periods = page.getByRole("radiogroup");
		// The two pickers follow the period buttons in the page: departments, then hiring managers.
		this.departmentButton = this.periods.locator("xpath=following::button[1]");
		this.hiringManagerButton = this.periods.locator("xpath=following::button[2]");
		this.picker = page.getByRole("listbox");
		this.loading = page.getByRole("status", { name: "Loading" });
		this.tips = page.getByRole("img").filter({ visible: true });
		this.error = page.getByText("Could not load the data");
		this._routed = false;
	}

	period(label) {
		return this.periods.getByRole("radio", { name: label, exact: true });
	}

	/** The analytics request this page makes. */
	isMine(response) {
		return response.url().includes(`analytics.${this.config.method}`);
	}

	/** Makes every analytics request of this page new for the server. Call it before other routes of the test. */
	async prepare() {
		if (this.fresh && !this._routed) {
			this._routed = true;
			await bustCache(this.page);
		}
	}

	/** The answer of the next analytics request: `{ data, from, to, department, hiringManager, status }`. */
	async answerOf(action) {
		const waiting = this.page.waitForResponse((response) => this.isMine(response));
		await action();
		const response = await waiting;
		const url = new URL(response.request().url());
		return {
			status: response.status(),
			data: response.ok() ? (await response.json()).data : null,
			from: url.searchParams.get("from_date"),
			// The first ten characters: a fresh request carries a time after the date.
			to: url.searchParams.get("to_date")?.slice(0, 10),
			department: url.searchParams.get("department"),
			hiringManager: url.searchParams.get("hiring_manager"),
		};
	}

	/**
	 * Opens the page (a query string such as `?period=30` is optional), waits until it has loaded and
	 * returns the answer the page received.
	 */
	async goto(query = "") {
		await this.prepare();
		const answer = await this.answerOf(() => this.shell.goto(`${this.config.path}${query}`));
		await this.heading.waitFor();
		await this.shell.waitForLoaded();
		return answer;
	}

	/** A tile (a number card at the top) by its title. */
	tile(title) {
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ hasNot: this.page.getByRole("heading", { level: 2 }) })
			.filter({ has: this.page.getByText(title, { exact: true }) });
	}

	/** The text of a tile: its value, the change and the caption. `change` is null when the tile has none. */
	async readTile(title) {
		const tile = this.tile(title);
		await expect(tile).toBeVisible();
		const change = tile.locator("span.text-sm-medium");
		return {
			value: (await tile.locator(".text-3xl-semibold").innerText()).trim(),
			change: (await change.count()) ? (await change.innerText()).trim() : null,
			// The last line of the tile (a tile that has nothing to say, such as "No data", has no title attribute).
			caption: (await tile.innerText())
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean)
				.pop(),
		};
	}

	/** A card with a heading (a section), by the start of its title. */
	card(title) {
		return this.page.locator('[data-slot="chart-card"]').filter({
			has: this.page.getByRole("heading", { level: 2, name: new RegExp(`^${title}`) }),
		});
	}

	/** The info tip ("?") next to a label inside `scope`: its text is its accessible name. */
	tipIn(scope, text) {
		// Backslashes first, then quotes: a CSS string escapes both.
		const label = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
		return scope.locator(`[role="img"][aria-label="${label}"]`);
	}

	/** The info tips inside `scope`, with their texts. */
	tipTexts(scope) {
		return scope
			.locator('[data-slot="trigger"][role="img"]')
			.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")));
	}

	/** Chooses a period button and returns the answer of the request it makes. */
	choosePeriod(label) {
		return this.answerOf(() => this.period(label).click());
	}

	/** Opens the department picker, finds the department by its name and ticks it. Returns the answer. */
	async pickDepartment(name) {
		await this.departmentButton.click();
		await this.picker.getByRole("combobox").fill(name);
		const option = this.picker.getByRole("option", { name, exact: true });
		const answer = await this.answerOf(() => option.click());
		await this.page.keyboard.press("Escape");
		return answer;
	}

	/** Opens the hiring manager picker, searches for the person's full name and picks them. Returns the answer. */
	async pickHiringManager(fullName) {
		await this.hiringManagerButton.click();
		await this.picker.getByRole("combobox").fill(fullName);
		const option = this.picker.getByRole("option", { name: fullName }).first();
		return this.answerOf(() => option.click());
	}

	/** True when the page has no sideways scroll at this size. */
	hasSidewaysScroll() {
		return this.page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth
		);
	}

	/** Clicks Export and returns the file the browser downloads as text. */
	async downloadCsv() {
		const waiting = this.page.waitForEvent("download");
		await this.exportButton.click();
		const download = await waiting;
		const { readFile } = await import("fs/promises");
		return {
			name: download.suggestedFilename(),
			text: await readFile(await download.path(), "utf-8"),
		};
	}
}

export { ANALYTICS_URL };
