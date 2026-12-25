const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import { seedJobWith } from "../../helpers/jobViewData";
import { uniqueEmail, uniqueName } from "../../utils/names";

/** The Job Applicants Desk holds for an email, tracked so they are deleted when the test ends. */
const applicantsWith = (seed, email) =>
	seed.trackWhere("Job Applicant", [["email_id", "=", email]], {
		fields: ["name", "job_title", "status", "custom_nh_stage"],
	});

test.describe("HR User: Job page, Add candidate", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-87: Add a candidate: the email must look valid", async ({ page, hiring, api }) => {
		// The form keeps the button off but writes no reason (AddCandidateDialog.vue has no message).
		test.fail(true, "B-NEW-JP1: Add candidate gives no reason when the email is not valid");
		const { job } = await seedJobWith(hiring, 0);
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first: uniqueName("Val"), email: "not-an-email" });
		await jobPage.addDialog.getByRole("textbox", { name: "Phone", exact: true }).focus();

		await expect(jobPage.addSubmit).toBeDisabled();
		await expect(jobPage.addAnother).toBeDisabled();
		// The person must be told why the button is off.
		await expect(jobPage.addDialog.getByText(/valid email/i)).toBeVisible();
		expect(await api.getDocList("Job Applicant", [["job_title", "=", job.name]])).toEqual([]);
	});

	test("JP-88: Add a candidate from the form: Desk and the job tiles", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const masters = await hiring.masters();
		const { job } = await seedJobWith(hiring, 0);
		const jobPage = new JobPage(page);
		const first = uniqueName("Val");
		const email = uniqueEmail("val-one");
		await jobPage.goto(job.name);
		await jobPage.candidatesReady();
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first, email });
		await jobPage.addSubmit.click();
		await expect(jobPage.addDialog).toBeHidden();

		const rows = await applicantsWith(seed, email);
		expect(rows).toHaveLength(1);
		// First stage of the job, status Open.
		expect(rows[0]).toMatchObject({
			job_title: job.name,
			status: "Open",
			custom_nh_stage: masters.stages.applied,
		});
		await expect(jobPage.card_("Open", first)).toBeVisible();
		await expect(jobPage.columnCount("Open")).toHaveText("1");
		await expect.poll(async () => (await jobPage.tileNumbers()).active).toBe(1);
		expect((await jobPage.tileNumbers()).tabCount).toBe(1);
		expect(await api.getCount("Job Applicant", [["job_title", "=", job.name]])).toBe(1);
	});

	test("JP-89: Add a candidate: the same email twice on one job", async ({
		page,
		hiring,
		api,
	}) => {
		const { job, people } = await seedJobWith(hiring, 1);
		const email = people[0].email_id;
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first: uniqueName("Dup"), email });
		await jobPage.addSubmit.click();

		await expect(jobPage.shell.toast(`${email} is already in this job.`)).toBeVisible();
		expect(
			await api.getCount("Job Applicant", [
				["job_title", "=", job.name],
				["email_id", "=", email],
			])
		).toBe(1);
		expect(await api.getCount("Job Applicant", [["job_title", "=", job.name]])).toBe(1);
	});

	test("JP-90: Add a candidate: the same email on another job", async ({
		page,
		hiring,
		seed,
	}) => {
		const { job: first, people } = await seedJobWith(hiring, 1);
		const { job } = await seedJobWith(hiring, 0);
		const email = people[0].email_id;
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await jobPage.candidatesReady();
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first: uniqueName("Other job"), email });
		await jobPage.addSubmit.click();
		await expect(jobPage.addDialog).toBeHidden();

		// The email is skipped only when it is already on the same job: this one has two records now.
		await expect
			.poll(async () =>
				(await applicantsWith(seed, email)).map((row) => row.job_title).sort()
			)
			.toEqual([first.name, job.name].sort());
	});

	test("JP-91: Add a candidate: a phone with letters", async ({ page, hiring, api }) => {
		const { job } = await seedJobWith(hiring, 0);
		const email = uniqueEmail("phone");
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first: uniqueName("Phone"), email, phone: "abc-123" });
		await jobPage.addAnother.click();

		await expect(jobPage.shell.toast("abc-123 is not a valid Phone Number")).toBeVisible();
		expect(await api.getDocList("Job Applicant", [["email_id", "=", email]])).toEqual([]);
	});

	test("JP-N05: Two quick clicks on Add candidate make one candidate", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const { job } = await seedJobWith(hiring, 0);
		const email = uniqueEmail("twice");
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first: uniqueName("Twice"), email });
		await jobPage.addSubmit.dblclick();
		await expect(jobPage.addDialog).toBeHidden();

		await expect.poll(async () => (await applicantsWith(seed, email)).length).toBe(1);
		expect(await api.getCount("Job Applicant", [["job_title", "=", job.name]])).toBe(1);
	});

	test("JP-N07: A first name of only spaces cannot be added", async ({ page, hiring, api }) => {
		const { job } = await seedJobWith(hiring, 0);
		const email = uniqueEmail("blank");
		const jobPage = new JobPage(page);
		await jobPage.goto(job.name);
		await jobPage.openAddDialog();

		await jobPage.fillAdd({ first: "   ", email });
		await expect(jobPage.addSubmit).toBeDisabled();
		await expect(jobPage.addAnother).toBeDisabled();
		expect(await api.getDocList("Job Applicant", [["email_id", "=", email]])).toEqual([]);
	});
});
