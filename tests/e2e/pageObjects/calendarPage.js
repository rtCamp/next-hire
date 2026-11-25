import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { escapeRegExp, normalizeSpace } from "../utils/stringUtils";

const VIEWS = { day: "Day", week: "Week", month: "Month", agenda: "Agenda" };

/** "November 19, 2026": the name of a mini calendar day (the page formats it in English here). */
export const longDay = (iso) =>
	new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", { dateStyle: "long" });

/** The Calendar page (/next-hire/calendar). Methods return locators or values. The tests assert. */
export class CalendarPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		this.title = page.getByRole("heading", { level: 1 });
		this.count = page.getByText(/^\d+ interviews?$/);
		this.scheduleButton = page.getByRole("button", {
			name: "Schedule interview",
			exact: true,
		});
		this.todayButton = page.getByRole("button", { name: "Today", exact: true });
		this.previousButton = page.getByRole("button", { name: "Previous", exact: true });
		this.nextButton = page.getByRole("button", { name: "Next", exact: true });
		this.refreshButton = page.getByRole("button", { name: "Refresh", exact: true });
		this.search = page.getByRole("textbox", { name: "Search interviews" });
		this.weekendsButton = page.getByRole("button", { name: /^(Show|Hide) weekends$/ });
		this.viewTabs = page.getByRole("radiogroup");
		this.grid = page.getByRole("region", { name: "Calendar" });
		this.emptyTitle = page.getByText("Could not load the calendar", { exact: true });
		this.noInterviews = page.getByText("No interviews", { exact: true });

		this.sidebar = page.getByRole("complementary", { name: "Calendar filters" });
		this.previousMonth = this.sidebar.getByRole("button", { name: "Previous month" });
		this.nextMonth = this.sidebar.getByRole("button", { name: "Next month" });
		// The month the mini calendar shows ("Nov 2026"), between the two arrows.
		this.monthLabel = this.previousMonth.locator("xpath=following-sibling::span");
		this.rounds = this.sidebar.getByRole("checkbox");
		this.actions = this.sidebar.getByRole("button", {
			name: /^(Feedback due · | .* has not accepted$)/,
		});
		this.showAllActions = this.sidebar.getByRole("button", { name: /^Show (all|less)/ });
		this.nothingWaits = this.sidebar.getByText("Nothing waits on you", { exact: true });

		this.people = page.getByRole("group", { name: "Whose interviews" });
		this.panel = page.getByRole("complementary", { name: "Interview details" });
		this.schedulePanel = page.getByRole("complementary", { name: "Schedule interview" });
		this.rescheduleDialog = page.getByRole("dialog", { name: "Reschedule interview" });
		this.cancelDialog = page.getByRole("dialog", { name: "Cancel interview" });
		this.remindDialog = page.getByRole("dialog", { name: "Remind the panel?" });
		this.emailDialog = page.getByRole("dialog", {
			name: /^(Email|Send email|New email|Compose)/,
		});
		this.nowLine = this.grid.locator(".border-outline-red-4");
	}

	/** Opens the Calendar with a query string such as "?view=month&date=2026-11-02". */
	async goto(query = "") {
		await this.shell.goto(`/calendar${query}`);
		await this.ready();
	}

	/** The page has mounted, and nothing is loading. */
	async ready() {
		await expect(this.title).toBeVisible();
		await this.shell.waitForLoaded();
	}

	/** The view tab (Day, Week, Month, Agenda). */
	viewTab(view) {
		return this.viewTabs.getByRole("radio", { name: VIEWS[view], exact: true });
	}

	/** Clicks a view tab and waits for it to be checked. */
	async chooseView(view) {
		await this.viewTab(view).click();
		await expect(this.viewTab(view)).toBeChecked();
		await this.shell.waitForLoaded();
	}

	/** The people menu button: its label is All interviews, My interviews or the picked person. */
	whoButton(label = /^(All interviews|My interviews|.+|\d+ people)$/) {
		return this.page
			.getByRole("button", { name: label })
			.filter({ has: this.page.locator(".lucide-users") });
	}

	/** An event of the grid, the agenda or the month, by the candidate's name. */
	chip(candidate) {
		return this.grid.getByRole("button", { name: candidate });
	}

	/** One round of the sidebar (a checkbox with its count), by the round's name. */
	round(name) {
		return this.sidebar.getByRole("checkbox", {
			name: new RegExp(`^${escapeRegExp(name)} \\d+$`),
		});
	}

	/** A day of the mini calendar, by YYYY-MM-DD. */
	miniDay(iso) {
		return this.sidebar.getByRole("button", {
			name: new RegExp(`^${escapeRegExp(longDay(iso))}`),
		});
	}

	/** The header button of a day in Day and Week view, by YYYY-MM-DD. */
	dayHeader(iso) {
		const label = new Date(`${iso}T12:00:00`).toLocaleDateString("en-US", {
			dateStyle: "full",
		});
		return this.grid.getByRole("button", { name: `Open ${label}` });
	}

	/** The cell of a day in Month view (the day number button and the chips under it). */
	monthCell(iso) {
		return this.dayHeader(iso).locator("xpath=..");
	}

	/** The interview chips of a Month cell (they start with the time). */
	monthChips(iso) {
		return this.monthCell(iso).getByRole("button", { name: /^\d{1,2}:\d{2}/ });
	}

	/** The "+N more" button of a Month cell. */
	monthMore(iso) {
		return this.monthCell(iso).getByRole("button", { name: /^\+\d+ more$/ });
	}

	/** The interview count in the title line as a number. */
	async totalCount() {
		const text = await this.count.textContent();
		return Number(text.match(/\d+/)[0]);
	}

	/** Each day heading of Day and Week view: { "16": 1, "17": 0 }, keyed by the day of the month. */
	async dayCounts() {
		const heads = await this.grid.getByRole("button", { name: /^Open / }).allInnerTexts();
		return Object.fromEntries(
			heads.map((text) => {
				const [, date, count] = normalizeSpace(text).match(/^\w+ (\d+)(?: (\d+))?$/);
				return [date, Number(count ?? 0)];
			})
		);
	}

	/** The titles of the event blocks in Day and Week view: "Name · 10:00 AM – 11:00 AM · Round". */
	async blockTitles() {
		return (
			await this.grid
				.locator("button[title]")
				.evaluateAll((nodes) => nodes.map((node) => node.title))
		).map(normalizeSpace);
	}

	/** What Day and Week view show now: the title count, each day's count and one line per block. */
	async readGrid() {
		const titles = await this.blockTitles();
		return {
			total: await this.totalCount(),
			days: await this.dayCounts(),
			blocks: titles.map((title) => {
				const [name, time] = title.split(" \u00b7 ");
				return `${name}|${time}`;
			}),
		};
	}

	/** The candidates of the "Feedback due" actions, in the order shown, with Show all opened when there is one. */
	async feedbackDueNames() {
		const more = this.showAllActions.filter({ hasText: /^Show all/ });
		if (await more.count()) await more.click();
		return (await this.actions.allInnerTexts())
			.map((text) => text.split("\n")[0])
			.filter((text) => text.startsWith("Feedback due \u00b7 "))
			.map((text) => text.replace("Feedback due \u00b7 ", ""));
	}

	/** Clicks Refresh and waits for the answer, so the next read sees what the server holds now. */
	async refresh() {
		const answered = this.page.waitForResponse((res) =>
			res.url().includes("calendar.get_events")
		);
		await this.refreshButton.click();
		await answered;
		await this.shell.waitForLoaded();
	}

	/** The panel of the open interview: heading, status line and so on. */
	panelHeading() {
		return this.panel.getByRole("heading", { level: 2 });
	}

	/** The query the page keeps in the URL, as an object. */
	query() {
		return Object.fromEntries(new URL(this.page.url()).searchParams);
	}
}
