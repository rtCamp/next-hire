const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { settle } from "../../helpers/analyticsDataMatch";
import { scaleTimeout } from "../../utils/timeouts";
import { JobPipelinePage } from "../../pageObjects/jobPipelinePage";
import { analyticsData, diff, makeDepartment, queryFor } from "../../helpers/analyticsData";
import { openWatched } from "../../helpers/analyticsDataChecks";
import { pipelineMatchesDesk } from "../../helpers/analyticsDataMatch";
import { snapshotOf } from "../../helpers/analyticsDataPipeline";
import { loadBaseline } from "../../helpers/baseline";

test.describe("HR User: Job pipeline numbers", () => {
	/** @type {JobPipelinePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Job pipeline");
		p = new JobPipelinePage(page);
	});

	test(
		"PL-11, PL-25: Job pipeline numbers equal Desk and equal HR Manager's",
		{ tag: "@readonly" },
		async ({ api }) => {
			const base = loadBaseline();
			const { ui, range, filters } = await pipelineMatchesDesk(p, api, { stable: true });
			expect(ui.tiles.openJobs).toBeGreaterThan(0);
			// A number that is 0 on both sides proves nothing: the baseline job has candidates (a lower bound).
			await p.goto(queryFor({ department: [base.masters.department] }));
			const own = (await p.readSnapshot()).rows[base.jobs.open.name];
			expect(own.applied, "the baseline job").toBeGreaterThan(0);

			// The same numbers as HR Manager gets: both are read together, so other people's changes settle.
			await expect
				.poll(async () => {
					const [mine, manager] = await Promise.all([
						analyticsData(api, "job-pipeline", range, filters),
						analyticsData(api.as("hr-manager"), "job-pipeline", range, filters),
					]);
					return diff(
						{ ...snapshotOf(mine), order: [] },
						{ ...snapshotOf(manager), order: [] },
						{ avgDays: 0.11 }
					);
				}, settle("HR User and HR Manager get different Job pipeline numbers"))
				.toEqual([]);
		}
	);

	test("PL-18: The tiles and the new jobs HR User made equal Desk", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const first = await hiring.createJob({ department: dept.name, as: "hr-user" });
		const second = await hiring.createJob({ department: dept.name, as: "hr-user" });
		await hiring.createApplicant({ job: first, as: "hr-user" });
		await hiring.createApplicant({ job: first, as: "hr-user" });
		await hiring.createApplicant({ job: second, as: "hr-user" });

		const { ui } = await pipelineMatchesDesk(p, api, { department: [dept.name] });
		// "New this month" counts the jobs opened in the last 30 days: both are new.
		expect(ui.tiles).toMatchObject({
			openJobs: 2,
			newJobs: 2,
			active: 3,
			applied: 3,
			overdue: 0,
		});
		expect(ui.rows[first.name]).toMatchObject({
			applied: 2,
			hired: 0,
			daysOpen: 0,
			overdue: 0,
		});
		expect(ui.rows[second.name]).toMatchObject({ applied: 1, hired: 0, daysOpen: 0 });
		// Jobs the stages of which have candidates only in Applied: the first stage counts them all.
		expect(Object.values(ui.rows[first.name].stages)[0]).toBe(2);
	});

	test("PL-33: Job pipeline loads clean for HR User", { tag: "@readonly" }, async ({ page }) => {
		const { answer, failures } = await openWatched(page, p);
		expect(answer.status).toBe(200);
		expect(failures).toEqual([]);
		await expect(page.getByText("Could not load the data")).toHaveCount(0);
	});
});
