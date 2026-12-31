const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsFormDialog } from "../../pageObjects/jobsFormDialog";
import { AppShell } from "../../pageObjects/appShell";
import { uniqueName } from "../../utils/names";

test.describe("HR User: Edit job from a listed job", () => {
	test.beforeEach(async () => {
		await allure.story("Jobs");
	});

	test("J-70: Priority, Summary and Description are saved; a question without a name blocks Save until it is removed", async ({
		page,
		api,
		hiring,
	}) => {
		const job = await hiring.createJob({ title: uniqueName("Edit"), priority: "High" });
		const form = new JobsFormDialog(page, "Edit job");
		await new AppShell(page).goto(`/jobs/${job.name}`);
		await page.getByRole("button", { name: "Edit", exact: true }).click();
		await form.titleBox.waitFor();

		await form.pickPriority("Low");
		await form.tab("Description").click();
		await form.summary.fill("E2E edited summary");
		await form.typeInto(form.description, "E2E edited description");
		await form.tab("Application form").click();
		await form.addQuestionButton.click();
		// An empty question cannot be saved: the footer says so and Save stays off.
		await expect(form.hint).toHaveText("Question 1: The question needs a name.");
		await expect(form.saveButton).toBeDisabled();
		await form.root.getByRole("button", { name: "Actions for question 1" }).click();
		await page.getByRole("menuitem", { name: "Remove" }).click();
		await expect(form.saveButton).toBeEnabled();

		const answered = page.waitForResponse((response) =>
			response.url().includes("jobs.update_job")
		);
		await form.saveButton.click();
		expect((await answered).ok()).toBe(true);

		await expect(form.root).toHaveCount(0);
		const doc = await api.getDocument("Job Opening", job.name);
		expect([doc.custom_nh_priority, doc.custom_nh_summary]).toEqual([
			"Low",
			"E2E edited summary",
		]);
		expect(doc.description).toContain("E2E edited description");
		expect(doc.custom_nh_application_form ?? []).toEqual([]);
	});
});
