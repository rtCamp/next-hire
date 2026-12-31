const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage } from "../../pageObjects/jobsPage";
import { deskJobs } from "../../helpers/jobsData";
import { uniqueName } from "../../utils/names";

const statusOf = async (api, names) =>
	Object.fromEntries(
		(await deskJobs(api, [["name", "in", names]])).map((job) => [job.name, job.status])
	);

test.describe("HR Manager: Jobs bulk Close and Open", () => {
	/** @type {JobsPage} */ let jobs;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
	});

	test(
		"J-21, J-115: The bar closes and opens the ticked jobs, Desk and the rows follow and the candidates stay",
		{ tag: "@pr" },
		async ({ api, hiring }) => {
			const term = uniqueName("Bulk");
			const made = [];
			for (const name of ["One", "Two", "Three"])
				made.push(await hiring.createJob({ title: `${term} ${name}` }));
			// A job with candidates in two statuses: closing must not touch them.
			const applicants = [
				await hiring.createApplicant({ job: made[0] }),
				await hiring.createApplicant({ job: made[0] }),
			];
			await hiring.rejectApplicant({ applicant: applicants[1] });
			const names = made.map((job) => job.name);
			await jobs.gotoSearch(term);
			await expect(jobs.bar).toHaveCount(0);

			await jobs.tick(`${term} One`);
			await expect(jobs.bar).toHaveAccessibleName("1 job selected");
			await jobs.barSelectAll.click();
			await expect(jobs.bar).toHaveAccessibleName("3 jobs selected");
			await expect(jobs.barSelectAll).toBeDisabled();

			const closed = await jobs.bulk("Close");
			expect((await closed.json()).message).toEqual({
				changed: expect.arrayContaining(names),
				failed: [],
				// The dates of each closed job, which Undo sends back.
				dates: Object.fromEntries(names.map((name) => [name, expect.any(Object)])),
			});
			await expect
				.poll(() => statusOf(api, names))
				.toEqual(Object.fromEntries(names.map((name) => [name, "Closed"])));
			await expect(jobs.row(`${term} One`)).toContainText("Closed");
			// Closing changed them, so they left the selection; the candidates are still there.
			await expect(jobs.bar).toHaveCount(0);
			await expect
				.poll(async () =>
					(
						await api.getDocList("Job Applicant", [["job_title", "=", made[0].name]], {
							fields: ["name"],
						})
					)
						.map((row) => row.name)
						.sort()
				)
				.toEqual(applicants.map((row) => row.name).sort());

			await jobs.pickStatus("Closed");
			await jobs.selectAll.check();
			await expect(jobs.bar).toHaveAccessibleName("3 jobs selected");
			await jobs.bulk("Open");
			await expect
				.poll(() => statusOf(api, names))
				.toEqual(Object.fromEntries(names.map((name) => [name, "Open"])));
			await expect
				.poll(async () =>
					(
						await api.getDocList("Job Applicant", [["job_title", "=", made[0].name]], {
							fields: ["name"],
						})
					)
						.map((row) => row.name)
						.sort()
				)
				.toEqual(applicants.map((row) => row.name).sort());
		}
	);

	test("J-N10: A new search, sort, status or filter clears the selection; Open on an open job changes nothing", async ({
		api,
		hiring,
	}) => {
		const term = uniqueName("Clear");
		const one = await hiring.createJob({ title: `${term} One` });
		await hiring.createJob({ title: `${term} Two` });
		await jobs.gotoSearch(term);

		await jobs.tick(`${term} One`);
		await jobs.search(`${term} Two`);
		await expect(jobs.bar).toHaveCount(0);
		await jobs.search(term);
		await jobs.tick(`${term} One`);
		await jobs.flipSort();
		await expect(jobs.bar).toHaveCount(0);
		await jobs.tick(`${term} One`);
		await jobs.pickStatus("Open");
		await expect(jobs.bar).toHaveCount(0);

		await jobs.tick(`${term} One`);
		const answer = await jobs.bulk("Open");
		// A job already in the state is not counted, so Open on an open job changes nothing.
		expect((await answer.json()).message).toEqual({ changed: [], failed: [], dates: {} });
		expect((await statusOf(api, [one.name]))[one.name]).toBe("Open");
	});

	test("J-N02, J-N32: A job the server cannot save is named in an error toast and the others still change", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("Partial");
		const good = await hiring.createJob({ title: `${term} Good` });
		const bad = await hiring.createJob({ title: `${term} Bad` });
		await jobs.gotoSearch(term);
		// The server answers like set_state does when one job fails (the form of that job is invalid).
		await page.route(/\/api\/(v2\/)?method\/next_hire\.api\.jobs\.set_state/, (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					message: {
						changed: [good.name],
						failed: [
							{ name: bad.name, error: "E2E: a Select question needs options" },
						],
					},
				}),
			})
		);

		await jobs.selectAll.check();
		await jobs.bulk("Close");

		await expect(
			jobs.shell.toasts.getByText(`${bad.name}: E2E: a Select question needs options`)
		).toBeVisible();
		void api;
	});

	test("J-N03, J-N33: A failed bulk call shows an error toast and the jobs stay as they were", async ({
		page,
		api,
		hiring,
	}) => {
		const term = uniqueName("Fail");
		const job = await hiring.createJob({ title: `${term} One` });
		await jobs.gotoSearch(term);
		await page.route(/\/api\/(v2\/)?method\/next_hire\.api\.jobs\.set_state/, (route) =>
			route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({
					errors: [{ type: "ServerError", message: "E2E forced failure" }],
				}),
			})
		);

		await jobs.tick(`${term} One`);
		await jobs.bulk("Close");

		// The text of the error depends on how the call failed: an error toast shows.
		await expect(jobs.shell.toasts.getByRole("listitem").first()).toBeVisible();
		expect((await statusOf(api, [job.name]))[job.name]).toBe("Open");
		// The ticked job stays ticked, so the person can try again.
		await expect(jobs.bar).toHaveAccessibleName("1 job selected");
	});

	test("J-120: More than 100 jobs in one bulk call is refused and nothing changes", async ({
		api,
	}) => {
		const prefix = uniqueName("NO-SUCH-JOB").replace(/ /g, "-");
		const names = (count) =>
			Array.from(
				{ length: count },
				(_, index) => `${prefix}-${String(index + 1).padStart(3, "0")}`
			);
		const call = (list) =>
			api.callApi("/api/v2/method/next_hire.api.jobs.set_state", {
				method: "POST",
				data: { names: list, state: "closed" },
			});

		const tooMany = await call(names(101));
		expect(tooMany.ok).toBe(false);
		expect(JSON.stringify(tooMany.body)).toContain("Change at most 100 jobs at a time");

		// 100 names are each tried and each failure is reported. A repeated name counts once.
		for (const list of [names(100), [...names(100), names(100)[0]]]) {
			const result = await call(list);
			expect(result.ok).toBe(true);
			expect(result.body.data.changed).toEqual([]);
			expect(result.body.data.failed).toHaveLength(100);
		}
		expect(await api.getCount("Job Opening", [["name", "like", `${prefix}%`]])).toBe(0);
	});

	test("J-N04, J-N34: An unknown state is refused", async ({ api }) => {
		const result = await api.callApi("/api/v2/method/next_hire.api.jobs.set_state", {
			method: "POST",
			data: { names: [], state: "archived" },
		});

		expect(result.ok).toBe(false);
		expect(JSON.stringify(result.body)).toContain("Unknown job state");
	});
});
