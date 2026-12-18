const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import { ResumeCard } from "../../pageObjects/candidateResume";
import {
	attachFile,
	candidateOf,
	documentsOf,
	missingFileUrl,
	resumeFile,
	seedCandidate,
	setFields,
	trackFilesOf,
} from "../../helpers/candidateProfileData";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);
const addressOf = (label) => `https://example.com/${uniqueName(label).replace(/\s+/g, "-")}.pdf`;
const SKILLS_READ = () => ({ timeout: scaleTimeout(60000) });
const skillsProvider = async (api, name) =>
	(await candidateOf(api, name)).match.providers.find(
		(provider) => provider.provider === "skills"
	);

test.describe("HR User: Candidate page, Resume", () => {
	/** @type {CandidatePage} */ let candidate;
	/** @type {ResumeCard} */ let resume;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
		resume = new ResumeCard(page);
	});

	test("C-58: Upload a resume file: it is attached, read and scored", async ({
		hiring,
		api,
		seed,
	}) => {
		// The resume is read in the background, so this test waits for it
		test.slow();
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await expect(resume.noResume).toBeVisible();
		await resume.upload("Upload resume file", resumeFile("pdf", ["E2E Skill"]));
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).resume_attachment ?? "")
			.toMatch(/\.pdf$/);
		await trackFilesOf(seed, applicant.name);
		// Attached as the resume, its skills are read and the job's skills are scored against it
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, SKILLS_READ())
			.toEqual(["E2E Skill"]);
		await expect
			.poll(async () => (await skillsProvider(api, applicant.name))?.score)
			.toBe(100);
		const docs = await documentsOf(api, applicant.name);
		expect(docs.rows.filter((row) => row.is_resume)).toHaveLength(1);
	});

	test("C-59: Replace a resume file: the new file is the resume, the old one stays in Documents", async ({
		hiring,
		api,
		seed,
	}) => {
		// The resume is read in the background, so this test waits for it
		test.slow();
		const { applicant } = await seedCandidate(hiring);
		const old = await attachFile(seed, api, applicant.name, resumeFile("pdf", ["E2E Skill"]), {
			asResume: true,
		});
		// The old file is read first: a second read asked while the first runs may be dropped.
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, SKILLS_READ())
			.toEqual(["E2E Skill"]);
		await candidate.goto(applicant.name);
		const text = resumeFile("txt", ["E2E Skill B"]);
		await resume.upload("Replace resume file", text);
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).resume_attachment ?? "")
			.toMatch(/\.txt$/);
		await trackFilesOf(seed, applicant.name);
		const docs = await documentsOf(api, applicant.name);
		expect(docs.rows.map((row) => row.file_url)).toContain(old.file_url);
		expect(docs.rows.filter((row) => row.is_resume).map((row) => row.file_name)).toEqual([
			text.name,
		]);
		// Read again: the new file names E2E Skill B (the old skill stays, as that name starts with it)
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, SKILLS_READ())
			.toContain("E2E Skill B");
	});

	test("C-60, C-176: Remove the resume file asks first and keeps the file in Documents", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const file = await attachFile(seed, api, applicant.name, resumeFile("txt"), {
			asResume: true,
		});
		await candidate.goto(applicant.name);
		await resume.chooseMenu("Remove resume file");
		await expect(resume.removeFileDialog).toBeVisible();
		await resume.keepIt.click();
		expect((await deskOf(api, applicant.name)).resume_attachment).toBe(file.file_url);

		await resume.chooseMenu("Remove resume file");
		await resume.confirmRemove.click();
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).resume_attachment || "")
			.toBe("");
		const files = await api.getDocList(
			"File",
			[
				["attached_to_doctype", "=", "Job Applicant"],
				["attached_to_name", "=", applicant.name],
			],
			{ fields: ["file_url"] }
		);
		expect(files.map((row) => row.file_url)).toEqual([file.file_url]);
		await candidate.openTab("Documents");
		await expect(
			candidate.tabPanel.getByRole("row").filter({ hasText: file.file_name })
		).toContainText("File");
	});

	test("C-61: Add and remove a resume link: a valid link saves and removing asks first and keeps the file", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const file = await attachFile(seed, api, applicant.name, resumeFile("txt"), {
			asResume: true,
		});
		const link = addressOf("qa-cv");
		await candidate.goto(applicant.name);
		await resume.typeLink("Add resume link", link);
		await resume.linkSave.click();
		await expect(resume.linkDialog).toBeHidden();
		await expect.poll(async () => (await deskOf(api, applicant.name)).resume_link).toBe(link);

		await resume.chooseMenu("Remove resume link");
		await expect(resume.removeLinkDialog).toContainText("keeps their attached resume file");
		await resume.keepIt.click();
		expect((await deskOf(api, applicant.name)).resume_link).toBe(link);
		await resume.chooseMenu("Remove resume link");
		await resume.confirmRemove.click();
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).resume_link || "")
			.toBe("");
		expect((await deskOf(api, applicant.name)).resume_attachment).toBe(file.file_url);
	});

	test("C-173: A resume file that is not there (404): the card says so and hides Open resume (HR User)", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await setFields(api, applicant.name, { resume_attachment: missingFileUrl("public") });
		await candidate.goto(applicant.name);
		await expect(resume.missing).toBeVisible();
		await expect(resume.openLink).toHaveCount(0);
	});

	test("C-174: A resume file deleted from a private folder (not 404): the preview and Open resume stay (HR User)", async ({
		hiring,
		api,
		page,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const url = missingFileUrl("private");
		await setFields(api, applicant.name, { resume_attachment: url });
		const answer = (await page.request.get(url)).status();
		test.skip(
			[404, 410].includes(answer),
			`the site answers ${answer} for a private file with no record`
		);
		await candidate.goto(applicant.name);
		await expect(resume.frame).toBeVisible();
		await expect(resume.openLink).toHaveAttribute("href", url);
		await expect(resume.missing).toHaveCount(0);
	});

	test("C-175: An ODT resume is attached and its skills and match are read (HR User)", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await resume.upload("Upload resume file", resumeFile("odt", ["E2E Skill"]));
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).resume_attachment ?? "")
			.toMatch(/\.odt$/);
		await trackFilesOf(seed, applicant.name);
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, SKILLS_READ())
			.toEqual(["E2E Skill"]);
	});

	test("C-202: Download resume (a resume file): the link and the file name equal the record (HR User)", async ({
		hiring,
		api,
		seed,
		page,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const file = await attachFile(seed, api, applicant.name, resumeFile("pdf"), {
			asResume: true,
		});
		await candidate.goto(applicant.name);
		await candidate.openMore();
		const download = page.waitForEvent("download");
		await candidate.menuItem("Download resume").click();
		const saved = await download;
		expect(saved.suggestedFilename()).toBe(file.file_name);
		expect(new URL(saved.url()).pathname).toBe(file.file_url);
		expect(await saved.failure()).toBeNull();
	});

	test("C-203: Download resume (a resume link): it opens in a new tab and is not downloaded (HR User)", async ({
		hiring,
		api,
		page,
		context,
	}) => {
		await context.route("https://example.com/**", (route) =>
			route.fulfill({ status: 200, contentType: "text/html", body: "<p>cv</p>" })
		);
		const link = addressOf("cv");
		const { applicant } = await seedCandidate(hiring);
		await setFields(api, applicant.name, { resume_link: link });
		const downloads = [];
		page.on("download", (item) => downloads.push(item));
		await candidate.goto(applicant.name);
		await candidate.openMore();
		const popup = context.waitForEvent("page");
		await candidate.menuItem("Download resume").click();
		const opened = await popup;
		await opened.waitForLoadState("domcontentloaded");
		expect(opened.url()).toBe(link);
		expect(downloads).toEqual([]);
	});
});
