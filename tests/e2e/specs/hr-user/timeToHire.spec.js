const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { settle } from "../../helpers/analyticsDataMatch";
import { TimeToHirePage } from "../../pageObjects/timeToHirePage";
import { analyticsData, makeDepartment, periodRange } from "../../helpers/analyticsData";
import { openWatched } from "../../helpers/analyticsDataChecks";
import { deskHire, rawOf } from "../../helpers/analyticsDataHire";
import { failedRequestShowsError, periodsFollow } from "../../helpers/analyticsDataFlows";
import { compareHire, hireMatchesDesk } from "../../helpers/analyticsDataMatch";
import { loadBaseline } from "../../helpers/baseline";
import { gates } from "../../utils/gates";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR User: Time to hire", () => {
	/** @type {TimeToHirePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Time to hire");
		p = new TimeToHirePage(page);
	});

	test(
		"TTH-21: Time to hire loads clean for HR User",
		{ tag: "@readonly" },
		async ({ page }) => {
			const { answer, failures } = await openWatched(page, p);
			expect(answer.status).toBe(200);
			expect(failures).toEqual([]);
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test("TTH-07: The period buttons keep the period and a failed request shows an error, as for HR Manager", async ({
		api,
	}) => {
		await periodsFollow(p, api);
		await failedRequestShowsError(p);
	});

	test(
		"TTH-10, TTH-17: Offer acceptance, Hires in period and the slowest open roles equal Desk, and the empty cards say why",
		{ tag: "@readonly" },
		async ({ api }) => {
			const base = loadBaseline();
			const { ui, range } = await hireMatchesDesk(p, api, { stable: true });
			// A number that is 0 on both sides proves nothing: the baseline offers (a lower bound).
			// Read as HR Manager: HR User cannot see the offer of a job it does not hire for, so the baseline count is the
			// whole site's, as the HR Manager sees it.
			const own = (
				await analyticsData(api.as("hr-manager"), "time-to-hire", range, {
					department: [base.masters.department],
				})
			).summary;
			expect(own.offers_answered, "offers answered (baseline)").toBeGreaterThanOrEqual(2);
			expect(ui.slowest.length).toBeGreaterThan(0);
			// HR User cannot read the Employee that makes a hire, so the hire cards are empty and say so.
			expect(ui.tiles).toMatchObject({ hires: 0, avgDays: "—" });
			await expect(
				p.trendCard.getByText("Nobody joined in the last 13 weeks.")
			).toBeVisible();
		}
	);

	test("TTH-24: Export is off while there are no hires", async ({ seed, hiring, api }) => {
		const dept = await makeDepartment({ seed, hiring });
		await hiring.createApplicant({ job: await hiring.createJob({ department: dept.name }) });
		const { ui } = await hireMatchesDesk(p, api, { department: [dept.name] });
		expect(ui.tiles.hires).toBe(0);
		await expect(p.exportButton).toBeDisabled();
		await expect(p.departmentsCard.getByText("No hires")).toBeVisible();
	});

	test("TTH-11: An Employee linked to the candidate is a hire, but no tested role can make or read one", async ({
		seed,
		hiring,
		api,
	}) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const applicant = await hiring.createApplicant({ job });
		await hiring.createHire({ applicant, day: 0 });
		const range = periodRange(await api.getSiteTimeZone(), "90");
		const filters = { department: [dept.name] };

		// HR User cannot insert an Employee (the manual test of 16 Nov)...
		const refused = await api.callApi("/api/resource/Employee", {
			method: "POST",
			data: {
				first_name: "E2E refused",
				company: (await hiring.masters()).company,
				job_applicant: applicant.name,
			},
		});
		expect(refused.ok).toBe(false);
		// ...and cannot read the one the Administrator made, so the page shows no hire for this role.
		expect((await analyticsData(api, "time-to-hire", range, filters)).summary).toMatchObject({
			hires: 0,
		});
		const asAdmin = api.as("admin");
		const data = await analyticsData(asAdmin, "time-to-hire", range, filters);
		// The Administrator sees the hire: the cards and the days follow it, and equal Desk's.
		expect(data.summary).toMatchObject({ hires: 1, avg_days: 0, median_days: 0 });
		expect(data.departments).toEqual([{ department: dept.name, hires: 1, avg_days: 0 }]);
		await expect
			.poll(async () => {
				const [fresh, desk] = await Promise.all([
					analyticsData(asAdmin, "time-to-hire", range, filters),
					deskHire(asAdmin, range, filters),
				]);
				return compareHire(rawOf(fresh), desk);
			}, settle("the Time to hire answer for the Administrator differs from Desk"))
			.toEqual([]);
	});

	test("TTH-12: One Email Account is the default outgoing and enabled, so the app can send mail", async ({
		api,
	}) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		test.skip(!gates.admin.ok, gates.admin.why);
		const accounts = await api.as("admin").getDocList("Email Account", [
			["default_outgoing", "=", 1],
			["enable_outgoing", "=", 1],
		]);
		expect(accounts.length).toBeGreaterThan(0);
	});
});
