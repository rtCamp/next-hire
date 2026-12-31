const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { settle } from "../../helpers/analyticsDataMatch";
import { CandidateSourcePage } from "../../pageObjects/candidateSourcePage";
import { analyticsData, diff, makeDepartment, queryFor } from "../../helpers/analyticsData";
import { openWatched } from "../../helpers/analyticsDataChecks";
import {
	expectDarkContrast,
	openInDarkMode,
	periodsFollow,
	sourcesExport,
} from "../../helpers/analyticsDataFlows";
import { sourcesMatchDesk } from "../../helpers/analyticsDataMatch";
import { rawOf } from "../../helpers/analyticsDataSources";
import { loadBaseline } from "../../helpers/baseline";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR User: Candidate source", () => {
	/** @type {CandidateSourcePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Candidate source");
		p = new CandidateSourcePage(page);
	});

	test(
		"SRC-28: Candidate source loads clean for HR User",
		{ tag: "@readonly" },
		async ({ page }) => {
			const { answer, failures } = await openWatched(page, p);
			expect(answer.status).toBe(200);
			expect(failures).toEqual([]);
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test(
		"SRC-16, SRC-22: Applicants, sources and growth equal Desk and equal HR Manager's",
		{ tag: "@readonly" },
		async ({ api }) => {
			const base = loadBaseline();
			const { ui, range, filters } = await sourcesMatchDesk(p, api, { stable: true });
			expect(ui.tiles.applicants).toBeGreaterThan(0);
			// A number that is 0 on both sides proves nothing: the baseline Walk In candidate (a lower bound).
			await p.goto(queryFor({ department: [base.masters.department] }));
			const own = await p.readSnapshot();
			expect(
				own.rows["Walk In"].applied,
				`the baseline candidate ${base.applicants.walkin.name}`
			).toBeGreaterThan(0);

			await expect
				.poll(async () => {
					const [mine, manager] = await Promise.all([
						analyticsData(api, "candidate-source", range, filters),
						analyticsData(api.as("hr-manager"), "candidate-source", range, filters),
					]);
					return diff(rawOf(mine), rawOf(manager));
				}, settle("HR User and HR Manager get different Candidate source numbers"))
				.toEqual([]);
		}
	);

	test(
		"SRC-09: The period buttons change the sources and counts, and they equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			await periodsFollow(p, api);
			const { ui } = await sourcesMatchDesk(p, api, { period: "30", stable: true });
			expect(ui.tiles.applicants).toBeGreaterThan(0);
			await expect(p.description).toContainText("last 30 days");
		}
	);

	test("SRC-10: Offered leaves out a draft offer for HR User", async ({ seed, hiring, api }) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const submitted = await hiring.createApplicant({ job, source: "Walk In" });
		const draft = await hiring.createApplicant({ job, source: "Walk In" });
		await hiring.createOffer({ applicant: submitted });
		await hiring.createOffer({ applicant: draft, submit: false });

		const { ui } = await sourcesMatchDesk(p, api, { department: [dept.name] });
		expect(ui.rows["Walk In"]).toMatchObject({ applied: 2, offered: 1 });
	});

	test("SRC-11, SRC-26: Dark mode keeps the tiles, bars, chart and table readable", async () => {
		// Measured: the Ctrl K hint 2.31 to 4.18, the subtitle 4.18, the pickers 3.39, the tile captions 3.62.
		test.fail(
			true,
			"B-NEW-SP2: Dark mode: muted text (Ctrl K hint, subtitle, pickers, tile captions) is under 4.5:1"
		);
		await openInDarkMode(p, { viaMenu: true });
		await expect(p.tile("Applicants")).toBeVisible();
		await expect(p.table).toBeVisible();
		await expect(p.chart).toBeVisible();
		await expectDarkContrast(p);
	});

	test(
		"SRC-15: Export (CSV) equals the Source quality table",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { rows } = await sourcesExport(p, api, { stable: true });
			expect(rows.length).toBeGreaterThan(0);
		}
	);

	test("SRC-31: Export rows equal the table and Desk, and a source is the Source, else the UTM source, else Not set", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const utm = uniqueName("utm").toLowerCase();
		await hiring.createApplicant({ job, source: "Walk In" });
		const campaign = await hiring.createApplicant({ job });
		await api
			.as("hr-manager")
			.updateDocument("Job Applicant", campaign.name, { custom_nh_utm_source: utm });
		await hiring.createApplicant({ job });
		await hiring.createApplicant({ job });

		const { rows } = await sourcesExport(p, api, { department: [dept.name] });
		const title = utm.replace(/[a-z]+/g, (word) => word[0].toUpperCase() + word.slice(1));
		const byName = Object.fromEntries(rows.map((row) => [row[0], Number(row[1])]));
		expect(byName).toEqual({ "Not set": 2, [title]: 1, "Walk In": 1 });
	});
});
