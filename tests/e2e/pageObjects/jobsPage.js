import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { JobsFormDialog } from "./jobsFormDialog";

const SORT_LABELS = /^(Days Open|Posted On|Job Title|Vacancies|Priority|Last Updated On)$/;

/** The Jobs list (/next-hire/jobs). Methods return locators or values. The tests assert. */
export class JobsPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);
		this.dialog = new JobsFormDialog(page);

		// "All jobs", "Open jobs" or "Closed jobs".
		this.heading = page.getByRole("heading", { level: 1 });
		this.subtitle = page.locator("h1 + p");
		this.createButton = page.getByRole("button", { name: "Create job", exact: true });
		this.refreshButton = page.getByRole("button", { name: "Refresh", exact: true });
		this.searchBox = page.getByRole("textbox", { name: "Search jobs", exact: true });
		this.departments = page.getByRole("button", { name: "All departments", exact: true });
		this.designations = page.getByRole("button", { name: "All designations", exact: true });
		this.statusMenu = page.getByRole("button", { name: /^(All jobs|Open|Closed)$/ });
		this.filterButton = page.getByRole("button", { name: /^Filter/ });
		// The menu has a "Clear all filters" button too, while it is open: both do the same.
		this.clearFilters = page.getByRole("button", { name: "Clear all filters" }).first();
		this.sortDirection = page.getByRole("button", {
			name: /^(Ascending|Descending), switch to /,
		});
		this.sortField = page.getByRole("button", { name: SORT_LABELS });

		this.table = page.getByRole("table");
		this.rows = page.locator('[data-slot="list-row"]');
		this.rowLinks = this.table.getByRole("link");
		this.selectAll = page.getByRole("checkbox", { name: "Select all", exact: true });
		this.rowCheckboxes = this.table.getByRole("checkbox", { name: /^Select (?!all$)/ });
		this.emptyState = page.getByText("No jobs", { exact: true });
		this.errorState = page.getByText("Could not load this table", { exact: true });

		this.pageSizes = page.getByRole("radiogroup", { name: "Rows per load" });
		this.loadMore = page.getByRole("button", { name: "Load More", exact: true });
		// "20 of 144": the rows themselves say "0 of 3 filled", so the end of the text is anchored.
		this.footer = page.getByText(/^\d+ of \d+\+?$/);

		this.bar = page.getByRole("toolbar", { name: / selected$/ });
		this.bulkMenu = this.bar.getByRole("button", { name: "Bulk actions" });
		this.barSelectAll = this.bar.getByRole("button", { name: "Select all", exact: true });
		this.barClear = this.bar.getByRole("button", { name: "Clear selection", exact: true });
	}

	/** Opens the list with an optional query string ("?q=E2E") and waits until it has loaded. */
	async goto(query = "") {
		await this.shell.goto(`/jobs${query}`);
		await this.waitForList();
	}

	async waitForList() {
		await this.heading.waitFor();
		await this.shell.waitForLoaded();
		await expect(this.table.or(this.emptyState).or(this.errorState).first()).toBeVisible();
	}

	/** Opens the list narrowed to the jobs with `term` in their title. */
	gotoSearch(term, extra = "") {
		return this.goto(`?q=${encodeURIComponent(term)}${extra}`);
	}

	/** The row of a job by its exact title. */
	row(title) {
		return this.rows.filter({
			has: this.page.getByRole("link", { name: title, exact: true }),
		});
	}

	/** Clicks the middle of a row's title with the mouse: the row's link covers it. */
	async clickTitle(title) {
		const box = await this.row(title).getByText(title, { exact: true }).boundingBox();
		await this.page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
	}

	rowCheckbox(title) {
		return this.page.getByRole("checkbox", { name: `Select ${title}`, exact: true });
	}

	rowMenu(title) {
		return this.page.getByRole("button", { name: `More actions for ${title}`, exact: true });
	}

	/** The titles in the list, in the order shown (loaded rows only). */
	async titles() {
		await this.shell.waitForLoaded();
		return this.rowLinks.evaluateAll((links) =>
			links.map((link) => link.getAttribute("aria-label"))
		);
	}

	/** The job names (the last part of each row link) in the order shown. */
	async names() {
		await this.shell.waitForLoaded();
		return this.rowLinks.evaluateAll((links) =>
			links.map((link) => link.getAttribute("href").split("/").pop())
		);
	}

	/**
	 * What every loaded row shows, as values: title, job type badge, state, priority, filled and
	 * vacancies, the status bar's text, active, New, Days open with its colour, the hiring team's
	 * text and Last activity.
	 */
	async readRows() {
		await this.shell.waitForLoaded();
		return this.rows.evaluateAll((rows) => {
			const clean = (element) => (element?.innerText ?? "").replace(/\s+/g, " ").trim();
			const tone = (element) => element?.className.match(/text-ink-(\w+?)-\d/)?.[1] ?? null;
			const number = (text) => (/^\d+/.test(text) ? Number(text.match(/^\d+/)[0]) : 0);
			return rows.map((row) => {
				const cells = [...row.querySelectorAll(':scope > [role="cell"]')];
				const link = row.querySelector("a");
				const badge = cells[0].querySelector("span.shrink-0 > div");
				const openings = clean(cells[3]);
				const bar = cells[4].querySelector('[role="img"]');
				const days = cells[6].querySelector("span");
				return {
					name: link.getAttribute("href").split("/").pop(),
					title: link.getAttribute("aria-label"),
					type: clean(badge) || null,
					typeTone: tone(badge),
					department: clean(cells[0].querySelector("span.text-xs")),
					state: clean(cells[1]),
					priority: clean(cells[2]) === "—" ? null : clean(cells[2]),
					priorityTone: tone(cells[2].firstElementChild),
					filled: /^\d/.test(openings) ? number(openings) : null,
					vacancies: Number(openings.match(/of (\d+) filled/)?.[1] ?? 0),
					statusBar: bar?.getAttribute("aria-label") ?? null,
					active: number(
						clean(cells[4])
							.replace(bar?.getAttribute("aria-label") ?? "", "")
							.trim()
					),
					new: number(clean(cells[5])),
					days: number(clean(cells[6])),
					daysTone: tone(days),
					team:
						cells[7].querySelector("[aria-label]")?.getAttribute("aria-label") ?? null,
					last: clean(cells[8]),
				};
			});
		});
	}

	/**
	 * Every row of the loaded list, in order. The table draws only the rows near the visible part,
	 * so this scrolls from the top to the end and collects each window.
	 */
	async readEveryRow() {
		const scroller = this.table.locator(
			"xpath=ancestor::div[contains(@class,'overflow-auto')][1]"
		);
		await scroller.evaluate((element) => element.scrollTo(0, 0));
		const seen = new Map();
		for (;;) {
			await this.shell.waitForLoaded();
			for (const row of await this.readRows()) seen.set(row.name, row);
			const moved = await scroller.evaluate((element) => {
				const before = element.scrollTop;
				element.scrollBy(0, element.clientHeight - 120);
				return Math.abs(element.scrollTop - before) > 1;
			});
			if (!moved) break;
			// Two frames: the table mounts the new window after the scroll.
			await this.page.evaluate(
				() =>
					new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
			);
		}
		return [...seen.values()];
	}

	/** The line under the title as numbers: open jobs, openings, filled and active (null while still loading). */
	async header() {
		const text = (await this.subtitle.innerText()).replace(/\s+/g, " ").trim();
		const match = text.match(
			/^(\d+) open · (\d+) openings?(?: · (\d+) filled)?(?: · (\d+) active candidates?)?$/
		);
		if (!match) return null;
		const [, open, openings, filled, active] = match;
		return {
			open: Number(open),
			openings: Number(openings),
			filled: filled === undefined ? null : Number(filled),
			active: active === undefined ? null : Number(active),
		};
	}

	/** Waits for the whole subtitle: the candidate totals come after the list. */
	async waitForHeader() {
		await expect(this.subtitle).toContainText(/active candidates?/);
	}

	/** "20 of 144" as { loaded, total, more }, or null while the count is still running. */
	async footerCounts() {
		if (!(await this.footer.count())) return null;
		const match = (await this.footer.innerText()).match(/^(\d+) of (\d+)(\+?)$/);
		return match
			? { loaded: Number(match[1]), total: Number(match[2]), more: match[3] === "+" }
			: null;
	}

	/** Types in the search box and waits until the URL carries it and the list has loaded. */
	async search(text) {
		await this.searchBox.fill(text);
		await this.waitForUrl("q", text.trim());
		await this.shell.waitForLoaded();
	}

	/** The value of one query parameter of the page's URL, or null. */
	query(key) {
		return new URL(this.page.url()).searchParams.get(key);
	}

	async waitForUrl(key, value) {
		await expect.poll(() => this.query(key)).toBe(value || null);
	}

	async pickStatus(label) {
		await this.statusMenu.click();
		await this.page.getByRole("option", { name: label, exact: true }).click();
		await this.shell.waitForLoaded();
	}

	/** Picks a sort field from the menu. */
	async sortBy(label) {
		await this.sortField.click();
		await this.page.getByRole("menuitem", { name: label, exact: true }).click();
		await this.shell.waitForLoaded();
	}

	async flipSort() {
		await this.sortDirection.click();
		await this.shell.waitForLoaded();
	}

	async pageSize(size) {
		await this.pageSizes.getByRole("radio", { name: String(size), exact: true }).click();
		await this.shell.waitForLoaded();
	}

	/** Clicks Load More and waits until more rows are there. */
	async loadMoreRows() {
		await expect.poll(() => this.footerCounts()).not.toBeNull();
		const before = (await this.footerCounts()).loaded;
		await this.loadMore.click();
		// The table draws only the rows near the visible part, so the footer says how many are loaded.
		await expect
			.poll(async () => (await this.footerCounts())?.loaded ?? 0)
			.toBeGreaterThan(before);
		await this.shell.waitForLoaded();
	}

	/** Loads every job: the biggest page size, then waits until nothing is left to load. */
	async loadEverything() {
		await this.pageSize(2500);
		await expect(this.loadMore).toHaveCount(0);
	}

	/** Ticks a row's checkbox. */
	async tick(title) {
		await this.rowCheckbox(title).check();
	}

	/** Runs a bulk action ("Close" or "Open") from the bar and waits for the answer of set_state. */
	async bulk(action) {
		await this.bulkMenu.click();
		const answered = this.page.waitForResponse((response) =>
			response.url().includes("jobs.set_state")
		);
		await this.page.getByRole("menuitem", { name: action, exact: true }).click();
		return answered;
	}

	// ---- The Filter menu ----

	/** The Filter menu, open. */
	async openFilterMenu() {
		const menu = this.page.getByRole("dialog", { name: "Filter" });
		if (!(await menu.isVisible())) await this.filterButton.click();
		await menu.waitFor();
		return menu;
	}

	/** Adds a row: picks `field`, then the operator label. The caller sets the value. */
	async addFilterRow(field, operator) {
		const menu = await this.openFilterMenu();
		await menu.getByRole("button", { name: "Add filter" }).click();
		await this.page.getByRole("option", { name: field, exact: true }).click();
		if (operator) {
			await menu.getByRole("combobox", { name: "Operator" }).last().click();
			await this.page.getByRole("option", { name: operator, exact: true }).click();
		}
		return menu;
	}

	/** Adds a row whose value is typed (text, number): field, operator label and the text. */
	async addTypedFilter(field, operator, value, role = "textbox") {
		const menu = await this.addFilterRow(field, operator);
		await menu.getByRole(role, { name: field }).last().fill(value);
		await this.shell.waitForLoaded();
		return menu;
	}

	/** Adds a row whose value is picked from a list (a Status, a Priority): field, operator and option labels. */
	async addPickedFilter(field, operator, option) {
		const menu = await this.addFilterRow(field, operator);
		await menu.getByRole("combobox", { name: field }).last().click();
		await this.page.getByRole("option", { name: option, exact: true }).click();
		await this.shell.waitForLoaded();
		return menu;
	}

	/** Adds a date row: the date is typed in the picker and confirmed with Enter. */
	async addDateFilter(field, operator, text, name = "Date") {
		const menu = await this.addFilterRow(field, operator);
		const box = menu.getByRole("combobox", { name }).last();
		await box.fill(text);
		await box.press("Enter");
		await this.shell.waitForLoaded();
		return menu;
	}

	/** The rows of the Filter menu from the URL: [[field, operator, value]]. */
	filtersInUrl() {
		const raw = this.query("filters");
		return raw ? JSON.parse(raw) : [];
	}

	/** The field names the Filter menu offers, as a person sees them. */
	async filterFieldNames(typed) {
		const menu = await this.openFilterMenu();
		await menu.getByRole("button", { name: "Add filter" }).click();
		if (typed) await this.page.getByRole("combobox", { name: /./ }).last().fill(typed);
		const names = await this.page.getByRole("option").allInnerTexts();
		await this.page.keyboard.press("Escape");
		return names;
	}
}

export {
	legendStatuses,
	pickMany,
	statusBarOf,
	subtitleOverlaps,
	tabStops,
} from "./jobsPageProbes";
