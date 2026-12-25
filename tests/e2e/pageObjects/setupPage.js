import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { SetupDialog } from "./setupDialog";

/** One Setup list page (/next-hire/setup/<path>). `entity` is an entry of SETUP_PAGES. */
export class SetupPage {
	/**
	 * @param {import('@playwright/test').Page} page
	 * @param {{ key: string, doctype: string, path: string }} entity
	 */
	constructor(page, entity) {
		this.page = page;
		this.entity = entity;
		this.shell = new AppShell(page);
		this.dialog = new SetupDialog(page);
		const label = entity.doctype;

		this.heading = page.getByRole("heading", { name: label, exact: true, level: 1 });
		this.newButton = page.getByRole("button", { name: `New ${label}`, exact: true });
		this.searchBox = page.getByRole("textbox", { name: `Search ${label}`, exact: true });
		this.refreshButton = page.getByRole("button", { name: "Refresh", exact: true });
		this.filterButton = page.getByRole("button", { name: /^Filter/ });
		this.clearFilters = page.getByRole("button", { name: "Clear all filters" });
		this.sortDirection = page.getByRole("button", {
			name: /^(Ascending|Descending), switch to /,
		});
		this.sortField = page.getByRole("button", { name: /^(Last Updated On|Created On|ID)$/ });
		this.table = page.getByRole("table");
		this.rowLinks = this.table.getByRole("link");
		this.selectAll = page.getByRole("checkbox", { name: "Select all", exact: true });
		this.rowCheckboxes = this.table.getByRole("checkbox", { name: /^Select (?!all$)/ });
		this.pageSizes = page.getByRole("radiogroup", { name: "Rows per load" });
		this.loadMore = page.getByRole("button", { name: "Load More", exact: true });
		this.footer = page.getByText(/^\d+ of /);
		this.emptyState = page.getByText(`No ${label} found`, { exact: true });

		this.bar = page.getByRole("toolbar", { name: / selected$/ });
		this.bulkMenu = this.bar.getByRole("button", { name: "Bulk actions" });
		this.confirm = page.getByRole("dialog", { name: new RegExp(`^Delete \\d+ ${label}\\?$`) });
		this.keepThem = this.confirm.getByRole("button", { name: "Keep them", exact: true });
		this.confirmDelete = this.confirm.getByRole("button", { name: "Delete", exact: true });
	}

	/** Opens the list (with an optional query string such as "?q=E2E") and waits until it shows. */
	async goto(query = "") {
		await this.shell.goto(`/setup/${this.entity.path}${query}`);
		await this.waitForList();
	}

	async waitForList() {
		await this.heading.waitFor();
		await this.shell.waitForLoaded();
		// An empty list shows its table header and the empty state together, so take the first.
		await expect(this.table.or(this.emptyState).first()).toBeVisible();
	}

	/** The row of a record by its name. */
	row(name) {
		return this.table
			.getByRole("row")
			.filter({ has: this.page.getByRole("link", { name, exact: true }) });
	}

	/** The row's checkbox. */
	rowCheckbox(name) {
		return this.page.getByRole("checkbox", { name: `Select ${name}`, exact: true });
	}

	/** The names in the list, in the order shown (the loaded rows only). */
	async names() {
		await this.shell.waitForLoaded();
		// The row link is an overlay with no text: its name is its aria-label.
		return this.rowLinks.evaluateAll((links) =>
			links.map((link) => link.getAttribute("aria-label"))
		);
	}

	/** The count at the right of the footer, or null while it is still counting. */
	async total() {
		await this.shell.waitForLoaded();
		if (await this.emptyState.isVisible()) return 0;
		if (!(await this.footer.count())) return null;
		const match = (await this.footer.innerText()).replace(/\s+/g, " ").match(/^\d+ of (\d+)$/);
		return match ? Number(match[1]) : null;
	}

	/** Types in the search box. The URL gets `?q=` once the box has settled. */
	async search(text) {
		await this.searchBox.fill(text);
		await this.shell.waitForLoaded();
	}

	/** Clicks New <record> and waits for the empty form. */
	async openNew() {
		await this.newButton.click();
		await this.dialog.waitForForm();
	}

	/** Opens a record from its row. */
	async openRow(name) {
		await this.page.getByRole("link", { name, exact: true }).click();
		await this.dialog.waitForForm();
	}

	/** Opens a record from a link, as another page does (`?open=<name>`). */
	async openByLink(name, query = "") {
		const separator = query ? `${query}&` : "?";
		await this.shell.goto(
			`/setup/${this.entity.path}${separator}open=${encodeURIComponent(name)}`
		);
		// An open dialog hides the page from role queries, so only the dialog is awaited.
		await this.dialog.waitForForm();
	}

	/** Picks a sort field from the Sort menu ("Last Updated On", "Created On" or "ID"). */
	async sortBy(label) {
		await this.sortField.click();
		await this.page.getByRole("menuitem", { name: label, exact: true }).click();
		await this.shell.waitForLoaded();
	}

	async flipSort() {
		await this.sortDirection.click();
		await this.shell.waitForLoaded();
	}

	/** The Filter menu, opened when it is not open yet. */
	async openFilterMenu() {
		const menu = this.page.getByRole("dialog", { name: "Filter" });
		if (!(await menu.isVisible())) await this.filterButton.click();
		await menu.waitFor();
		return menu;
	}

	/** Adds a row to the Filter menu: field label, operator label and the value to type. */
	async addFilter(field, operator, value) {
		const menu = await this.openFilterMenu();
		await menu.getByRole("button", { name: "Add filter" }).click();
		await this.page.getByRole("option", { name: field, exact: true }).click();
		await menu.getByRole("combobox", { name: "Operator" }).click();
		await this.page.getByRole("option", { name: operator, exact: true }).click();
		await menu.getByRole("textbox", { name: field }).fill(value);
		await this.shell.waitForLoaded();
		return menu;
	}

	/** The field names the Filter menu offers, as a person sees them. */
	async filterFieldNames() {
		const menu = await this.openFilterMenu();
		await menu.getByRole("button", { name: "Add filter" }).click();
		const names = await this.page.getByRole("option").allInnerTexts();
		await this.page.keyboard.press("Escape");
		return names;
	}

	/** Ticks a row, opens Bulk actions > Delete and returns once the question shows. */
	async askBulkDelete(name) {
		await this.rowCheckbox(name).check();
		await expect(this.bar).toBeVisible();
		await this.bulkMenu.click();
		await this.page.getByRole("menuitem", { name: "Delete", exact: true }).click();
		await this.confirm.waitFor();
	}
}
