import { parseChange, sortRows, sortSources } from "./dashboardFormat";
import { normalizeSpace } from "../utils/stringUtils";

// How the Dashboard cards are read. These methods are added to `DashboardPage` (they use its `card`).
export const cardReaders = {
	async applications() {
		const card = this.card("Total applications");
		const empty = await card.getByText("No applications", { exact: true }).count();
		if (empty) return { total: 0, change: null, rows: [] };
		const rows = await card.locator("table tbody tr").evaluateAll((trs) =>
			trs.map((tr) => ({
				label: tr.querySelector("th").textContent.trim(),
				count: Number(tr.querySelector("td").textContent.trim()),
			}))
		);
		return {
			total: Number(await card.locator("span.text-3xl").first().innerText()),
			change: parseChange(await card.locator("span.whitespace-nowrap").first().innerText()),
			rows,
		};
	},

	async funnel() {
		const card = this.card("Recruitment funnel");
		const grids = await card.locator(".funnel-grid").evaluateAll((els) =>
			els.slice(1).map((el) => ({
				label: el.children[0].textContent.trim(),
				count: Number(el.children[1].lastElementChild.textContent.trim()),
				pct: el.children[2].textContent.trim(),
			}))
		);
		const drop = card.getByText(/Biggest drop/);
		return {
			rows: grids,
			drop: (await drop.count()) ? normalizeSpace(await drop.innerText()) : null,
		};
	},

	async sources() {
		const card = this.card("Applicants by source");
		const rows = await card.locator("span.justify-between").evaluateAll((els) =>
			els.map((el) => {
				const [left, right] = el.children;
				const label = [...left.childNodes]
					.filter((node) => node.nodeType === 3)
					.map((node) => node.textContent)
					.join("")
					.trim();
				return {
					label,
					campaign: left.children.length > 0,
					count: Number(right.children[0].textContent.trim()),
					pct: right.textContent.split("·")[1].trim(),
				};
			})
		);
		const footer = card.getByText(/applicants in the/);
		const total = (await footer.count()) ? parseInt(await footer.innerText(), 10) : 0;
		return { total, rows: sortSources(rows) };
	},

	/** The counts of Applicants by source in the order the card lists them. */
	sourceOrder() {
		return this.card("Applicants by source")
			.locator("span.justify-between > span:last-child > span:first-child")
			.allInnerTexts()
			.then((texts) => texts.map(Number));
	},

	async plan() {
		const card = this.card("Hiring plan vs actual");
		if (await card.getByText("No hiring plan", { exact: true }).count()) {
			return { empty: true, stats: null, rows: [] };
		}
		const stats = await card
			.locator("div.grid-cols-4 > span")
			.evaluateAll((els) =>
				Object.fromEntries(
					els.map((el) => [
						el.children[0].textContent.trim(),
						el.children[1].textContent.trim(),
					])
				)
			);
		const rows = await card.locator("div[title]").evaluateAll((els) =>
			els.map((el) => ({
				label: el.children[1].textContent.trim(),
				title: el.title,
				ratio: el.children[2].textContent.trim(),
			}))
		);
		return { empty: false, stats, rows };
	},

	/** Hires by department: the total and its legend rows, or null when the card shows its empty state. */
	async hiresByDepartment() {
		const card = this.card("Hires by department");
		if (await card.getByText("No hires", { exact: true }).count())
			return { total: 0, slices: [] };
		const label = await card
			.getByRole("img", { name: /total hires$/ })
			.getAttribute("aria-label");
		const slices = await card.locator("span.gap-2.text-xs").evaluateAll((els) =>
			els.map((el) => {
				const [, hires, pct] = /^(\d+) \((.+)\)$/.exec(
					el.querySelector(".tabular-nums").textContent.trim()
				);
				return {
					label: el.querySelector("span.truncate").textContent.trim(),
					hires: Number(hires),
					pct,
				};
			})
		);
		return { total: Number(/, (\d+) total hires/.exec(label)[1]), slices };
	},

	/** Average Time to Hire by Department: the headline, the footer row and the department rows. */
	async timeToHire() {
		const card = this.card("Average Time to Hire by Department");
		if (await card.getByText("No hires", { exact: true }).count()) return { empty: true };
		const footer = await card
			.locator("tfoot tr.shaded td")
			.evaluateAll((tds) => tds.map((td) => td.textContent.trim()));
		const rows = await card
			.locator("tbody tr")
			.evaluateAll((trs) =>
				trs.map((tr) =>
					[...tr.querySelectorAll("th, td")].map((cell) => cell.textContent.trim())
				)
			);
		return {
			empty: false,
			avg: (await card.locator("span.text-3xl").first().innerText()).trim(),
			change: parseChange(await card.locator("span.whitespace-nowrap").first().innerText()),
			footer: { text: footer[0], hires: footer[1], openings: footer[2], avg: footer[3] },
			rows: sortRows(
				rows.map(([department, , hires, openings, avg]) => ({
					department,
					hires,
					openings,
					avg,
				}))
			),
		};
	},
};
