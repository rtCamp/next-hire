const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage } from "../../pageObjects/jobsPage";
import {
	closedStatuses,
	deskApplicants,
	deskDaysOpen,
	compareHeader,
	deskJobsNamed,
	expectedCounts,
	siteToday,
} from "../../helpers/jobsData";
import { trackRequests } from "../../utils/requests";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

// "Open: 1, Hold: 2" as an object with its keys in order, so the order of the segments does not matter.
const barCounts = (label) =>
	label === "No active candidates"
		? {}
		: sorted(
				Object.fromEntries(
					label
						.split(", ")
						.map((part) => part.split(": "))
						.map(([k, v]) => [k, Number(v)])
				)
		  );
const sorted = (counts) =>
	Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));

test.describe("HR User: Jobs list", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test("J-39: Jobs loads without errors", async ({ page }) => {
		// HR User's profile picture is a missing file on staging (known data gap). Jobs that other tests make
		// can name HR User as hiring manager, and the list then asks for that file: it is answered here.
		await page.route("**/private/files/*.jpg", (route) =>
			route.fulfill({
				contentType: "image/gif",
				body: Buffer.from(
					"R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
					"base64"
				),
			})
		);
		// Watching starts before the page opens, so its first requests are seen too.
		const watcher = trackRequests(page);

		await jobs.goto();
		await jobs.waitForHeader();
		await watcher.settled();

		expect(watcher.failures).toEqual([]);
		await expect(jobs.rows.first()).toBeVisible();
	});

	test("J-86, J-116: Subtitle numbers match Desk", { tag: "@readonly" }, async ({ api }) => {
		await expect
			.poll(() => compareHeader(jobs, api), { timeout: scaleTimeout(60000) })
			.toBe("same");
		// Zero on both sides would prove nothing.
		const header = await jobs.header();
		expect(header.open).toBeGreaterThan(0);
		expect(header.filled).toBeGreaterThan(0);
		expect(header.active).toBeGreaterThan(0);
	});

	test(
		"J-27, J-37, J-40: Row numbers of every job made before the tests equal Desk",
		{ tag: "@readonly" },
		async ({ api }) => {
			// Reads every job and asks Desk about each: slow on a busy site.
			test.slow();
			// Test jobs come and go while this runs, so only the jobs the suite did not make are compared.
			await expect
				.poll(
					async () => {
						await jobs.goto();
						await jobs.loadEverything();
						const rows = (await jobs.readEveryRow()).filter(
							(row) => !row.title.startsWith("E2E ")
						);
						const desk = await deskJobsNamed(
							api,
							rows.map((row) => row.name)
						);
						const counts = await deskApplicants(
							api,
							rows.map((row) => row.name)
						);
						const closed = await closedStatuses(api);
						const today = await siteToday(api);
						const wrong = [];
						for (const job of desk) {
							const row = rows.find((item) => item.name === job.name);
							const want = expectedCounts(counts[job.name], closed);
							const got = {
								filled: row.filled,
								active: row.active,
								new: row.new,
								vacancies: row.vacancies,
								days: row.days,
								state: row.state,
								statuses: barCounts(row.statusBar),
							};
							const expected = {
								filled: want.filled,
								active: want.active,
								new: want.new,
								vacancies: job.vacancies || 0,
								days: deskDaysOpen(job, today),
								state: job.status,
								statuses: sorted(want.statuses),
							};
							if (JSON.stringify(got) !== JSON.stringify(expected)) {
								wrong.push(
									`${job.name}: page ${JSON.stringify(
										got
									)} desk ${JSON.stringify(expected)}`
								);
							}
						}
						return wrong.slice(0, 3).join("\n") || `${desk.length} rows`;
					},
					{ timeout: scaleTimeout(90000) }
				)
				.toMatch(/^\d+ rows$/);
		}
	);

	test("J-N21: A new job shows with its numbers, and the list count equals Desk", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("Counts");
		const job = await hiring.createJob({ title: `${term} Seed`, vacancies: 4 });
		const [open, hold, accepted, rejected] = await Promise.all(
			[1, 2, 3, 4].map(() => hiring.createApplicant({ job }))
		);
		await hiring.setApplicantStatus({ applicant: hold, status: "Hold" });
		await hiring.setApplicantStatus({ applicant: accepted, status: "Accepted" });
		await hiring.rejectApplicant({ applicant: rejected });
		expect(open.name).toBeTruthy();

		await jobs.gotoSearch(term);

		const [row] = await jobs.readRows();
		const closed = await closedStatuses(api);
		const want = expectedCounts((await deskApplicants(api, [job.name]))[job.name], closed);
		expect({ filled: row.filled, active: row.active, vacancies: row.vacancies }).toEqual({
			filled: 1,
			active: 2,
			vacancies: 4,
		});
		expect({ filled: want.filled, active: want.active }).toEqual({ filled: 1, active: 2 });
		expect(row.new).toBe(want.new);
		expect(barCounts(row.statusBar)).toEqual({ Open: 1, Hold: 1 });
		// The footer count is Desk's count of the jobs with this title.
		const deskCount = await api.getCount("Job Opening", [["job_title", "like", `%${term}%`]]);
		await expect(jobs.footer).toHaveText(`${deskCount} of ${deskCount}`);
		void page;
	});
});
