const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import {
	bulkEditStage,
	bulkRejectOnly,
	bulkScheduleRules,
	bulkScheduleRun,
	dialogReady,
	openSeededJob,
} from "../../pageObjects/candidatesListFlows";
import { deskCount, listScope, postCandidates } from "../../helpers/candidatesListData";
import { applicantOf, seedJobWithCandidates } from "../../pageObjects/candidatesListSeeds";
import { minutesToMidnight } from "../../utils/dateUtils";
import { deskRights } from "../../helpers/setupData";

test.describe("HR User: Candidates list bulk actions", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	let ctx;

	test.beforeEach(async ({ page, api, hiring, seed }) => {
		await allure.story("Candidates list");
		const list = new CandidatesPage(page);
		ctx = { page, list, api, hiring, seed, shell: list.shell };
	});

	test(
		"C-40: The bulk bar offers Edit, Reject and Schedule interviews; the dialog lists the stages that have an Interview Type",
		{ tag: "@pr" },
		async ({ page }) => {
			const masters = await ctx.hiring.masters();
			const { applicants } = await openSeededJob(ctx, { count: 2 });
			await ctx.list.tick(...applicants.map((row) => row.applicant_name));
			await expect(ctx.list.bar).toHaveAccessibleName("2 candidates selected");
			await ctx.list.barMenu.click();
			// Delete follows the delete right on Job Applicant, as Desk says.
			const { delete: canDelete } = await deskRights(ctx.api, "Job Applicant", ["delete"]);
			await expect(page.getByRole("menuitem")).toHaveText([
				"Edit stage or status",
				"Reject",
				"Schedule interviews",
				...(canDelete ? ["Delete"] : []),
			]);
			await page.getByRole("menuitem", { name: "Schedule interviews" }).click();
			const dialog = await dialogReady(ctx, ctx.list.dialog);
			await dialog.getByRole("combobox", { name: /^Stage/ }).click();
			expect(
				(await page.getByRole("option").allInnerTexts()).map((text) => text.trim())
			).toEqual([
				`${masters.stages.screening} · ${masters.interviewTypes.screening}`,
				`${masters.stages.interview} · ${masters.interviewTypes.interview}`,
			]);
		}
	);

	test("C-52: Bulk Reject only rejects both candidates and the counts refresh", async () => {
		await bulkRejectOnly(ctx);
	});

	test("C-87, C-179: Bulk Edit stage offers the job's stages and moves the candidates", async () => {
		await bulkEditStage(ctx);
	});

	test(
		"C-53, C-86: Bulk Schedule interviews moves both candidates to the stage and makes each an Interview",
		{ tag: "@pr" },
		async ({ api }) => {
			test.skip(
				minutesToMidnight(await api.getSiteTimeZone()) < 20,
				"too close to midnight in the site's time zone"
			);
			await bulkScheduleRun(ctx);
		}
	);

	test("C-85: Bulk Schedule: To must be after From, and nothing is saved while it is not", async () => {
		await bulkScheduleRules(ctx);
	});

	test("C-54: Bulk limits: more than 200 candidates and none are refused with a message and change nothing", async ({
		hiring,
	}) => {
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		// 201 names, the first a real candidate: the whole call is refused, so it stays as it is.
		const names = [
			applicants[0].name,
			...Array.from({ length: 200 }, (_, i) => `JA-E2E-NOT-THERE-${i}`),
		];
		const tooMany = await postCandidates(ctx.api, "bulk_update", {
			names,
			field: "status",
			value: "Hold",
		});
		expect(tooMany.ok).toBe(false);
		expect(JSON.stringify(tooMany.body)).toContain("at most 200");
		const none = await postCandidates(ctx.api, "bulk_update", {
			names: [],
			field: "status",
			value: "Hold",
		});
		expect(none.ok).toBe(false);
		expect(JSON.stringify(none.body)).toContain("at least one candidate");
		expect((await applicantOf(ctx.api, applicants[0].name)).status).toBe("Open");
	});

	test("C-N12: Ticking more than 200 rows and picking an action shows a message and opens no dialog", async ({
		page,
	}) => {
		const total = await deskCount(
			ctx.api,
			"Job Applicant",
			(
				await listScope(ctx.api)
			).filters
		);
		test.skip(total <= 200, "needs more than 200 active candidates on open jobs");
		await ctx.list.goto();
		await ctx.list.pageSizes.getByRole("radio", { name: "500", exact: true }).click();
		await expect.poll(() => ctx.list.shownCount()).toBeGreaterThan(200);
		await ctx.list.selectAll.check();
		await expect(ctx.list.bar).toHaveAccessibleName(/^\d{3} candidates selected$/);
		await ctx.list.barMenu.click();
		await page.getByRole("menuitem", { name: "Edit stage or status" }).click();
		await expect(
			ctx.shell.toasts.getByText("Pick at most 200 candidates for one bulk action.")
		).toBeVisible();
		await expect(ctx.list.dialog).toHaveCount(0);
	});
});
