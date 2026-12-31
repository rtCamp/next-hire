const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage } from "../../pageObjects/jobsPage";
import { pickableDesignation, siteHasApp } from "../../helpers/jobsData";
import { uniqueName } from "../../utils/names";

/** Opens Create job, fills a valid job and returns the page object, the title and the designation. */
const openForm = async (jobs, api, title) => {
	const designation = await pickableDesignation(api);
	await jobs.goto();
	await jobs.createButton.click();
	await jobs.dialog.waitForForm();
	return { designation, title };
};

test.describe("HR User: Create job refusals and edge cases", () => {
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

	test("J-55: A spaces-only title keeps Create job off; a 386 character title is refused and nothing is made", async ({
		api,
		seed,
	}) => {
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
	});

	test("J-29, J-67, J-84: A job with no stage is refused with a message that names the Stages tab", async ({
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
});
