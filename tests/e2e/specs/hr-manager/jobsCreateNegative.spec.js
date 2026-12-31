const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage } from "../../pageObjects/jobsPage";
import { pickableDesignation, siteHasApp } from "../../helpers/jobsData";
import { uniqueName } from "../../utils/names";
import { siteDate } from "../../utils/dateUtils";

/** Opens Create job, fills a valid job and returns the page object, the title and the designation. */
const openForm = async (jobs, api, title) => {
	const designation = await pickableDesignation(api);
	await jobs.goto();
	await jobs.createButton.click();
	await jobs.dialog.waitForForm();
	return { designation, title };
};

test.describe("HR Manager: Create job refusals and edge cases", () => {
	/** @type {JobsPage} */ let jobs;
	/** @type {import("../../pageObjects/jobsFormDialog").JobsFormDialog} */ let form;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
		form = jobs.dialog;
	});

	/** The Desk records whose title carries `term`: they are tracked, so they are deleted at the end. */
	const jobsOf = (seed, term) =>
		seed.trackWhere("Job Opening", [["job_title", "like", `%${term}%`]], {
			fields: ["name", "job_title"],
		});

	test("J-100, J-66: Closes On in the past is refused and no job is made", async ({
		page,
		api,
		seed,
	}) => {
		const term = uniqueName("Past");
		const { designation } = await openForm(jobs, api, term);
		await form.fillValid({
			title: term,
			designation: designation.name,
			template: "E2E Pipeline",
		});
		await form.tab("Details").click();
		await form.closesOn.fill(siteDate(await api.getSiteTimeZone(), -10));
		await form.closesOn.press("Enter");

		const answer = await form.submit();

		expect(answer.ok()).toBe(false);
		await expect(jobs.shell.toasts.getByRole("listitem").first()).toBeVisible();
		await expect(form.root).toBeVisible();
		expect(await jobsOf(seed, term)).toEqual([]);
		void page;
	});

	test(
		"J-101: A spaces-only title keeps Create job off; a 386 character title is refused and nothing is made",
		{ tag: "@pr" },
		async ({ api, seed }) => {
			const term = uniqueName("Long");
			const { designation } = await openForm(jobs, api, term);
			await form.titleBox.fill("   ");
			await form.pickDesignation(designation.name);
			await form.pickTemplate("E2E Pipeline");
			await expect(form.createButton).toBeDisabled();

			await form.tab("Details").click();
			await form.titleBox.fill(`${term} ${"x".repeat(386 - term.length - 1)}`);
			const answer = await form.submit();

			expect(answer.ok()).toBe(false);
			await expect(jobs.shell.toasts.getByRole("listitem").first()).toBeVisible();
			expect(await jobsOf(seed, term)).toEqual([]);
		}
	);

	test("J-82: A job with no stage is refused with a message that names the Stages tab", async ({
		api,
		seed,
	}) => {
		// The refusal is made by the careers app, not by Next Hire: a site without it saves the job.
		test.skip(
			!(await siteHasApp(api, "careers")),
			"the no-stage refusal comes from the careers app, which this site lacks"
		);
		const term = uniqueName("NoStage");
		const { designation } = await openForm(jobs, api, term);
		await form.titleBox.fill(term);
		await form.pickDesignation(designation.name);

		const answer = await form.submit();

		expect(answer.ok()).toBe(false);
		await expect(
			jobs.shell.toasts.getByText("Add at least one stage in the Stages tab.")
		).toBeVisible();
		expect(await jobsOf(seed, term)).toEqual([]);
	});

	test("J-N05, J-N35: A second job with the same title is refused and the first stays", async ({
		api,
		seed,
		hiring,
	}) => {
		const term = uniqueName("Twice");
		const first = await hiring.createJob({ title: term });
		const { designation } = await openForm(jobs, api, term);
		await form.fillValid({
			title: term,
			designation: designation.name,
			template: "E2E Pipeline",
		});

		const answer = await form.submit();

		expect(answer.ok()).toBe(false);
		await expect(jobs.shell.toasts.getByRole("listitem").first()).toBeVisible();
		expect(await answer.text()).toContain("already");
		expect((await jobsOf(seed, term)).map((job) => job.name)).toEqual([first.name]);
	});

	test("J-N06, J-N36: Outer spaces of the title are dropped when the job is saved", async ({
		page,
		api,
		seed,
	}) => {
		const term = uniqueName("Spaces");
		const { designation } = await openForm(jobs, api, term);
		await form.fillValid({
			title: `  ${term}  `,
			designation: designation.name,
			template: "E2E Pipeline",
		});

		await form.submit();
		// The job is renamed after it is saved (its name follows its title), so look it up by its title:
		// Desk ends with one job whose title is exactly the typed one, with no outer spaces.
		await expect
			.poll(async () => (await jobsOf(seed, term)).map((job) => job.job_title))
			.toEqual([term]);
		await expect(page).toHaveURL(/\/next-hire\/jobs\/[^/]+$/);
	});

	test(
		"J-N07, J-N37: A double click on Create job makes one job",
		{ tag: "@pr" },
		async ({ api, seed }) => {
			const term = uniqueName("Double");
			const { designation } = await openForm(jobs, api, term);
			await form.fillValid({
				title: term,
				designation: designation.name,
				template: "E2E Pipeline",
			});

			await form.createButton.dblclick();
			await expect.poll(async () => (await jobsOf(seed, term)).length).toBeGreaterThan(0);

			expect(await jobsOf(seed, term)).toHaveLength(1);
		}
	);

	test("J-N08, J-N38: A failed Create job request shows an error toast and keeps the form as it was", async ({
		page,
		api,
		seed,
	}) => {
		const term = uniqueName("Broken");
		const { designation } = await openForm(jobs, api, term);
		await form.fillValid({
			title: term,
			designation: designation.name,
			template: "E2E Pipeline",
		});
		await page.route(/\/api\/(v2\/)?method\/next_hire\.api\.jobs\.create_job/, (route) =>
			route.fulfill({
				status: 500,
				contentType: "application/json",
				body: JSON.stringify({
					errors: [{ type: "ServerError", message: "E2E forced failure" }],
				}),
			})
		);

		await form.createButton.click();

		// The text of the error depends on how the call failed: an error toast shows.
		await expect(jobs.shell.toasts.getByRole("listitem").first()).toBeVisible();
		await form.tab("Details").click();
		await expect(form.titleBox).toHaveValue(term);
		await expect(form.createButton).toBeEnabled();
		expect(await jobsOf(seed, term)).toEqual([]);
	});
});
