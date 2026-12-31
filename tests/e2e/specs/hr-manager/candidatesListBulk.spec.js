const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import {
	POLL,
	bulkEditStage,
	bulkEditStatus,
	bulkRejectFailure,
	bulkRejectOnly,
	bulkScheduleRules,
	bulkScheduleRun,
	interviewsOf,
} from "../../pageObjects/candidatesListFlows";
import { applicantOf, jobWithoutInterviewStage } from "../../pageObjects/candidatesListSeeds";
import { minutesToMidnight } from "../../utils/dateUtils";

test.describe("HR Manager: Candidates list bulk actions", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	let ctx;

	test.beforeEach(async ({ page, api, hiring, seed }) => {
		await allure.story("Candidates list");
		const list = new CandidatesPage(page);
		ctx = { page, list, api, hiring, seed, shell: list.shell };
	});

	test("C-12: Bulk Edit stage or status: the bar shows the count and 3 actions, both candidates change", async () => {
		await bulkEditStatus(ctx);
	});

	test("C-13: Bulk Reject needs a reason; a failed Reject gives one error toast and rejects nobody", async () => {
		await bulkRejectFailure(ctx);
	});

	test(
		"C-64: Bulk Reject only rejects both candidates and the counts refresh",
		{ tag: "@pr" },
		async () => {
			await bulkRejectOnly(ctx);
		}
	);

	test(
		"C-90, C-190: Bulk Edit stage offers the job's stages and moves the candidates",
		{ tag: "@pr" },
		async () => {
			await bulkEditStage(ctx);
		}
	);

	test(
		"C-65: Bulk Schedule: a job with no interview stage cannot be scheduled; otherwise both get an Interview",
		{ tag: "@pr" },
		async ({ hiring }) => {
			const { list } = ctx;
			const bare = await jobWithoutInterviewStage(hiring);
			const candidate = await hiring.createApplicant({ job: bare });
			await list.goto({ job: bare.name });
			await list.tick(candidate.applicant_name);
			const dialog = await list.openBulk("Schedule interviews");
			await expect(dialog.getByRole("combobox", { name: /^Stage/ })).toContainText(
				"No stage has an interview"
			);
			await expect(dialog.getByRole("button", { name: "Schedule" })).toBeDisabled();
			await dialog.getByRole("button", { name: "Cancel" }).click();
			expect(await interviewsOf(ctx.api, candidate)).toEqual([]);

			test.skip(
				minutesToMidnight(await ctx.api.getSiteTimeZone()) < 20,
				"too close to midnight in the site's time zone"
			);
			await bulkScheduleRun(ctx);
		}
	);

	test("C-89: Bulk actions menu, Schedule rules (To must be after From) and run", async ({
		seed,
	}) => {
		const { dialog, applicants } = await bulkScheduleRules(ctx);
		const masters = await ctx.hiring.masters();
		await dialog.getByRole("checkbox", { name: "Send the stage emails" }).uncheck();
		await dialog.getByRole("button", { name: "Schedule" }).click();
		await expect(dialog).toBeHidden();
		await expect
			.poll(async () => {
				await seed.trackWhere("Interview", [["job_applicant", "=", applicants[0].name]], {
					role: "hr-manager",
				});
				const rows = await interviewsOf(ctx.api, applicants[0]);
				return [
					(await applicantOf(ctx.api, applicants[0].name)).custom_nh_stage,
					rows.map((row) => [row.from_time, row.to_time]),
				];
			}, POLL)
			.toEqual([masters.stages.interview, [["13:00:00", "14:00:00"]]]);
	});
});
