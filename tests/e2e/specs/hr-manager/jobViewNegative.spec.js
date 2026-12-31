const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { seedJobWith } from "../../helpers/jobViewData";
import { uniqueEmail, uniqueName } from "../../utils/names";

test.describe("HR Manager: Job page, negative and edge cases", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-N02: A hand-edited address falls back to the default tab and view", async ({
		page,
		hiring,
	}) => {
		const { job } = await seedJobWith(hiring, 1);
		const jobPage = new JobPage(page);

		await jobPage.goto(job.name, { tab: "nope", view: "sideways", sort: "nothing" });
		await expect(jobPage.tabs.candidates).toHaveAttribute("aria-selected", "true");
		await expect(jobPage.viewBoard).toBeChecked();
		await expect(jobPage.cards("Open")).toHaveCount(1);
		await expect(jobPage.sortButton).toHaveText("Last Updated On");
	});

	test("JP-N03: A search with a wildcard or markup finds nobody and shows no error", async ({
		page,
		hiring,
	}) => {
		const { job } = await seedJobWith(hiring, 2);
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name, { view: "list" });
		await expect(jobPage.listRows).toHaveCount(2);

		// "%" and "_" are wildcards of a LIKE search: a name has neither, so nothing may match.
		for (const text of ["%", "_", "<b>x</b>", "'; drop table --"]) {
			await jobPage.search.fill(text);
			await expect(page.getByText("No candidate matches this search.")).toBeVisible();
			await expect(jobPage.listRows).toHaveCount(0);
		}
		// Only spaces is not a search: every active candidate shows.
		await jobPage.search.fill("   ");
		await expect(jobPage.listRows).toHaveCount(2);
		await expect(jobPage.shell.toasts.getByRole("listitem")).toHaveCount(0);
	});

	test("JP-N04: A closed job takes no new candidate, even from the API", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const { job } = await seedJobWith(hiring, 1);
		await hiring.setJobStatus({ job, status: "Closed" });
		const email = uniqueEmail("closed");
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await expect(jobPage.addCandidateButton).toBeDisabled();

		const result = await api.callApi("/api/resource/Job%20Applicant", {
			method: "POST",
			data: { applicant_name: uniqueName("Closed"), email_id: email, job_title: job.name },
		});
		// Tracked first: if the site wrongly took it, the test still cleans up.
		await seed.trackWhere("Job Applicant", [["email_id", "=", email]]);
		expect(result.ok).toBe(false);
		expect(JSON.stringify(result.body)).toMatch(/closed Job Opening/i);
	});

	test("JP-N06: A candidate name with markup shows as text on the board", async ({
		page,
		hiring,
		api,
	}) => {
		const { job } = await seedJobWith(hiring, 0);
		const person = await hiring.createApplicant({
			job,
			name: uniqueName('<i>Ita</i> & "Q" Co'),
		});
		const stored = (await api.getDocument("Job Applicant", person.name)).applicant_name;
		const jobPage = new JobPage(page);

		await jobPage.goto(job.name);
		await jobPage.candidatesReady();

		await expect(jobPage.card_("Open", stored)).toBeVisible();
		// No element was made from the markup.
		await expect(jobPage.cardBox("Open", stored).locator("i")).toHaveCount(0);
	});
});
