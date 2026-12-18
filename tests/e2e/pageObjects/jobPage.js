import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { chooseReason } from "../utils/rejectReason";

const SORT_LABELS =
	/^(Last Updated On|Created On|Applicant Name|Applicant Rating|Match Score|Status|Stage|Job Opening)$/;

/** The Job page (/next-hire/jobs/<name>): header, tiles, tabs, board and list, Hiring plan, Posting. Returns locators and values. */
export class JobPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		// The first <header> is the page header. Cards on the page have their own <header>.
		this.header = page.locator("header").first();
		this.breadcrumbJobs = this.header.getByRole("link", { name: "Jobs", exact: true });
		this.careersButton = this.header.getByRole("link", { name: "Careers page" });
		this.editButton = this.header.getByRole("button", { name: "Edit", exact: true });
		this.addCandidateButton = this.header.getByRole("button", { name: "Add candidate" });
		this.moreButton = this.header.getByRole("button", { name: "More actions" });

		this.title = page.getByRole("heading", { level: 1 });
		this.notFoundTitle = page.getByRole("heading", { name: "Could not open this job" });
		this.backToJobs = page.getByRole("link", { name: "Back to Jobs" });
		// Badges and facts sit in the two blocks around the title.
		this.titleRow = this.title.locator("xpath=..");
		this.factsLine = this.title.locator("xpath=../following-sibling::p");

		this.tabs = {
			candidates: page.getByRole("tab", { name: /^Candidates/ }),
			plan: page.getByRole("tab", { name: "Hiring plan" }),
			posting: page.getByRole("tab", { name: "Posting" }),
		};
		this.panel = page.getByRole("tabpanel");

		// Candidates tab
		this.viewInCandidates = page.getByRole("link", { name: "View in Candidates" });
		this.refreshButton = page.getByRole("button", { name: "Refresh" });
		this.viewList = page.getByRole("radio", { name: "List" });
		this.viewBoard = page.getByRole("radio", { name: "Board" });
		this.search = page.getByRole("textbox", { name: "Search candidates" });
		// The Status menu's button shows the value picked, so it is found by its popup type.
		this.statusButton = page.locator('button[data-slot="trigger"][aria-haspopup="listbox"]');
		this.sortButton = page.getByRole("button", { name: SORT_LABELS });
		this.orderButton = page.getByRole("button", {
			name: /^(Ascending|Descending), switch to/,
		});
		this.listTable = page.getByRole("table").filter({ hasText: "Candidate" });
		this.listRows = this.listTable.getByRole("row").filter({ has: page.getByRole("link") });
		this.listFooter = page.getByText(/^\d+ of \d+/);

		// Hiring plan tab
		this.stagesTable = page.getByRole("table", { name: "Stages and time limits" });
		this.stagesCard = this.card("Stages and time limits");
		this.teamCard = this.card("Hiring team");
		this.skillsCard = this.card("Required skills");
		this.editStagesButton = page.getByRole("button", { name: "Edit stages" });
		this.editSkillsButton = page.getByRole("button", { name: "Edit skills" });
	}

	/** A card with this heading (the app has no test ids on cards). */
	card(name) {
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ has: this.page.getByRole("heading", { name }) });
	}

	/** Opens a job. `query` is the part after `?` as an object. Waits until the job or the not found message shows. */
	async goto(name, query = {}) {
		const search = new URLSearchParams(query).toString();
		await this.shell.goto(`/jobs/${name}${search ? `?${search}` : ""}`);
		await this.ready();
	}

	/** The page has loaded: the title (or the not found message) shows and nothing is waiting. */
	async ready() {
		await expect(this.title.or(this.notFoundTitle)).toBeVisible();
		await this.shell.waitForLoaded();
	}

	/** The Candidates tab has its tiles and the board or list. */
	async candidatesReady() {
		await expect(this.tile("Days open")).toBeVisible();
		await this.shell.waitForLoaded();
		// Every board column loads on its own, and a slow one answers late. A card moved into a
		// column that is still loading is dropped when its answer arrives (the answer was asked
		// for before the move), so wait until no column shows its grey placeholders or "Updating".
		const columns = this.page.locator("section[aria-label]");
		await expect(columns.locator("[class*='animate-pulse']")).toHaveCount(0);
		await expect(columns.getByLabel("Updating")).toHaveCount(0);
	}

	// ---- Header and title ----

	/** The state badge ("Open" or "Closed"). */
	get stateBadge() {
		return this.titleRow.getByText(/^(Open|Closed)$/);
	}

	get jobTypeBadge() {
		return this.titleRow.getByRole("button", { name: /job\. Open the Posting tab$/ });
	}

	get priorityBadge() {
		return this.titleRow.getByText(/ priority$/);
	}

	/** The facts under the title, one string per item, for example ["Dept", "Pune · Hybrid", "Full-time", "Opened Nov 17 · 3 days open"]. */
	factsTexts() {
		return this.factsLine
			.locator(":scope > span")
			.allInnerTexts()
			.then((rows) => rows.map((text) => text.replace(/\s+/g, " ").trim()));
	}

	// ---- Tiles ----

	/** A summary tile by its title. */
	tile(title) {
		return this.panel
			.locator('[data-slot="chart-card"]')
			.filter({ has: this.page.getByText(title, { exact: true }) });
	}

	/** The big number of a tile. The app has no test id here: the number has its own size class. */
	tileValue(title) {
		return this.tile(title).locator(".text-3xl-semibold");
	}

	/** The line under a tile's number (its title attribute holds the whole text). */
	tileCaption(title) {
		return this.tile(title).locator("span[title]").last();
	}

	/** "3" of the green "3 new" next to Active candidates. */
	tileNew() {
		return this.tile("Active candidates").locator("span.text-ink-green-7").last();
	}

	/** The numbers on the page as plain values. A tile that is not shown gives null. */
	async tileNumbers() {
		const number = async (title) =>
			(await this.tile(title).count())
				? Number(await this.tileValue(title).innerText())
				: null;
		const caption = async (title) =>
			(await this.tile(title).count())
				? await this.tileCaption(title).getAttribute("title")
				: null;
		const interviews = await caption("In interviews");
		const filled = await caption("Openings filled");
		const newText = (await this.tile("Active candidates").count())
			? (await this.tileCaption("Active candidates").getAttribute("title")) === "new"
				? Number(await this.tileNew().innerText())
				: 0
			: null;
		return {
			active: await number("Active candidates"),
			new: newText,
			inInterviews: await number("In interviews"),
			thisWeek: interviews ? Number(interviews.match(/^(\d+)/)[1]) : null,
			filled: await number("Openings filled"),
			openings: filled ? Number(filled.match(/of (\d+)/)?.[1] ?? 0) : null,
			offersOut: filled?.match(/(\d+) offers out/)
				? Number(filled.match(/(\d+) offers out/)[1])
				: null,
			daysOpen: await number("Days open"),
			tabCount: Number((await this.tabs.candidates.innerText()).match(/\d+/)?.[0] ?? NaN),
		};
	}

	// ---- Board ----

	/** The column of a status. */
	column(status) {
		return this.page.getByRole("region", { name: status, exact: true });
	}

	/** The columns, in the order shown. */
	async columnNames() {
		// The board draws after the tiles: wait for the first column before reading them all.
		await expect(
			this.page.locator("section[aria-label]:not([aria-label^='Notifications'])").first()
		).toBeVisible();
		// The toast region is a <section> too: its label starts with "Notifications".
		return this.page
			.locator("section[aria-label]")
			.evaluateAll((sections) =>
				sections
					.map((section) => section.getAttribute("aria-label"))
					.filter((label) => !label.startsWith("Notifications"))
			);
	}

	/** The number in a column's header. */
	columnCount(status) {
		return this.column(status).locator(":scope > div").first().locator("span.tabular-nums");
	}

	/** The card of a candidate (its link covers the card). */
	card_(status, name) {
		return this.column(status).getByRole("link", { name, exact: true });
	}

	/** The cards of a column: each is a link to a candidate. */
	cards(status) {
		return this.column(status).getByRole("link");
	}

	/** The card's draggable box. */
	cardBox(status, name) {
		return this.column(status)
			.locator("div[draggable]")
			.filter({
				has: this.page.getByRole("link", { name, exact: true }),
			});
	}

	moveButton(name) {
		return this.page.getByRole("button", { name: `Move ${name} to another status` });
	}

	/** Moves a card with its Move menu. */
	async moveWithMenu(status, name, to) {
		await this.cardBox(status, name).hover();
		await this.moveButton(name).click();
		await this.page.getByRole("menuitem", { name: to, exact: true }).click();
	}

	/** Drags a card onto another column. */
	async drag(status, name, to) {
		await this.cardBox(status, name).dragTo(this.column(to));
	}

	showMore(status) {
		return this.column(status).getByRole("button", { name: /^Show( \d+)? more$/ });
	}

	// ---- Toolbar ----

	async chooseStatus(label) {
		await this.statusButton.click();
		// Each option ends with its candidate count ("Open 3").
		await this.page.getByRole("option", { name: new RegExp(`^${label}( \\d+)?$`) }).click();
	}

	async chooseSort(label) {
		await this.sortButton.click();
		await this.page.getByRole("menuitem", { name: label, exact: true }).click();
	}

	/** The Status menu's options, in order, as { label, count }: each option ends with its candidate count. */
	async statusOptions() {
		await this.statusButton.click();
		const options = await this.page.getByRole("option").allInnerTexts();
		await this.page.keyboard.press("Escape");
		return options.map((text) => {
			const [, label, count] = text.trim().match(/^(.*?)\s*(\d+)?$/);
			return { label, count: count === undefined ? null : Number(count) };
		});
	}

	// ---- List ----

	/** The names in the list, in order (the first link of each row). */
	async listNames() {
		return this.listRows
			.locator("a")
			.evaluateAll((links) =>
				links.map((link) => link.getAttribute("aria-label") || link.textContent.trim())
			);
	}

	// ---- Hiring plan ----

	/** The value of a field of the two details cards: `field("Openings")`. */
	field(label) {
		return this.page.getByRole("term").filter({ hasText: new RegExp(`^${label}$`) });
	}

	/** Every term and definition of a card as `{ label: value }`. */
	async fields(cardName) {
		const card = this.card(cardName);
		const terms = await card.getByRole("term").allInnerTexts();
		const definitions = await card.getByRole("definition").allInnerTexts();
		return Object.fromEntries(terms.map((term, i) => [term.trim(), definitions[i].trim()]));
	}

	/** A stage row of the Stages table. */
	stageRow(stage) {
		return this.stagesTable
			.getByRole("row")
			.filter({ has: this.page.getByRole("cell", { name: stage, exact: true }) });
	}

	/** The people of the Hiring team card: name, line under it and rounds. */
	teamRows() {
		return this.teamCard.getByRole("listitem");
	}

	async teamMembers() {
		return this.teamRows().evaluateAll((items) =>
			items.map((item) => {
				const titles = [...item.querySelectorAll("[title]")].map((el) =>
					el.getAttribute("title")
				);
				return {
					name: titles[0],
					line: titles[1],
					rounds: titles[2],
					pending:
						item
							.querySelector('[aria-label*="waiting for their feedback"]')
							?.textContent.trim() ?? null,
				};
			})
		);
	}

	// ---- Posting ----

	get summaryText() {
		return this.panel.locator("p.text-p-base").first();
	}

	// ---- Dialogs ----

	get addDialog() {
		return this.page.getByRole("dialog", { name: "Add candidate", exact: true });
	}

	get rejectDialog() {
		return this.page.getByRole("dialog", { name: /^Reject / });
	}

	/** Header Add candidate, then Add a candidate: the form with the fields. */
	async openAddDialog() {
		await this.addCandidateButton.click();
		await this.page.getByRole("menuitem", { name: /^Add a candidate/ }).click();
		await expect(this.addDialog).toBeVisible();
	}

	/** Types into the Add candidate form. A field left out is not touched. */
	async fillAdd({ first, email, phone }) {
		const dialog = this.addDialog;
		if (first !== undefined)
			await dialog.getByRole("textbox", { name: "First name (required)" }).fill(first);
		if (email !== undefined)
			await dialog.getByRole("textbox", { name: "Email (required)" }).fill(email);
		if (phone !== undefined)
			await dialog.getByRole("textbox", { name: "Phone", exact: true }).fill(phone);
	}

	get addSubmit() {
		return this.addDialog.getByRole("button", { name: "Add candidate", exact: true });
	}

	get addAnother() {
		return this.addDialog.getByRole("button", { name: "Save and add another" });
	}

	/** Picks a reason in the Reject dialog. */
	async pickReason(reason) {
		await chooseReason(this.page, this.rejectDialog, reason);
	}
}
