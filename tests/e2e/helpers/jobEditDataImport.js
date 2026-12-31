import fs from "fs";
import { expect } from "@playwright/test";
import { JobEditPage } from "../pageObjects/jobEditPage";
import { AddCandidateMenu } from "../pageObjects/jobAddCandidate";
import { ImportDialog } from "../pageObjects/jobImportDialog";
import { UploadResumesDialog } from "../pageObjects/jobAddCandidateDialogs";
import { uniqueEmail, uniqueName } from "../utils/names";
import {
	applicantsOf,
	csvText,
	resumeFile,
	TEMPLATE_COLUMNS,
	upload,
	xlsxBuffer,
} from "./jobEditData";
import { addingAnswered, trackApplicants } from "./jobEditDataAdd";

// Test bodies for Import from spreadsheet and Upload resumes. Files are made in memory.

/** Opens a job and its Import from spreadsheet dialog. */
export const openImport = async (page, job) => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await new AddCandidateMenu(page).choose("Import from spreadsheet");
	const dialog = new ImportDialog(page);
	await dialog.root.waitFor();
	return { jobPage, dialog };
};

/** Opens a job and its Upload resumes dialog. */
export const openUpload = async (page, job) => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await new AddCandidateMenu(page).choose("Upload resumes");
	const dialog = new UploadResumesDialog(page);
	await dialog.root.waitFor();
	return { jobPage, dialog };
};

const csvFile = (rows, name = `${uniqueName("import")}.csv`) =>
	upload(name, "text/csv", csvText(rows));

/** A person who is new, one whose email is in the job already and one with no email: only the new one is added. */
export async function importCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const known = await hiring.createApplicant({ job });
	const fresh = { name: uniqueName("Imported"), email: uniqueEmail("imported") };
	const file = csvFile([
		["Full name", "Email", "Phone"],
		[fresh.name, fresh.email, "9000000001"],
		[known.applicant_name, known.email_id, "9000000002"],
		[uniqueName("No email"), "", "9000000003"],
	]);
	const { jobPage, dialog } = await openImport(page, job);
	await dialog.upload(file);

	// Columns are matched by their names.
	await expect(dialog.currentStep).toHaveText(/Match columns/);
	await expect(dialog.fileSummary(file.name)).toContainText("3 rows");
	expect(await dialog.mapping()).toEqual({
		"Full name": "Full name",
		Email: "Email",
		Phone: "Phone",
	});
	await dialog.cont.click();

	await expect(dialog.currentStep).toHaveText(/Review/);
	await expect(dialog.tile("Ready to add")).toHaveText("1");
	await expect(dialog.tile("Duplicates, skipped")).toHaveText("1");
	await expect(dialog.tile("No valid email")).toHaveText("1");
	const answered = addingAnswered(page);
	await dialog.importButton.click();
	expect((await (await answered).json()).message.added).toHaveLength(1);
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);

	const rows = await applicantsOf(api, job.name, [
		"name",
		"email_id",
		"applicant_name",
		"phone_number",
	]);
	expect(rows.map((row) => row.email_id).sort()).toEqual([known.email_id, fresh.email].sort());
	expect(rows.find((row) => row.email_id === fresh.email)).toMatchObject({
		applicant_name: fresh.name,
		phone_number: "9000000001",
	});
	await expect(jobPage.candidatesTab).toContainText("2");
}

/** An XLSX file: a row with a country or a source the site does not know fails with a reason, the others are added. */
export async function importXlsxCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const rows = [1, 2, 3, 4].map((n) => ({
		name: uniqueName(`Row${n}`),
		email: uniqueEmail(`row${n}`),
	}));
	const sheet = xlsxBuffer([
		["Full name", "Email", "Country", "Source"],
		[rows[0].name, rows[0].email, "India", "Walk In"],
		[rows[1].name, rows[1].email, "Atlantis", ""],
		[rows[2].name, rows[2].email, "", "NoSuchSource"],
		[rows[3].name, rows[3].email, "", ""],
	]);
	const { dialog } = await openImport(page, job);
	await dialog.upload(
		upload(
			`${uniqueName("sheet")}.xlsx`,
			"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			sheet
		)
	);
	await expect(dialog.currentStep).toHaveText(/Match columns/);
	expect(await dialog.mapping()).toEqual({
		"Full name": "Full name",
		Email: "Email",
		Country: "Country",
		Source: "Source",
	});
	await dialog.cont.click();
	await expect(dialog.tile("Ready to add")).toHaveText("4");
	const answered = addingAnswered(page);
	await dialog.importButton.click();
	const result = (await (await answered).json()).message;
	expect(result.added).toHaveLength(2);
	expect(result.failed.map((row) => row.email).sort()).toEqual(
		[rows[1].email, rows[2].email].sort()
	);
	await trackApplicants(seed, job);

	// The dialog stays open and the error toast names each failed row with its reason.
	const toasts = page.getByRole("region", { name: /Notifications/ });
	await expect(toasts).toContainText(rows[1].email);
	await expect(toasts).toContainText(rows[2].email);
	await expect(dialog.root).toBeVisible();
	const saved = (await applicantsOf(api, job.name)).map((row) => row.email_id).sort();
	expect(saved).toEqual([rows[0].email, rows[3].email].sort());
}

