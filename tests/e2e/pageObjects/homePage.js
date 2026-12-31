import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { trackRequests } from "../utils/requests";
import { scaleTimeout } from "../utils/timeouts";

/** The Home page (/next-hire/). Methods return locators or values. The tests assert. */
export class HomePage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		this.greeting = page.getByRole("heading", { name: /^Hey / });
		// The line under the greeting.
		this.greetingLine = this.greeting.locator("xpath=following-sibling::p");
		this.jobsHeading = page.getByRole("heading", { name: "Jobs", exact: true });
		this.applicantsHeading = page.getByRole("heading", {
			name: /^Applicants to review/,
		});
		this.todosHeading = page.getByRole("heading", { name: /^My ToDos/ });
		this.offersHeading = page.getByRole("heading", {
			name: /^Offers in flight/,
		});
		this.pendingFeedbackHeading = page.getByRole("heading", {
			name: /^Pending feedback/,
		});
		this.evaluationsHeading = page.getByRole("heading", { name: "Evaluations" });
		this.timeOffHeading = page.getByRole("heading", { name: "Your time-off balances" });

		this.tileGrid = page.locator("div.grid[aria-busy]");
		this.tiles = this.tileGrid.locator('[data-slot="chart-card"]');

		// The schedule is a section, not a chart card. Its title is the day.
		this.schedule = page.locator("section").filter({
			has: page.getByRole("radio", { name: "Today" }),
		});
		this.scheduleTabs = this.schedule.getByRole("radiogroup");
		this.scheduleRows = this.schedule.locator('a[aria-label^="Open the interview with"]');
		this.openCalendar = this.schedule.getByRole("link", { name: "Open calendar" });
		this.previousMonth = this.schedule.getByRole("button", { name: "Previous month" });
		this.nextMonth = this.schedule.getByRole("button", { name: "Next month" });

		this.jobs = this.card("Jobs");
		this.applicants = this.card(/^Applicants to review/);
		this.todos = this.card(/^My ToDos/);
		this.offers = this.card(/^Offers in flight/);
		this.pendingFeedback = this.card(/^Pending feedback/);
		this.evaluations = this.card("Evaluations");
		this.timeOff = this.card("Your time-off balances");

		this.addTodo = this.todos.getByRole("button", { name: "Add", exact: true });
		this.todoDialog = page.getByRole("dialog", { name: "Add a ToDo" });
		this.todoText = this.todoDialog.getByRole("textbox", { name: "ToDo" });
		this.todoDate = this.todoDialog.getByRole("combobox", { name: "Due date" });
		this.todoSubmit = this.todoDialog.getByRole("button", { name: "Add ToDo" });
		this.todoCancel = this.todoDialog.getByRole("button", { name: "Cancel" });
	}

	/** A card by its heading: a string is an exact name, a RegExp matches the start. */
	card(name) {
		const heading =
			typeof name === "string"
				? this.page.getByRole("heading", { name, exact: true })
				: this.page.getByRole("heading", { name });
		return this.page.locator('[data-slot="chart-card"]').filter({ has: heading });
	}

	/**
	 * Opens the search palette with Ctrl+K and returns it. A press made while the page is still
	 * loading is lost, so it is pressed again until the palette shows.
	 */
	async openSearch() {
		const palette = this.page.getByRole("dialog", { name: "Search candidates and jobs" });
		await expect(async () => {
			if (!(await palette.isVisible())) await this.page.keyboard.press("Control+K");
			await expect(palette).toBeVisible({ timeout: 3000 });
		}).toPass({ timeout: 30000 });
		return palette;
	}

	/** Opens Home (with an optional query such as "?schedule=week") and waits until it has loaded. */
	async goto(query = "") {
		await this.#settleAfter(() => this.shell.goto(`/${query}`));
	}

	/**
	 * Runs `navigate`, then waits until the page's requests have ended. Home paints the numbers it
	 * saved last time first, then replaces them: a read before the requests end sees old numbers.
	 */
	async #settleAfter(navigate) {
		const watcher = trackRequests(this.page);
		await navigate();
		await this.waitLoaded();
		// Best effort: a slow site may never be quiet for 1.5 s. The caller compares the numbers and tries again.
		await watcher.settled(1500, { timeout: scaleTimeout(15000) }).catch(() => {});
	}

	/** Waits for the greeting, then for every wait in the page to end. */
	async waitLoaded() {
		await this.greeting.waitFor();
		await this.shell.waitForLoaded();
		// The line under the greeting is empty until the summary has come.
		await expect(this.greetingLine).not.toHaveText("");
	}

	/** Reloads Home and waits until it has loaded. */
	async reload() {
		await this.#settleAfter(() => this.page.reload({ waitUntil: "domcontentloaded" }));
	}

	async greetingText() {
		return (await this.greetingLine.innerText()).trim();
	}

	/** The KPI tiles: { title: { value, delta, direction, caption } }, as printed. */
	async readTiles() {
		return this.tiles.evaluateAll((cards) =>
			Object.fromEntries(
				cards.map((card) => {
					const title = card.querySelector("span.truncate")?.textContent.trim();
					const value = card.querySelector(".tabular-nums > span")?.textContent.trim();
					const arrow = card.querySelector('span[class*="lucide-arrow-"]');
					return [
						title,
						{
							value,
							delta:
								card.querySelector("span.text-sm-medium")?.textContent.trim() ??
								"",
							direction: !arrow
								? "flat"
								: arrow.className.includes("arrow-up")
								? "up"
								: "down",
							caption:
								card.querySelector("span[title]")?.getAttribute("title") ?? "",
						},
					];
				})
			)
		);
	}

	/** The schedule rows as shown: interview and date from the link, texts from the row. */
	async readSchedule() {
		return this.scheduleRows.evaluateAll((links) =>
			links.map((link) => {
				const row = link.parentElement;
				const url = new URL(link.href);
				const texts = (selector) => row.querySelector(selector)?.textContent.trim() ?? "";
				return {
					name: url.searchParams.get("event"),
					date: url.searchParams.get("date"),
					applicantName: texts(".truncate.font-medium"),
					sub: texts(".text-sm.text-ink-gray-7"),
					when: texts(".text-sm.text-ink-gray-5").replace(/\s+/g, " "),
					panel: row.querySelectorAll("[aria-label], img").length,
				};
			})
		);
	}

	/** The rows of the Jobs table: name (from the link), title, counts, status. */
	async readJobs() {
		const rows = this.jobs.getByRole("row").filter({ has: this.page.getByRole("link") });
		return rows.evaluateAll((trs) =>
			trs.map((tr) => {
				const cells = [...tr.querySelectorAll('[role="cell"]')].map((cell) =>
					cell.textContent.trim()
				);
				const link = tr.querySelector("a");
				return {
					name: link.getAttribute("href").split("/").pop(),
					title: link.textContent.trim(),
					applied: cells[1],
					interviewed: cells[2],
					offered: cells[3],
					status: cells[4],
				};
			})
		);
	}

	/** The Applicants to review rows: link name, texts and the New and match badges. */
	async readApplicants() {
		return this.applicants.locator('a[href*="/candidates/"]').evaluateAll((links) =>
			links.map((link) => {
				const badges = [...link.querySelectorAll(":scope > span:first-child > *")].map(
					(el) => el.textContent.trim()
				);
				return {
					name: link.getAttribute("href").split("/").pop(),
					applicantName: link.querySelector(".truncate.font-medium").textContent.trim(),
					isNew: badges.includes("New"),
					match: badges.find((text) => /% match$/.test(text)) ?? null,
					sub: link.querySelector(".text-xs").textContent.trim(),
				};
			})
		);
	}

	/** The count in the Applicants to review heading ("505 new"), or null. */
	async applicantsNew() {
		const text = await this.applicantsHeading.innerText();
		return Number(text.match(/(\d[\d,]*) new/)?.[1].replace(/,/g, "") ?? 0) || null;
	}

	/** My ToDos rows: title and due label. */
	async readTodos() {
		return this.todos.getByRole("checkbox").evaluateAll((boxes) =>
			boxes.map((box) => {
				const row = box.closest("div.items-start");
				return {
					title: box.getAttribute("aria-label").replace(/^Mark done: /, ""),
					text: row.querySelector("button span")?.textContent.trim(),
					reference:
						row.querySelector("button span:nth-child(2)")?.textContent.trim() ?? null,
					due: row.querySelector(":scope > span:last-child").textContent.trim(),
				};
			})
		);
	}

	/** The badge in a heading, for example "1 overdue": the heading text after its title. */
	async headingBadge(heading, title) {
		return (await heading.innerText()).replace(title, "").trim();
	}

	/** Offers in flight rows: applicant, line, badge. */
	async readOffers() {
		return this.offers
			.getByRole("button", { name: /^Open the offer to / })
			.evaluateAll((buttons) =>
				buttons.map((button) => {
					const row = button.parentElement;
					const badges = row.querySelector("span.items-end");
					return {
						applicantName: row
							.querySelector(".truncate.font-medium")
							.textContent.trim(),
						sub: row.querySelector(".text-xs").textContent.trim(),
						badge: badges?.textContent.trim() ?? "",
						nudge: [...row.querySelectorAll("button")].some(
							(el) => el.textContent.trim() === "Nudge"
						),
					};
				})
			);
	}

	/** The history line under Offers in flight, or null when there is none. */
	async offersHistory() {
		const line = this.offers.locator("span.text-xs", { hasText: /Last \d+ days:/ });
		return (await line.count()) ? (await line.innerText()).replace(/\s+/g, " ").trim() : null;
	}

	/** Pending feedback rows: who, the applicant, the line and whether Remind shows. */
	async readPending() {
		return this.pendingFeedback
			.getByRole("link", { name: /^Open the evaluation of / })
			.evaluateAll((links) =>
				links.map((link) => {
					const row = link.parentElement;
					return {
						text: row
							.querySelector("span.truncate")
							.textContent.replace(/\s+/g, " ")
							.trim(),
						// The line is the text and "· 15 days overdue" in two boxes, so there may be
						// no space between them. Every " · " is set to one space on each side.
						sub: row
							.querySelector(".text-xs")
							.textContent.replace(/\s*·\s*/g, " · ")
							.replace(/\s+/g, " ")
							.trim(),
						href: link.getAttribute("href"),
						remind: [...row.querySelectorAll("button")].some(
							(el) => el.textContent.trim() === "Remind"
						),
						who: row.querySelector(".truncate > .font-medium").textContent.trim(),
					};
				})
			);
	}

	/** Evaluations rows: applicant, line, "x/y in" and the status. */
	async readEvaluations() {
		return this.evaluations.locator("div.border-b.p-3").evaluateAll((rows) =>
			rows.map((row) => {
				// The "x/y in" box is found by its text, not its width class (the width only
				// applies from the sm breakpoint). The status is the box right after it.
				const progress = [...row.querySelectorAll("span")].find((el) =>
					/^\d+\/\d+ in$/.test(el.textContent.trim())
				);
				return {
					applicantName: row.querySelector(".truncate.font-medium").textContent.trim(),
					sub: row.querySelector(".text-sm.text-ink-gray-6").textContent.trim(),
					progress: progress.textContent.trim(),
					status: progress.nextElementSibling.textContent.trim(),
				};
			})
		);
	}

	/** One day button of the mini calendar by its label, for example "November 17, 2026". */
	day(label) {
		return this.schedule.getByRole("button", { name: new RegExp(`^${label}(,|$)`) });
	}

	/** Every day button of the mini calendar: { label, count } for the interviews it names. */
	async readCalendarDays() {
		return this.schedule
			.getByRole("button", { name: /^\w+ \d+, \d{4}/ })
			.evaluateAll((buttons) =>
				buttons.map((button) => {
					const label = button.getAttribute("aria-label");
					return {
						label: label.split(",").slice(0, 2).join(","),
						count: Number(label.match(/, (\d+) interviews?$/)?.[1] ?? 0),
						pressed: button.getAttribute("aria-pressed") === "true",
					};
				})
			);
	}

	/** Adds a ToDo through the dialog. Pass `date` as typed in the Due date box, or leave it. */
	async addTodoWith(text) {
		await this.addTodo.click();
		await this.todoText.fill(text);
		await this.todoSubmit.click();
		await expect(this.todoDialog).toBeHidden();
	}

	/** A ToDo row's button (its name is the title, then the linked record's title when there is one). */
	todoButton(title) {
		return this.todos.getByRole("button", { name: title });
	}

	/** A ToDo's "Mark done" checkbox. */
	todoCheckbox(title) {
		return this.todos.getByRole("checkbox", { name: `Mark done: ${title}`, exact: true });
	}

	/** The ToDo dialog the app opens for a ToDo row (its heading is the record id). */
	get recordDialog() {
		return this.page
			.getByRole("dialog")
			.filter({ has: this.page.getByRole("button", { name: "Delete" }) });
	}

	/**
	 * Shows a row that may sit past the first page: clicks Load more until `row` is visible.
	 * It stops when there is nothing more to load.
	 */
	async reveal(row, card = this.evaluations) {
		const more = card.getByRole("button", { name: "Load more" });
		await expect
			.poll(
				async () => {
					if (await row.isVisible()) return true;
					if (await more.isVisible()) await more.click();
					return false;
				},
				{ message: "the row did not show, even after Load more" }
			)
			.toBe(true);
	}

	// ---- Whole cards, in the shape helpers/homeData.js compares ----

	async readApplicantsCard() {
		return { fresh: (await this.applicantsNew()) ?? 0, rows: await this.readApplicants() };
	}

	async readTodosCard() {
		return {
			overdue: await this.headingBadge(this.todosHeading, "My ToDos"),
			rows: await this.readTodos(),
		};
	}

	async readOffersCard() {
		return {
			waiting: await this.headingBadge(this.offersHeading, "Offers in flight"),
			rows: await this.readOffers(),
			history: await this.offersHistory(),
		};
	}

	async readPendingCard() {
		return {
			overdue: await this.headingBadge(this.pendingFeedbackHeading, "Pending feedback"),
			rows: await this.readPending(),
		};
	}

	async readEvaluationsCard() {
		return {
			more: await this.evaluations.getByRole("button", { name: "Load more" }).isVisible(),
			rows: await this.readEvaluations(),
		};
	}

	/** The time-off cards: leave type, days left and "of N days available". */
	async readTimeOff() {
		return this.timeOff.locator("div.rounded-4.border").evaluateAll((cards) =>
			cards.map((card) => ({
				leaveType: card.querySelector("span.truncate").textContent.trim(),
				remaining: card.querySelector(".tabular-nums").textContent.trim(),
				of: [...card.querySelectorAll("span")]
					.find((el) => /^of /.test(el.textContent.trim()))
					.textContent.trim(),
			}))
		);
	}
}
