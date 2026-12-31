const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateSourcePage } from "../../pageObjects/candidateSourcePage";
import { makeDepartment, queryFor } from "../../helpers/analyticsData";
import { openWatched, urlParam } from "../../helpers/analyticsDataChecks";
import { periodsFollow } from "../../helpers/analyticsDataFlows";
import { sourcesMatchDesk } from "../../helpers/analyticsDataMatch";
import { weekLines } from "../../helpers/analyticsDataSources";
import { loadBaseline } from "../../helpers/baseline";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueName } from "../../utils/names";

test.describe("HR Manager: Candidate source numbers", () => {
	/** @type {CandidateSourcePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Candidate source");
		p = new CandidateSourcePage(page);
	});

	test(
		"SRC-01: Candidate source loads without errors",
		{ tag: "@readonly" },
		async ({ page }) => {
			const { answer, failures } = await openWatched(page, p);
			expect(answer.status).toBe(200);
			expect(failures).toEqual([]);
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test(
		"SRC-02, SRC-12, SRC-20, SRC-21, SRC-27: Sources, the Source quality funnel, the weeks and the average match equal Desk (90 days)",
		{ tag: ["@readonly", "@pr"] },
		async ({ api }) => {
			const base = loadBaseline();
			// The numbers equal Desk (a department of real data, so other people's changes cannot move them).
			const { ui, raw } = await sourcesMatchDesk(p, api, { stable: true });
			// The five largest sources show by name, the rest as Other, the largest first.
			expect(ui.order.filter((source) => source !== "Other").length).toBeLessThanOrEqual(5);
			const sizes = ui.order
				.filter((source) => source !== "Other")
				.map((source) => ui.rows[source].applied);
			expect(sizes).toEqual([...sizes].sort((a, b) => b - a));
			// The funnel only goes down on every row.
			for (const row of Object.values(ui.rows)) {
				expect(row.screened).toBeLessThanOrEqual(row.applied);
				expect(row.hired).toBeLessThanOrEqual(row.applied);
			}
			// The weekly chart, read with the keyboard, says what Desk's weeks say.
			expect(await p.readWeeks(raw.weeks.length)).toEqual(weekLines(raw));
			await expect(p.weeksCard.getByText(/^Last 12 weeks, from /)).toBeVisible();

			// A number that is 0 on both sides proves nothing: the baseline candidates make these non-zero
			// (a lower bound, so other people's changes cannot break it).
			const answer = await p.goto(queryFor({ department: [base.masters.department] }));
			const own = await p.readSnapshot();
			expect(own.rows["Walk In"].applied, "the baseline Walk In candidate").toBeGreaterThan(
				0
			);
			expect(
				own.totals.screened,
				"candidates that moved past the first stage"
			).toBeGreaterThan(0);
			expect(own.totals.interviewed, "candidates with an interview").toBeGreaterThan(0);
			expect(own.totals.offered, "candidates with a submitted offer").toBeGreaterThan(0);
			const week = answer.data.weeks[answer.data.weeks.length - 1].counts;
			expect(
				Object.values(week).reduce((sum, count) => sum + count, 0),
				"applicants of this week"
			).toBeGreaterThan(0);
		}
	);

	test("SRC-05: Offered counts applicants with a submitted offer, not a draft one", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const submitted = await hiring.createApplicant({ job, source: "Walk In" });
		const draft = await hiring.createApplicant({ job, source: "Walk In" });
		await hiring.createApplicant({ job, source: "Walk In" });
		await hiring.createOffer({ applicant: submitted });
		await hiring.createOffer({ applicant: draft, submit: false });

		const { ui } = await sourcesMatchDesk(p, api, { department: [dept.name] });
		expect(ui.rows["Walk In"]).toMatchObject({ applied: 3, offered: 1 });
		expect(ui.totals.offered).toBe(1);
		await expect(
			p.qualityCard.getByRole("img", { name: "Got a submitted job offer." })
		).toBeVisible();
	});

	test(
		"SRC-03: Period buttons keep the period in the URL and the numbers follow it",
		{ tag: "@readonly" },
		async ({ api }) => {
			await periodsFollow(p, api);
		}
	);

	test("SRC-04: Hires, Best hire rate and Fastest source say why they are empty when nobody joined", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		await hiring.createApplicant({ job, source: "Walk In" });
		await hiring.createApplicant({ job, source: "Campaign" });

		const { ui } = await sourcesMatchDesk(p, api, { department: [dept.name] });
		expect(ui.tiles).toMatchObject({
			hires: 0,
			bestHireRate: "—",
			bestSource: "Not enough hires yet",
			fastest: "—",
			fastestSource: "No hires yet",
			avgMatch: "—",
		});
		expect(ui.totals).toMatchObject({ hired: 0, hireRate: 0, avgDays: null });
		// "Hires" in the share bars is 0 and every gap is the applicants' share, taken away.
		expect(ui.shares.hires).toBe(0);
	});

	test("SRC-08: A department in the URL narrows the numbers, and the request keeps it", async ({
		page,
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		await hiring.createApplicant({ job, source: "Walk In" });
		await hiring.createApplicant({ job, source: "Walk In" });

		const { answer, ui } = await sourcesMatchDesk(p, api, { department: [dept.name] });
		expect(answer.department).toBe(JSON.stringify([dept.name]));
		await expect.poll(() => urlParam(page, "department")).toBe(JSON.stringify([dept.name]));
		expect(ui.tiles.applicants).toBe(2);
		expect(ui.order).toEqual(["Walk In"]);
		await expect(p.departmentButton).toHaveText(dept.name);
	});

	test("SRC-N02: A candidate's source is their Source, else their UTM source, else Not set", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const utm = uniqueName("utm").toLowerCase();
		await hiring.createApplicant({ job, source: "Walk In" });
		const campaign = await hiring.createApplicant({ job });
		await api.updateDocument("Job Applicant", campaign.name, { custom_nh_utm_source: utm });
		await hiring.createApplicant({ job });

		const { ui } = await sourcesMatchDesk(p, api, { department: [dept.name] });
		// The UTM source is written as a title, as the Dashboard writes it.
		const title = utm.replace(/[a-z]+/g, (word) => word[0].toUpperCase() + word.slice(1));
		expect(Object.keys(ui.rows).sort()).toEqual(["Not set", title, "Walk In"].sort());
		expect(ui.rows["Walk In"].applied).toBe(1);
		expect(ui.rows[title].applied).toBe(1);
		expect(ui.rows["Not set"].applied).toBe(1);
	});

	test("SRC-N01: An empty department shows empty cards and a disabled Export", async ({
		seed,
		hiring,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		await p.goto(queryFor({ department: [dept.name] }));
		await expect(p.sharesCard.getByText("No applicants")).toBeVisible();
		await expect(p.qualityCard.getByText("No applicants")).toBeVisible();
		await expect(p.weeksCard.getByText("No applicants")).toBeVisible();
		await expect(p.exportButton).toBeDisabled();
		expect((await p.readTiles()).applicants).toBe(0);
	});
});
