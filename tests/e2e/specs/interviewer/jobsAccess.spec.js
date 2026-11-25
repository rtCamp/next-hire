const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage, statusBarOf, subtitleOverlaps, tabStops } from "../../pageObjects/jobsPage";
import {
	SORTS,
	deskApplicants,
	compareHeader,
	deskJobs,
	deskOrder,
	deskRights,
	seedSortJobs,
	siteToday,
} from "../../helpers/jobsData";
import { trackRequests } from "../../utils/requests";
import { uniqueName } from "../../utils/names";
import { credentialsFor } from "../../utils/roles";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("Interviewer: Jobs list", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test("J-59, J-106: The list shows without Create job, row checkboxes or a bulk bar, and loads clean", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("ReadOnly");
		await hiring.createJob({ title: `${term} Seed` });
		const rights = await deskRights(api, "Job Opening");
		const watcher = trackRequests(page);

		await jobs.gotoSearch(term);
		await expect(jobs.row(`${term} Seed`)).toBeVisible();
		await watcher.settled();

		expect(rights).toEqual({ create: false, write: false });
		await expect(jobs.createButton).toHaveCount(0);
		await expect(jobs.selectAll).toHaveCount(0);
		await expect(jobs.rowCheckboxes).toHaveCount(0);
		await expect(jobs.bar).toHaveCount(0);
		expect(watcher.failures).toEqual([]);
	});

	test("J-60, J-77: Search, status, sort and the Filter menu by hand equal Desk and live in the URL", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Role");
		const seeded = await seedSortJobs(hiring, term);
		const names = Object.values(seeded).map((job) => job.name);
		await jobs.goto();

		await jobs.search(term);
		await jobs.waitForUrl("q", term);
		await expect.poll(() => jobs.rows.count()).toBe(5);
		await jobs.pickStatus("Closed");
		await jobs.waitForUrl("state", "closed");
		await expect.poll(() => jobs.titles()).toEqual([`${term} Charlie`]);
		await jobs.pickStatus("All jobs");

		// Sort by Job Title, as Desk's rule gives it.
		const desk = await deskJobs(api, [["name", "in", names]]);
		const counts = await deskApplicants(api, names);
		const context = {
			today: await siteToday(api),
			last: Object.fromEntries(
				Object.entries(counts).map(([name, value]) => [name, value.last])
			),
		};
		await jobs.sortBy("Job Title");
		await jobs.waitForUrl("sort", "title");
		await expect.poll(() => jobs.names()).toEqual(deskOrder(desk, "title", "asc", context));

		// The Filter menu: Status Equals Closed gives the closed job, as Desk does.
		await jobs.addFilterRow("Status", "Equals");
		const menu = jobs.page.getByRole("dialog", { name: "Filter" });
		await menu.getByRole("combobox", { name: "Status" }).click();
		await jobs.page.getByRole("option", { name: "Closed", exact: true }).click();
		await expect.poll(() => jobs.filtersInUrl()).toEqual([["status", "=", "Closed"]]);
		await expect.poll(() => jobs.titles()).toEqual([`${term} Charlie`]);
		void SORTS;
	});

	test("J-79: Page size 2500 loads every job at once", { tag: "@readonly" }, async () => {
		await jobs.goto();

		await jobs.pageSize(2500);

		await expect(jobs.loadMore).toHaveCount(0);
		const { loaded } = await jobs.footerCounts();
		expect(loaded).toBeGreaterThan(20);
		// Every loaded job is a row, none twice. Jobs come and go while this runs, so the count is the page's own.
		expect(await jobs.readEveryRow()).toHaveLength(loaded);
	});

	test("J-61: A failed jobs request shows an error state, not the old rows", async ({
		page,
	}) => {
		await jobs.goto();
		await page.route(/\/api\/v2\/method\/next_hire\.api\.jobs\.get_jobs(\?|$)/, (route) =>
			route.fulfill({
				status: 417,
				contentType: "application/json",
				body: JSON.stringify({
					errors: [{ type: "ValidationError", message: "E2E forced failure" }],
				}),
			})
		);

		await jobs.searchBox.fill(uniqueName("Nothing"));

		await expect(jobs.errorState).toBeVisible();
		await expect(jobs.rows).toHaveCount(0);
	});

	test("J-75: Every failed Jobs request shows an error toast", async ({ page }) => {
		await jobs.goto();
		await page.route(/\/api\/v2\/method\/next_hire\.api\.jobs\./, (route) =>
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
			jobs.shell.toasts
				.getByText(/E2E forced failure|Could not refresh|Something went wrong/)
				.first()
		).toBeVisible();
	});

	test("J-74: The page works by keyboard, in order, with a visible focus ring", async ({
		page,
	}) => {
		await jobs.goto();
		await jobs.waitForHeader();

		const stops = await tabStops(page, 30);

		const names = stops.map((stop) => stop.name);
		// No Create job for this role: the toolbar comes first.
		const order = [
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
		expect(names).not.toContain("Create job");
		// The sidebar's scroll area is left out here: B-NEW-SP1 (SP-N06 on Staffing) holds its missing ring.
		expect(
			stops.filter((stop) => !stop.ring && !stop.sidebarScroller).map((stop) => stop.name)
		).toEqual([]);
	});

	test("J-78: The hiring team tooltip names the person and the status bar card breaks down the candidates like Desk", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("Cards");
		const job = await hiring.createJob({
			title: `${term} Seed`,
			hiringManagers: ["hr-manager"],
		});
		await hiring.createApplicant({ job });
		const hold = await hiring.createApplicant({ job });
		await hiring.setApplicantStatus({ applicant: hold, status: "Hold" });
		await jobs.gotoSearch(term);
		const row = jobs.row(`${term} Seed`);

		const manager = `${credentialsFor("hr-manager").name} (manager)`;
		await row.getByRole("img", { name: manager }).first().hover();
		await expect(page.getByRole("tooltip").getByText(manager)).toBeVisible();

		await statusBarOf(row).hover();
		await expect(page.getByText("2 active candidates")).toBeVisible();
		const desk = (await deskApplicants(api, [job.name]))[job.name].statuses;
		expect(desk).toEqual({ Open: 1, Hold: 1 });
		await expect(
			page.getByRole("listitem").filter({ hasText: /^Open\s*1\s*50%$/ })
		).toBeVisible();
		await expect(
			page.getByRole("listitem").filter({ hasText: /^Hold\s*1\s*50%$/ })
		).toBeVisible();
	});

	test(
		"J-85: The header equals Desk and the table fits at 1440 x 900",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			await expect
				.poll(() => compareHeader(jobs, api), { timeout: scaleTimeout(60000) })
				.toBe("same");

			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth - window.innerWidth
			);
			expect(overflow).toBeLessThanOrEqual(0);
			await expect(
				jobs.rows.first().getByRole("button", { name: /^More actions for / })
			).toBeInViewport({ ratio: 1 });
			expect(await subtitleOverlaps(page)).toEqual({ hits: [], clipped: false });
		}
	);

	test("J-121: More than 100 jobs in one bulk call is refused for this role too, and nothing changes", async ({
		api,
	}) => {
		const prefix = uniqueName("NO-SUCH-JOB").replace(/ /g, "-");
		const names = (count) =>
			Array.from(
				{ length: count },
				(_, index) => `${prefix}-${String(index + 1).padStart(3, "0")}`
			);
		const call = (list) =>
			api.callApi("/api/v2/method/next_hire.api.jobs.set_state", {
				method: "POST",
				data: { names: list, state: "closed" },
			});

		const tooMany = await call(names(101));
		expect(tooMany.ok).toBe(false);
		expect(JSON.stringify(tooMany.body)).toContain("Change at most 100 jobs at a time");

		const hundred = await call(names(100));
		expect(hundred.ok).toBe(true);
		expect(hundred.body.data.changed).toEqual([]);
		expect(hundred.body.data.failed).toHaveLength(100);
		expect(await api.getCount("Job Opening", [["name", "like", `${prefix}%`]])).toBe(0);
	});

	test(
		"J-N09: This role cannot create a job or change one through the server either",
		{ tag: "@pr" },
		async ({ api, hiring }) => {
			const job = await hiring.createJob({ title: uniqueName("Locked") });

			const created = await api.callApi("/api/v2/method/next_hire.api.jobs.create_job", {
				method: "POST",
				data: {
					values: {
						job_title: uniqueName("Nope"),
						designation: job.designation,
						custom_nh_stages: [],
					},
				},
			});
			const closed = await api.callApi("/api/v2/method/next_hire.api.jobs.set_state", {
				method: "POST",
				data: { names: [job.name], state: "closed" },
			});

			expect(created.ok).toBe(false);
			// The call is answered, and the job it could not save is named as failed.
			expect(closed.body.data.changed).toEqual([]);
			expect(closed.body.data.failed.map((row) => row.name)).toEqual([job.name]);
			expect((await deskJobs(api, [["name", "=", job.name]]))[0].status).toBe("Open");
		}
	);
});
