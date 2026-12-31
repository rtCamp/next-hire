const { test, expect } = require("../../playwright.fixture.cjs");
import { homeDescribe } from "../../helpers/homeScenarios";

homeDescribe("HR Manager: Home Jobs card layout", (home) => {
	test("H-04: Jobs card layout: first column is Job Title, numbers are right-aligned", async () => {
		await home().goto();
		const header = home().jobs.getByRole("columnheader");
		await expect(header.nth(0)).toHaveText(/^Job Title/);
		await expect(header.nth(1)).toHaveText(/^Application/);
		await expect(header.nth(2)).toHaveText(/^Interview/);
		await expect(header.nth(3)).toHaveText(/^Offer/);
		await expect(header.nth(4)).toHaveText(/^Status/);

		// Where the text of a cell ends, against the edge of the cell: a number sits at the right edge, a title at the left.
		const edges = await home()
			.jobs.getByRole("row")
			.evaluateAll((rows) => {
				const gap = (cell, side) => {
					const range = document.createRange();
					range.selectNodeContents(cell);
					const text = range.getBoundingClientRect();
					const box = cell.getBoundingClientRect();
					const padding = parseFloat(
						getComputedStyle(cell)[side === "right" ? "paddingRight" : "paddingLeft"]
					);
					return side === "right"
						? box.right - padding - text.right
						: text.left - (box.left + padding);
				};
				return rows.map((row) => {
					const cells = [
						...row.querySelectorAll('[role="columnheader"], [role="cell"]'),
					];
					return {
						title: gap(cells[0], "left"),
						numbers: cells.slice(1, 4).map((cell) => gap(cell, "right")),
					};
				});
			});
		expect(edges.length).toBeGreaterThan(1);
		for (const row of edges) {
			expect(Math.abs(row.title)).toBeLessThan(3);
			for (const gap of row.numbers) expect(Math.abs(gap)).toBeLessThan(3);
		}
	});
});
