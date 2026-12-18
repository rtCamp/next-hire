const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import {
	boardEqualsDesk,
	filterEqualsDesk,
	firstRowsEqualDesk,
	headerEqualsDesk,
	poll,
	searchEqualsDesk,
	sortsEqualDesk,
} from "../../pageObjects/candidatesListSiteChecks";
import {
	callCandidates,
	deskCount,
	deskJobCounts,
	listScope,
	newestOpenJobs,
	scopedFilters,
	stable,
} from "../../helpers/candidatesListData";
import { deskFilterOf, filterConditions, inBatches } from "../../pageObjects/candidatesListSeeds";

// Numbers that cover the whole site: only the read-only phase compares them with Desk.
test.describe("HR Manager: Candidates list against Desk", () => {
	/** @type {CandidatesPage} */ let list;
	let ctx;

	test.beforeEach(async ({ page, api }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		ctx = { list, api };
	});

	test(
		"C-01, C-140, C-168: Header counts and footer equal Desk",
		{ tag: ["@readonly", "@pr"] },
		async () => {
			await headerEqualsDesk(ctx);
		}
	);

	test(
		"C-02: First 20 rows equal Desk (name, job, stage, status, source, applied)",
		{ tag: ["@readonly", "@pr"] },
		async () => {
			await firstRowsEqualDesk(ctx, 20);
		}
	);

	test(
		"C-62, C-117: All 8 sort keys in both directions equal Desk",
		{ tag: "@readonly" },
		async () => {
			test.setTimeout(300000);
			await sortsEqualDesk(ctx);
		}
	);

	test(
		"C-136, C-63: Board columns equal Desk, one per status, Rejected last",
		{ tag: "@readonly" },
		async () => {
			await boardEqualsDesk(ctx);
		}
	);

	test(
		"C-06: Job picker lists the 10 newest open jobs and the subtitle gives the job's counts",
		{ tag: "@readonly" },
		async ({ page, api }) => {
			await list.goto();
			await list.jobPicker.click();
			const options = page.getByRole("option");
			await expect(options.nth(1)).toBeVisible();
			await poll(() =>
				stable(
					async () => [
						"All open jobs",
						...(await newestOpenJobs(api)).map((job) => job.job_title),
					],
					async () => (await options.allInnerTexts()).map((text) => text.trim())
				)
			).toBe("equal");

			// Pick the newest job that has candidates, so its counts are not 0 on both sides.
			const jobs = await newestOpenJobs(api);
			const counts = await Promise.all(jobs.map((job) => deskJobCounts(api, job.name)));
			const index = counts.findIndex((count) => count.active + count.rejected > 0);
			expect(
				index,
				"none of the 10 newest open jobs has a candidate"
			).toBeGreaterThanOrEqual(0);
			await options.nth(index + 1).click();
			await expect(page).toHaveURL(new RegExp(`job=${jobs[index].name}`));
			await poll(() =>
				stable(
					async () => ({
						scope: "One job",
						...(await deskJobCounts(api, jobs[index].name)),
					}),
					async () => {
						await page.reload();
						const header = await list.loadedHeader();
						return {
							scope: header.scope,
							active: header.active,
							rejected: header.rejected,
						};
					}
				)
			).toBe("equal");
			await expect(list.title).toHaveText(jobs[index].job_title);

			// The job also shows as a row of the Filter menu.
			const menu = await list.openFilter();
			await expect(menu.getByRole("button", { name: "Job", exact: true })).toBeVisible();
			await expect(
				menu.getByRole("button", { name: jobs[index].job_title, exact: true })
			).toBeVisible();
		}
	);

	test(
		"C-88: Country Not Equals gives a footer total that follows the filter (BC-06)",
		{ tag: "@readonly" },
		async () => {
			await filterEqualsDesk(ctx, ["country", "!=", "India"]);
		}
	);

	test(
		"C-135: First 50 rows, search wildcards and Country and Source filters equal Desk",
		{ tag: "@readonly" },
		async () => {
			test.setTimeout(300000);
			await firstRowsEqualDesk(ctx, 50);
			// % and _ are characters in a search, never wildcards (BC-01): the same rows as Desk's literal LIKE.
			await searchEqualsDesk(ctx, "%", "%\\%%");
			await searchEqualsDesk(ctx, "_", "%\\_%");
			for (const condition of [
				["country", "=", "India"],
				["source", "=", "Walk In"],
				["source", "!=", "Walk In"],
			]) {
				await filterEqualsDesk(ctx, condition);
			}
		}
	);

	test(
		"C-116: Filter menu fields and operators: each count equals Desk's count of the list's scope",
		{ tag: "@readonly" },
		async ({ api }) => {
			test.setTimeout(900000);
			const scope = await listScope(api);
			const conditions = await filterConditions(api, scope, { limit: 80 });
			expect(conditions.length, "fields with a real value to filter by").toBeGreaterThan(20);
			// One read of every pair first: a pair that differs is read again until Desk held still.
			const read = async (condition) => {
				const row = condition.slice(0, 3);
				const desk = async () => {
					const total = await deskCount(
						api,
						"Job Applicant",
						scopedFilters(scope, [deskFilterOf(row)])
					);
					return { count: Math.min(total, 1000), more: total > 1000 };
				};
				return stable(desk, () =>
					callCandidates(api, "get_candidates_count", {
						conditions: JSON.stringify([row]),
					})
				);
			};
			const first = await inBatches(conditions, 3, async (condition) => ({
				condition,
				result: await read(condition),
			}));
			for (const { condition } of first.filter((item) => item.result !== "equal")) {
				await poll(() => read(condition), {
					message: condition.slice(0, 3).join(" "),
				}).toBe("equal");
			}
			expect(first.length).toBeGreaterThan(20);
		}
	);
});
