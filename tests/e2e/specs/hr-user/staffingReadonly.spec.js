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

test.describe("HR User: Staffing plans equal Desk", () => {
	test.beforeEach(async () => {
		// The shared site is slow under many runs: three times the time.
		test.slow();
		await allure.story("Staffing plans");
	});

	test(
		"SP-09, SP-25: Rows, search and status equal Desk (HR User)",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const staffing = new StaffingPage(page);
			const baseline = loadBaseline();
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
					settle
				)
				.toBe(0);

			// The search: a plan of the baseline (a match), a company name, no match and an HTML text.
			for (const text of [baseline.plans.submitted.name, "rtCamp", "zzzxqq", "<b>x</b>"]) {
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

			// Each status shows its plans and its count. A status with no plan on both sides is
			// not proven here: SP-02 (HR Manager) makes one of each.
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
						const total = await staffing.total();
						const desk = await api.getCount("Staffing Plan", [
							["docstatus", "=", docstatus],
						]);
						return `${wrong} wrong, ${total - desk} off`;
					}, settle)
					.toBe("0 wrong, 0 off");
			}
		}
	);
});