/** The template downloads with the columns the importer reads and goes through the steps with no remapping. */
export async function templateCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openImport(page, job);
	const download = page.waitForEvent("download");
	await dialog.templateButton.click();
	const file = await download;
	expect(file.suggestedFilename()).toBe("candidates-template.csv");
	const text = fs.readFileSync(await file.path(), "utf8");
	const lines = text.trim().split("\n");
	expect(lines).toHaveLength(3);
	expect(lines[0]).toBe(TEMPLATE_COLUMNS.map((name) => `"${name}"`).join(","));

	// The same text as a file: every column is matched by its name and the two example rows are ready.
	await dialog.upload(upload("template-copy.csv", "text/csv", text));
	await expect(dialog.currentStep).toHaveText(/Match columns/);
	expect(await dialog.mapping()).toEqual({
		"Full name": "Full name",
		Email: "Email",
		Phone: "Phone",
		Country: "Country",
		"Current title": "Current title",
		"Current company": "Current company",
		"Resume link": "Resume link",
		Source: "Source",
		Notes: "Notes",
	});
	await dialog.cont.click();
	await expect(dialog.tile("Ready to add")).toHaveText("2");
	await expect(dialog.tile("Duplicates, skipped")).toHaveText("0");
	await expect(dialog.tile("No valid email")).toHaveText("0");
}

/** More than 500 rows is refused with a message that names the limit, and the dialog stays on the upload step. */
export async function overLimitCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openImport(page, job);
	const rows = Array.from({ length: 501 }, (_, i) => [`Row ${i}`, `e2e-over-${i}@example.com`]);
	await dialog.upload(csvFile([["Full name", "Email"], ...rows]));
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		"The file has 501 rows. Import at most 500 at a time."
	);
	await expect(dialog.currentStep).toHaveText(/Upload/);
	await expect(dialog.cont).toHaveCount(0);
}

/** 500 rows that all repeat the email of a candidate already in the job: all 500 are read, all are duplicates, nothing can be imported. */
export async function allDuplicatesCase({ page, hiring }) {
	const job = await hiring.createJob();
	const known = await hiring.createApplicant({ job });
	const rows = Array.from({ length: 500 }, (_, i) => [`Copy ${i}`, known.email_id]);
	const file = csvFile([["Full name", "Email"], ...rows]);
	const { dialog } = await openImport(page, job);
	await dialog.upload(file);
	await expect(dialog.fileSummary(file.name)).toContainText("500 rows");
	await dialog.cont.click();
	await expect(dialog.tile("Duplicates, skipped")).toHaveText("500");
	await expect(dialog.tile("Ready to add")).toHaveText("0");
	await expect(dialog.importButton).toBeDisabled();
}

/** Exactly 500 rows are accepted and all 500 candidates are created in the job's first stage. */
export async function import500Case({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const stamp = uniqueEmail("bulk").replace("@example.com", "");
	const rows = Array.from({ length: 500 }, (_, i) => [
		`E2E Bulk ${i}`,
		`${stamp}-${i}@example.com`,
	]);
	const { dialog } = await openImport(page, job);
	await dialog.upload(csvFile([["Full name", "Email"], ...rows]));
	await dialog.cont.click();
	await expect(dialog.tile("Ready to add")).toHaveText("500");
	await expect(dialog.target.emails).not.toBeChecked();
	await dialog.importButton.click();
	await expect(dialog.root).toBeHidden({ timeout: 280000 });
	// Stage Applied has no interview, so there is nothing else to track for 500 rows.
	await trackApplicants(seed, job, { interviews: false });
	expect(await api.getCount("Job Applicant", [["job_title", "=", job.name]])).toBe(500);
	expect(
		await api.getCount("Job Applicant", [
			["job_title", "=", job.name],
			["custom_nh_stage", "=", masters.stages.applied],
		])
	).toBe(500);
}

/** A PDF and a DOCX resume are read and become candidates with their details and the file attached. */
export async function resumesCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const pdf = resumeFile({ kind: "pdf", name: "Pearl Pdfwright" });
	const docx = resumeFile({ kind: "docx", name: "Dora Docxwright" });
	const { dialog } = await openUpload(page, job);
	await dialog.fileInput.setInputFiles([pdf.file, docx.file]);
	for (const item of [pdf, docx]) {
		await expect(dialog.fileRow(item.file.name)).toContainText(item.email);
		await expect(dialog.fileRow(item.file.name)).toContainText(item.name);
	}
	await expect(dialog.add).toHaveText("Add 2 candidates");
	const answered = addingAnswered(page);
	await dialog.add.click();
	expect((await (await answered).json()).message.added).toHaveLength(2);
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);

	for (const item of [pdf, docx]) {
		const [saved] = (
			await applicantsOf(api, job.name, [
				"name",
				"applicant_name",
				"email_id",
				"phone_number",
				"resume_attachment",
			])
		).filter((row) => row.email_id === item.email);
		expect(saved).toMatchObject({ applicant_name: item.name, phone_number: item.phone });
		expect(saved.resume_attachment).toBeTruthy();
		expect(
			await api.getCount("File", [
				["attached_to_doctype", "=", "Job Applicant"],
				["attached_to_name", "=", saved.name],
			])
		).toBeGreaterThan(0);
	}
}

