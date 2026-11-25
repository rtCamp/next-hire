import { AnalyticsPage } from "./analyticsPage";

// A count under a tile's title ("27", "1.2K"): from 1,000 on the tile writes it short.
const number = (text) => {
	if (text == null || /^—$/.test(text.trim())) return null;
	const [, amount, unit] = text.replace(/[,\s]/g, "").match(/^(-?[\d.]+)([KM]?)$/) ?? [];
	return Number(amount) * { "": 1, K: 1e3, M: 1e6 }[unit ?? ""];
};
const HEALTH = { Stalled: "stalled", "At risk": "at_risk", "On track": "on_track" };

/** The Job pipeline page (/next-hire/job-pipeline). `readSnapshot()` has the shape of `snapshotOf` in analyticsDataPipeline.js. */
export class JobPipelinePage extends AnalyticsPage {
	/** @param {import('@playwright/test').Page} page */
	constructor(page, options) {
		super(page, "job-pipeline", options);
		this.funnelCard = this.card("Pipeline by stage");
		this.timesCard = this.card("Days in stage vs time limit");
		this.jobsCard = this.card("Pipeline by job");
		this.table = this.jobsCard.getByRole("table");
		this.tileTitles = [
			"Open jobs",
			"Active candidates",
			"Avg. days open",
			"Overdue candidates",
			"Offers out",
		];
	}

	/** The row of a job in Pipeline by job, by its title. */
	row(title) {
		return this.table
			.getByRole("row")
			.filter({ has: this.page.getByRole("link", { name: title }) });
	}

	/** The job's link in a row (its address ends with the job's name). */
	jobLink(title) {
		return this.row(title).getByRole("link").first();
	}

	async readTiles() {
		const [open, active, days, overdue, offers] = await Promise.all(
			this.tileTitles.map((title) => this.readTile(title))
		);
		const awaiting = offers.caption.match(/^(\d+) awaiting/);
		// The README says "Not available to you"; the site that runs newer code says "No data".
		const unavailable = /^(Not available to you|No data)$/.test(offers.caption);
		return {
			openJobs: number(open.value),
			newJobs: open.change ? number(open.change) : 0,
			active: number(active.value),
			applied: active.change ? number(active.change) : 0,
			avgDaysOpen: number(days.value),
			overdue: number(overdue.value),
			offers: unavailable ? null : number(offers.value),
			offersAwaiting: unavailable ? null : awaiting ? Number(awaiting[1]) : 0,
		};
	}

	async readFunnel() {
		const lines = await this.funnelCard.locator("div.grid.items-center").evaluateAll((rows) =>
			rows.map((row) =>
				row.innerText
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean)
			)
		);
		return lines.map(([stage, count, conversion]) => ({
			stage,
			count: number(count),
			conversion: conversion === "—" ? null : number(conversion.replace("%", "")),
		}));
	}

	async readStageTimes() {
		const rows = await this.timesCard.locator("div.grid.items-center").evaluateAll((nodes) =>
			nodes.map((node) => ({
				label: node.querySelector('[role="img"]').getAttribute("aria-label"),
				text: node.innerText
					.split("\n")
					.map((line) => line.trim())
					.filter(Boolean),
			}))
		);
		return rows.map(({ label, text }) => {
			const [, stage, days, limit] = label.match(
				/^(.*): ([\d.]+) days on average(?:, limit ([\d.]+))?$/
			);
			return {
				stage,
				avgDays: Number(days),
				limit: limit === undefined ? null : Number(limit),
				verdict: text[text.length - 1],
			};
		});
	}

	/** The jobs table: the stage columns, a row per job (in the order shown) and the totals row. */
	async readTable() {
		const raw = await this.table.evaluate((table) => {
			const text = (cell) => cell.innerText.trim();
			const head = [...table.querySelectorAll("thead th")].map(
				(th) => text(th).split("\n")[0]
			);
			const rows = [...table.querySelectorAll("tbody tr")].map((tr) => {
				const cells = [...tr.children];
				const link = cells[0].querySelector("a");
				return {
					href: link.getAttribute("href"),
					title: link.querySelector("span").innerText.trim(),
					cells: cells.slice(1).map(text),
				};
			});
			const totals = [...table.querySelectorAll("tfoot td")].map(text);
			return { head, rows, totals };
		});
		const stages = raw.head.slice(2, raw.head.length - 4);
		const parse = (cells) => ({
			applied: number(cells[0]),
			stages: Object.fromEntries(
				stages
					.map((stage, index) => [stage, number(cells[1 + index])])
					.filter(([, count]) => count !== null)
			),
			hired: number(cells[1 + stages.length]),
			daysOpen: number(cells[2 + stages.length].replace(/d( avg)?$/, "")),
			overdue: number(cells[3 + stages.length]) ?? 0,
			health: HEALTH[cells[4 + stages.length]] ?? null,
		});
		return {
			stages,
			rows: raw.rows.map((row) => ({
				name: row.href.split("/").pop(),
				title: row.title,
				...parse(row.cells),
			})),
			totals: parse(raw.totals.slice(1)),
		};
	}

	async readSnapshot() {
		const [tiles, funnel, stageTimes, table] = await Promise.all([
			this.readTiles(),
			this.readFunnel(),
			this.readStageTimes(),
			this.readTable(),
		]);
		return {
			tiles,
			funnel,
			stageTimes: stageTimes.map(({ stage, avgDays, limit }) => ({ stage, avgDays, limit })),
			stages: table.stages,
			order: table.rows.map((row) => row.name),
			rows: Object.fromEntries(table.rows.map(({ name, ...rest }) => [name, rest])),
			totals: table.totals,
		};
	}
}
