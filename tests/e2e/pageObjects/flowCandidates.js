import { expect } from "@playwright/test";
import { FlowShell } from "./flowShell";
import { SLOW } from "../helpers/flowData";

/** The Candidates list (/candidates): a row by the candidate's name and the cell of a column. */
export class FlowCandidates {
	/** @param {import('@playwright/test').Page} page */
	constructor(page) {
		this.page = page;
		this.shell = new FlowShell(page);
		this.table = page.getByRole("table");
		this.headers = this.table.getByRole("columnheader");
	}

	/** Opens the list of one job and waits until the table has its rows. */
	async open(job) {
		await this.shell.goto(`/candidates?job=${job}`);
		await expect(this.table.getByRole("link").first()).toBeVisible(SLOW);
		await this.shell.waitForLoaded();
	}

	row(fullName) {
		return this.table
			.getByRole("row")
			.filter({ has: this.page.getByRole("link", { name: fullName, exact: true }) });
	}

	/** The cell of a column ("Source", "Stage") in a candidate's row: the cells follow the headers in order. */
	async cell(fullName, column) {
		const names = (await this.headers.allInnerTexts()).map((text) => text.trim());
		const index = names.indexOf(column);
		expect(index, `the ${column} column`).toBeGreaterThanOrEqual(0);
		return this.row(fullName).getByRole("cell").nth(index);
	}
}
