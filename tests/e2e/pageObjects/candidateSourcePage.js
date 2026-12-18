import { AnalyticsPage } from "./analyticsPage";

const number = (text) =>
	text == null || /^—$/.test(text.trim()) ? null : Number(text.replace(/[,\s%d]/g, ""));

/** The Candidate source page (/next-hire/candidate-source). `readSnapshot()` has the shape of `displayOf` in analyticsDataSources.js. */
export class CandidateSourcePage extends AnalyticsPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page, options) {
		super(page, "candidate-source", options);
		this.sharesCard = this.card("Applicants and hires by source");
		this.weeksCard = this.card("Applicants per week by source");
		this.qualityCard = this.card("Source quality");
		this.table = this.qualityCard.getByRole("table");
		this.chart = this.weeksCard.getByRole("group");
		this.tileTitles = [
			"Applicants",
			"Hires",
			"Best hire rate",
			"Avg. match",
			"Fastest source",
		];
	}

	async readTiles() {
		const [applicants, hires, best, match, fastest] = await Promise.all(
			this.tileTitles.map((title) => this.readTile(title))
		);
		return {
			applicants: number(applicants.value),
			applicantsChange: applicants.change,
			hires: number(hires.value),
			hiresChange: hires.change,
			bestHireRate: best.value,
			bestSource: best.caption,
			avgMatch: match.value,
			fastest: fastest.value,
			fastestSource: fastest.caption,
		};
	}

	/** The share bars: the two totals and a line per source (its share of applicants and of hires, and the gap). */
	async readShares() {
		const rows = await this.sharesCard.locator("div.grid.items-center").evaluateAll((nodes) =>
			nodes.map((node) =>
				node.innerText
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean)
			)
		);
		const totals = await this.sharesCard
			.locator("span.tabular-nums.font-medium")
			.allInnerTexts();
		return {
			applicants: number(totals[0]),
			hires: number(totals[1]),
			rows: Object.fromEntries(
				rows.map(([source, applicants, hires, gap]) => [
					source,
					{
						applicants: number(applicants),
						hires: number(hires),
						gap: Number(gap.replace(" pts", "")),
					},
				])
			),
		};
	}

	/** The Source quality table: a row per source, as shown (rounded), and the "All sources" row. */
	async readTable() {
		const raw = await this.table.evaluate((table) => {
			const text = (cell) => cell.innerText.replace(/\s+/g, " ").trim();
			return {
				rows: [...table.querySelectorAll("tbody tr")].map((tr) =>
					[...tr.children].map(text)
				),
				totals: [...table.querySelectorAll("tfoot td")].map(text),
			};
		});
		const cell = (text) => {
			// The "Best" badge sits right before the figure, with no space.
			const best = text.startsWith("Best");
			return { best, value: best ? text.slice(4).trim() : text };
		};
		const parse = (cells) => {
			const [rate, match, days] = cells.slice(6).map(cell);
			return {
				applied: number(cells[1]),
				screened: number(cells[2]),
				interviewed: number(cells[3]),
				offered: number(cells[4]),
				hired: number(cells[5]),
				hireRate: number(rate.value),
				avgMatch: number(match.value),
				avgDays: number(days.value),
				best: { hireRate: rate.best, avgMatch: match.best, avgDays: days.best },
			};
		};
		return {
			order: raw.rows.map((cells) => cells[0]),
			rows: Object.fromEntries(raw.rows.map((cells) => [cells[0], parse(cells)])),
			totals: parse(raw.totals),
		};
	}

	/**
	 * The weekly chart read with the keyboard: it announces one week at a time ("W3: Not set 4, Walk In 1").
	 * Returns the lines from the first week to the last.
	 */
	async readWeeks(count) {
		await this.chart.focus();
		const reading = this.weeksCard.locator("span.sr-only");
		await this.page.keyboard.press("Home");
		const lines = [await reading.innerText()];
		for (let week = 1; week < count; week += 1) {
			await this.page.keyboard.press("ArrowRight");
			lines.push(await reading.innerText());
		}
		return lines;
	}

	async readSnapshot() {
		const [tiles, shares, table] = await Promise.all([
			this.readTiles(),
			this.readShares(),
			this.readTable(),
		]);
		return { tiles, shares, ...table };
	}
}
