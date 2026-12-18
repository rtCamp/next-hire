const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { openBulkDialog, openSeededJob } from "../../pageObjects/candidatesListFlows";
import { seedJobWithCandidates } from "../../pageObjects/candidatesListSeeds";
import { trackRequests } from "../../utils/requests";

test.describe("HR Manager: Candidates list, what a person can get wrong", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	/** @type {CandidatesPage} */ let list;
	let ctx;

	test.beforeEach(async ({ page, api, hiring, seed }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		ctx = { page, list, api, hiring, seed, shell: list.shell };
	});

	test("C-N01: A search of only spaces is no search: nothing is filtered and the URL has no q", async ({
		page,
	}) => {
		await openSeededJob(ctx, { count: 3 });
		await list.search.fill("   ");
		await expect(list.rows).toHaveCount(3);
		expect(new URL(page.url()).searchParams.get("q")).toBeNull();
		await expect(list.subtitle).toContainText("One job");
	});

	test("C-N02: A search that matches nobody shows the empty state, not an error", async ({
		page,
		hiring,
	}) => {
		const { job } = await seedJobWithCandidates(hiring, { count: 2 });
		const watcher = trackRequests(page);
		await list.goto({ job: job.name });
		await list.searchFor("zz-nobody-has-this-name-9x");
		await expect(list.emptyState).toBeVisible();
		await expect(page.getByText("No candidate matches these filters.")).toBeVisible();
		await expect(list.rows).toHaveCount(0);
		await watcher.settled();
		expect(watcher.failures).toEqual([]);
	});

	test("C-N03: Hand-edited values in the URL read as the defaults", async ({ page }) => {
		await list.goto({
			sort: "bogus",
			order: "sideways",
			view: "grid",
			overdue: "2",
			filters: "[not json",
		});
		await expect(list.sortMenu).toHaveAccessibleName("Last Updated On");
		await expect(list.view.getByRole("radio", { name: "List" })).toBeChecked();
		await expect(list.overdue).toHaveAttribute("aria-pressed", "false");
		await expect(list.rows.first()).toBeVisible();
		await expect(page.getByText(/Something went wrong/)).toHaveCount(0);
	});

	test("C-N04: A job in the URL that does not exist shows an empty list, not a crash", async () => {
		await list.goto({ job: "e2e-no-such-job-at-all" });
		await expect(list.emptyState).toBeVisible();
		await expect(list.title).toHaveText("e2e-no-such-job-at-all");
		await expect(list.rows).toHaveCount(0);
	});

	test(
		"C-N05: A failed list request shows the table's error state and the server's message, not a false empty list",
		{ tag: "@pr" },
		async ({ page, hiring }) => {
			const { job } = await seedJobWithCandidates(hiring, { count: 1 });
			const failure = JSON.stringify({
				exc_type: "ValidationError",
				errors: [{ type: "ValidationError", message: "E2E forced failure" }],
				_server_messages: JSON.stringify([
					JSON.stringify({ message: "E2E forced failure" }),
				]),
			});
			await page.route("**/next_hire.api.candidates.get_candidates?*", (route) =>
				route.fulfill({ status: 417, contentType: "application/json", body: failure })
			);
			await list.shell.goto(`/candidates?job=${job.name}`);
			await expect(page.getByText("Could not load this table")).toBeVisible();
			await expect(page.getByText(/E2E forced failure/).first()).toBeVisible();
			await expect(list.emptyState).toHaveCount(0);
			await expect(list.rows).toHaveCount(0);
		}
	);

	test("C-N06: Overdue with nobody overdue says so", async ({ hiring }) => {
		const { job } = await seedJobWithCandidates(hiring, { count: 1 });
		await list.goto({ job: job.name, overdue: "1" });
		await expect(list.emptyState).toHaveText("No overdue candidates");
		await expect(list.overdue).toHaveAttribute("aria-pressed", "true");
	});

	test("C-N07: Select all ticks every loaded row, Clear selection unticks them, a new search clears the selection", async () => {
		const { applicants } = await openSeededJob(ctx, { count: 3 });
		await list.tick(applicants[0].applicant_name);
		await expect(list.bar).toHaveAccessibleName("1 candidate selected");
		await list.barSelectAll.click();
		await expect(list.bar).toHaveAccessibleName("3 candidates selected");
		await expect(list.barSelectAll).toBeDisabled();
		await list.barClear.click();
		await expect(list.bar).toBeHidden();
		await expect(list.checkbox(applicants[0].applicant_name)).not.toBeChecked();

		await list.tick(applicants[1].applicant_name);
		await list.searchFor(applicants[2].applicant_name);
		await expect(list.bar).toBeHidden();
	});

	test("C-N08: A double click on Apply in the bulk dialog sends one request", async ({
		page,
	}) => {
		const { applicants } = await openSeededJob(ctx, { count: 2 });
		let calls = 0;
		await page.route("**/next_hire.api.candidates.bulk_update*", async (route) => {
			calls += 1;
			await route.continue();
		});
		const dialog = await openBulkDialog(ctx, applicants, "Edit stage or status");
		await dialog.getByRole("radio", { name: "Status" }).click();
		await dialog.getByRole("combobox", { name: "Status" }).click();
		await page.getByRole("option", { name: "Hold", exact: true }).click();
		await dialog.getByRole("button", { name: "Apply" }).dblclick();
		await expect(dialog).toBeHidden();
		await expect(list.bar).toBeHidden();
		expect(calls).toBe(1);
	});

	test("C-N09: Add candidate from the list opens the shared Add candidate menu", async ({
		page,
		hiring,
	}) => {
		const { job } = await seedJobWithCandidates(hiring, { count: 1 });
		await list.goto({ job: job.name });
		await list.addCandidate.click();
		await expect(page.getByRole("menuitem").first()).toBeVisible();
		const items = await page.getByRole("menuitem").allInnerTexts();
		expect(items.length).toBeGreaterThan(1);
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menuitem")).toHaveCount(0);
	});
});
