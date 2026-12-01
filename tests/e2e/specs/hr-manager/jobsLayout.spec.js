const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage, subtitleOverlaps, tabStops } from "../../pageObjects/jobsPage";
import { darkModeIssues } from "../../helpers/setupData";
import { uniqueName } from "../../utils/names";
import { credentialsFor } from "../../utils/roles";

test.describe("HR Manager: Jobs list layout and actions", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test(
		"J-14, J-112: A row opens its Job page and back returns; the row menu leads to the candidates",
		{ tag: "@pr" },
		async ({ page, hiring }) => {
			const term = uniqueName("Row");
			const job = await hiring.createJob({ title: `${term} Seed` });
			await jobs.gotoSearch(term);

			await expect(jobs.row(`${term} Seed`).getByRole("link")).toHaveAttribute(
				"href",
				`/next-hire/jobs/${job.name}`
			);
			// The row's link lies over the cells. Playwright refuses to click an element another one covers,
			// so the mouse clicks the middle of the title, as a person does.
			await jobs.clickTitle(`${term} Seed`);
			await expect(page).toHaveURL(new RegExp(`/next-hire/jobs/${job.name}$`));
			await page.goBack();
			await jobs.waitForList();
			await expect(jobs.row(`${term} Seed`)).toBeVisible();
			expect(jobs.query("q")).toBe(term);

			await jobs.rowMenu(`${term} Seed`).click();
			await expect(page.getByRole("menuitem")).toHaveText([
				"View candidates",
				"Open in Desk",
			]);
			await page.getByRole("menuitem", { name: "View candidates" }).click();
			await expect(page).toHaveURL(new RegExp(`/next-hire/candidates\\?job=${job.name}$`));
		}
	);

	test("J-92: Open in Desk opens a new tab on the job", async ({ page, context, hiring }) => {
		const term = uniqueName("Desk");
		const job = await hiring.createJob({ title: `${term} Seed` });
		// Desk is not loaded: the tab only has to open on the right address.
		await context.route(/\/(desk|app)\/job-opening\//, (route) =>
			route.fulfill({ status: 200, body: "desk" })
		);
		await jobs.gotoSearch(term);

		await jobs.rowMenu(`${term} Seed`).click();
		const opened = context.waitForEvent("page");
		await page.getByRole("menuitem", { name: "Open in Desk" }).click();
		const tab = await opened;

		expect(new URL(tab.url()).pathname).toMatch(
			new RegExp(`^/(desk|app)/job-opening/${job.name}$`)
		);
		expect(tab).not.toBe(page);
		await tab.close();
	});

	test("J-16: A failed request shows an error toast", async ({ page }) => {
		await jobs.goto();
		await page.route(/\/api\/v2\/method\/next_hire\.api\.jobs\.get_jobs(\?|$)/, (route) =>
			route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({
					errors: [{ type: "ServerError", message: "E2E forced failure" }],
				}),
			})
		);

		await jobs.refreshButton.click();

		await expect(
			jobs.shell.toasts.getByText(
				/E2E forced failure|Could not refresh|Something went wrong/
			)
		).toBeVisible();
	});

	test("J-22: Refresh loads the jobs, the count, the summary and the candidate totals again", async ({
		page,
	}) => {
		await jobs.goto();
		await jobs.waitForHeader();
		const calls = [
			"jobs.get_jobs?",
			"jobs.get_jobs_count",
			"jobs.get_summary",
			"jobs.get_candidate_totals",
		].map((part) =>
			page.waitForResponse((response) => response.url().includes(`next_hire.api.${part}`))
		);

		await jobs.refreshButton.click();

		for (const response of await Promise.all(calls)) expect(response.status()).toBe(200);
	});

	test("J-18: The whole table, with the row menu, fits at 1440 x 900 without sideways scroll", async ({
		page,
		hiring,
	}) => {
		const term = uniqueName("Fit");
		await hiring.createJob({ title: `${term} Seed` });
		await jobs.gotoSearch(term);

		await expect(jobs.rowMenu(`${term} Seed`)).toBeInViewport({ ratio: 1 });
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - window.innerWidth
		);
		expect(overflow).toBeLessThanOrEqual(0);
		const box = await jobs.table.evaluate((table) => {
			let node = table;
			while (node && node.scrollWidth <= node.clientWidth) node = node.parentElement;
			return node ? { scroll: node.scrollWidth, shown: node.clientWidth } : null;
		});
		expect(box).toBeNull();
	});

	test("J-24: The line under the title is fully readable at 1440 x 900", async () => {
		await jobs.goto();
		await jobs.waitForHeader();

		expect(await subtitleOverlaps(jobs.page)).toEqual({ hits: [], clipped: false });
		await expect(jobs.subtitle).toBeInViewport({ ratio: 1 });
	});

	test("J-17, J-113: The whole page works by keyboard, in order, with a visible focus ring", async ({
		page,
	}) => {
		await jobs.goto();
		await jobs.waitForHeader();

		const stops = await tabStops(page, 45);

		const names = stops.map((stop) => stop.name);
		const order = [
			"Create job",
			"Refresh",
			"Search jobs",
			"All departments",
			"All designations",
			"All jobs",
			"Filter",
		];
		const at = order.map((name) => names.indexOf(name));
		expect(at, `stops: ${names.join(" | ")}`).not.toContain(-1);
		expect(at).toEqual([...at].sort((a, b) => a - b));
		// The sidebar's scroll area is left out here: B-NEW-SP1 (SP-N06 on Staffing) holds its missing ring.
		expect(
			stops.filter((stop) => !stop.ring && !stop.sidebarScroller).map((stop) => stop.name)
		).toEqual([]);
	});

	const BUG =
		"B-NEW-J1: Dark mode: muted text on Jobs (column headers, legend, subtitle, pickers, Ctrl K) is under 4.5:1";

	test("J-26, J-98: Dark mode text keeps a contrast of 4.5:1", async ({ page, hiring }) => {
		// Measured: headers, legend and subtitle 4.18, pickers 3.39, the Ctrl K hint 2.31 to 4.18.
		test.fail(true, BUG);
		const term = uniqueName("Dark");
		await hiring.createJob({
			title: `${term} Amber`,
			openedDay: -35,
			priority: "High",
			hiringManagers: ["hr-manager"],
		});
		await hiring.createJob({ title: `${term} Red`, openedDay: -65, priority: "Urgent" });
		await jobs.gotoSearch(term);
		await jobs.shell.userMenu(credentialsFor("hr-manager").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		const issues = await darkModeIssues(page);

		expect(issues.low).toEqual([]);
	});

	test("J-N01: Dark mode leaves no large light block on the Jobs list", async ({
		page,
		hiring,
	}) => {
		const term = uniqueName("Dark");
		await hiring.createJob({
			title: `${term} Amber`,
			openedDay: -35,
			priority: "High",
			hiringManagers: ["hr-manager"],
		});
		await jobs.gotoSearch(term);
		await jobs.shell.userMenu(credentialsFor("hr-manager").name).click();
		await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

		expect((await darkModeIssues(page)).light).toEqual([]);
	});
});
