import { expect } from "@playwright/test";
import { JobEditPage } from "../pageObjects/jobEditPage";
import { AddCandidateDialog, AddCandidateMenu } from "../pageObjects/jobAddCandidate";
import { TalentPoolDialog } from "../pageObjects/jobAddCandidateDialogs";
import { uniqueEmail, uniqueName } from "../utils/names";
import { applicantsOf, upload } from "./jobEditData";
import { openEditDialog } from "./jobEditDataDetails";
import { addingAnswered, openAddCandidate, trackApplicants } from "./jobEditDataAdd";
import { openImport } from "./jobEditDataImport";
import { openEditStages } from "./jobEditDataStages";

// Negative and edge cases: what a person can get wrong, a refused or failed request, and a link to a job that is not there.

const toasts = (page) => page.getByRole("region", { name: /Notifications/ });

/** A blank or spaces-only title cannot be saved. */
export async function blankTitleCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { dialog } = await openEditDialog(page, job);
	await dialog.titleBox.fill("");
	await expect(dialog.save).toBeDisabled();
	await dialog.titleBox.fill("     ");
	await expect(dialog.save).toBeDisabled();
	await dialog.titleBox.fill(job.job_title);
	await expect(dialog.save).toBeDisabled();
	expect((await api.getDocument("Job Opening", job.name)).job_title).toBe(job.job_title);
}

/** A double click on Save sends one request and changes the job once. */
export async function doubleSaveCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { dialog } = await openEditDialog(page, job);
	let calls = 0;
	page.on("request", (request) => {
		if (request.url().includes("jobs.update_job")) calls += 1;
	});
	await dialog.pickPriority("Low");
	await dialog.save.dblclick();
	await expect(dialog.root).toBeHidden();
	await expect
		.poll(async () => (await api.getDocument("Job Opening", job.name)).custom_nh_priority)
		.toBe("Low");
	expect(calls).toBe(1);
}

/** A save that fails shows an error, keeps the dialog open with the typed change, and saves nothing. */
export async function failedSaveCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { dialog } = await openEditDialog(page, job);
	await page.route("**/*jobs.update_job*", (route) =>
		route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
	);
	await dialog.pickPriority("High");
	await dialog.save.click();
	await expect(toasts(page)).not.toContainText("Job saved");
	await expect(toasts(page).getByRole("listitem").first()).toBeVisible();
	await expect(dialog.root).toBeVisible();
	await expect(dialog.unsaved).toBeVisible();
	await expect(dialog.save).toBeEnabled();
	expect((await api.getDocument("Job Opening", job.name)).custom_nh_priority || "").toBe("");
}

/** Edit stages: a save that fails shows an error and keeps the dialog and the change. */
export async function failedStagesSaveCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const before = (await api.getDocument("Job Opening", job.name)).custom_nh_stages.map(
		(row) => row.stage
	);
	const { dialog } = await openEditStages(page, job);
	await page.route("**/*jobs.update_job*", (route) =>
		route.fulfill({ status: 500, contentType: "application/json", body: "{}" })
	);
	await dialog.choose(2, "Move up");
	await dialog.save.click();
	await expect(toasts(page)).not.toContainText("Job saved");
	await expect(toasts(page).getByRole("listitem").first()).toBeVisible();
	await expect(dialog.dialog).toBeVisible();
	await expect(dialog.unsaved).toBeVisible();
	expect(
		(await api.getDocument("Job Opening", job.name)).custom_nh_stages.map((row) => row.stage)
	).toEqual(before);
}

/** A job address that does not exist says so, offers Back to Jobs and shows no job buttons. */
export async function missingJobCase({ page }) {
	const jobPage = new JobEditPage(page);
	await jobPage.shell.goto(
		`/jobs/${uniqueName("missing")
			.replace(/[^a-z0-9]+/gi, "-")
			.toLowerCase()}`
	);
	await expect(jobPage.notFound).toBeVisible();
	await expect(page.getByText("Back to Jobs", { exact: true })).toBeVisible();
	await expect(jobPage.addCandidateButton).toHaveCount(0);
	await expect(jobPage.editButton).toHaveCount(0);
	await expect(jobPage.moreButton).toHaveCount(0);
}

