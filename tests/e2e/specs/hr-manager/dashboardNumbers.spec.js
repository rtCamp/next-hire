const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import { loadBaseline } from "../../helpers/baseline";
import {
	deskApplications,
	deskApplicationsTile,
	deskFunnel,
	deskOpenJobs,
	deskSources,
	deskTiles,
	expectCardsMatch,
	expectDeskMatch,
	freshPage,
	only,
	rangeFor,
	tileOf,
} from "../../helpers/dashboardData";
import { deskPipeline, deskPlan, pipelineView } from "../../helpers/dashboardDataCards";
import { scaleTimeout } from "../../utils/timeouts";

// Each test reads the page and Desk (through the API, as HR Manager) and compares them. They change
// nothing, so they run in the read-only phase, where nobody else changes the numbers.

const LONG = scaleTimeout(240000);

test.describe("HR Manager: Dashboard numbers equal Desk", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		test.setTimeout(LONG);
		dash = new DashboardPage(page);
	});

	test(
		"D-02, D-61: Open Jobs tile and its earlier period equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const refresh = freshPage(dash);

			await expectDeskMatch(
				async () => {
					await refresh();
					return only(await dash.tiles(), "Open Jobs");
				},
				async () => {
					const jobs = await deskOpenJobs(api, dash.lastRange());
					return { "Open Jobs": tileOf(jobs.now, jobs.before) };
				}
			);
			// The baseline opens jobs, so a 0 on both sides would prove nothing.
			expect(Number((await dash.tiles())["Open Jobs"].value)).toBeGreaterThan(0);
		}
	);

	test(
		"D-03, D-06, D-64: Received Applications, its change and the weekly counts equal Desk",
		{
			tag: "@readonly",
		},
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const refresh = freshPage(dash);

			await expectDeskMatch(
				async () => {
					await refresh();
					const tile = only(await dash.tiles(), "Received Applications");
					return { tile, card: await dash.applications() };
				},
				async () => {
					const range = dash.lastRange();
					return {
						tile: { "Received Applications": await deskApplicationsTile(api, range) },
						card: await deskApplications(api, range),
					};
				}
			);

			const card = await dash.applications();
			expect(card.total).toBeGreaterThan(0);
			expect(card.rows.reduce((sum, row) => sum + row.count, 0)).toBe(card.total);
		}
	);

	test("D-07: Recruitment funnel matches the data", { tag: "@readonly" }, async ({ api }) => {
		loadBaseline();
		await dash.open();
		const refresh = freshPage(dash);

		await expectDeskMatch(
			async () => {
				await refresh();
				return dash.funnel();
			},
			() => deskFunnel(api, dash.lastRange())
		);

		const { rows } = await dash.funnel();
		const counts = rows.map((row) => row.count);
		expect(rows[0].label).toBe("Applied");
		expect(rows.at(-1).label).toBe("Joined");
		// A step never counts more people than the step before it.
		expect(counts).toEqual([...counts].sort((a, b) => b - a));
	});

	test(
		"D-08: Applicants by source follow the source rules",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const refresh = freshPage(dash);

			await expectDeskMatch(
				async () => {
					await refresh();
					return dash.sources();
				},
				() => deskSources(api, dash.lastRange())
			);

			const { total, rows } = await dash.sources();
			const pageOrder = await dash.sourceOrder();
			expect(total).toBeGreaterThan(0);
			// The shares are of one total, and the list runs from the biggest source down.
			expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(total);
			expect(pageOrder).toEqual([...pageOrder].sort((a, b) => b - a));
		}
	);

	test(
		"D-09, D-62: Hiring plan vs actual follows the submitted Staffing Plans",
		{
			tag: "@readonly",
		},
		async ({ api }) => {
			const base = loadBaseline();
			await dash.open();
			const refresh = freshPage(dash);

			await expectDeskMatch(
				async () => {
					await refresh();
					return dash.plan();
				},
				() => deskPlan(api, dash.lastRange())
			);

			// The baseline has a submitted plan, so the card has a plan to show.
			expect(base.plans.submitted.name).toBeTruthy();
			expect((await dash.plan()).empty).toBe(false);
		}
	);

	test(
		"D-12: Offer acceptance is accepted over answered offers",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const refresh = freshPage(dash);
			const key = "Job Offer Acceptance Rate";

			await expectDeskMatch(
				async () => {
					await refresh();
					return only(await dash.tiles(), key);
				},
				async () => only(await deskTiles(api, dash.lastRange()), key)
			);

			// The baseline has an accepted and a rejected offer in the period, so the rate is a number.
			const { value } = (await dash.tiles())[key];
			expect(value).toMatch(/^\d+(\.\d)?%$/);
		}
	);

	test(
		"D-49, D-51, D-58: Every card equals Desk (Last 30 days)",
		{ tag: ["@readonly", "@pr"] },
		async ({ api }) => {
			const base = loadBaseline();
			const title = base.jobs.open.title;
			await dash.open(`?pipeline_q=${encodeURIComponent(title)}`);
			const range = () => dash.lastRange();

			await expectCardsMatch(dash, {
				tiles: [() => dash.tiles(), () => deskTiles(api, range())],
				applications: [() => dash.applications(), () => deskApplications(api, range())],
				funnel: [() => dash.funnel(), () => deskFunnel(api, range())],
				sources: [() => dash.sources(), () => deskSources(api, range())],
				plan: [() => dash.plan(), () => deskPlan(api, range())],
				pipeline: [
					() => dash.pipeline.read(),
					async () => {
						const pipeline = await deskPipeline(api, { search: title });
						const columns = pipeline.stages.slice(0, 5);
						return { columns, rows: pipelineView(pipeline, columns) };
					},
				],
			});

			// The default range is the last 30 days, and the baseline gave the site applicants in it. A
			// card that is empty on both sides would match, so each card must also hold data.
			const tz = await api.getSiteTimeZone();
			expect(range()).toEqual(rangeFor(30, tz));
			expect((await dash.applications()).total).toBeGreaterThan(0);
			expect((await dash.funnel()).rows.length).toBeGreaterThan(0);
			expect((await dash.sources()).rows.length).toBeGreaterThan(0);

			const { rows } = await dash.pipeline.read();
			expect(rows.map((row) => row.title)).toEqual([base.jobs.open.title]);
			// The baseline gave this job candidates, so its counts are not a matched 0.
			expect(Number(rows[0].applied)).toBeGreaterThan(0);
		}
	);
});
