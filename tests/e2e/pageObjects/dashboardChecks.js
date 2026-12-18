import { expect } from "@playwright/test";
import { firstMissing } from "./dashboardFormat";

// Checks the specs of every role share, so each role asserts the same thing in the same way.

/** The chart cards that read a report (the tiles and the Job Pipeline table have their own texts). */
export const REPORT_CARDS = [
	"Total applications",
	"Recruitment funnel",
	"Applicants by source",
	"Hires by department",
	"Sources of hire",
	"Hiring plan vs actual",
	"Average Time to Hire by Department",
];

/** A route handler that answers a Dashboard request with a server error, after `gate` is open. */
export const failRoute =
	(gate = Promise.resolve()) =>
	async (route) => {
		await gate;
		await route.fulfill({
			status: 500,
			contentType: "application/json",
			body: JSON.stringify({
				exc_type: "ValidationError",
				exception: "frappe.exceptions.ValidationError: Forced failure for the test",
				_server_messages: JSON.stringify([
					JSON.stringify({ message: "Forced failure for the test" }),
				]),
			}),
		});
	};

/**
 * Starts waiting for the error toast. Call it BEFORE the action that makes a request fail and await
 * the result after it: a toast leaves after a few seconds, so a check made later can miss it.
 */
export const watchErrorToast = (dash) =>
	dash.shell.toasts.locator("li").first().waitFor({ state: "visible" });

/** Every Dashboard request failed: each card, the tiles and the header line say so (the toast is `watchErrorToast`). */
export const expectEveryCardFailed = async (dash, cards = REPORT_CARDS, tiles = 5) => {
	// The header stops saying "updating" and says the update failed.
	await expect(dash.subtitle).toContainText("could not update");
	await expect(dash.subtitle).not.toContainText("updating");
	// A number tile says it could not load a number, a chart says it could not load a report.
	await expect(dash.tilesGrid.getByText("Could not load this number")).toHaveCount(tiles);
	for (const title of cards) {
		await expect(dash.card(title).getByText("Could not load this report")).toBeVisible();
	}
	await expect(dash.pipeline.card.getByText("Could not load this table")).toBeVisible();
};

/** The product text of each info icon (frontend/src/pages/dashboard/components). */
export const INFO = {
	"Recruitment funnel":
		"Candidates who applied in this period and reached each step. The steps are set in Settings, Recruitment funnel.",
	"Hires by department": "Candidates who joined in this period.",
	"Hiring plan vs actual":
		"Plan: the vacancies of the submitted Staffing Plans, split evenly over each plan's months. Actual: candidates who joined, by their joining date.",
	"Average Time to Hire by Department": "Days from the application to the joining date.",
	"Job Pipeline":
		"Open jobs. A stage column counts the active candidates in that stage now. Pick the stages in Columns.",
};

/** Hovering an info icon shows its text, and moving away hides it. */
export const expectInfoTexts = async (dash, titles = Object.keys(INFO)) => {
	for (const title of titles) {
		const icon = dash.infoIcon(title);
		await expect(icon).toHaveAttribute("aria-label", INFO[title]);
		// A hover can land before the page is ready: move away, hover again and look, as one retried step.
		await expect(async () => {
			await dash.heading.hover();
			await icon.hover();
			await expect(dash.page.getByRole("tooltip")).toHaveText(INFO[title], {
				timeout: 3000,
			});
		}).toPass({ timeout: 20000 });
		await dash.heading.hover();
		await expect(dash.page.getByRole("tooltip")).toHaveCount(0);
	}
};

/** Tab goes through the controls in page order, each with a visible focus. */
export const expectTabOrder = async (dash) => {
	await dash.heading.click();
	const trail = await dash.tabTrail(40, "See all pipeline");
	const names = trail.map((stop) => stop.name);
	expect(
		firstMissing(names, [
			"Last 30 days",
			"Applications per week. Use the left and right arrow keys",
			INFO["Recruitment funnel"],
			INFO["Hires by department"],
			INFO["Hiring plan vs actual"],
			INFO["Average Time to Hire by Department"],
			INFO["Job Pipeline"],
			"Search",
			"All departments",
			"Columns",
			"More options",
			"See all pipeline",
		])
	).toBeNull();
	expect(trail.filter((stop) => !stop.ring).map((stop) => stop.name)).toEqual([]);
};

/** The page at 1440 x 900: five tiles in a row, three cards in each of two rows, nothing over another. */
export const expectLaptopLayout = async (dash, { tiles = 5 } = {}) => {
	await dash.page.setViewportSize({ width: 1440, height: 900 });
	await dash.open();
	const tileCards = dash.tilesGrid.locator("> div");
	await expect(tileCards).toHaveCount(tiles);
	const tileBoxes = await Promise.all((await tileCards.all()).map((tile) => dash.box(tile)));
	const rows = [];
	for (const titles of [
		["Total applications", "Recruitment funnel", "Applicants by source"],
		["Hires by department", "Sources of hire", "Hiring plan vs actual"],
	]) {
		rows.push(await Promise.all(titles.map((title) => dash.box(dash.card(title)))));
	}
	const wide = [
		await dash.box(dash.card("Average Time to Hire by Department")),
		await dash.box(dash.card("Job Pipeline")),
	];
	expect(new Set(tileBoxes.map((box) => Math.round(box.y))).size).toBe(1);
	for (const row of rows) {
		expect(new Set(row.map((box) => Math.round(box.y))).size).toBe(1);
		expect(new Set(row.map((box) => Math.round(box.x))).size).toBe(3);
	}
	const all = [...tileBoxes, ...rows.flat(), ...wide];
	for (const [index, box] of all.entries()) {
		// Nothing is cut off at the right edge.
		expect(box.x + box.width).toBeLessThanOrEqual(1440);
		for (const other of all.slice(index + 1)) {
			const apart =
				box.x + box.width <= other.x + 1 ||
				other.x + other.width <= box.x + 1 ||
				box.y + box.height <= other.y + 1 ||
				other.y + other.height <= box.y + 1;
			expect(apart, `${JSON.stringify(box)} overlaps ${JSON.stringify(other)}`).toBe(true);
		}
	}
	expect(await dash.pageScrollsSideways()).toBe(false);
};

/** The Job Pipeline table fits its box, Hired is last and visible, and the box takes the keyboard focus. */
export const expectPipelineFits = async (dash) => {
	await dash.open();
	await dash.pipeline.card.scrollIntoViewIfNeeded();
	const size = await dash.pipeline.boxSize();
	expect(size.scrollWidth).toBeLessThanOrEqual(size.clientWidth);
	expect((await dash.pipeline.headerNames()).at(-1)).toBe("Hired");
	await expect(dash.pipeline.headers.last()).toBeInViewport({ ratio: 1 });
	await dash.pipeline.scroller.focus();
	await expect(dash.pipeline.scroller).toBeFocused();
	// With every stage as a column the table is wider than its box, and the arrow key scrolls to Hired.
	await dash.pipeline.columnsButton.click();
	await dash.page.getByRole("button", { name: "Select All" }).click();
	await dash.page.keyboard.press("Escape");
	await dash.pipeline.scroller.focus();
	// Each arrow press moves the box a few pixels, so the poll presses again until Hired is in view.
	await expect
		.poll(() => dash.pipeline.scrollRightByKeyboard(), { intervals: [30], timeout: 30000 })
		.toBe(true);
	expect((await dash.pipeline.headerNames()).at(-1)).toBe("Hired");
};
