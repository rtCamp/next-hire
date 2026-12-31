const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { POLL } from "../../pageObjects/candidatesListFlows";
import {
	boardDrag,
	boardMoveMenu,
	openSeededBoard,
} from "../../pageObjects/candidatesListBoardFlows";
import { deskColumns, sameList } from "../../helpers/candidatesListData";

test.describe("HR Manager: Candidates board", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	let ctx;

	test.beforeEach(async ({ page, api, hiring, seed }) => {
		await allure.story("Candidates list");
		const list = new CandidatesPage(page);
		ctx = { page, list, api, hiring, seed, shell: list.shell };
	});

	test(
		"C-09: Board of a job: one column per status, Rejected last, each with the Desk count",
		{ tag: "@pr" },
		async () => {
			const { job, applicants } = await openSeededBoard(ctx, {
				count: 4,
				statuses: ["Open", "Hold", "Shortlisted", "Replied"],
			});
			await ctx.hiring.rejectApplicant({ applicant: applicants[3] });
			await ctx.page.reload();
			await ctx.list.waitForBoard();
			const jobOnly = [["job_title", "=", job.name]];
			await expect
				.poll(
					async () =>
						sameList(
							await ctx.list.columns(),
							await deskColumns(ctx.api, [], jobOnly)
						),
					POLL
				)
				.toBe("equal");
			const columns = await ctx.list.columns();
			expect(columns.at(-1).status).toBe("Rejected");
			expect(
				columns
					.filter((column) => column.count > 0)
					.map((column) => column.status)
					.sort()
			).toEqual(["Hold", "Open", "Rejected", "Shortlisted"]);
		}
	);

	test(
		"C-10: Board Move menu on a card moves it at once and the move stays after a reload",
		{ tag: "@pr" },
		async () => {
			await boardMoveMenu(ctx);
		}
	);

	test("C-11: Dragging a card to another column moves it and saves the status", async () => {
		await boardDrag(ctx);
	});
});