/** A text resume is read, shown with its email and added with the file attached. */
export async function textResumeCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const email = uniqueEmail("textresume");
	const file = upload(
		`${uniqueName("resume")}.txt`,
		"text/plain",
		`Tessa Textwright\n${email}\n+91 98765 43210\n`
	);
	const { dialog } = await openUpload(page, job);
	await dialog.fileInput.setInputFiles(file);
	await expect(dialog.fileRow(file.name)).toContainText(email);
	await expect(dialog.add).toHaveText("Add 1 candidate");
	await dialog.add.click();
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);
	const [saved] = await applicantsOf(api, job.name, ["email_id", "resume_attachment"]);
	expect(saved.email_id).toBe(email);
	expect(saved.resume_attachment).toBeTruthy();
}

/** Each file is read: one with no email is flagged, a file over 10 MB is refused, and a resume already in the job is a duplicate. */
export async function resumeFlagsCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const ready = resumeFile({ kind: "pdf", name: "Rhea Readywright" });
	const noEmail = upload(
		`${uniqueName("noemail")}.pdf`,
		"application/pdf",
		resumeFile({ email: "" }).file.buffer
	);
	const big = upload(
		`${uniqueName("big")}.pdf`,
		"application/pdf",
		Buffer.alloc(11 * 1024 * 1024, 32)
	);
	const { dialog } = await openUpload(page, job);
	await dialog.fileInput.setInputFiles([ready.file, noEmail, big]);

	await expect(dialog.fileRow(ready.file.name)).toContainText(ready.email);
	await expect(dialog.fileRow(noEmail.name)).toContainText("No email");
	await expect(dialog.fileRow(big.name)).toContainText("Larger than 10 MB");
	await expect(dialog.summary).toContainText("1 ready");
	await expect(dialog.summary).toContainText("2 cannot be added");
	await expect(dialog.add).toHaveText("Add 1 candidate");

	await dialog.add.click();
	await trackApplicants(seed, job);
	expect(await applicantsOf(api, job.name)).toHaveLength(1);

	// The same resume again is a duplicate and cannot be added.
	await expect(dialog.root).toBeVisible();
	const again = upload(`${uniqueName("again")}.pdf`, "application/pdf", ready.file.buffer);
	await dialog.fileInput.setInputFiles(again);
	await expect(dialog.fileRow(again.name)).toContainText("Duplicate");
	await expect(dialog.fileRow(again.name)).toContainText("Already in this job");
}

/** A resume that names the job's skills gets a match score above 0%: the candidate page shows Desk's score and lists the skills found. */
export async function matchScoreCase({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	await api.updateDocument("Job Opening", job.name, {
		custom_nh_required_skills: masters.skills.map((skill) => ({ skill })),
	});
	const resume = resumeFile({ kind: "pdf", name: "Mona Matchwright", skills: masters.skills });
	const { dialog } = await openUpload(page, job);
	await dialog.fileInput.setInputFiles(resume.file);
	await expect(dialog.fileRow(resume.file.name)).toContainText(resume.email);
	await dialog.add.click();
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);
	const [saved] = await applicantsOf(api, job.name, ["name", "custom_nh_match_score"]);

	// The resume is read and matched in the background: wait for the score in Desk.
	await expect
		.poll(
			async () => (await api.getDocument("Job Applicant", saved.name)).custom_nh_match_score,
			{
				timeout: 120000,
				intervals: [3000],
			}
		)
		.toBeGreaterThan(0);
	const score = Math.round(
		(await api.getDocument("Job Applicant", saved.name)).custom_nh_match_score
	);

	await page.goto(`/next-hire/candidates/${saved.name}`);
	const match = page.getByRole("button", { name: /^Skills and match of / });
	await expect(match).toContainText(`${score}%`);
	await match.click();
	const details = page.getByRole("dialog", { name: "Skills and match" });
	await expect(details).toContainText(`${score}%`);
	for (const skill of masters.skills) await expect(details).toContainText(skill);
}
