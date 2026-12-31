/** The Job Pipeline card of the Dashboard: its toolbar and its table. Methods return locators or values. */
export class DashboardPipeline {
	/**
	 * @param {import('@playwright/test').Page} page
	 * @param {import('@playwright/test').Locator} card
	 */
	constructor(page, card) {
		this.page = page;
		this.card = card;

		this.toolbar = card.locator("header");
		this.searchButton = this.toolbar.getByRole("button", { name: "Search", exact: true });
		this.searchBox = this.toolbar.getByRole("textbox", { name: "Search jobs" });
		// The department picker is the only combobox button of the toolbar (it sits in a w-44 box).
		this.departmentButton = this.toolbar.locator("div.w-44").getByRole("button");
		this.columnsButton = this.toolbar.getByRole("button", { name: "Columns" });
		this.moreButton = this.toolbar.getByRole("button", { name: "More options" });
		this.seeAll = card.getByRole("link", { name: /^See all pipeline/ });
		this.emptyTitle = card.getByText("No open jobs", { exact: true });
		this.rows = card.locator('[data-slot="list-row"]');
		this.headers = card.getByRole("columnheader");
		// The table's scroll box (the DataTable makes it focusable).
		this.scroller = card.locator("div[tabindex='0']").first();
	}

	/** A job row by its title. */
	row(title) {
		return this.rows.filter({ hasText: title });
	}

	/** The option of an open picker (department list or Columns list) by its exact name. */
	option(name) {
		return this.page.getByRole("option", { name, exact: true });
	}

	/** Types in the search box. The page waits 300 ms before it sends the search. */
	async search(text) {
		// A link with a search opens the box already, so the button is not there.
		if (!(await this.searchBox.isVisible())) await this.searchButton.click();
		await this.searchBox.fill(text);
	}

	/** Picks a department. A name outside the first five is typed into the picker's own search. */
	async chooseDepartment(name) {
		await this.departmentButton.click();
		await this.page.getByRole("combobox").fill(name);
		await this.option(name).click();
	}

	/** Ticks or unticks a stage in the Columns menu, then closes it. */
	async toggleStage(name) {
		await this.columnsButton.click();
		await this.option(name).click();
		await this.page.keyboard.press("Escape");
	}

	async stageColumns() {
		const names = await this.headers.evaluateAll((cells) =>
			cells.map((cell) => cell.innerText.trim())
		);
		// Job Title, Applied and Active come first and Hired comes last.
		return names.slice(3, -1);
	}

	/** Every header, in order. */
	headerNames() {
		return this.headers.evaluateAll((cells) => cells.map((cell) => cell.innerText.trim()));
	}

	/** The rows as the table writes them: strings, a "-" for a stage with nobody in it. */
	async read() {
		const columns = await this.stageColumns();
		const rows = await this.rows.evaluateAll(
			(els, stages) =>
				els.map((el) => {
					const cells = [...el.querySelectorAll('[data-slot="list-cell"]')];
					const texts = cells.slice(1).map((cell) => cell.innerText.trim());
					const lines = [...cells[0].querySelectorAll("span.truncate")].map((span) =>
						span.textContent.trim()
					);
					return {
						title: lines[0],
						department: lines[1].split(" · ")[0],
						applied: texts[0],
						active: texts[1],
						hired: texts[texts.length - 1],
						stages: Object.fromEntries(
							stages.map((stage, index) => [stage, texts[2 + index]])
						),
					};
				}),
			columns
		);
		return { columns, rows };
	}

	/** The link of each row (it opens the Job page), by the job's title. */
	links() {
		return this.rows.evaluateAll((els) =>
			els.map((el) => ({
				title: el.querySelector("span.truncate").textContent.trim(),
				href: el.querySelector("a")?.getAttribute("href"),
			}))
		);
	}

	/** The table's size in its box: the table fits when `scrollWidth` is not more than `clientWidth`. */
	boxSize() {
		return this.scroller.evaluate((el) => ({
			clientWidth: el.clientWidth,
			scrollWidth: el.scrollWidth,
		}));
	}

	/** Presses the right arrow once in the focused box. True when the Hired header is inside the box. */
	async scrollRightByKeyboard() {
		// The table may draw again after a pick, so the box takes the focus before each press.
		await this.scroller.focus();
		await this.page.keyboard.press("ArrowRight");
		return this.headers.last().evaluate((header) => {
			const box = header.closest("[tabindex='0']").getBoundingClientRect();
			const cell = header.getBoundingClientRect();
			return cell.left >= box.left - 1 && cell.right <= box.right + 1;
		});
	}
}
