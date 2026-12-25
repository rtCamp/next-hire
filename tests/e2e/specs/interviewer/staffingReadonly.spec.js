const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { deskPlans, deskRights, diffRows } from "../../helpers/staffingData";
import { loadBaseline } from "../../helpers/baseline";
import { trackRequests } from "../../utils/requests";
import { scaleTimeout } from "../../utils/timeouts";

const STATES = [
	["Draft", 0],
	["Submitted", 1],
	["Cancelled", 2],
];

test.describe("Interviewer: Staffing plans", () => {
	test.beforeEach(async () => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
	});

	test(
		"SP-13, SP-36: The list shows for the Interviewer, without New or checkboxes",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const staffing = new StaffingPage(page);
			const rights = await deskRights(api);
			// Reading is allowed. Creating, submitting, cancelling and deleting are not: the page offers none.
			expect(rights).toMatchObject({
				read: true,
				create: false,
				submit: false,
				cancel: false,
				delete: false,
			});
			const watcher = trackRequests(page);
			await staffing.goto();
			// Every request of the first load has ended. (The helper's quiet window fails on a slow site.)
			await expect
				.poll(() => watcher.pending.size, { timeout: scaleTimeout(30000) })
				.toBe(0);
			expect(watcher.failures).toEqual([]);

			await expect(staffing.newButton).toHaveCount(0);
			await expect(staffing.selectAll).toHaveCount(0);
			await expect(staffing.rowCheckboxes).toHaveCount(0);
			await expect(staffing.bar).toHaveCount(0);
			await expect(staffing.errorState).toHaveCount(0);
			// The sidebar offers the page, and the list has its rows.
			await expect(staffing.shell.link("Staffing Plan")).toBeVisible();
			expect((await staffing.rows()).length).toBeGreaterThan(0);
		}
	);

	test(
		"SP-23: Every plan equals Desk, with the status filter and the search, and a failed request shows an error toast (Interviewer)",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const staffing = new StaffingPage(page);
			const baseline = loadBaseline();
			await staffing.goto();
			const settle = { timeout: scaleTimeout(30000), intervals: [1000] };
			await expect
				.poll(async () => {
					await page.reload();
					await staffing.waitForList();
					return diffRows(await staffing.rows(), await deskPlans(api));
				}, settle)
				.toBe("same");
			await expect
				.poll(
					async () => (await staffing.total()) - (await api.getCount("Staffing Plan")),
					settle
				)
				.toBe(0);

			for (const text of [baseline.plans.draft.name, "Frappe", "hiring", "zzzxqq"]) {
				await expect
					.poll(async () => {
						await staffing.goto(`?q=${encodeURIComponent(text)}`);
						return diffRows(
							await staffing.rows(),
							await deskPlans(api, { search: text })
						);
					}, settle)
					.toBe("same");
			}
			// A status with no plan on both sides is not proven here: SP-02 (HR Manager) makes one of each.
			for (const [label, docstatus] of STATES) {
				await staffing.goto();
				await staffing.pickStatus(label);
				await expect
					.poll(async () => {
						await page.reload();
						await staffing.waitForList();
						const wrong = (await staffing.rows()).filter(
							(row) => row.status !== label
						).length;
						const desk = await api.getCount("Staffing Plan", [
							["docstatus", "=", docstatus],
						]);
						return `${wrong} wrong, ${(await staffing.total()) - desk} off`;
					}, settle)
					.toBe("0 wrong, 0 off");
			}

			// The list call fails on Refresh: an error toast, and the rows stay.
			await staffing.goto();
			const rows = await staffing.names();
			await page.route(/next_hire\.api\.staffing\.get_plans(\?|$)/, (route) =>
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
			expect(await staffing.names()).toEqual(rows);
		}
	);
});
