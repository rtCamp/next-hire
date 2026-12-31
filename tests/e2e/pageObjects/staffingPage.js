import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { StaffingDialog } from "./staffingDialog";

/** The Staffing plans list (/next-hire/staffing-plans). Methods return locators or values. The tests assert. */
export class StaffingPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);
		this.dialog = new StaffingDialog(page);

		this.heading = page.getByRole("heading", { name: "Staffing Plan", exact: true, level: 1 });
		this.newButton = page.getByRole("button", { name: "New Staffing Plan", exact: true });
		this.searchBox = page.getByRole("textbox", { name: "Search Staffing Plan", exact: true });
		this.refreshButton = page.getByRole("button", { name: "Refresh", exact: true });
		// The menu button shows the chosen state: "All plans", "Draft", "Submitted" or "Cancelled".
		this.statusMenu = page.getByRole("button", {
			name: /^(All plans|Draft|Submitted|Cancelled)$/,
		});
		this.filterButton = page.getByRole("button", { name: /^Filter/ });
		this.clearFilters = page.getByRole("button", { name: "Clear all filters" });
		this.table = page.getByRole("table");
		this.dataRows = this.table.getByRole("row").filter({ has: page.getByRole("link") });
		this.rowLinks = this.table.getByRole("link");
		this.selectAll = page.getByRole("checkbox", { name: "Select all", exact: true });
		this.rowCheckboxes = this.table.getByRole("checkbox", { name: /^Select (?!all$)/ });
		this.pageSizes = page.getByRole("radiogroup", { name: "Rows per load" });
		this.loadMore = page.getByRole("button", { name: "Load More", exact: true });
		this.footer = page.getByText(/^\d+ of /);
		this.emptyState = page.getByText("No Staffing Plan found", { exact: true });
		this.errorState = page.getByText("Could not load this table", { exact: true });

		this.bar = page.getByRole("toolbar", { name: / selected$/ });
		this.bulkMenu = this.bar.getByRole("button", { name: "Bulk actions" });
		this.confirm = page.getByRole("dialog", {
			name: /^(Submit|Cancel|Delete) \d+ Staffing Plan\?$/,
		});
		this.keepThem = this.confirm.getByRole("button", { name: "Keep them", exact: true });
	}

	/** Opens the list (with an optional query string such as "?q=E2E") and waits until it shows. */
	async goto(query = "") {
		await this.shell.goto(`/staffing-plans${query}`);
		await this.waitForList();
	}

	async waitForList() {
		await this.heading.waitFor();
		await this.shell.waitForLoaded();
		// An empty list shows its header and the empty state together, so take the first.
		await expect(this.table.or(this.emptyState).or(this.errorState).first()).toBeVisible();
	}

	/** The row of a plan by its name. */
	row(name) {
		return this.dataRows.filter({ has: this.page.getByRole("link", { name, exact: true }) });
	}

	rowCheckbox(name) {
		return this.page.getByRole("checkbox", { name: `Select ${name}`, exact: true });
	}

	/** Every loaded row as { name (the link's label), plan, period, designations, positions, budget, jobs, status, updated }. */
	async rows() {
		await this.shell.waitForLoaded();
		const rows = await this.dataRows.evaluateAll((elements) =>
			elements.map((element) => ({
				name: element.querySelector("a")?.getAttribute("aria-label") ?? "",
				cells: [...element.querySelectorAll('[role="cell"]')].map((cell) =>
					cell.innerText.replace(/\s+/g, " ").trim()
				),
			}))
		);
		return rows.map(({ name, cells }) => ({
			name,
			plan: cells[0],
			period: cells[1],
			designations: cells[2],
			positions: cells[3],
			budget: cells[4],
			jobs: cells[5],
			status: cells[6],
			updated: cells[7],
		}));
	}

	/** The names of the loaded rows, in the order shown. */
	async names() {
		return (await this.rows()).map((row) => row.name);
	}

	/** The count at the right of the footer ("20 of 23"), or null while it is still counting. */
	async total() {
		await this.shell.waitForLoaded();
		if (await this.emptyState.isVisible()) return 0;
		if (!(await this.footer.count())) return null;
		const match = (await this.footer.innerText()).replace(/\s+/g, " ").match(/^\d+ of (\d+)$/);
		return match ? Number(match[1]) : null;
	}

	/** Types in the search box and waits for the URL to carry it. */
	async search(text) {
		await this.searchBox.fill(text);
		await this.shell.waitForLoaded();
	}

	/** Picks "All plans", "Draft", "Submitted" or "Cancelled" from the status menu. */
	async pickStatus(label) {
		await this.statusMenu.click();
		await this.page.getByRole("option", { name: label, exact: true }).click();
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
		// The new row is the last one: the search box is a row of the menu too.
		await menu.getByRole("combobox", { name: "Operator" }).last().click();
		await this.page.getByRole("option", { name: operator, exact: true }).click();
		// A number field's box is a spin button, a text field's a text box.
		await menu
			.getByRole("textbox", { name: field })
			.or(menu.getByRole("spinbutton", { name: field }))
			.last()
			.fill(value);
		await this.shell.waitForLoaded();
		return menu;
	}

	/** Adds a filter row whose value is picked from a list (a Timespan, a Status): field, operator and option labels. */
	async addPickedFilter(field, operator, option) {
		const menu = await this.openFilterMenu();
		await menu.getByRole("button", { name: "Add filter" }).click();
		await this.page.getByRole("option", { name: field, exact: true }).click();
		// The new row is the last one: the search box is a row of the menu too.
		await menu.getByRole("combobox", { name: "Operator" }).last().click();
		await this.page.getByRole("option", { name: operator, exact: true }).click();
		await menu.getByRole("combobox", { name: field }).last().click();
		await this.page.getByRole("option", { name: option, exact: true }).click();
		await this.shell.waitForLoaded();
		return menu;
	}

	/** Opens a plan from a link, as the Job page does (`?open=<name>`). */
	async openByLink(name, query = "") {
		const separator = query ? `${query}&` : "?";
		await this.shell.goto(`/staffing-plans${separator}open=${encodeURIComponent(name)}`);
		// An open dialog hides the page from role queries, so only the dialog is awaited.
		await this.dialog.waitForForm();
	}

	/** Opens a plan from its row. */
	async openRow(name) {
		await this.row(name).getByRole("link", { name, exact: true }).click();
		await this.dialog.waitForForm();
	}

	/** Ticks the plans, so the bar shows. */
	async selectPlans(...names) {
		for (const name of names) await this.rowCheckbox(name).check();
		await expect(this.bar).toBeVisible();
	}

	/** Ticks the plans and opens Bulk actions. The open menu hides the bar from role queries. */
	async openBulkMenu(...names) {
		await this.selectPlans(...names);
		await this.bulkMenu.click();
	}

	bulkItem(label) {
		return this.page.getByRole("menuitem", { name: label, exact: true });
	}
}
