const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateEvaluationPage } from "../../pageObjects/candidateEvaluationPage";
import { uniqueName } from "../../utils/names";

test.describe("Interviewer: Move to stage and concurrent edits", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate page");
	});

	test("C-92: Move to stage as Interviewer", async ({ page, hiring, api, seed }) => {
		const masters = await hiring.masters();
		// The second stage has a candidate email, so the move asks about the stage emails.
		const template = await seed.create(
			"Email Template",
			{ name: uniqueName("Stage mail"), subject: "E2E stage mail", response: "<p>E2E</p>" },
			{ role: "hr-manager" }
		);
		const job = await hiring.createJob({
			stages: [
				{ stage: masters.stages.applied },
				{ stage: masters.stages.screening, candidate_email_template: template.name },
			],
		});
		const applicant = await hiring.createApplicant({ job });
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await candidate.moveToStage.click();
		await candidate.stageItem(masters.stages.screening).click();

		// The ask appears; without emails the candidate moves.
		const ask = page.getByRole("dialog", { name: "Send the stage emails?" });
		await expect(ask).toContainText(`${masters.stages.screening} has email templates`);
		await ask.getByRole("button", { name: "Move without emails" }).click();
		await expect
			.poll(
				async () =>
					(
						await api.as("hr-manager").getDocument("Job Applicant", applicant.name)
					).custom_nh_stage
			)
			.toBe(masters.stages.screening);
	});

	test("C-127: Another user changes a different field while the page is open: both changes are kept", async ({
		page,
		hiring,
		api,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await api.as("hr-manager").updateDocument("Job Applicant", applicant.name, {
			custom_nh_current_company: "E2E Concurrent Co",
		});
		await candidate.profile
			.getByRole("textbox", { name: "Current title" })
			.fill("E2E Stale Title");
		await candidate.profile.getByRole("textbox", { name: "Current title" }).blur();
		await expect
			.poll(
				async () =>
					(
						await api.as("hr-manager").getDocument("Job Applicant", applicant.name)
					).custom_nh_current_title
			)
			.toBe("E2E Stale Title");
		const desk = await api.as("hr-manager").getDocument("Job Applicant", applicant.name);
		expect(desk.custom_nh_current_company).toBe("E2E Concurrent Co");
	});

	test("C-128: Another user changes the same field while the page is open", async ({
		page,
		hiring,
		api,
	}) => {
		test.fixme(
			true,
			"Q-C17: should the page warn when a field was changed by someone else since it was opened?"
		);
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await api.as("hr-manager").updateDocument("Job Applicant", applicant.name, {
			custom_nh_current_title: "E2E Remote Title",
		});
		await candidate.profile
			.getByRole("textbox", { name: "Current title" })
			.fill("E2E Local Title");
		await candidate.profile.getByRole("textbox", { name: "Current title" }).blur();
		// Current behaviour: the last save wins. The team decides whether a warning is wanted.
		await expect
			.poll(
				async () =>
					(
						await api.as("hr-manager").getDocument("Job Applicant", applicant.name)
					).custom_nh_current_title
			)
			.toBe("E2E Local Title");
	});

	test("C-206: Download resume (a resume file): the file name equals the record", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		const file = await seed.create(
			"File",
			{
				file_name: "e2e-resume.txt",
				content: "E2E resume text",
				attached_to_doctype: "Job Applicant",
				attached_to_name: applicant.name,
				is_private: 1,
			},
			{ role: "hr-manager" }
		);
		await api
			.as("hr-manager")
			.updateDocument("Job Applicant", applicant.name, { resume_attachment: file.file_url });
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await page.getByRole("button", { name: "More actions" }).click();
		const downloading = page.waitForEvent("download");
		await page.getByRole("menuitem", { name: "Download resume" }).click();
		const download = await downloading;
		// The menu starts the download of the record's file under its own name.
		expect(download.suggestedFilename()).toBe(file.file_url.split("/").pop());
		expect(new URL(download.url()).pathname).toBe(decodeURI(file.file_url));
	});

	test("C-207: Download resume (a resume link): the link opens in a new tab and is not downloaded", async ({
		page,
		hiring,
		api,
	}) => {
		const link = "https://example.com/e2e-resume-link";
		const job = await hiring.createJob();
		const applicant = await hiring.createApplicant({ job });
		await api
			.as("hr-manager")
			.updateDocument("Job Applicant", applicant.name, { resume_link: link });
		// The other site is stubbed: nothing leaves the test.
		await page
			.context()
			.route("https://example.com/**", (route) =>
				route.fulfill({ status: 200, contentType: "text/html", body: "<p>E2E resume</p>" })
			);
		const downloads = [];
		page.on("download", (item) => downloads.push(item.url()));
		const candidate = new CandidateEvaluationPage(page);
		await candidate.goto(applicant.name, "overview");
		await page.getByRole("button", { name: "More actions" }).click();
		const opening = page.waitForEvent("popup");
		await page.getByRole("menuitem", { name: "Download resume" }).click();
		const popup = await opening;
		await popup.waitForLoadState("domcontentloaded");
		expect(popup.url()).toBe(link);
		expect(downloads).toEqual([]);
	});
});
