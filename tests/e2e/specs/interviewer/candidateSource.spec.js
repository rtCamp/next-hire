const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { settle } from "../../helpers/analyticsDataMatch";
import { CandidateSourcePage } from "../../pageObjects/candidateSourcePage";
import { analyticsData, diff, makeDepartment, queryFor } from "../../helpers/analyticsData";
import { openWatched } from "../../helpers/analyticsDataChecks";
import { keyboardWorks, sourcesExport } from "../../helpers/analyticsDataFlows";
import { sourcesMatchDesk } from "../../helpers/analyticsDataMatch";
import { rawOf } from "../../helpers/analyticsDataSources";
import { loadBaseline } from "../../helpers/baseline";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("Interviewer: Candidate source", () => {
	/** @type {CandidateSourcePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Candidate source");
		p = new CandidateSourcePage(page);
	});

	test(
		"SRC-30: Candidate source loads clean for the Interviewer",
		{ tag: "@readonly" },
		async ({ page }) => {
			const { answer, failures } = await openWatched(page, p);
			expect(answer.status).toBe(200);
			expect(failures).toEqual([]);
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test(
		"SRC-13, SRC-19: Applicants by source, Interviewed and the average match equal Desk, and the funnel equals HR Manager's",
		{ tag: "@readonly" },
		async ({ api }) => {
			const base = loadBaseline();
			const { ui, range, filters } = await sourcesMatchDesk(p, api, { stable: true });
			expect(ui.tiles.applicants).toBeGreaterThan(0);
			// A number that is 0 on both sides proves nothing: the baseline interviews (a lower bound).
			await p.goto(queryFor({ department: [base.masters.department] }));
			expect((await p.readSnapshot()).totals.interviewed).toBeGreaterThan(0);

			// Same sources and counts as HR Manager (Offered follows what each role may read).
			await expect
				.poll(async () => {
					const [mine, manager] = await Promise.all([
						analyticsData(api, "candidate-source", range, filters),
						analyticsData(api.as("hr-manager"), "candidate-source", range, filters),
					]);
					const [a, b] = [rawOf(mine), rawOf(manager)];
					const strip = (raw) => ({
						summary: {
							applicants: raw.summary.applicants,
							previous: raw.summary.previousApplicants,
						},
						rows: Object.fromEntries(
							raw.order.map((source) => [
								source,
								{ ...raw.rows[source], offered: undefined },
							])
						),
						weeks: raw.weeks,
					});
					return diff(strip(a), strip(b));
				}, settle("the Interviewer and HR Manager get different Candidate source numbers"))
				.toEqual([]);
		}
	);

	test("SRC-17: A department in the URL narrows Applicants to Desk's and Export gives a file", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		await hiring.createApplicant({ job, source: "Walk In" });
		await hiring.createApplicant({ job, source: "Walk In" });

		const { ui } = await sourcesMatchDesk(p, api, { department: [dept.name] });
		expect(ui.tiles.applicants).toBe(2);
		const { rows } = await sourcesExport(p, api, { department: [dept.name] });
		expect(rows).toEqual([expect.arrayContaining(["Walk In", "2"])]);
	});

	test("SRC-18: The hiring manager filter narrows Applicants to that manager's jobs", async ({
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

		const { ui, answer } = await sourcesMatchDesk(p, api, {
			department: [dept.name],
			hiringManager: manager,
		});
		expect(answer.hiringManager).toBe(manager);
		expect(ui.tiles.applicants).toBe(2);
	});

	test("SRC-25: The whole page works by keyboard for the Interviewer", async () => {
		await keyboardWorks(p, 40);
	});

	test(
		"SRC-33: Export rows equal the table, and Offered is a dash for every source because Job Offer cannot be read",
		{ tag: "@readonly" },
		async ({ api }) => {
			// What Desk lets the role read: Job Offer is refused, Interview and Job Applicant are not.
			for (const [doctype, status] of [
				["Job Offer", 403],
				["Interview", 200],
				["Job Applicant", 200],
			]) {
				const result = await api.callApi("/api/method/frappe.client.get_count", {
					params: { doctype, filters: [] },
				});
				expect(result.status, doctype).toBe(status);
			}
			const { ui, rows } = await sourcesExport(p, api, { stable: true });
			expect(rows.length).toBeGreaterThan(0);
			// The page shows "—" (not 0) and the file has an empty cell for it.
			expect(Object.values(ui.rows).map((row) => row.offered)).toEqual(
				ui.order.map(() => null)
			);
			expect(ui.totals.offered).toBeNull();
			expect(rows.map((row) => row[4])).toEqual(ui.order.map(() => ""));
		}
	);
});
