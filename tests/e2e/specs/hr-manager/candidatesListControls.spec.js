const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { POLL } from "../../pageObjects/candidatesListFlows";
import { SORT_CASES, SORTS, callCandidates, deskList } from "../../helpers/candidatesListData";
import {
	seedJobWithCandidates,
	withoutMissingAvatars,
} from "../../pageObjects/candidatesListSeeds";
import { minutesToMidnight, nowInZone, siteDate } from "../../utils/dateUtils";
import { uniqueEmail, uniqueName } from "../../utils/names";
import { trackRequests } from "../../utils/requests";

/** The names Desk lists for the seeded job, in the order of a sort. */
const deskOrder = async (api, job, sort, order) =>
	(
		await deskList(api, "Job Applicant", {
			fields: ["applicant_name"],
			filters: [["job_title", "=", job.name]],
			orderBy: `${sort.column} ${order}, name ${order}`,
			limit: 50,
		})
	).map((row) => row.applicant_name);

test.describe("HR Manager: Candidates list controls", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	/** @type {CandidatesPage} */ let list;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
	});

	test("C-03: Sort menu has 8 choices, each sorts like Desk and the URL keeps the choice", async ({
		page,
		hiring,
		api,
	}) => {
		test.setTimeout(900000);
		const masters = await hiring.masters();
		const sources = ["Walk In", "Campaign", "Website Listing", undefined];
		const stages = [
			masters.stages.offer,
			masters.stages.applied,
			masters.stages.screening,
			masters.stages.applied,
		];
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 4,
			candidate: (i) => ({
				name: uniqueName(`Sort ${"DBAC"[i]}`),
				source: sources[i],
				stage: stages[i],
			}),
		});
		await hiring.setApplicantStatus({ applicant: applicants[1], status: "Hold" });
		await hiring.setApplicantStatus({ applicant: applicants[2], status: "Shortlisted" });
		await list.goto({ job: job.name });

		const menu = await list.openSortMenu();
		await expect(menu.getByRole("menuitem")).toHaveText(SORTS.map((sort) => sort.label));
		await page.keyboard.press("Escape");

		for (const { sort, order, querySort, queryOrder } of SORT_CASES) {
			await list.chooseSort(sort.label, order);
			await expect
				.poll(async () => list.names(), { ...POLL, message: `${sort.key} ${order}` })
				.toEqual(await deskOrder(api, job, sort, order));
			const query = new URL(page.url()).searchParams;
			expect(query.get("sort")).toBe(querySort);
			expect(query.get("order")).toBe(queryOrder);
		}
	});

	test(
		"C-04: Search finds a candidate by email and by name across all jobs; odd characters give no error",
		{ tag: "@pr" },
		async ({ page, hiring, api }) => {
			const job = await hiring.createJob();
			const plain = await hiring.createApplicant({
				job,
				name: uniqueName("Search Plain"),
				email: uniqueEmail("search"),
			});
			const apostrophe = await hiring.createApplicant({ job, name: uniqueName("O'Brien") });
			const tag = await hiring.createApplicant({ job, name: uniqueName("<b>x</b>") });
			const watcher = trackRequests(page);
			await list.goto();

			const expectFinds = async (text, expected) => {
				await list.searchFor(text);
				await expect
					.poll(() => list.names(), POLL)
					.toEqual(expected.map((row) => row.applicant_name));
			};
			await expectFinds(plain.email_id, [plain]);
			await expectFinds(plain.applicant_name, [plain]);
			await expectFinds(apostrophe.applicant_name, [apostrophe]);
			await expectFinds(tag.applicant_name, [tag]);
			// The stored name is shown as text, never as markup.
			await expect(list.table.locator("b")).toHaveCount(0);
			await watcher.settled();
			// The first list shows other tests' candidates: one owned by HR User draws a picture that is gone on staging.
			expect(withoutMissingAvatars(watcher.failures)).toEqual([]);
			expect(await list.headerNumbers().then((header) => header.scope)).toBe("All jobs");
		}
	);

	test("C-05: Search treats % and _ as plain characters, never as wildcards (BC-01)", async ({
		hiring,
		api,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 3,
			candidate: (i) => ({
				name: uniqueName(["Pct 100% sure", "Under snake_case", "Plain"][i]),
			}),
		});
		for (const [char, like, expected] of [
			["%", "%\\%%", applicants[0]],
			["_", "%\\_%", applicants[1]],
		]) {
			await list.goto({ job: job.name, q: char });
			await expect.poll(() => list.names(), POLL).toEqual([expected.applicant_name]);
			const desk = await deskList(api, "Job Applicant", {
				fields: ["applicant_name"],
				filters: [["job_title", "=", job.name]],
				orFilters: [
					["applicant_name", "like", like],
					["email_id", "like", like],
				],
			});
			expect(desk.map((row) => row.applicant_name)).toEqual([expected.applicant_name]);
		}
	});

	test(
		"C-07: Filter menu Status Equals Rejected shows only the rejected candidates of the job",
		{ tag: "@pr" },
		async ({ page, hiring, api }) => {
			const { job, applicants } = await seedJobWithCandidates(hiring, { count: 3 });
			await hiring.rejectApplicant({ applicant: applicants[0] });
			await list.goto({ job: job.name });
			// The list shows every status by default (develop), so the rejected one is a row too.
			await expect(list.rows).toHaveCount(3);

			const menu = await list.openFilter();
			await list.addFilter("Status");
			await menu.getByRole("combobox", { name: "Status" }).click();
			await page.getByRole("option", { name: "Rejected", exact: true }).click();
			await expect.poll(() => list.names(), POLL).toEqual([applicants[0].applicant_name]);
			expect(list.urlFilters()).toEqual([["status", "=", "Rejected"]]);
			const desk = await deskList(api, "Job Applicant", {
				fields: ["applicant_name"],
				filters: [
					["job_title", "=", job.name],
					["status", "=", "Rejected"],
				],
			});
			expect(desk.map((row) => row.applicant_name)).toEqual([applicants[0].applicant_name]);
		}
	);

	test("C-08: Overdue shows only candidates past their stage's limit, with the days overdue", async ({
		page,
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 3,
			candidate: (i) => ({
				stage: [
					masters.stages.screening,
					masters.stages.screening,
					masters.stages.applied,
				][i],
			}),
		});
		const [late, inTime] = applicants;
		await hiring.setStageSince({ applicant: late, day: -10 });
		await list.goto({ job: job.name });
		await expect(list.rows).toHaveCount(3);
		await expect(list.overdue).toHaveAttribute("aria-pressed", "false");

		await list.overdue.click();
		await expect(list.overdue).toHaveAttribute("aria-pressed", "true");
		await expect.poll(() => list.names(), POLL).toEqual([late.applicant_name]);
		expect(new URL(page.url()).searchParams.get("overdue")).toBe("1");

		// The server's days equal the days past the Screening limit (3 days), counted from the time set.
		const { rows } = await callCandidates(api, "get_candidates", {
			job: job.name,
			overdue: 1,
		});
		expect(rows.map((row) => row.name)).toEqual([late.name]);
		const tz = await api.getSiteTimeZone();
		const clock = nowInZone(tz);
		const elapsed = 10 + (clock.hour * 60 + clock.minute - 9 * 60) / 1440;
		expect(rows[0].overdue_days).toBe(Math.ceil(elapsed - 3));
		await expect(list.row(late.applicant_name)).toContainText(
			`${rows[0].overdue_days}d overdue`
		);
		// The candidate still inside the limit and the one in a stage without a limit are not listed.
		expect(rows.map((row) => row.name)).not.toContain(inTime.name);

		await list.overdue.click();
		await expect(list.rows).toHaveCount(3);
		expect(new URL(page.url()).searchParams.get("overdue")).toBeNull();
	});

	test("C-150: Filter Created On with a typed date equals Desk and the URL keeps the filter", async ({
		page,
		hiring,
		api,
	}) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 2 });
		const today = siteDate(tz, 0);
		await list.goto({ job: job.name });
		const menu = await list.openFilter();
		await list.addFilter("Created On");
		await menu.getByRole("combobox", { name: "Operator" }).last().click();
		await page.getByRole("option", { name: "On or After", exact: true }).click();
		const date = menu.getByRole("combobox", { name: "Date" });
		for (const [day, expected] of [
			[-1, applicants],
			[0, applicants],
			[1, []],
		]) {
			const typed = siteDate(tz, day);
			await date.fill(typed);
			await date.press("Enter");
			// The app may write the date with a time ("2026-11-24 00:00:00"): the typed day is the date part.
			await expect
				.poll(
					async () =>
						(
							await list.urlFilters()
						).map(([field, operator, value]) => [
							field,
							operator,
							String(value).slice(0, 10),
						]),
					POLL
				)
				.toEqual([["creation", ">=", typed]]);
			const desk = await deskList(api, "Job Applicant", {
				fields: ["applicant_name"],
				filters: [
					["job_title", "=", job.name],
					["creation", ">=", `${typed} 00:00:00`],
				],
			});
			expect(desk).toHaveLength(expected.length);
			await expect.poll(async () => (await list.names()).length, POLL).toBe(expected.length);
		}
		expect(today).toBe(siteDate(tz, 0));
	});
});
