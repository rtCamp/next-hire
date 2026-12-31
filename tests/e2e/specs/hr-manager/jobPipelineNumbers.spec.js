const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPipelinePage } from "../../pageObjects/jobPipelinePage";
import { ANALYTICS_URL, queryFor } from "../../helpers/analyticsData";
import { pipelineMatchesDesk } from "../../helpers/analyticsDataMatch";
import { healthRuleIssues, stageVerdict } from "../../helpers/analyticsDataPipeline";
import { loadBaseline } from "../../helpers/baseline";
import { trackRequests } from "../../utils/requests";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: Job pipeline numbers", () => {
	/** @type {JobPipelinePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Job pipeline");
		p = new JobPipelinePage(page);
	});

	test(
		"PL-01: Job pipeline loads without errors and shows a loading state",
		{ tag: "@readonly" },
		async ({ page }) => {
			const watcher = trackRequests(page);
			await p.prepare();
			let release;
			const held = new Promise((resolve) => (release = resolve));
			await page.route(ANALYTICS_URL, async (route) => {
				await held;
				await route.fallback();
			});

			const opening = p.goto();
			// The request is held, so the wait shows: the spinner by the title and the card skeletons.
			await expect(p.loading.first()).toBeVisible();
			release();
			const answer = await opening;
			await expect(p.heading).toBeVisible();
			await watcher.settled();

			expect(answer.status).toBe(200);
			expect(watcher.failures.filter((line) => !/ERR_ABORTED/.test(line))).toEqual([]);
			await expect(p.loading).toHaveCount(0);
		}
	);

	test(
		"PL-02, PL-19, PL-23, PL-24, PL-32: Tiles, Offers out and the jobs table equal Desk (90 days)",
		{ tag: ["@readonly", "@pr"] },
		async ({ api }) => {
			const base = loadBaseline();
			// The numbers equal Desk (a department of real data, so other people's changes cannot move them).
			const { ui, range } = await pipelineMatchesDesk(p, api, { stable: true });
			expect(ui.tiles.openJobs).toBeGreaterThan(0);

			// A number that is 0 on both sides proves nothing: the baseline jobs make these non-zero. Their
			// rows are compared with Desk's count for that one job, which nobody else changes.
			await p.goto(queryFor({ department: [base.masters.department] }));
			const { rows, tiles } = await p.readSnapshot();
			const open = rows[base.jobs.open.name];
			const inRange = [
				["creation", "between", [`${range.from} 00:00:00`, `${range.to} 23:59:59.999999`]],
			];
			expect(open.applied, "the baseline job has candidates").toBeGreaterThan(0);
			expect(open.applied).toBe(
				await api.getCount("Job Applicant", [
					["job_title", "=", base.jobs.open.name],
					...inRange,
				])
			);
			expect(open.overdue, "the candidate in Screening for 10 days").toBeGreaterThan(0);
			expect(open.health).toBe("at_risk");
			expect(rows[base.jobs.empty.name]).toMatchObject({ applied: 0, health: "on_track" });
			expect(rows[base.jobs.urgent.name].daysOpen).toBeGreaterThanOrEqual(40);
			// A closed job is not an open job.
			expect(rows[base.jobs.closed.name]).toBeUndefined();
			// The tiles of that view cover the baseline offers (an awaiting one, a declined one).
			expect(tiles.offers).toBeGreaterThan(0);
			expect(tiles.offersAwaiting).toBeGreaterThan(0);
			expect(tiles.overdue).toBeGreaterThan(0);
		}
	);

	test(
		"PL-04, PL-13: Pipeline by stage equals the funnel rebuilt from the Stage Log",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { ui, desk } = await pipelineMatchesDesk(p, api, { stable: true });
			const { funnel } = ui;

			// First and last steps: Applied is the cohort, Hired is the joins.
			expect(funnel[0]).toMatchObject({ stage: "Applied", count: desk.tiles.applied });
			expect(funnel[funnel.length - 1].stage).toBe("Hired");
			// A funnel only goes down, and each conversion is the share of the step before.
			funnel.slice(1).forEach((row, index) => {
				const before = funnel[index].count;
				expect(
					row.count,
					`${row.stage} cannot exceed the step before`
				).toBeLessThanOrEqual(before);
				expect(row.conversion).toBe(
					before ? Math.round((100 * row.count) / before) : null
				);
			});
			// Real candidates reached several steps, so the funnel is not a row of zeros.
			expect(funnel.filter((row) => row.count > 0).length).toBeGreaterThan(2);
			// The line under the funnel names the step with the lowest conversion.
			const steps = funnel.slice(1).filter((row) => row.conversion !== null);
			const lowest = steps.reduce((a, b) => (b.conversion < a.conversion ? b : a));
			const before = funnel[funnel.indexOf(lowest) - 1].stage;
			await expect(
				p.funnelCard.getByText(`Biggest drop: ${before} → ${lowest.stage}, only`)
			).toBeVisible();
			await expect(
				p.funnelCard.getByText(new RegExp(`only\\s+${lowest.conversion}% move on`))
			).toBeVisible();
		}
	);

	test(
		"PL-05: Pipeline by job: Applied per open job and the totals equal Desk, and a job opens its page",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			const { ui, desk } = await pipelineMatchesDesk(p, api, { stable: true });

			for (const [name, row] of Object.entries(desk.rows)) {
				expect(ui.rows[name]?.applied, `${row.title}: Applied`).toBe(row.applied);
			}
			expect(Object.keys(ui.rows)).toHaveLength(desk.tiles.openJobs);
			// The last row totals the open jobs.
			expect(ui.totals.applied).toBe(
				Object.values(ui.rows).reduce((sum, row) => sum + row.applied, 0)
			);
			expect(ui.totals.applied).toBe(desk.totals.applied);
			// The jobs are listed by Applied, the most first.
			const applied = ui.order.map((name) => ui.rows[name].applied);
			expect(applied).toEqual([...applied].sort((a, b) => b - a));

			// A click on a job opens its page.
			const first = ui.order[0];
			await p.table.getByRole("link").first().click();
			await expect(page).toHaveURL(new RegExp(`/next-hire/jobs/${first}$`));
		}
	);

	test(
		"PL-17: Health of every open job follows the rule (Stalled, At risk, On track)",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { ui, desk } = await pipelineMatchesDesk(p, api, { stable: true });

			for (const [name, row] of Object.entries(desk.rows)) {
				expect(ui.rows[name]?.health, `${row.title}: health`).toBe(row.health);
			}
			// The rule itself, from the figures on the page: On track needs nobody overdue and a job
			// open no more than 45 days, At risk needs one of the two.
			expect(healthRuleIssues(ui.rows)).toEqual([]);
		}
	);

	test(
		"PL-30: Overdue candidates equals Desk's count of candidates past their stage's time limit",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { ui, desk } = await pipelineMatchesDesk(p, api, { stable: true });

			expect(ui.tiles.overdue).toBe(desk.tiles.overdue);
			expect(ui.tiles.overdue, "the tile is the sum of the jobs").toBe(
				Object.values(ui.rows).reduce((sum, row) => sum + row.overdue, 0)
			);
			await expect(p.tile("Overdue candidates")).toContainText(
				"Past their stage's time limit"
			);
		}
	);

	test(
		"PL-31: Days in stage against the time limit: the limit is the average of the jobs and the over figure is the difference",
		{ tag: "@readonly" },
		async ({ api }) => {
			const base = loadBaseline();
			const { ui, desk } = await pipelineMatchesDesk(p, api, {
				// The E2E department: its jobs have the stage time limits. The shared site's own department has none.
				department: [base.masters.department],
			});
			const times = await p.readStageTimes();

			expect(ui.stageTimes.map((row) => row.stage)).toEqual(
				desk.stageTimes.map((row) => row.stage)
			);
			for (const [index, row] of desk.stageTimes.entries()) {
				expect(ui.stageTimes[index].limit, `${row.stage}: time limit`).toBe(row.limit);
				expect(ui.stageTimes[index].avgDays, `${row.stage}: average days`).toBeCloseTo(
					row.avgDays,
					0
				);
			}
			// The words next to each bar: "+x over" is the average minus the limit, else "ok" or "no limit".
			expect(times.map((row) => row.verdict)).toEqual(times.map(stageVerdict));
			expect(
				times.some((row) => row.limit !== null),
				"a stage with a limit"
			).toBe(true);
		}
	);
});