/** A double click on Add candidate adds the person once. */
export async function doubleAddCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const { dialog } = await openAddCandidate(page, job);
	await dialog.fill({ first: uniqueName("Double"), email: uniqueEmail("double") });
	const answered = addingAnswered(page);
	await dialog.add.dblclick();
	await answered;
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);
	expect(await applicantsOf(api, job.name)).toHaveLength(1);
}

/** A name of spaces only or an email with no @ keeps Add off. */
export async function blankNameCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openAddCandidate(page, job);
	await dialog.fill({ first: "   ", email: uniqueEmail("blank") });
	await expect(dialog.add).toBeDisabled();
	await dialog.fill({ first: "Real name", email: "no-at-sign.example.com" });
	await expect(dialog.add).toBeDisabled();
	await dialog.fill({ email: uniqueEmail("fine") });
	await expect(dialog.add).toBeEnabled();
}

/** A Closed job takes no candidates through the API either, and nothing is added. */
export async function closedJobApiCase({ hiring, api }) {
	const job = await hiring.createJob({ status: "Closed" });
	const refused = await api.callApi("/api/v2/method/next_hire.api.sourcing.add_candidates", {
		method: "POST",
		data: {
			job: job.name,
			rows: JSON.stringify([{ first_name: "Closed", email: uniqueEmail("closed") }]),
		},
	});
	expect(refused.ok).toBe(false);
	expect(JSON.stringify(refused.body)).toContain("This job is not open");
	expect(await applicantsOf(api, job.name)).toHaveLength(0);
}

/** An empty file is refused with a message and the dialog stays on the upload step. */
export async function emptyFileCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openImport(page, job);
	await dialog.upload(upload(`${uniqueName("empty")}.csv`, "text/csv", " \n"));
	await expect(toasts(page)).toContainText("The file is empty");
	await expect(dialog.currentStep).toHaveText(/Upload/);
}

/** A file that is not a spreadsheet is refused with a message. */
export async function wrongFileCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openImport(page, job);
	await dialog.upload(
		upload(`${uniqueName("notes")}.txt`, "text/plain", "Full name,Email\nA,a@example.com\n")
	);
	await expect(toasts(page)).toContainText("Upload a CSV or Excel file");
	await expect(dialog.currentStep).toHaveText(/Upload/);
}

/** With no column matched to Email the review step cannot be reached. */
export async function noEmailColumnCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openImport(page, job);
	await dialog.upload(
		upload(`${uniqueName("names")}.csv`, "text/csv", "Full name,Phone\nAnna Test,9000000000\n")
	);
	await expect(dialog.currentStep).toHaveText(/Match columns/);
	await expect(dialog.noEmailWarning).toBeVisible();
	await expect(dialog.cont).toBeDisabled();
}

/** A search that matches nobody says so, and Add stays off. */
export async function poolNobodyCase({ page, hiring }) {
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await new AddCandidateMenu(page).choose("Add from talent pool");
	const pool = new TalentPoolDialog(page);
	const query = uniqueName("nobody-matches-this");
	await pool.search.fill(query);
	await expect(pool.root).toContainText(`Nobody matches "${query}".`);
	await expect(pool.add).toBeDisabled();
}

/** The Add candidate dialog starts empty each time it opens. */
export async function reopenEmptyCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog, menu } = await openAddCandidate(page, job);
	await dialog.fill({ first: "Typed", email: uniqueEmail("typed") });
	await page.keyboard.press("Escape");
	await expect(dialog.root).toBeHidden();
	await menu.choose("Add a candidate");
	await expect(dialog.firstName).toHaveValue("");
	await expect(dialog.email).toHaveValue("");
	await expect(new AddCandidateDialog(page).add).toBeDisabled();
}

/** An email with a space inside is not an address: Add stays off. */
export async function spacedEmailCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openAddCandidate(page, job);
	await dialog.fill({ first: "Real name", email: "two words@example.com" });
	await expect(dialog.add).toBeDisabled();
}
