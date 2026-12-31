const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { seedJobWith } from "../../helpers/jobViewData";
import {
	cardOpensCandidate,
	darkModeReadable,
	keyboardOrder,
	previousAndNext,
	tilesOnEveryJob,
} from "../../helpers/jobViewDataMore";

test.describe("HR Manager: Job page tabs, keyboard and look", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-05: Tabs keep their place in the URL", async ({ page, hiring }) => {
		const { job } = await seedJobWith(hiring, 1);
		const jobPage = new JobPage(page);
		const selected = (tab) =>
			expect(jobPage.tabs[tab]).toHaveAttribute("aria-selected", "true");

		await jobPage.goto(job.name, { tab: "plan" });
		await selected("plan");
		await expect(jobPage.stagesTable).toBeVisible();
		await jobPage.goto(job.name, { tab: "posting" });
		await selected("posting");
		await expect(page.getByRole("heading", { name: "Job description" })).toBeVisible();
		// An old ?tab=team link opens the default tab.
		await jobPage.goto(job.name, { tab: "team" });
		await selected("candidates");

		// A click on a tab writes it to the URL, and the default tab leaves it out.
		await jobPage.tabs.plan.click();
		await expect(page).toHaveURL(/tab=plan/);
		await jobPage.tabs.candidates.click();
		await expect(page).not.toHaveURL(/tab=/);

		// ?edit=stages opens the job form on Stages for a user who can write the job, then leaves the URL.
		await jobPage.shell.goto(`/jobs/${job.name}?edit=stages`);
		const dialog = page.getByRole("dialog");
		await expect(dialog.getByRole("tab", { name: "Stages" })).toHaveAttribute(
			"aria-selected",
			"true"
		);
		await expect(page).not.toHaveURL(/edit=/);
	});

	test("JP-18, JP-85: Keyboard: Tab order and focus ring on the Job page", async ({
		page,
		hiring,
	}) => {
		await keyboardOrder({ page, hiring }, 38);
	});

	test("JP-21: Dark mode", darkModeReadable);

	test("JP-32: A card opens the candidate", cardOpensCandidate);

	test("JP-107: Previous and Next candidate from the Job page board", previousAndNext);

	test(
		"JP-98: The four tiles equal Desk on all jobs (HR Manager)",
		{ tag: ["@readonly", "@pr"] },
		async ({ api }) => {
			test.setTimeout(600000);
			await tilesOnEveryJob({ api });
		}
	);
});
