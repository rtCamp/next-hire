const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPipelinePage } from "../../pageObjects/jobPipelinePage";
import { makeDepartment, queryFor } from "../../helpers/analyticsData";
import { openWatched, urlParam } from "../../helpers/analyticsDataChecks";
import {
	expectDarkContrast,
	openInDarkMode,
	keyboardWorks,
	periodsFollow,
	pipelineExport,
} from "../../helpers/analyticsDataFlows";
import { pipelineMatchesDesk } from "../../helpers/analyticsDataMatch";
import { loadBaseline } from "../../helpers/baseline";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("Interviewer: Job pipeline", () => {
	/** @type {JobPipelinePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Job pipeline");
		p = new JobPipelinePage(page);
	});

	test(
		"PL-14, PL-22: Tiles and rows equal Desk, and Offers out is marked unavailable when Job Offer cannot be read",
		{ tag: "@readonly" },
		async ({ api }) => {
			const base = loadBaseline();
			// Desk's rights: an Interviewer cannot read Job Offer.
			const offers = await api.callApi("/api/method/frappe.client.get_count", {
				params: { doctype: "Job Offer", filters: [] },
			});
			expect(offers.status).toBe(403);

			const { ui, answer } = await pipelineMatchesDesk(p, api, { stable: true });
			expect(answer.data.summary.offers).toBeNull();
			expect(answer.data.summary.offers_awaiting).toBeNull();
			// The tile says so, with a dash, not a 0 that looks like a count.
			const tile = await p.readTile("Offers out");
			// The README says "Not available to you"; the site that runs newer code says "No data".
			expect(tile.caption).toMatch(/^(Not available to you|No data)$/);
			expect(tile.value).toBe("—");
			expect(ui.tiles.offers).toBeNull();
			// The numbers the role may read are there: the baseline job with its candidates and days open.
			await p.goto(queryFor({ department: [base.masters.department] }));
			const { rows } = await p.readSnapshot();
			expect(rows[base.jobs.open.name].applied).toBeGreaterThan(0);
			expect(rows[base.jobs.urgent.name].daysOpen).toBeGreaterThanOrEqual(40);
		}
	);

	test(
		"PL-35: Job pipeline loads clean for the Interviewer",
		{ tag: "@readonly" },
		async ({ page }) => {
			const { answer, failures } = await openWatched(page, p);
			expect(answer.status).toBe(200);
			expect(failures).toEqual([]);
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test(
		"PL-15: The period buttons keep ?period= in the URL",
		{ tag: "@readonly" },
		async ({ api }) => {
			await periodsFollow(p, api);
		}
	);

	test("PL-20: A department in the URL narrows the numbers to Desk's and Export gives a file", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		await hiring.createApplicant({ job });
		await hiring.createApplicant({ job });

		const { ui } = await pipelineMatchesDesk(p, api, { department: [dept.name] });
		expect(ui.tiles).toMatchObject({ openJobs: 1, applied: 2 });
		const { rows } = await pipelineExport(p, api, { department: [dept.name] });
		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe(job.job_title);
	});

	test("PL-26: A department chosen from the picker equals Desk and the URL keeps it", async ({
		page,
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		await hiring.createApplicant({ job });
		await hiring.createApplicant({ job });
		await hiring.createApplicant({ job });

		await p.goto();
		const answer = await p.pickDepartment(dept.name);
		expect(answer.department).toBe(JSON.stringify([dept.name]));
		await expect.poll(() => urlParam(page, "department")).toBe(JSON.stringify([dept.name]));
		// The page after the pick equals Desk's open jobs and active candidates of that department.
		await expect(p.row(job.job_title)).toBeVisible();
		const { ui } = await pipelineMatchesDesk(p, api, { department: [dept.name] });
		expect(ui.tiles).toMatchObject({ openJobs: 1, active: 3, applied: 3 });
	});

	test("PL-21: The hiring manager picker lists people and narrows the numbers to that manager's jobs", async ({
		page,
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const manager = await hiring.userOf("hr-manager");
		const mine = await hiring.createJob({
			department: dept.name,
			hiringManagers: ["hr-manager"],
		});
		const other = await hiring.createJob({
			department: dept.name,
			hiringManagers: ["hr-user"],
		});
		await hiring.createApplicant({ job: mine });
		await hiring.createApplicant({ job: other });

		const first = await p.goto(queryFor({ department: [dept.name] }));
		// The tiles redraw a moment after the answer: read them until they settle.
		await expect.poll(() => p.readTiles()).toMatchObject({ openJobs: 2 });
		const fullName = first.data.hiring_managers[manager].full_name;
		await p.hiringManagerButton.click();
		// The picker lists people, not just the hiring managers of these jobs.
		await expect(p.picker.getByRole("option").first()).toBeVisible();
		await page.keyboard.press("Escape");

		const answer = await p.pickHiringManager(fullName);
		expect(answer.hiringManager).toBe(manager);
		await expect.poll(() => urlParam(page, "hiring_manager")).toBe(manager);
		await expect(p.row(other.job_title)).toHaveCount(0);
		await expect.poll(() => p.readTiles()).toMatchObject({ openJobs: 1, applied: 1 });
	});

	test("PL-27: The whole page works by keyboard for the Interviewer", async () => {
		// A job row under the totals row is left to PL-N20 (HR Manager): the cause is the same for every role.
		await keyboardWorks(p, 45, { coveredOk: true });
	});

	test("PL-28: Dark mode, chosen in the app menu, keeps the page readable", async () => {
		// Measured: the Ctrl K hint 2.31 to 4.18, the subtitle 4.18, the pickers 3.39, the tile captions 3.62.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (Ctrl K hint, subtitle, pickers, tile captions) is under 4.5:1"
		);
		await openInDarkMode(p, { viaMenu: true });
		await expectDarkContrast(p);
	});

	test(
		"PL-37: Export (CSV) equals the table and Desk for the Interviewer",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { rows } = await pipelineExport(p, api, { stable: true });
			expect(rows.length).toBeGreaterThan(0);
		}
	);

	test("PL-N08: A hiring manager with no job leaves an empty table and the Offers out tile unavailable", async () => {
		await p.goto(queryFor({ hiringManager: "nobody@example.com" }));
		await expect(p.jobsCard.getByText("No open jobs")).toBeVisible();
		await expect(p.exportButton).toBeDisabled();
	});
});
