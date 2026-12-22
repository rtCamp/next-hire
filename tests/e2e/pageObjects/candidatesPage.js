import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { pageHeader } from "../utils/pageHeader";

const toNumber = (text) => Number(String(text).replace(/,/g, ""));

/** The Candidates list page (/next-hire/candidates): header, toolbar, list, footer and board. Methods return locators or values. The tests assert. */
export class CandidatesPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		this.title = page.getByRole("heading", { level: 1 });
		// "All open jobs · 54 roles · 14487 active, 15823 rejected"
		this.subtitle = page.locator("h1 + p");
		// The toolbar is the second block next to the title: it holds the controls only.
		this.toolbar = page.locator("h1").locator("xpath=../..");
		this.addCandidate = pageHeader(page).getByRole("button", { name: "Add candidate" });

		this.refresh = this.toolbar.getByRole("button", { name: "Refresh" });
		this.search = this.toolbar.getByRole("textbox", { name: "Search candidates" });
		this.jobPicker = this.toolbar.locator("button[aria-haspopup='listbox']");
		this.overdue = this.toolbar.getByRole("button", { name: "Overdue", exact: true });
		this.filter = this.toolbar.getByRole("button", { name: "Filter", exact: true });
		this.clearFilters = this.toolbar.getByRole("button", { name: "Clear all filters" });
		this.sortDirection = this.toolbar.getByRole("button", {
			name: /^(Ascending|Descending), switch to/,
		});
		// The sort menu button sits right after the direction button.
		this.sortMenu = this.sortDirection.locator("xpath=following-sibling::button");
		this.view = page.getByRole("radiogroup", { name: "View" });

		this.table = page.getByRole("table");
		this.rows = this.table.getByRole("row").filter({ has: page.getByRole("link") });
		this.rowLinks = this.table.getByRole("link");
		this.selectAll = this.table.getByRole("checkbox", { name: "Select all" });
		this.rowCheckboxes = this.table.getByRole("checkbox", { name: /^Select (?!all$)/ });
		this.emptyState = page.getByText(/^No (overdue )?candidates$/);

		this.pageSizes = page.getByRole("radiogroup", { name: "Rows per load" });
		this.loadMore = page.getByRole("button", { name: "Load More" });
		this.footerCount = page.locator("span.tabular-nums").filter({ hasText: /^\s*\d+ of\s/ });
		this.exactCount = page.getByRole("button", { name: /load the exact count/ });

		this.bar = page.getByRole("toolbar");
		this.barMenu = this.bar.getByRole("button", { name: "Bulk actions" });
		this.barSelectAll = this.bar.getByRole("button", { name: "Select all" });
		this.barClear = this.bar.getByRole("button", { name: "Clear selection" });
		this.dialog = page.getByRole("dialog");
		// The toast region is a section with a label too.
		this.boardColumns = page.locator("section[aria-label]:not([aria-label^='Notifications'])");
	}

	/** Opens the list with the query of the URL (an object) and waits for the first rows. */
	async goto(query = {}) {
		const text = new URLSearchParams(query).toString();
		await this.shell.goto(`/candidates${text ? `?${text}` : ""}`);
		await this.title.waitFor();
		await (query.view === "board" ? this.waitForBoard() : this.waitForList());
		// The counts come after the first rows: wait for them, so the first thing a test types is not lost in the loading.
		await expect(this.subtitle).toContainText(/\d+ active/);
	}

	/** The board's columns have drawn. */
	async waitForBoard() {
		await this.shell.waitForLoaded();
		await expect(this.boardColumns.first()).toBeVisible();
	}

	/** The rows or the empty state have shown and nothing is loading. */
	async waitForList() {
		await this.shell.waitForLoaded();
		await expect(this.rows.first().or(this.emptyState)).toBeVisible();
	}

	/** Makes the window tall enough that the list draws `count` rows: the list mounts only the rows in view. */
	async showRows(count) {
		await this.page.setViewportSize({ width: 1440, height: 400 + count * 48 });
	}

	/** The subtitle as numbers: { scope, roles, active, rejected }. A count that has not loaded yet is null. */
	async headerNumbers() {
		const text = (await this.subtitle.innerText()).replace(/\s+/g, " ");
		const number = (pattern) => {
			const found = text.match(pattern);
			return found ? toNumber(found[1]) : null;
		};
		return {
			scope: text.split(" · ")[0],
			roles: number(/(\d[\d,]*) roles?/),
			active: number(/(\d[\d,]*) active/),
			// The subtitle lists a closed status only when it has candidates: "10 active, 2 accepted, 2 rejected".
			rejected:
				number(/(\d[\d,]*) active/) === null ? null : number(/(\d[\d,]*) rejected/) ?? 0,
		};
	}

	/** Waits for the counts under the title, then reads them. */
	async loadedHeader() {
		await expect(this.subtitle).toContainText(/\d+ active/);
		return this.headerNumbers();
	}

	/** Reloads the page and reads the header: for a poll that compares it with Desk. */
	async reloadedHeader() {
		await this.page.reload();
		await this.title.waitFor();
		return this.loadedHeader();
	}

	/** One row of the list. */
	row(name) {
		return this.rows.filter({ has: this.page.getByRole("link", { name, exact: true }) });
	}

	checkbox(name) {
		return this.table.getByRole("checkbox", { name: `Select ${name}`, exact: true });
	}

	/** The names of the rows drawn, top to bottom. */
	names() {
		// A row has two links to the candidate: the row's own (named by aria-label) and the one in the name
		// cell (named by its text). Only the first has an aria-label, so it counts once per row.
		return this.rowLinks.evaluateAll((links) =>
			links.map((link) => link.getAttribute("aria-label")).filter(Boolean)
		);
	}

	/**
	 * The first `count` rows drawn as { name, job, stage, status, source, applied }, in order.
	 * The window is made tall first, so every row is in view.
	 */
	async readRows(count) {
		await this.showRows(count);
		await expect(this.footerCount.last()).toBeVisible();
		const wanted = Math.min(count, await this.shownCount());
		await expect.poll(() => this.rows.count()).toBeGreaterThanOrEqual(wanted);
		return this.rows.evaluateAll((rows, limit) => {
			const text = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
			return rows.slice(0, limit).map((row) => {
				const cells = [...row.querySelectorAll("[role='cell']")];
				return {
					name: row.querySelector("a")?.getAttribute("aria-label") ?? "",
					job: text(cells[1]),
					stage: text(cells[2]),
					status: text(cells[3]),
					source: text(cells[4]),
					applied: text(cells[5]),
				};
			});
		}, count);
	}

	/** The candidate id in each row link: two people can share a name, so a repeat is told by the id. */
	async rowIds() {
		return this.rows.evaluateAll((rows) =>
			rows.map((row) => new URL(row.querySelector("a").href).pathname)
		);
	}

	/** The candidate id in each board card of a column, for the same reason. */
	async cardIds(status) {
		return this.cards(status).evaluateAll((cards) =>
			cards.map((card) => new URL(card.href).pathname)
		);
	}

	/** The text of the footer, for example "20 of 1000+" or "3 of 3". */
	async footerText() {
		return (await this.footerCount.last().innerText()).replace(/\s+/g, " ").trim();
	}

	/** What the list shows now: the names drawn (at most the first page) and the footer ("none" without rows). */
	async summary() {
		await this.waitForList();
		await this.showRows(20);
		const names = await this.names();
		return { names, footer: names.length ? await this.footerText() : "none" };
	}

	/** The rows loaded, from the footer ("40 of 1000+" gives 40). */
	async shownCount() {
		return Number((await this.footerText()).split(" of ")[0]);
	}

	/** The total in the footer ("40 of 1000+" gives "1000+"). */
	async footerTotal() {
		return (await this.footerText()).split(" of ")[1];
	}

	/** Types in the search box and waits for the URL to hold the search. */
	async searchFor(text) {
		await this.search.fill(text);
		const typed = text.trim();
		if (typed)
			await expect.poll(() => new URL(this.page.url()).searchParams.get("q")).toBe(typed);
	}

	// ---- Sort ----

	async openSortMenu() {
		await this.sortMenu.click();
		return this.page.getByRole("menu");
	}

	/** Picks a sort (unless it is on) and gets its direction to `order`, "asc" or "desc". */
	async chooseSort(label, order) {
		if ((await this.sortMenu.getAttribute("aria-label")) !== label) await this.pickSort(label);
		await expect(this.sortMenu).toHaveAccessibleName(label);
		const now = (await this.sortDirection.getAttribute("aria-label")).startsWith("Ascending")
			? "asc"
			: "desc";
		if (now !== order) await this.sortDirection.click();
		await expect(this.sortDirection).toHaveAccessibleName(
			order === "asc" ? /^Ascending/ : /^Descending/
		);
	}

	async pickSort(label) {
		await this.openSortMenu();
		await this.page.getByRole("menuitem", { name: label, exact: true }).click();
	}

	// ---- Filter menu ----

	async openFilter() {
		await this.filter.click();
		return this.page.getByRole("dialog", { name: "Filter" });
	}

	/** A row of the open Filter menu by the field it filters (its Field button). */
	filterRow(field) {
		const menu = this.page.getByRole("dialog", { name: "Filter" });
		return menu.locator("div.flex.items-center.gap-2").filter({
			has: this.page.getByRole("button", { name: field, exact: true }),
		});
	}

	/** Adds a row: opens Add filter and picks the field. The first of equal labels is taken. */
	async addFilter(field) {
		const menu = this.page.getByRole("dialog", { name: "Filter" });
		await menu.getByRole("button", { name: "Add filter" }).click();
		await this.page.getByRole("option", { name: field, exact: true }).first().click();
	}

	/** The fields the Add filter list offers. It must be open (see `addFilter`). */
	async fieldOptions() {
		const menu = this.page.getByRole("dialog", { name: "Filter" });
		await menu.getByRole("button", { name: "Add filter" }).click();
		const options = this.page.getByRole("option");
		await expect(options.first()).toBeVisible();
		const labels = await options.allInnerTexts();
		await this.page.keyboard.press("Escape");
		return labels.map((label) => label.trim());
	}

	/** The rows of the URL's `filters` parameter. */
	urlFilters() {
		const raw = new URL(this.page.url()).searchParams.get("filters");
		return raw ? JSON.parse(raw) : [];
	}

	// ---- Board ----

	/** The cards of a column: the links over each card carry the name. */
	cards(status) {
		return this.page.locator(`section[aria-label="${status}"]`).locator("a[aria-label]");
	}

	/** The number in a column's header. */
	async columnCount(status) {
		const text = await this.page
			.locator(`section[aria-label="${status}"] span.tabular-nums`)
			.first()
			.innerText();
		return toNumber(text);
	}

	/** Every column as { status, count }, left to right. */
	async columns() {
		return this.boardColumns.evaluateAll((sections) =>
			sections
				.filter((section) => section.querySelector("span.tabular-nums"))
				.map((section) => ({
					status: section.getAttribute("aria-label"),
					count: Number(
						section.querySelector("span.tabular-nums").textContent.replace(/,/g, "")
					),
				}))
		);
	}

	async showBoard() {
		await this.view.getByRole("radio", { name: "Board" }).click();
		await this.shell.waitForLoaded();
		await expect(this.boardColumns.first()).toBeVisible();
	}

	/** The Move button of a card (it shows on hover or focus; a forced click still opens it). */
	moveButton(name) {
		return this.page.getByRole("button", { name: `Move ${name} to another status` });
	}

	// ---- Bulk bar and dialogs ----

	async tick(...names) {
		for (const name of names) await this.checkbox(name).check();
		await expect(this.bar).toBeVisible();
	}

	async openBulk(action) {
		await this.barMenu.click();
		await this.page.getByRole("menuitem", { name: action, exact: true }).click();
		return this.dialog;
	}

	/** A Select of a dialog: the combobox by its label. */
	async pickOption(dialog, label, option) {
		await dialog.getByRole("combobox", { name: label }).click();
		await this.page.getByRole("option", { name: option, exact: true }).click();
	}
}
