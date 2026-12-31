const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { scaleTimeout } from "../../utils/timeouts";
import { JobPipelinePage } from "../../pageObjects/jobPipelinePage";
import { makeDepartment, parseCsv, queryFor } from "../../helpers/analyticsData";
import { pipelineMatchesDesk } from "../../helpers/analyticsDataMatch";
import {
	failedRequestShowsError,
	keyboardWorks,
	periodsFollow,
	pipelineExport,
	safeCell,
	shareCopiesTheLink,
} from "../../helpers/analyticsDataFlows";
import { uniqueName } from "../../utils/names";

test.describe("HR User: Job pipeline period, share, export and keyboard", () => {
	/** @type {JobPipelinePage} */ let p;

	test.beforeEach(async ({ page }) => {
		test.setTimeout(scaleTimeout(120000));
		await allure.story("Job pipeline");
		p = new JobPipelinePage(page);
	});

	test("PL-12: Period, Share, filters from the URL, a failed request and the keyboard work for HR User", async ({
		seed,
		hiring,
		api,
	}) => {
		test.setTimeout(scaleTimeout(240000));
		const dept = await makeDepartment({ seed, hiring });
		const manager = await hiring.userOf("hr-manager");
		const mine = await hiring.createJob({
			department: dept.name,
			hiringManagers: ["hr-manager"],
		});
		await hiring.createJob({ department: dept.name, hiringManagers: ["hr-user"] });
		await hiring.createApplicant({ job: mine });

		await test.step("period buttons", () => periodsFollow(p, api));

		await test.step("Share", () => shareCopiesTheLink(p, { period: "year" }));

		await test.step("filters in the URL", async () => {
			const both = await pipelineMatchesDesk(p, api, {
				department: [dept.name],
				hiringManager: manager,
			});
			expect(both.ui.tiles).toMatchObject({ openJobs: 1, applied: 1 });
			expect(Object.keys(both.ui.rows)).toEqual([mine.name]);
			await expect(p.hiringManagerButton).not.toHaveText("All hiring managers");
		});

		await test.step("a failed request", () => failedRequestShowsError(p));

		// A job row under the totals row is left to PL-N20 (HR Manager): the cause is the same for every role.
		await test.step("the keyboard", () => keyboardWorks(p, 45, { coveredOk: true }));
	});

	test(
		"PL-16: Export (CSV) equals the table and Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			await pipelineExport(p, api, { stable: true });
		}
	);

	test("PL-36: A job title that starts with = is exported as text and the file equals the table", async ({
		seed,
		hiring,
		api,
	}) => {
		const dept = await makeDepartment({ seed, hiring });
		const title = `=${uniqueName('formula, "quoted" job')}`;
		const job = await hiring.createJob({ title, department: dept.name, as: "hr-user" });
		await hiring.createApplicant({ job, as: "hr-user" });

		const { rows } = await pipelineExport(p, api, { department: [dept.name] });
		// One row per open job: the job of this test, written as text for a spreadsheet.
		expect(rows).toHaveLength(1);
		expect(rows[0][0]).toBe(safeCell(title));
		expect(rows[0][0].startsWith("'=")).toBe(true);
		await expect(p.jobLink(title)).toBeVisible();

		// The comma and the quotes of the title are quoted in the file.
		const file = await (async () => (await p.downloadCsv()).text)();
		expect(file).toContain(`"'${title.replace(/"/g, '""')}"`);
		expect(parseCsv(file)[1][0]).toBe(`'${title}`);
	});

	test("PL-N07: Export with a filter that leaves no job is off for HR User", async () => {
		await p.goto(queryFor({ department: ["E2E no such department"] }));
		await expect(p.exportButton).toBeDisabled();
	});
});
