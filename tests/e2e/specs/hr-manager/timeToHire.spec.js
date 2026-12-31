const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { TimeToHirePage } from "../../pageObjects/timeToHirePage";
import { analyticsData, makeDepartment, periodRange, queryFor } from "../../helpers/analyticsData";
import { openWatched } from "../../helpers/analyticsDataChecks";
import { periodsFollow, failedRequestShowsError } from "../../helpers/analyticsDataFlows";
import { hireMatchesDesk } from "../../helpers/analyticsDataMatch";
import { trendLines } from "../../helpers/analyticsDataHire";
import { loadBaseline } from "../../helpers/baseline";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Time to hire", () => {
	/** @type {TimeToHirePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Time to hire");
		p = new TimeToHirePage(page);
	});

	test("TTH-01: Time to hire loads without errors", { tag: "@readonly" }, async ({ page }) => {
		const { answer, failures } = await openWatched(page, p);
		expect(answer.status).toBe(200);
		expect(failures).toEqual([]);
		await expect(page.getByText("Could not load the data")).toHaveCount(0);
	});

	test(
		"TTH-02, TTH-16, TTH-20: Offer acceptance equals Desk for 30 days, 90 days and this year",
		{ tag: ["@readonly", "@pr"] },
		async ({ api }) => {
			const base = loadBaseline();
			for (const period of ["30", "90", "year"]) {
				// The page, its answer and Desk agree (a department of real data, so other people's offers cannot move it).
				const { ui, raw, range } = await hireMatchesDesk(p, api, { period, stable: true });
				// Accepted of the offers answered, with an offer date in the period.
				const { accepted, answered, acceptance } = raw.summary;
				expect(acceptance, `${period}: acceptance`).toBe(
					answered ? Math.round((100 * accepted) / answered) : null
				);
				expect(ui.tiles.acceptance).toBe(acceptance === null ? "—" : `${acceptance}%`);
				// A number that is 0 on both sides proves nothing: the baseline has an accepted and a declined
				// offer a few days ago (a lower bound, so other people's offers cannot break it).
				const own = (
					await analyticsData(api, "time-to-hire", range, {
						department: [base.masters.department],
					})
				).summary;
				expect(own.offers_answered, `${period}: offers answered`).toBeGreaterThanOrEqual(
					2
				);
				expect(own.offers_accepted).toBeGreaterThanOrEqual(1);
				expect(own.offers_answered).toBeGreaterThan(own.offers_accepted);
			}
		}
	);

	test(
		"TTH-03: The slowest open roles are the five open longest, with their days open",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			const { ui, desk } = await hireMatchesDesk(p, api, { stable: true });
			expect(ui.slowest.length).toBeGreaterThan(0);
			expect(ui.slowest.length).toBeLessThanOrEqual(5);
			// Longest first, and nothing open longer is left out.
			const days = ui.slowest.map((row) => row.daysOpen);
			expect(days).toEqual([...days].sort((a, b) => b - a));
			const all = desk.open.map((job) => job.daysOpen).sort((a, b) => b - a);
			expect(days).toEqual(all.slice(0, days.length));
			await expect(
				p.slowestCard.getByRole("link", { name: "Job pipeline" })
			).toHaveAttribute("href", "/next-hire/job-pipeline");
		}
	);

	test("TTH-04, TTH-25: Every hire card says why it is empty when nobody joined, and Export is off", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		await hiring.createApplicant({ job });

		const { ui } = await hireMatchesDesk(p, api, { department: [dept.name] });
		expect(ui.tiles).toMatchObject({ avgDays: "—", medianDays: "—", fillDays: "—", hires: 0 });
		await expect(p.trendCard.getByText("No hires")).toBeVisible();
		await expect(p.trendCard.getByText("Nobody joined in the last 13 weeks.")).toBeVisible();
		await expect(
			p.stepsCard.getByText("The steps fill in once candidates join")
		).toBeVisible();
		await expect(p.departmentsCard.getByText("Nobody joined, last 90 days.")).toBeVisible();
		await expect(p.stepsCard.getByText("0 hires · 0 days end to end")).toBeVisible();
		// With nothing to export the button is off.
		await expect(p.exportButton).toBeDisabled();
		// The slowest open roles do not depend on hires: the job of this test is there.
		expect(ui.slowest.map((row) => row.title)).toEqual([job.job_title]);
	});

	test(
		"TTH-05: The period buttons keep the period in the URL, every tip explains its number and a failed request shows an error",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			await periodsFollow(p, api);
			await p.goto(queryFor({ department: ["E2E no such department"] }));
			const tips = await p.tipTexts(page.locator("body"));
			const expected = [
				/Days from applying to joining, for the candidates who joined/,
				/Half the hires of the period took fewer days/,
				/Days from the job's last opening to the hire joining/,
				/Accepted offers as a share of the offers answered/,
				/Each point is a week/,
				/Days the hires spent in each step of the Recruitment Funnel/,
				/Average days from applying to joining for the hires of each department/,
				/The open jobs open longest, since their last opening/,
			];
			expect(tips).toHaveLength(expected.length);
			expected.forEach((pattern, index) =>
				expect(tips[index], `tip ${index + 1}`).toMatch(pattern)
			);
			await failedRequestShowsError(p);
		}
	);

	test("TTH-06: A department in the URL narrows the slowest open roles to that department", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const older = await hiring.createJob({ department: dept.name, openedDay: -50 });
		const newer = await hiring.createJob({ department: dept.name });

		const { ui, answer } = await hireMatchesDesk(p, api, { department: [dept.name] });
		expect(answer.department).toBe(JSON.stringify([dept.name]));
		expect(ui.slowest.map((row) => row.name)).toEqual([older.name, newer.name]);
		expect(ui.slowest.map((row) => row.daysOpen)).toEqual([50, 0]);
		// Over the 45 day target the days are red.
		await expect(p.slowestCard.getByText("50d", { exact: true })).toHaveClass(
			/text-ink-red-7/
		);
		await expect(p.slowestCard.getByText("0d", { exact: true })).not.toHaveClass(
			/text-ink-red-7/
		);
	});

	test("TTH-08: The hiring manager filter narrows the three Analytics pages to that manager's jobs", async ({
		seed,
		hiring,
		api,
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
		await hiring.createApplicant({ job: mine });
		await hiring.createApplicant({ job: other });
		const range = periodRange(await api.getSiteTimeZone(), "90");
		const filters = { department: [dept.name], hiringManager: manager };

		const pipeline = await analyticsData(api, "job-pipeline", range, filters);
		const sources = await analyticsData(api, "candidate-source", range, filters);
		const hire = await analyticsData(api, "time-to-hire", range, filters);
		expect(pipeline.rows.map((row) => row.name)).toEqual([mine.name]);
		expect(pipeline.summary).toMatchObject({ open_jobs: 1, applied: 2 });
		expect(sources.summary.applicants).toBe(2);
		expect(hire.slowest.map((row) => row.name)).toEqual([mine.name]);
		// The other manager's jobs are the other half.
		const second = await analyticsData(api, "time-to-hire", range, {
			department: [dept.name],
			hiringManager: await hiring.userOf("hr-user"),
		});
		expect(second.slowest.map((row) => row.name)).toEqual([other.name]);
		// The page shows the same narrowing.
		await p.goto(queryFor(filters));
		expect((await p.readSnapshot()).slowest.map((row) => row.name)).toEqual([mine.name]);
	});

	test("TTH-N01: Slowest open roles show where waiting candidates are stuck and how many are overdue", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const { stages } = await hiring.masters();
		const job = await hiring.createJob({ department: dept.name, openedDay: -60 });
		const empty = await hiring.createJob({ department: dept.name, openedDay: -10 });
		for (let index = 0; index < 3; index += 1) {
			await hiring.createApplicant({ job, stage: stages.screening });
		}
		const late = await hiring.createApplicant({ job, stage: stages.screening });
		await hiring.setStageSince({ applicant: late, day: -10 });

		const { ui } = await hireMatchesDesk(p, api, { department: [dept.name] });
		const [first, second] = ui.slowest;
		expect(first).toMatchObject({ name: job.name, overdue: 1, daysOpen: 60 });
		expect(first.subtitle).toBe(`${dept.name} · stuck in ${stages.screening}`);
		// A job nobody waits in has no "stuck in" part.
		expect(second).toMatchObject({
			name: empty.name,
			overdue: 0,
			daysOpen: 10,
			subtitle: dept.name,
		});
	});

	test(
		"TTH-N02: A period that is not allowed in the URL reads as the default",
		{ tag: "@readonly" },
		async ({ page }) => {
			await p.goto("?period=7");
			await expect(p.period("90 days")).toBeChecked();
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test("TTH-N03: The trend chart is empty without hires and the chart reads no line", async ({
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const answer = await p.goto(queryFor({ department: [dept.name] }));
		expect(answer.data.trend).toHaveLength(13);
		expect(trendLines({ trend: answer.data.trend })[0]).toBe("W1: Target · 30 days 30 days");
		await expect(p.chart).toHaveCount(0);
	});
});
