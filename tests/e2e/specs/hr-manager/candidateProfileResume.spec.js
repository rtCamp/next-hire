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
const READ_WAIT = () => ({ timeout: scaleTimeout(60000) });

test.describe("HR Manager: Candidate page, Resume", () => {
	/** @type {CandidatePage} */ let candidate;
	/** @type {ResumeCard} */ let resume;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
		resume = new ResumeCard(page);
	});

	test("C-34: Resume menu offers upload and link, and only http or https links are accepted", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await expect(resume.noResume).toBeVisible();
		expect(await resume.menuEntries()).toEqual(["Upload resume file", "Add resume link"]);

		for (const bad of ["ftp://example.com/cv", "example.com/cv", "not a link"]) {
			await resume.typeLink("Add resume link", bad);
			await expect(resume.linkSave).toBeDisabled();
			await resume.linkCancel.click();
		}
		await resume.typeLink("Add resume link", "http://example.com/cv");
		await expect(resume.linkSave).toBeEnabled();
		await resume.linkCancel.click();
		expect((await deskOf(api, applicant.name)).resume_link || "").toBe("");

		// With a file and a link every entry shows
		await attachFile(seed, api, applicant.name, resumeFile("txt"), { asResume: true });
		await setFields(api, applicant.name, { resume_link: addressOf("cv") });
		await candidate.reload();
		expect(await resume.menuEntries()).toEqual([
			"Replace resume file",
			"Edit resume link",
			"Remove resume file",
			"Remove resume link",
		]);
	});

	test("C-158: Resume link: an unsafe link cannot be saved", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		for (const unsafe of [
			"javascript:alert(1)",
			"data:text/html,<b>x</b>",
			"vbscript:msgbox(1)",
		]) {
			await resume.typeLink("Add resume link", unsafe);
			await expect(resume.linkSave).toBeDisabled();
			await resume.linkCancel.click();
		}
		expect((await deskOf(api, applicant.name)).resume_link || "").toBe("");
	});

	test("C-159: Resume link: a Google Drive link is saved and the card shows it", async ({
		hiring,
		api,
		page,
	}) => {
		// The Google preview is not fetched from the test: only the address of the frame is checked
		await page.route("https://drive.google.com/**", (route) =>
			route.fulfill({ status: 200, contentType: "text/html", body: "<p>preview</p>" })
		);
		const id = uniqueName("drive").replace(/[^A-Za-z0-9]/g, "");
		const link = `https://drive.google.com/file/d/${id}/view`;
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await resume.typeLink("Add resume link", link);
		await resume.linkSave.click();
		await expect(resume.linkDialog).toBeHidden();

		await expect.poll(async () => (await deskOf(api, applicant.name)).resume_link).toBe(link);
		await expect(resume.linkNote).toBeVisible();
		await expect(resume.frame).toHaveAttribute(
			"src",
			`https://drive.google.com/file/d/${id}/preview`
		);
		await expect(resume.openLink).toHaveAttribute("href", link);
	});

	test(
		"C-66: Resume: upload, replace, remove the file, add and remove a link (HR Manager)",
		{ tag: "@pr" },
		async ({ hiring, api, seed }) => {
			// The resume is read in the background, so this test waits for it
			test.slow();
			const { applicant } = await seedCandidate(hiring);
			await candidate.goto(applicant.name);

			// A save is answered by frappe.client.set_value; a reload before that would cut it off.
			const savedAnswer = () =>
				candidate.page.waitForResponse((res) =>
					res.url().includes("frappe.client.set_value")
				);

			// What the saved resume link is after a reload: the Open resume link's address, or "" when there is none.
			const savedResumeLink = async () => {
				await candidate.goto(applicant.name);
				return resume.openLink.evaluateAll(
					(links) => links[0]?.getAttribute("href") ?? ""
				);
			};

			// Upload a PDF: after a reload the card links to it, its skills show in the panel and its row is the resume
			const pdf = resumeFile("pdf", ["E2E Skill"]);
			await Promise.all([savedAnswer(), resume.upload("Upload resume file", pdf)]);
			await expect.poll(savedResumeLink, READ_WAIT()).toMatch(/\.pdf$/);
			await trackFilesOf(seed, applicant.name);
			await expect
				.poll(async () => {
					await candidate.goto(applicant.name);
					return candidate.panel.getByText("E2E Skill", { exact: true }).count();
				}, READ_WAIT())
				.toBe(1);

			// Replace it with a text file: the new one is the resume, the old one stays in Documents
			const text = resumeFile("txt", ["E2E Skill B"]);
			await Promise.all([savedAnswer(), resume.upload("Replace resume file", text)]);
			await expect.poll(savedResumeLink, READ_WAIT()).toMatch(/\.txt$/);
			await trackFilesOf(seed, applicant.name);
			await candidate.openTab("Documents");
			await expect(
				candidate.documentRows
					.filter({ hasText: pdf.name })
					.getByText("File", { exact: true })
			).toHaveCount(1);
			await expect(
				candidate.documentRows
					.filter({ hasText: text.name })
					.getByText("Resume", { exact: true })
			).toHaveCount(1);
			await expect(candidate.documentRows.getByText("Resume", { exact: true })).toHaveCount(
				1
			);

			// Remove the file: back on Overview (the card lives there), then the card says there is no resume
			await candidate.openTab("Overview");
			await resume.chooseMenu("Remove resume file");
			await Promise.all([savedAnswer(), resume.confirmRemove.click()]);
			await expect.poll(savedResumeLink, READ_WAIT()).toBe("");
			await expect(resume.noResume).toBeVisible();

			// Add a link (a bad one first refused), then remove it
			const link = addressOf("cv");
			await resume.typeLink("Add resume link", "ftp://example.com/cv");
			await expect(resume.linkSave).toBeDisabled();
			await resume.linkInput.fill(link);
			await Promise.all([savedAnswer(), resume.linkSave.click()]);
			await expect.poll(savedResumeLink, READ_WAIT()).toBe(link);
			await candidate.goto(applicant.name);
			// A plain link opens in a new tab (only Google Drive and Google Doc links are shown inline)
			await expect(resume.newTab).toBeVisible();
			await resume.chooseMenu("Remove resume link");
			await Promise.all([savedAnswer(), resume.confirmRemove.click()]);
			await expect.poll(savedResumeLink, READ_WAIT()).toBe("");
			await expect(resume.noResume).toBeVisible();
		}
	);

	test("C-188: Remove resume file asks first and keeps the file in Documents", async ({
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
		await expect(resume.removeFileDialog).toContainText("The file stays in the Documents tab");
		// Keep it: nothing changes
		await resume.keepIt.click();
		await expect(resume.removeFileDialog).toBeHidden();
		expect((await deskOf(api, applicant.name)).resume_attachment).toBe(file.file_url);

		await resume.chooseMenu("Remove resume file");
		await resume.confirmRemove.click();
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).resume_attachment || "")
			.toBe("");
		// The file is still attached to the candidate, no longer marked as the resume
		const docs = await documentsOf(api, applicant.name);
		expect(docs.rows.map((row) => [row.file_url, row.is_resume])).toEqual([
			[file.file_url, false],
		]);
		await candidate.openTab("Documents");
		await expect(
			candidate.tabPanel.getByRole("row").filter({ hasText: file.file_name })
		).toContainText("File");
	});

	test("C-185: A resume file that is not there (404): the card says so and hides Open resume", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await setFields(api, applicant.name, { resume_attachment: missingFileUrl("public") });
		await candidate.goto(applicant.name);
		await expect(resume.missing).toBeVisible();
		await expect(resume.missing).toContainText("replace it from the menu above");
		await expect(resume.openLink).toHaveCount(0);
		await expect(resume.frame).toHaveCount(0);
	});

	test("C-186: A resume file deleted from a private folder (not 404): the preview and Open resume stay", async ({
		hiring,
		api,
		page,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const url = missingFileUrl("private");
		await setFields(api, applicant.name, { resume_attachment: url });
		// README: only 404 and 410 count as missing. Check what the site answers for this path.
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

	test("C-187: An ODT resume is attached and its skills and match are read", async ({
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
		// README: the upload takes ODT and reads it again for the skills and the match
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, READ_WAIT())
			.toEqual(["E2E Skill"]);
	});

	test("C-N56: A failed upload shows an error toast and attaches nothing", async ({
		hiring,
		api,
		page,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await page.route("**/api/method/upload_file*", (route) =>
			route.fulfill({
				status: 417,
				contentType: "application/json",
				body: JSON.stringify({
					exc_type: "ValidationError",
					_server_messages: JSON.stringify([
						JSON.stringify({ message: "E2E forced upload failure" }),
					]),
				}),
			})
		);
		await candidate.goto(applicant.name);
		await resume.upload("Upload resume file", resumeFile("pdf"));
		await expect(candidate.shell.toasts.getByText(/./).first()).toBeVisible();
		await expect(resume.noResume).toBeVisible();
		expect((await deskOf(api, applicant.name)).resume_attachment || "").toBe("");
	});

	test("C-160: A PDF resume shows in the viewer and its text was read", async ({
		hiring,
		api,
		seed,
		page,
	}) => {
		// The resume is read in the background, so this test waits for it
		test.slow();
		const { applicant } = await seedCandidate(hiring);
		const file = await attachFile(
			seed,
			api,
			applicant.name,
			resumeFile("pdf", ["E2E Skill"]),
			{
				asResume: true,
			}
		);
		await candidate.goto(applicant.name);
		await expect(resume.frame).toBeVisible();
		await expect(resume.frame).toHaveAttribute("src", file.file_url);
		await expect(resume.frame).toHaveAttribute("title", /^Resume of /);
		// The file the frame loads is the PDF, with the text typed into it
		const response = await page.request.get(file.file_url);
		expect(response.headers()["content-type"]).toContain("application/pdf");
		expect((await response.body()).toString("latin1")).toContain("E2E Skill");
		// The server read that text: the skill is on the candidate
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, READ_WAIT())
			.toEqual(["E2E Skill"]);
	});

	test("C-204: Download resume (a resume file): the link and the file name equal the record", async ({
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
		expect((await deskOf(api, applicant.name)).resume_attachment).toBe(file.file_url);
	});

	test("C-205: Download resume (a resume link): it opens in a new tab and is not downloaded", async ({
		hiring,
		api,
		page,
		context,
	}) => {
		// The other site is not visited: its address is answered here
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
		expect((await deskOf(api, applicant.name)).resume_link).toBe(link);
	});
});
