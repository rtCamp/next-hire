const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { deskPlans, diffRows } from "../../helpers/staffingData";
import { loadBaseline } from "../../helpers/baseline";
import { trackRequests } from "../../utils/requests";
import { scaleTimeout } from "../../utils/timeouts";

const STATES = [
	["Draft", 0],
	["Submitted", 1],
	["Cancelled", 2],
];

test.describe("HR Manager: Staffing plans equal Desk", () => {
	test.beforeEach(async () => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
	});

	test(
		"SP-01, SP-21, SP-24, SP-33: The plan list, its statuses and counts equal Desk",
		{ tag: ["@readonly", "@pr"] },
		async ({ page, api }) => {
			const staffing = new StaffingPage(page);
			const baseline = loadBaseline();
			// Watching starts before the page opens, so its first requests are seen too.
			const watcher = trackRequests(page);

			await staffing.goto();
			// Every request of the first load has ended. (The helper's quiet window fails on a slow site.)
			await expect
				.poll(() => watcher.pending.size, { timeout: scaleTimeout(30000) })
				.toBe(0);
			expect(watcher.failures).toEqual([]);

			// Both sides are read inside each poll, after a reload, so another test's plan settles by itself.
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
					{
						message: "the footer count differs from Desk",
						...settle,
					}
				)
				.toBe(0);

			// Each status shows its plans and its count. A status with no plan on both sides is
			// not proven here: SP-02 makes one of each.
			for (const [label, docstatus] of STATES) {
				await staffing.pickStatus(label);
				await expect
					.poll(async () => {
						await page.reload();
						await staffing.waitForList();
						const rows = await staffing.rows();
						const wrong = rows.filter((row) => row.status !== label).length;
						const total = await staffing.total();
						return `${wrong} wrong, ${
							total -
							(await api.getCount("Staffing Plan", [["docstatus", "=", docstatus]]))
						} off`;
					}, settle)
					.toBe("0 wrong, 0 off");
			}

			// The baseline has a submitted and a draft plan: a row of each is read against Desk.
			for (const [label, plan] of [
				["Submitted", baseline.plans.submitted],
				["Draft", baseline.plans.draft],
			]) {
				await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
				const rows = await staffing.rows();
				expect(rows.map((row) => `${row.name}: ${row.status}`)).toEqual([
					`${plan.name}: ${label}`,
				]);
				expect(
					diffRows(rows, await deskPlans(api, { filters: [["name", "=", plan.name]] }))
				).toBe("same");
			}
		}
	);
});
