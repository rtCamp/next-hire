const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { createPlan, deskPlans, diffRows } from "../../helpers/staffingData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

/** The names of the rows, polled: a search or a menu pick loads a moment later. */
const shows = (staffing, names) =>
	expect.poll(() => staffing.names(), { timeout: scaleTimeout(15000) }).toEqual(names);

test.describe("HR Manager: Staffing plans list", () => {
	/** @type {StaffingPage} */ let staffing;

	test.beforeEach(async ({ page }) => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
		staffing = new StaffingPage(page);
	});

	test("SP-02: Search matches the plan name or department, and the status menu filters", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const ctx = { seed, hiring, api };
		const base = uniqueName("Search plan");
		const { department } = await hiring.masters();
		// The department plan ends last, so it is on the first page of a department search.
		const alpha = await createPlan(ctx, { name: `${base} Alpha`, department, to: 6000 });
		const beta = await createPlan(ctx, { name: `${base} Beta`, state: "Submitted" });
		const gamma = await createPlan(ctx, { name: `${base} Gamma`, state: "Cancelled" });

		await staffing.goto();
		await staffing.search(base);
		await shows(staffing, [alpha.name, gamma.name, beta.name]);
		await expect(page).toHaveURL(/[?&]q=/);
		expect(diffRows(await staffing.rows(), await deskPlans(api, { search: base }))).toBe(
			"same"
		);
		await expect(staffing.footer).toHaveText("3 of 3");

		// The name search takes a part of the name only.
		await staffing.search(`${base} Beta`);
		await shows(staffing, [beta.name]);

		// The department is searched too: the plan shows its department under its name.
		await staffing.search(department);
		await expect(staffing.row(alpha.name)).toContainText(department);
		// Another test may add a plan of this department: both sides are read again inside the poll.
		await expect
			.poll(
				async () => {
					await staffing.goto(`?q=${encodeURIComponent(department)}`);
					return diffRows(
						await staffing.rows(),
						await deskPlans(api, { search: department })
					);
				},
				{ timeout: scaleTimeout(30000), intervals: [1000] }
			)
			.toBe("same");

		// Nothing matches: the empty state names the filters. An HTML text is searched, not run.
		for (const text of [`zzzxqq ${base}`, "<b>bold</b><script>alert(1)</script>"]) {
			await staffing.search(text);
			await expect(staffing.emptyState).toBeVisible();
			await expect(page.getByText("No Staffing Plan matches these filters.")).toBeVisible();
			await expect(staffing.searchBox).toHaveValue(text);
			await expect(staffing.footer).toHaveCount(0);
		}

		// The status menu with the search kept: one plan of each state.
		await staffing.search(base);
		await shows(staffing, [alpha.name, gamma.name, beta.name]);
		for (const [label, plan, state] of [
			["Draft", alpha, "draft"],
			["Submitted", beta, "submitted"],
			["Cancelled", gamma, "cancelled"],
		]) {
			await staffing.pickStatus(label);
			await shows(staffing, [plan.name]);
			await expect(page).toHaveURL(new RegExp(`[?&]state=${state}`));
			expect((await staffing.rows())[0].status).toBe(label);
			await expect(staffing.footer).toHaveText("1 of 1");
		}
		await staffing.pickStatus("All plans");
		await shows(staffing, [alpha.name, gamma.name, beta.name]);
		await expect(page).not.toHaveURL(/state=/);
	});

	test(
		"SP-N01: A search of only spaces shows every plan, as no search",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			await staffing.goto();
			const all = await staffing.names();
			// A real search puts q in the URL, and spaces after it take it out again: the box trims its text.
			await staffing.searchBox.fill("zzzxqq");
			await expect(page).toHaveURL(/q=zzzxqq/);
			await expect(staffing.emptyState).toBeVisible();
			await staffing.searchBox.fill("   ");
			await expect(page).not.toHaveURL(/q=/);
			await expect(staffing.emptyState).toHaveCount(0);
			// The list is the full list again, as Desk has it (read again, another test may add a plan).
			await expect
				.poll(
					async () => {
						await page.reload();
						await staffing.waitForList();
						return diffRows(await staffing.rows(), await deskPlans(api));
					},
					{ timeout: scaleTimeout(30000), intervals: [1000] }
				)
				.toBe("same");
			expect(all.length).toBeGreaterThan(0);
		}
	);

	test("SP-03: A filter in the URL counts in the Filter button, and a failed request shows an error toast", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const base = uniqueName("Filter plan");
		const plan = await createPlan({ seed, hiring, api }, { name: `${base} One` });
		await createPlan({ seed, hiring, api }, { name: `${base} Two` });
		const filters = JSON.stringify([["name", "like", `%${plan.name}%`]]);

		await staffing.goto(`?filters=${encodeURIComponent(filters)}`);
		await expect(staffing.filterButton).toHaveText(/Filter\s*1/);
		await shows(staffing, [plan.name]);

		// The list call fails on Refresh: the page says so with an error toast and keeps its rows.
		const plansCall = /next_hire\.api\.staffing\.get_plans(\?|$)/;
		await page.route(plansCall, (route) =>
			route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({
					errors: [{ type: "ServerError", message: "E2E forced failure" }],
				}),
			})
		);
		await staffing.refreshButton.click();
		await expect(staffing.shell.toast("E2E forced failure")).toBeVisible();
		await shows(staffing, [plan.name]);
		await expect(staffing.refreshButton).toBeEnabled();

		// The next Refresh works again.
		await page.unroute(plansCall);
		await staffing.refreshButton.click();
		await shows(staffing, [plan.name]);
	});

	test("SP-N03: A list that fails to load the first time shows an error toast and the error in the table", async ({
		page,
	}) => {
		await page.route(/next_hire\.api\.staffing\.get_plans(\?|$)/, (route) =>
			route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({
					errors: [{ type: "ServerError", message: "E2E forced failure" }],
				}),
			})
		);
		await staffing.shell.goto("/staffing-plans");
		await staffing.waitForList();
		await expect(staffing.errorState).toBeVisible();
		await expect(page.getByText("E2E forced failure").first()).toBeVisible();
		await expect(staffing.shell.toast("E2E forced failure")).toBeVisible();
		// No rows and no footer: the page does not show a count it does not have.
		await expect(staffing.dataRows).toHaveCount(0);
		await expect(staffing.footer).toHaveCount(0);
	});

	test("SP-04: A plan opens from its link and the URL is cleared", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });

		// The link of a Job page's Hiring plan tab.
		await staffing.openByLink(plan.name);
		await expect(staffing.dialog.title).toHaveText(plan.name);
		await expect(page).not.toHaveURL(/open=/);

		// A row's link keeps the search and filters, and opens the same dialog.
		await staffing.dialog.closeButton.click();
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.rowLinks).toHaveAttribute(
			"href",
			/^\/next-hire\/staffing-plans\?q=.+&open=.+/
		);
		await staffing.openRow(plan.name);
		await expect(staffing.dialog.title).toHaveText(plan.name);
		await expect(page).not.toHaveURL(/open=/);
		await expect(page).toHaveURL(/q=/);
	});

	test("SP-N02: A link to a plan that does not exist says it cannot be opened", async ({
		page,
	}) => {
		await staffing.shell.goto(
			`/staffing-plans?open=${encodeURIComponent(uniqueName("No plan"))}`
		);
		await expect(staffing.dialog.root).toBeVisible();
		await staffing.dialog.loading.waitFor({ state: "detached" });
		// No form, no Save or Delete: only the message and Close.
		await expect(
			staffing.dialog.root.getByText(/not found|Could not open the Staffing Plan/i)
		).toBeVisible();
		await expect(staffing.dialog.saveButton).toHaveCount(0);
		await expect(staffing.dialog.deleteButton).toHaveCount(0);
		await expect(page).not.toHaveURL(/open=/);
	});

	test("SP-31, SP-28, SP-29: Every plan row link and checkbox is named after its plan", async ({
		api,
		seed,
		hiring,
	}) => {
		const plan = await createPlan({ seed, hiring, api });
		await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
		await expect(staffing.rowLinks).toHaveCount(1);
		await expect(
			staffing.page.getByRole("link", { name: plan.name, exact: true })
		).toBeVisible();
		await expect(staffing.rowCheckbox(plan.name)).toBeVisible();

		// Every row of the unfiltered list: a named link and a checkbox with the same name.
		await staffing.goto();
		const rows = await staffing.rows();
		expect(rows.length).toBeGreaterThan(0);
		for (const row of rows) {
			expect(row.name, `row ${row.plan}`).not.toBe("");
			expect(row.plan.startsWith(row.name)).toBe(true);
			await expect(staffing.rowCheckbox(row.name)).toHaveCount(1);
		}
	});
});
