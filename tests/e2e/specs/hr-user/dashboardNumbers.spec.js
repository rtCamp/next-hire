const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { DashboardPage } from "../../pageObjects/dashboardPage";
import { loadBaseline } from "../../helpers/baseline";
import {
	deskApplications,
	deskFunnel,
	deskSources,
	deskTiles,
	expectCardsMatch,
	expectDeskMatch,
	freshPage,
	only,
} from "../../helpers/dashboardData";
import {
	deskHireCards,
	deskPipeline,
	deskPlan,
	pipelineView,
} from "../../helpers/dashboardDataCards";
import { scaleTimeout } from "../../utils/timeouts";

// Each test reads the page and Desk (through the API, as HR User) and compares them. They change
// nothing, so they run in the read-only phase, where nobody else changes the numbers.

const LONG = scaleTimeout(300000);

test.describe("HR User: Dashboard numbers equal Desk", () => {
	/** @type {DashboardPage} */ let dash;

	test.beforeEach(async ({ page }) => {
		await allure.story("Dashboard");
		test.setTimeout(LONG);
		dash = new DashboardPage(page);
	});

	test(
		"D-25, D-34, D-48: Tiles, applications, sources, funnel and plan equal Desk (Last 30 days)",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const range = () => dash.lastRange();

			await expectCardsMatch(dash, {
				tiles: [() => dash.tiles(), () => deskTiles(api, range())],
				applications: [() => dash.applications(), () => deskApplications(api, range())],
				sources: [() => dash.sources(), () => deskSources(api, range())],
				funnel: [() => dash.funnel(), () => deskFunnel(api, range())],
				plan: [() => dash.plan(), () => deskPlan(api, range())],
			});

			// The baseline adds applications and a plan, so the match is not 0 against 0.
			expect((await dash.applications()).total).toBeGreaterThan(0);
			expect((await dash.plan()).empty).toBe(false);
		}
	);

	test(
		"D-26: Last 90 days and Last 12 months equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			for (const days of ["90", "365"]) {
				await dash.open(`?range=${days}`);
				const range = () => dash.lastRange();

				await expectCardsMatch(dash, {
					tiles: [() => dash.tiles(), () => deskTiles(api, range())],
					applications: [
						() => dash.applications(),
						() => deskApplications(api, range()),
					],
				});
				expect(dash.queryParam("range")).toBe(days);
			}
		}
	);

	test(
		"D-27: Recruitment funnel equals Desk in all three ranges",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			for (const query of ["", "?range=90", "?range=365"]) {
				await dash.open(query);
				const refresh = freshPage(dash);

				await expectDeskMatch(
					async () => {
						await refresh();
						return dash.funnel();
					},
					() => deskFunnel(api, dash.lastRange()),
					`the funnel of ${query || "30 days"} equals Desk`
				);
				// No step is bigger than the one before.
				const counts = (await dash.funnel()).rows.map((row) => row.count);
				expect(counts).toEqual([...counts].sort((a, b) => b - a));
			}
		}
	);

	test(
		"D-28: Applicants by source and the 12 month chart equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			for (const query of ["", "?range=365"]) {
				await dash.open(query);
				const range = () => dash.lastRange();

				await expectCardsMatch(dash, {
					sources: [() => dash.sources(), () => deskSources(api, range())],
					applications: [
						() => dash.applications(),
						() => deskApplications(api, range()),
					],
				});
			}
			// The 12 month chart is monthly: one row for each month of the range.
			const months = (await dash.applications()).rows;
			expect(months.length).toBeGreaterThanOrEqual(12);
			expect(months.map((row) => row.label)[0]).toMatch(/^[A-Z][a-z]{2} \d{4}$/);
		}
	);

	test(
		"D-29: Hiring plan vs actual and Average Time to Hire rows equal Desk",
		{
			tag: "@readonly",
		},
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const range = () => dash.lastRange();
			const tz = await api.getSiteTimeZone();

			await expectCardsMatch(dash, {
				plan: [() => dash.plan(), () => deskPlan(api, range())],
				timeToHire: [
					() => dash.timeToHire(),
					async () => (await deskHireCards(api, range(), tz)).timeToHire,
				],
			});
		}
	);

	test(
		"D-31: Hire cards count the hires HR User can read",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			await dash.open();
			const range = () => dash.lastRange();
			const tz = await api.getSiteTimeZone();

			// The cards follow the permission: a hire the role cannot read in Desk is not counted.
			await expectCardsMatch(dash, {
				tiles: [
					async () => only(await dash.tiles(), "Joined", "Avg. Time to Hire"),
					async () => only(await deskTiles(api, range()), "Joined", "Avg. Time to Hire"),
				],
				hires: [
					() => dash.hiresByDepartment(),
					async () => (await deskHireCards(api, range(), tz)).hiresByDepartment,
				],
			});
		}
	);

	test(
		"D-30: Job pipeline rows equal Desk, a row opens the Job page and the menu opens Desk",
		{
			tag: "@readonly",
		},
		async ({ api, page }) => {
			const base = loadBaseline();
			const title = base.jobs.open.title;
			await dash.open(`?pipeline_q=${encodeURIComponent(title)}`);

			// The newest jobs change all the time on a shared site, so the table is read for the job of the baseline.
			await expectCardsMatch(dash, {
				pipeline: [
					() => dash.pipeline.read(),
					async () => {
						const desk = await deskPipeline(api, { search: title });
						const columns = desk.stages.slice(0, 5);
						return { columns, rows: pipelineView(desk, columns) };
					},
				],
			});
			expect((await dash.pipeline.read()).rows).toHaveLength(1);

			// See all pipeline leads to the Job pipeline page. The menu opens the Desk list in a new tab
			// (the call is caught, so no Desk page is loaded).
			await expect(dash.pipeline.seeAll).toHaveAttribute("href", "/next-hire/job-pipeline");
			await page.evaluate(() => {
				window.__opened = [];
				window.open = (...args) => (window.__opened.push(args), null);
			});
			await dash.pipeline.moreButton.click();
			await page.getByRole("menuitem", { name: "Open in Desk" }).click();
			expect(await page.evaluate(() => window.__opened)).toEqual([
				["/desk/job-opening", "_blank"],
			]);

			// A row opens the Job page.
			const [first] = await dash.pipeline.links();
			await dash.pipeline.card.getByRole("link", { name: first.title, exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`${first.href}$`));
		}
	);
});
