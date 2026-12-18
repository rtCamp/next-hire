const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowShell } from "../../pageObjects/flowShell";
import { scaleTimeout } from "../../utils/timeouts";
import { tagsOf } from "../../utils/tags";

// The page's main request, by page. A 500 on it must show a wait, then an error, and nothing else breaks.
const PAGES = [
	{
		id: "FL-18a",
		name: "Home",
		path: "/",
		endpoint: "next_hire.api.home.get_applicants_to_review",
	},
	{ id: "FL-18b", name: "Jobs", path: "/jobs", endpoint: "next_hire.api.jobs.get_jobs" },
	{
		id: "FL-18c",
		name: "Candidates",
		path: "/candidates",
		endpoint: "next_hire.api.candidates.get_candidates",
		pr: true,
	},
	{
		id: "FL-18d",
		name: "Calendar",
		path: "/calendar",
		endpoint: "next_hire.api.calendar.get_events",
	},
	{
		id: "FL-18e",
		name: "Dashboard",
		path: "/dashboard",
		endpoint: "next_hire.api.dashboard.get_summary",
	},
	{
		id: "FL-18f",
		name: "Staffing Plan",
		path: "/staffing-plans",
		endpoint: "next_hire.api.staffing.get_plans",
	},
	{
		id: "FL-18g",
		name: "Job pipeline",
		path: "/job-pipeline",
		endpoint: "next_hire.api.analytics.get_job_pipeline",
	},
	{
		id: "FL-18h",
		name: "Candidate source",
		path: "/candidate-source",
		endpoint: "next_hire.api.analytics.get_candidate_sources",
	},
	{
		id: "FL-18i",
		name: "Time to hire",
		path: "/time-to-hire",
		endpoint: "next_hire.api.analytics.get_time_to_hire",
	},
];

test.describe("HR Manager: failure flows", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	for (const target of PAGES) {
		test(
			`${target.id}: Everything fails politely (${target.name})`,
			tagsOf(target.pr),
			async ({ page }) => {
				test.setTimeout(scaleTimeout(150000));
				const shell = new FlowShell(page);
				let release;
				const gate = new Promise((resolve) => (release = resolve));

				await test.step("The main request fails with 500 after a wait", async () => {
					await page.route(`**/${target.endpoint}*`, async (route) => {
						await gate;
						await route.fulfill({
							status: 500,
							contentType: "application/json",
							body: JSON.stringify({
								exc_type: "ServerError",
								exception: "E2E forced failure",
							}),
						});
					});
					await shell.goto(target.path);
					await expect(shell.loading.first()).toBeVisible();
					release();
				});

				await test.step("An error shows in the page and as a toast, and the rest still works", async () => {
					await expect(page.getByText(/Could not load/).first()).toBeVisible();
					await expect(shell.toasts.getByRole("listitem").first()).toBeVisible();
					await expect(shell.nav).toBeVisible();
					await expect(shell.nav.getByRole("link", { name: "Home" })).toBeEnabled();
				});

				await test.step("A reload recovers", async () => {
					await page.unroute(`**/${target.endpoint}*`);
					await page.reload();
					await shell.waitForLoaded();
					await expect(page.getByText(/Could not load/)).toHaveCount(0);
				});
			}
		);
	}
});
