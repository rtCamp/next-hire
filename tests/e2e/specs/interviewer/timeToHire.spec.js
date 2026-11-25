const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { TimeToHirePage } from "../../pageObjects/timeToHirePage";
import { makeDepartment, queryFor } from "../../helpers/analyticsData";
import { openWatched } from "../../helpers/analyticsDataChecks";
import { keyboardWorks, shareCopiesTheLink } from "../../helpers/analyticsDataFlows";
import { hireMatchesDesk } from "../../helpers/analyticsDataMatch";
import { loadBaseline } from "../../helpers/baseline";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("Interviewer: Time to hire", () => {
	/** @type {TimeToHirePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Time to hire");
		p = new TimeToHirePage(page);
	});

	test(
		"TTH-23: Time to hire loads clean for the Interviewer",
		{ tag: "@readonly" },
		async ({ page }) => {
			const { answer, failures } = await openWatched(page, p);
			expect(answer.status).toBe(200);
			expect(failures).toEqual([]);
			await expect(page.getByText("Could not load the data")).toHaveCount(0);
		}
	);

	test(
		"TTH-09: Time to hire opens for the Interviewer with no hires",
		{ tag: "@readonly" },
		async ({ api }) => {
			const { ui } = await hireMatchesDesk(p, api);
			expect(ui.tiles).toMatchObject({
				hires: 0,
				avgDays: "—",
				medianDays: "—",
				fillDays: "—",
			});
			await expect(p.period("90 days")).toBeChecked();
		}
	);

	test(
		"TTH-15: The five slowest open roles equal Desk and the empty states show",
		{ tag: "@readonly" },
		async ({ api }) => {
			loadBaseline();
			const { ui, desk } = await hireMatchesDesk(p, api);
			const days = ui.slowest.map((row) => row.daysOpen);
			const all = desk.open.map((job) => job.daysOpen).sort((a, b) => b - a);
			expect(days).toEqual(all.slice(0, 5));
			// Nobody joined (the role cannot read Employee): each hire card says why it is empty.
			await expect(
				p.trendCard.getByText("Nobody joined in the last 13 weeks.")
			).toBeVisible();
			await expect(
				p.stepsCard.getByText("The steps fill in once candidates join")
			).toBeVisible();
			await expect(
				p.departmentsCard.getByText("Nobody joined, last 90 days.")
			).toBeVisible();
		}
	);

	test("TTH-13: A department in the URL narrows the slowest roles, Export is off and Share copies the link", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const job = await hiring.createJob({ department: dept.name });
		const { ui } = await hireMatchesDesk(p, api, { department: [dept.name] });
		expect(ui.slowest.map((row) => row.name)).toEqual([job.name]);
		await expect(p.exportButton).toBeDisabled();

		const link = await shareCopiesTheLink(p, { period: "30" });
		expect(link.pathname).toBe("/next-hire/time-to-hire");
	});

	test("TTH-14: The hiring manager filter lists that manager's open jobs", async ({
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
		await hiring.createJob({ department: dept.name, hiringManagers: ["hr-user"] });

		const { ui, answer } = await hireMatchesDesk(p, api, {
			department: [dept.name],
			hiringManager: manager,
		});
		expect(answer.hiringManager).toBe(manager);
		expect(ui.slowest.map((row) => row.name)).toEqual([mine.name]);
	});

	test("TTH-19: The whole page works by keyboard for the Interviewer", async () => {
		await keyboardWorks(p);
	});

	test("TTH-26: Export is off while there are no hires, and Offer acceptance shows a dash for a role that cannot read offers", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		await hiring.createApplicant({ job: await hiring.createJob({ department: dept.name }) });
		const { ui, raw } = await hireMatchesDesk(p, api, { department: [dept.name] });
		expect(raw.summary.acceptance).toBeNull();
		expect(ui.tiles).toMatchObject({
			acceptance: "—",
			acceptanceCaption: "No answered offers",
		});
		await expect(p.exportButton).toBeDisabled();
	});

	test("TTH-N06: A hiring manager with no job leaves the slowest roles empty", async () => {
		await p.goto(queryFor({ hiringManager: "nobody@example.com" }));
		await expect(p.slowestCard.getByText("No open jobs")).toBeVisible();
	});
});
