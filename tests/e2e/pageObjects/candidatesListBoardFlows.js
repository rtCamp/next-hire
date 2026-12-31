import { expect } from "@playwright/test";
import { applicantOf, seedJobWithCandidates } from "./candidatesListSeeds";
import { POLL } from "./candidatesListFlows";

// Flows of the Candidates board. ctx is { page, list, api, hiring, seed, shell }.

// ---- Board ----

/** A board card by candidate name inside a column. */
export const cardIn = (ctx, status, name) =>
	ctx.page.locator(`section[aria-label="${status}"]`).getByRole("link", { name, exact: true });

/** The count in a column header, as a locator for web-first assertions. */
export const countOf = (ctx, status) =>
	ctx.page.locator(`section[aria-label="${status}"] span.tabular-nums`).first();

/** Opens the board of a seeded job: `count` candidates, the first ones put in `statuses`. */
export async function openSeededBoard(ctx, { count = 2, statuses = [] } = {}) {
	const seeded = await seedJobWithCandidates(ctx.hiring, { count });
	for (const [index, status] of statuses.entries()) {
		if (status !== "Open")
			await ctx.hiring.setApplicantStatus({ applicant: seeded.applicants[index], status });
	}
	await ctx.list.goto({ job: seeded.job.name, view: "board" });
	return seeded;
}

/** Hover a card, open its Move menu and choose a status. */
export async function moveCard(ctx, from, name, to) {
	await cardIn(ctx, from, name).hover();
	await ctx.list.moveButton(name).click();
	await ctx.page.getByRole("menuitem", { name: to, exact: true }).click();
}

/** The Move menu: the card moves at once, the counts change and Desk holds the new status. */
export async function boardMoveMenu(ctx) {
	const { page } = ctx;
	const { applicants } = await openSeededBoard(ctx);
	const [moved, other] = applicants;
	await expect(countOf(ctx, "Open")).toHaveText("2");
	await expect(countOf(ctx, "Hold")).toHaveText("0");
	await cardIn(ctx, "Open", moved.applicant_name).hover();
	await ctx.list.moveButton(moved.applicant_name).click();
	// Every other status is offered, the current one is not.
	const statuses = (await ctx.list.columns())
		.map((column) => column.status)
		.filter((status) => status !== "Open");
	await expect(page.getByRole("menuitem")).toHaveText(statuses);
	await page.getByRole("menuitem", { name: "Hold", exact: true }).click();
	await expect(cardIn(ctx, "Hold", moved.applicant_name)).toBeVisible();
	await expect(cardIn(ctx, "Open", moved.applicant_name)).toHaveCount(0);
	await expect(cardIn(ctx, "Open", other.applicant_name)).toBeVisible();
	await expect(countOf(ctx, "Open")).toHaveText("1");
	await expect(countOf(ctx, "Hold")).toHaveText("1");
	// A reload shows the saved status: the card is still in Hold, and the other card still in Open
	await page.reload();
	await expect(cardIn(ctx, "Hold", moved.applicant_name)).toBeVisible();
	await expect(cardIn(ctx, "Open", other.applicant_name)).toBeVisible();
	await expect(countOf(ctx, "Hold")).toHaveText("1");
}

/** Drag a card from Shortlisted to Open: it moves and the status is saved. */
export async function boardDrag(ctx) {
	const { api, page } = ctx;
	const { applicants } = await openSeededBoard(ctx, { statuses: ["Shortlisted", "Open"] });
	const [dragged] = applicants;
	await expect(cardIn(ctx, "Shortlisted", dragged.applicant_name)).toBeVisible();
	await page
		.locator('section[aria-label="Shortlisted"] div[draggable="true"]')
		.filter({ has: page.getByRole("link", { name: dragged.applicant_name, exact: true }) })
		.dragTo(page.locator('section[aria-label="Open"]'));
	await expect(cardIn(ctx, "Open", dragged.applicant_name)).toBeVisible();
	await expect(countOf(ctx, "Shortlisted")).toHaveText("0");
	await expect
		.poll(async () => (await applicantOf(api, dragged.name)).status, POLL)
		.toBe("Open");
}

// ---- Board: Rejected opens the Reject dialog, a failed move goes back ----

export async function boardRejectAndFailedMove(ctx) {
	const { api, page, shell } = ctx;
	const { applicants } = await openSeededBoard(ctx);
	const [moved] = applicants;
	await expect(countOf(ctx, "Open")).toHaveText("2");

	// Move > Rejected asks for the reason first. Cancel leaves the card where it is.
	await moveCard(ctx, "Open", moved.applicant_name, "Rejected");
	const dialog = page.getByRole("dialog", { name: `Reject ${moved.applicant_name}` });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await expect(dialog).toBeHidden();
	await expect(cardIn(ctx, "Open", moved.applicant_name)).toBeVisible();
	await expect(countOf(ctx, "Open")).toHaveText("2");
	await expect(countOf(ctx, "Rejected")).toHaveText("0");
	expect((await applicantOf(api, moved.name)).status).toBe("Open");

	// The save fails: the card and the counts go back and the server's message shows.
	await page.route("**/frappe.client.set_value*", (route) =>
		route.fulfill({
			status: 417,
			contentType: "application/json",
			body: JSON.stringify({
				exc_type: "ValidationError",
				_server_messages: JSON.stringify([
					JSON.stringify({ message: "E2E forced failure" }),
				]),
			}),
		})
	);
	await moveCard(ctx, "Open", moved.applicant_name, "Hold");
	await expect(shell.toasts.getByText(/E2E forced failure/)).toBeVisible();
	await expect(cardIn(ctx, "Open", moved.applicant_name)).toBeVisible();
	await expect(cardIn(ctx, "Hold", moved.applicant_name)).toHaveCount(0);
	await expect(countOf(ctx, "Open")).toHaveText("2");
	await expect(countOf(ctx, "Hold")).toHaveText("0");
	expect((await applicantOf(api, moved.name)).status).toBe("Open");
}

/** The overdue badge of a board card equals the server's overdue_days. */
export async function boardOverdueBadge(ctx) {
	const { api, hiring, list } = ctx;
	const masters = await hiring.masters();
	const { job, applicants } = await seedJobWithCandidates(hiring, {
		count: 2,
		candidate: () => ({ stage: masters.stages.screening }),
	});
	const [late] = applicants;
	await hiring.setApplicantStatus({ applicant: late, status: "Shortlisted" });
	await hiring.setStageSince({ applicant: late, day: -10 });
	const { rows } = await api.callMethod(
		"next_hire.api.candidates.get_candidates",
		{ job: job.name, overdue: 1 },
		{ v2: true, httpMethod: "GET" }
	);
	expect(rows.map((row) => row.name)).toEqual([late.name]);
	await list.goto({ job: job.name, view: "board" });
	await expect(cardIn(ctx, "Shortlisted", late.applicant_name)).toBeVisible();
	const card = ctx.page
		.locator('section[aria-label="Shortlisted"] div[draggable]')
		.filter({ has: ctx.page.getByRole("link", { name: late.applicant_name, exact: true }) });
	await expect(card).toContainText(`${rows[0].overdue_days}d overdue`);
	await expect(
		ctx.page.locator('section[aria-label="Open"]').getByText(/d overdue/)
	).toHaveCount(0);
}
