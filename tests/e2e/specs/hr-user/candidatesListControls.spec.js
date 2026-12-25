const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { POLL } from "../../pageObjects/candidatesListFlows";
import {
	boardOverdueBadge,
	boardRejectAndFailedMove,
} from "../../pageObjects/candidatesListBoardFlows";
import { callCandidates, deskList } from "../../helpers/candidatesListData";
import { seedJobWithCandidates } from "../../pageObjects/candidatesListSeeds";
import { minutesToMidnight } from "../../utils/dateUtils";
import { uniqueName } from "../../utils/names";

test.describe("HR User: Candidates list controls", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	/** @type {CandidatesPage} */ let list;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
	});

	test("C-39: The list endpoints work for HR User with the same numbers as HR Manager", async ({
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 3,
			candidate: (i) => ({
				stage: [masters.stages.screening, masters.stages.applied, masters.stages.applied][
					i
				],
			}),
		});
		await hiring.setStageSince({ applicant: applicants[0], day: -10 });
		await hiring.rejectApplicant({ applicant: applicants[2] });
		const manager = api.as("hr-manager");
		const calls = [
			["get_candidates", { job: job.name }],
			["get_candidates", { job: job.name, overdue: 1 }],
			["get_candidates_count", { job: job.name }],
			["get_candidates_count", { job: job.name, overdue: 1 }],
			["get_stages", { job: job.name }],
		];
		for (const [method, args] of calls) {
			const user = await callCandidates(api, method, args);
			const peer = await callCandidates(manager, method, args);
			// The rows carry times that move on; compare what the numbers are made of.
			const shape = (answer) =>
				JSON.stringify(answer, (key, value) =>
					["last_activity", "overdue_days"].includes(key) ? undefined : value
				);
			expect(shape(user), `${method} ${JSON.stringify(args)}`).toBe(shape(peer));
		}
		const { rows } = await callCandidates(api, "get_candidates", {
			job: job.name,
			overdue: 1,
		});
		expect(rows.map((row) => row.name)).toEqual([applicants[0].name]);

		// The job menu lists the picked job and counts the open jobs. Other tests add jobs, so only that is compared.
		const menu = await callCandidates(api, "get_job_options", { selected: job.name });
		expect(menu.jobs).toContainEqual({ name: job.name, title: job.job_title });
		expect(menu.total).toBeGreaterThan(0);

		// The page shows the same numbers: the subtitle (get_stages) and the footer (the count).
		await list.goto({ job: job.name });
		const stages = await callCandidates(api, "get_stages", { job: job.name });
		const header = await list.loadedHeader();
		expect({ active: header.active, rejected: header.rejected }).toEqual({
			active: stages.active,
			rejected: stages.stages.find((row) => row.status === "Rejected").count,
		});
		expect(await list.footerText()).toBe("2 of 2");
	});

	test("C-50: Filter menu: a date timespan, the search row and Clear all filters", async ({
		page,
		hiring,
		api,
	}) => {
		test.skip(
			minutesToMidnight(await api.getSiteTimeZone()) < 20,
			"too close to midnight in the site's time zone"
		);
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 2,
			candidate: (i) => ({ name: uniqueName(`Filter ${"AB"[i]}`) }),
		});
		await list.goto({ job: job.name });
		let menu = await list.openFilter();
		await list.addFilter("Created On");
		await menu.getByRole("combobox", { name: "Operator" }).last().click();
		await page.getByRole("option", { name: "Timespan", exact: true }).click();
		await menu.getByRole("combobox", { name: "Created On" }).click();
		await page.getByRole("option", { name: "Today", exact: true }).click();
		await expect
			.poll(() => list.urlFilters(), POLL)
			.toEqual([["creation", "timespan", "today"]]);
		const desk = await deskList(api, "Job Applicant", {
			fields: ["applicant_name"],
			filters: [
				["job_title", "=", job.name],
				["creation", "timespan", "today"],
			],
		});
		expect(desk).toHaveLength(2);
		await expect.poll(async () => (await list.names()).length, POLL).toBe(2);

		// A search counts as a filter row: the job, the date and the search make three.
		await list.searchFor(applicants[0].applicant_name);
		await expect(list.filter).toContainText("3");
		menu = await list.openFilter();
		await expect(
			menu.getByRole("button", { name: "Name or email", exact: true })
		).toBeVisible();
		await expect.poll(() => list.names(), POLL).toEqual([applicants[0].applicant_name]);

		// Clear all filters removes every row, the job and the search included.
		await menu.getByRole("button", { name: "Clear all filters" }).click();
		await expect(list.title).toHaveText("All Candidates");
		await expect(list.search).toHaveValue("");
		const query = new URL(page.url()).searchParams;
		expect([query.get("job"), query.get("q"), query.get("filters")]).toEqual([
			null,
			null,
			null,
		]);
		await expect(list.clearFilters).toHaveCount(0);
	});

	test("C-80: Filter menu by hand: the field list follows Desk and Current Company narrows the list", async ({
		page,
		hiring,
		api,
	}) => {
		const company = uniqueName("QA Corp");
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 3 });
		await api.updateDocument("Job Applicant", applicants[0].name, {
			custom_nh_current_company: company,
		});
		await api.updateDocument("Job Applicant", applicants[1].name, {
			custom_nh_current_company: "Other Co",
		});
		await list.goto({ job: job.name });
		const menu = await list.openFilter();
		const offered = await list.fieldOptions();
		// The list is the one the app builds from Desk's own fields: each is a field of Job Applicant in Desk.
		const meta = await api.callApi("/api/method/frappe.desk.form.load.getdoctype", {
			params: { doctype: "Job Applicant" },
		});
		const doc = meta.body.docs.find((item) => item.name === "Job Applicant");
		const labels = new Set([
			...doc.fields.map((field) => field.label),
			"ID",
			"Created On",
			"Last Updated On",
			"Created By",
			"Last Updated By",
			"Assigned To",
			"Liked By",
			"Tags",
			"Index",
		]);
		const own = offered.filter((label) => !/\(.+\)$/.test(label) && label !== "Name or email");
		expect(own.filter((label) => !labels.has(label))).toEqual([]);
		expect(offered).toEqual(
			expect.arrayContaining([
				"Current Company",
				"Status",
				"Source",
				"Country",
				"Created On",
			])
		);
		expect(offered.length).toBeGreaterThan(40);

		await list.addFilter("Current Company");
		await menu.getByRole("textbox", { name: "Current Company" }).fill(company);
		await expect.poll(() => list.names(), POLL).toEqual([applicants[0].applicant_name]);
		expect(list.urlFilters()).toEqual([["custom_nh_current_company", "=", company]]);
		await page.reload();
		await list.waitForList();
		await expect(list.rows).toHaveCount(1);
		await expect(list.filter).toContainText("2");
	});

	test("C-56: Board: Move to Rejected opens the Reject dialog and Cancel leaves the card; a failed move goes back", async ({
		hiring,
		api,
		page,
		seed,
	}) => {
		await boardRejectAndFailedMove({ page, list, api, hiring, seed, shell: list.shell });
	});

	test("C-57: The overdue badge on a board card equals the days the server gives", async ({
		hiring,
		api,
		page,
		seed,
	}) => {
		await boardOverdueBadge({ page, list, api, hiring, seed, shell: list.shell });
	});
});
