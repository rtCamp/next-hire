import { AnalyticsPage } from "./analyticsPage";

const number = (text) =>
	text == null || /^—$/.test(text.trim()) ? null : Number(text.replace(/[,\s%d]/g, ""));

/** The Time to hire page (/next-hire/time-to-hire). `readSnapshot()` has the shape of `displayOf` in analyticsDataHire.js. */
export class TimeToHirePage extends AnalyticsPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page, options) {
		super(page, "time-to-hire", options);
		this.trendCard = this.card("Time to hire trend");
		this.stepsCard = this.card("Where the time goes");
		this.departmentsCard = this.card("By department");
		this.slowestCard = this.card("Slowest open roles");
		this.chart = this.trendCard.getByRole("group");
		this.jobPipelineButton = this.slowestCard
			.getByRole("button", { name: "Job pipeline" })
			.or(this.slowestCard.getByRole("link", { name: "Job pipeline" }));
		this.tileTitles = [
			"Avg. time to hire",
			"Median time to hire",
			"Avg. time to fill",
			"Offer acceptance",
			"Hires in period",
		];
		// A card with nothing to show says why: its title and its description.
		this.emptyTitle = (card) => card.getByText("No hires", { exact: true });
	}

	async readTiles() {
		const [avg, median, fill, acceptance, hires] = await Promise.all(
			this.tileTitles.map((title) => this.readTile(title))
		);
		return {
			avgDays: avg.value,
			avgChange: avg.change,
			medianDays: median.value,
			medianChange: median.change,
			fillDays: fill.value,
			fillChange: fill.change,
			acceptance: acceptance.value,
			acceptanceCaption: acceptance.caption,
			hires: number(hires.value),
			hiresChange: hires.change?.replace(/^[+\-\u2212]/, "") ?? null,
		};
	}

	/** "Where the time goes": a row per step with its average, target and verdict. */
	async readSteps() {
		const rows = await this.stepsCard
			.locator("tbody tr")
			.evaluateAll((trs) =>
				trs.map((tr) => [...tr.children].map((cell) => cell.innerText.trim()))
			);
		return rows.map(([step, avg, target, verdict]) => ({
			step,
			avgDays: number(avg),
			targetDays: number(target),
			verdict,
		}));
	}

	/** "By department": a row per department with its hires, average and verdict. */
	async readDepartments() {
		const rows = await this.departmentsCard
			.locator("div.grid.items-center")
			.evaluateAll((nodes) =>
				nodes.map((node) =>
					node.innerText
						.split("\n")
						.map((line) => line.trim())
						.filter(Boolean)
				)
			);
		return rows.map(([department, hires, avg, verdict]) => ({
			department,
			hires: number(hires),
			avgDays: number(avg),
			verdict,
		}));
	}

	/** "Slowest open roles": a line per job with its subtitle, overdue badge and days open. */
	async readSlowest() {
		const items = await this.slowestCard.locator("li").evaluateAll((nodes) =>
			nodes.map((node) => ({
				href: node.querySelector("a").getAttribute("href"),
				text: node.innerText
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean),
			}))
		);
		return items.map(({ href, text }) => {
			const days = text.find((line) => /^\d+d$/.test(line));
			const overdue = text.find((line) => /^\d+ overdue$/.test(line));
			return {
				name: href.split("/").pop(),
				title: text[0],
				subtitle: text[1],
				overdue: overdue ? Number(overdue.split(" ")[0]) : 0,
				daysOpen: number(days),
			};
		});
	}

	/** The trend chart read with the keyboard: one line per week, "W1: Average 12 days, Median 12 days, Target · 30 days 30 days". */
	async readTrend(count) {
		await this.chart.focus();
		const reading = this.trendCard.locator("span.sr-only");
		await this.page.keyboard.press("Home");
		const found = [await reading.innerText()];
		for (let week = 1; week < count; week += 1) {
			await this.page.keyboard.press("ArrowRight");
			found.push(await reading.innerText());
		}
		return found;
	}

	async readSnapshot() {
		const [tiles, steps, departments, slowest] = await Promise.all([
			this.readTiles(),
			this.readSteps(),
			this.readDepartments(),
			this.readSlowest(),
		]);
		return { tiles, steps, departments, slowest };
	}
}
