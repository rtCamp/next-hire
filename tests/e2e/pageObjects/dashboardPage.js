import { expect } from "@playwright/test";
import { AppShell } from "./appShell";
import { DashboardPipeline } from "./dashboardPipeline";
import { cardReaders } from "./dashboardCards";
import { darkReader } from "./dashboardDark";

const API = "next_hire.api.dashboard.";

/** The nine requests of the page, one per card (the tiles and the header share get_summary). */
export const CARD_REQUESTS = [
	"get_summary",
	"get_applications",
	"get_funnel",
	"get_applicant_sources",
	"get_hires_by_department",
	"get_hire_sources",
	"get_hiring_plan",
	"get_time_to_hire",
	"get_job_pipeline",
];

/** Reads until two reads in a row agree: the tiles count up to their number for 600 ms. */
export const stableRead = async (read) => {
	let previous = "";
	await expect
		.poll(
			async () => {
				const current = JSON.stringify(await read());
				const same = current === previous;
				previous = current;
				return same;
			},
			{ message: "the numbers kept changing", intervals: [400, 600] }
		)
		.toBe(true);
	return JSON.parse(previous);
};

/** The Dashboard (/next-hire/dashboard). Methods return locators or values. The tests assert. */
export class DashboardPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new AppShell(page);

		/** The requests the page sent to the Dashboard API: { name, params }. */
		this.requests = [];
		page.on("request", (request) => {
			const url = new URL(request.url());
			if (!url.pathname.includes(`/method/${API}`)) return;
			this.requests.push({
				name: url.pathname.split(API)[1],
				params: Object.fromEntries(url.searchParams),
			});
		});

		this.heading = page.getByRole("heading", { name: "Recruitment reports", level: 1 });
		this.subtitle = page.getByText(/reports on one screen/);
		// The button is named "Date range" and its text is the range ("Last 30 days").
		this.rangeButton = page.getByRole("button", { name: "Date range", exact: true });
		this.tilesGrid = page.locator("div.grid[aria-busy]").first();
		this.busy = page.locator('[aria-busy="true"]');
		this.pipeline = new DashboardPipeline(page, this.card("Job Pipeline"));
	}

	/** A card by the title in its heading. */
	card(title) {
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ has: this.page.getByRole("heading", { name: title }) });
	}

	/** A number tile by its title (the tiles are the cards without a heading). */
	tile(title) {
		return this.page
			.locator('[data-slot="chart-card"]')
			.filter({ hasNot: this.page.locator("h2") })
			.filter({ has: this.page.getByText(title, { exact: true }) });
	}

	/** The (i) icon in a card's heading. */
	infoIcon(title) {
		return this.card(title).getByRole("heading").getByRole("img");
	}

	/** Opens the page, for example `open("?range=90")`, and waits until every card has answered. */
	async open(query = "") {
		await this.shell.goto(`/dashboard${query}`);
		await this.heading.waitFor();
		await this.settle();
	}

	async reload() {
		await this.page.reload();
		await this.heading.waitFor();
		await this.settle();
	}

	/** No skeleton, no spinner and no "Loading" status is left on the page. */
	async settle() {
		await this.shell.waitForLoaded();
		await expect(this.busy).toHaveCount(0);
	}

	async chooseRange(label) {
		await this.rangeButton.click();
		await this.page.getByRole("menuitem", { name: label, exact: true }).click();
	}

	/** One value of the page URL's query (null when it is not there). Use it with `expect.poll`. */
	queryParam(name) {
		return new URL(this.page.url()).searchParams.get(name);
	}

	/** The dates the last get_summary request asked for, as { from, to, days }. */
	lastRange() {
		const { params } = [...this.requests]
			.reverse()
			.find((request) => request.name === "get_summary");
		const days =
			Math.round((Date.parse(params.to_date) - Date.parse(params.from_date)) / 86400000) + 1;
		return { from: params.from_date, to: params.to_date, days };
	}

	/** How many times each Dashboard endpoint was called. */
	requestCounts() {
		const counts = {};
		for (const { name } of this.requests) counts[name] = (counts[name] ?? 0) + 1;
		return counts;
	}

	// ---- Reading the cards ----

	/** The tiles by title: { value, delta, direction, tone } as shown. Waits for the count-up to end. */
	tiles() {
		return stableRead(() =>
			this.page
				.locator('[data-slot="chart-card"]')
				.filter({ hasNot: this.page.locator("h2") })
				.evaluateAll((cards) =>
					Object.fromEntries(
						cards.map((card) => {
							const delta = card.querySelector("span.text-sm-medium");
							const arrow = card.querySelector('[class*="lucide-arrow"]');
							const tone =
								delta?.className.match(/ink-(green|red|gray)/)?.[1] ?? null;
							return [
								card.querySelector("span.truncate").textContent.trim(),
								{
									value:
										card
											.querySelector(".text-3xl-semibold span")
											?.textContent.trim() ?? null,
									delta: delta?.textContent.trim() ?? null,
									direction: arrow
										? arrow.className.includes("arrow-up")
											? "up"
											: "down"
										: null,
									tone,
								},
							];
						})
					)
				)
		);
	}

	/** The change line under a tile or card: its text, for example "vs last 30 days". */
	captions() {
		return this.page
			.locator('span[title^="vs last"]')
			.evaluateAll((spans) => [...new Set(spans.map((span) => span.textContent.trim()))]);
	}

	// ---- Keyboard and layout ----

	/** Presses Tab up to `count` times (until a stop that starts with `until`) and describes each element that gets the focus. */
	async tabTrail(count, until = null) {
		const trail = [];
		for (let press = 0; press < count; press++) {
			if (until && trail.at(-1)?.name.startsWith(until)) break;
			await this.page.keyboard.press("Tab");
			trail.push(
				await this.page.evaluate(() => {
					const el = document.activeElement;
					const style = getComputedStyle(el);
					const named = el.getAttribute("aria-label") || el.innerText || el.tagName;
					return {
						name: named.trim().replace(/\s+/g, " ").slice(0, 60),
						tag: el.tagName.toLowerCase(),
						// A focus ring is an outline or a box shadow (Tailwind's ring).
						ring:
							(style.outlineStyle !== "none" &&
								parseFloat(style.outlineWidth) > 0) ||
							style.boxShadow !== "none",
					};
				})
			);
		}
		return trail;
	}

	/** The box of an element in the page (for layout checks). */
	box(locator) {
		return locator.evaluate((el) => {
			const { x, y, width, height } = el.getBoundingClientRect();
			return { x, y: y + window.scrollY, width, height };
		});
	}

	/** True when the page itself scrolls sideways. */
	pageScrollsSideways() {
		return this.page.evaluate(
			() => document.documentElement.scrollWidth > document.documentElement.clientWidth
		);
	}
}

Object.assign(DashboardPage.prototype, cardReaders, darkReader);
