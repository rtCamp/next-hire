const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowJobs } from "../../pageObjects/flowJobs";
import { FlowHome } from "../../pageObjects/flowHome";
import { baseURL } from "../../utils/env";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: routing flows", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test(
		"FL-16: Deep links, wrong addresses and the back button",
		{ tag: "@pr" },
		async ({ page, browser, hiring }) => {
			test.setTimeout(scaleTimeout(150000));
			const jobs = new FlowJobs(page);
			const home = new FlowHome(page);
			const job = await hiring.createJob({});
			const person = await hiring.createApplicant({ job });
			const origin = baseURL();

			await test.step("Logged out: a candidate address goes to the login with redirect-to", async () => {
				// An empty storage state: the browser fixture would apply the role's saved login otherwise.
				const context = await browser.newContext({
					baseURL: origin,
					storageState: { cookies: [], origins: [] },
				});
				const guest = await context.newPage();
				await guest.goto(`/next-hire/candidates/${person.name}`);
				await expect(guest).toHaveURL(/\/login\?redirect-to=/);
				const target = new URL(guest.url()).searchParams.get("redirect-to");
				expect(target).toBe(`/next-hire/candidates/${person.name}`);
				await context.close();
			});

			await test.step("Wrong addresses show a way back", async () => {
				await jobs.shell.goto("/jobs/xyz");
				await expect(
					page.getByText(/not found|could not be opened|cannot be opened/i).first()
				).toBeVisible();
				await expect(
					page
						.getByRole("button", { name: /Back to Jobs/ })
						.or(page.getByRole("link", { name: /Back to Jobs/ }))
				).toBeVisible();
				await jobs.shell.goto("/candidates/xyz");
				await expect(
					page.getByText(/not found|could not be opened|cannot be opened/i).first()
				).toBeVisible();
				await expect(
					page
						.getByRole("button", { name: /Back to Candidates/ })
						.or(page.getByRole("link", { name: /Back to Candidates/ }))
				).toBeVisible();
				await jobs.shell.goto("/foo");
				await expect(page.getByRole("heading", { name: "404" })).toBeVisible();
				await page.getByRole("button", { name: "Return to Home" }).click();
				await expect(home.greeting).toBeVisible();
			});

			await test.step("The app root, with and without the slash, loads Home", async () => {
				for (const path of ["/next-hire", "/next-hire/"]) {
					await page.goto(`${origin}${path}`);
					await expect(home.greeting).toBeVisible();
				}
			});

			await test.step("Capital letters in the address still open the page", async () => {
				await page.goto(`${origin}/next-hire/JOBS`);
				await expect(jobs.listHeading).toBeVisible();
			});

			const urls = [];

			await test.step("Tab, filter and a candidate from the list, then Back and Forward", async () => {
				await jobs.shell.goto(`/jobs/${job.name}`);
				await expect(jobs.jobHeading(job.job_title)).toBeVisible();
				await jobs.shell.waitForLoaded();
				await page.getByRole("tab", { name: "Hiring plan" }).click();
				await expect(page).toHaveURL(/tab=plan/);
				await page.getByRole("tab", { name: /^Candidates/ }).click();
				const search = page.getByRole("textbox", { name: "Search candidates" });
				await search.fill(person.applicant_name);
				await expect(page).toHaveURL(/q=/);
				urls.push(page.url());
				await page.getByRole("link", { name: person.applicant_name }).first().click();
				await expect(page).toHaveURL(new RegExp(`/candidates/${person.name}`));
				urls.push(page.url());

				await page.goBack();
				await expect(page).toHaveURL(urls[0]);
				await expect(search).toHaveValue(person.applicant_name);
				await expect(page.getByRole("tab", { name: /^Candidates/ })).toHaveAttribute(
					"aria-selected",
					"true"
				);

				await page.goForward();
				await expect(page).toHaveURL(urls[1]);
				await expect(
					page.getByRole("heading", { name: person.applicant_name, level: 1 })
				).toBeVisible();
			});

			await test.step("Back twice leaves the filtered view and does not loop", async () => {
				await page.goBack();
				await expect(page).toHaveURL(urls[0]);
				await page.goBack();
				await expect(page).not.toHaveURL(urls[0]);
				await expect(page).not.toHaveURL(urls[1]);
			});
		}
	);
});
