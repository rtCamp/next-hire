import { expect } from "@playwright/test";
import { JobEditPage } from "../pageObjects/jobEditPage";
import { JobEditDialog } from "../pageObjects/jobEditDialog";
import { credentialsFor } from "../utils/roles";
import { siteDate } from "../utils/dateUtils";
import { scaleTimeout } from "../utils/timeouts";
import { uniqueName } from "../utils/names";
import { jobNamed } from "./jobEditData";

// Test bodies for the Edit job dialog. Each takes the test's fixtures, so the HR Manager and
// HR User specs run the same check under their own ids and the `api` fixture is the role's.

/** Opens a job and its Edit job dialog from the header button. */
export const openEditDialog = async (page, job, query = "") => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name, query);
	await jobPage.editButton.click();
	const dialog = new JobEditDialog(page);
	await dialog.waitForForm();
	return { jobPage, dialog };
};

/** Saves the open dialog and waits for the update_job answer. */
export const saveEdit = async (page, dialog) => {
	const answered = page.waitForResponse((res) => res.url().includes("jobs.update_job"));
	await dialog.save.click();
	return answered;
};

/** Edit shows for a role with write on the job, opens on Details and Save is off until a change. */
export async function editButtonCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const allowed = await api.callMethod(
		"frappe.client.has_permission",
		{ doctype: "Job Opening", docname: job.name, perm_type: "write" },
		{ httpMethod: "GET" }
	);
	expect(allowed.has_permission ?? allowed).toBe(true);

	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await expect(jobPage.editButton).toBeVisible();
	await jobPage.editButton.click();
	const dialog = new JobEditDialog(page);
	await dialog.waitForForm();
	await expect(dialog.tab("Details")).toHaveAttribute("aria-selected", "true");
	await expect(dialog.titleBox).toHaveValue(job.job_title);
	await expect(dialog.save).toBeDisabled();

	// Nothing changed, so Escape closes it at once, with no question.
	await page.keyboard.press("Escape");
	await expect(dialog.root).toBeHidden();
}

/** Priority is set in the dialog, saved, and shown in the header and in Desk. */
export async function priorityCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditDialog(page, job);
	await dialog.pickPriority("Medium");
	await expect(dialog.save).toBeEnabled();
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();

	await expect(page.getByText("Medium priority", { exact: true })).toBeVisible();
	await expect
		.poll(async () => (await api.getDocument("Job Opening", job.name)).custom_nh_priority)
		.toBe("Medium");
	await jobPage.planTab.click();
	await expect(
		jobPage.page.getByRole("definition").filter({ hasText: /^Medium$/ })
	).toBeVisible();
}

/** A title that matches another job (other case, outer spaces) is refused and nothing changes. */
export async function duplicateTitleCase({ page, hiring, api }) {
	const other = await hiring.createJob({ title: uniqueName("Dup target") });
	const job = await hiring.createJob();
	const { dialog } = await openEditDialog(page, job);

	await dialog.titleBox.fill(`  ${other.job_title.toLowerCase()}  `);
	await saveEdit(page, dialog);
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		"already has the title"
	);
	await expect(dialog.root).toBeVisible();
	const saved = await api.getDocument("Job Opening", job.name);
	expect(saved.job_title).toBe(job.job_title);
	expect(await api.getCount("Job Opening", [["job_title", "=", other.job_title]])).toBe(1);
}

/** Escape with a change asks "Discard changes?": Keep editing stays, Discard closes and saves nothing. */
export async function escapeAsksCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { dialog } = await openEditDialog(page, job);
	await dialog.titleBox.fill(`${job.job_title}X`);
	await expect(dialog.unsaved).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(dialog.discardQuestion).toBeVisible();
	await dialog.keepEditing.click();
	await expect(dialog.discardQuestion).toBeHidden();
	await expect(dialog.titleBox).toHaveValue(`${job.job_title}X`);

	await page.keyboard.press("Escape");
	await dialog.discard.click();
	await expect(dialog.root).toBeHidden();
	expect((await api.getDocument("Job Opening", job.name)).job_title).toBe(job.job_title);
}

/** Renames a job in the dialog and waits until the page has followed Desk's new name. Returns that name. */
const renameInDialog = async (page, api, jobPage, dialog, title) => {
	await dialog.titleBox.fill(title);
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();
	// A site that names jobs by their title renames the job in the background, and the page
	// follows it within 10 seconds: read both sides together until they agree.
	await expect
		.poll(
			async () => {
				const current = await jobNamed(api, title);
				return Boolean(current) && jobPage.jobFromUrl() === current;
			},
			{ timeout: scaleTimeout(40000) }
		)
		.toBe(true);
	return jobNamed(api, title);
};

/** A saved title edit renames the job in Desk. The page follows it and still works. */
export async function renameCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const title = `${job.job_title} renamed`;
	try {
		const { jobPage, dialog } = await openEditDialog(page, job);
		await renameInDialog(page, api, jobPage, dialog, title);
		await expect(jobPage.title).toHaveText(title);

		// The tab loads, and a reload still finds the job.
		await jobPage.openPlan();
		await expect(jobPage.stageRows.first()).toBeVisible();
		await page.reload();
		await expect(jobPage.title).toHaveText(title);
	} finally {
		// The job may have another name in Desk now: track it, or the cleanup would miss it.
		await seed.trackWhere("Job Opening", [["job_title", "=", title]]);
	}
}

/** The old address of a renamed job opens the renamed job. */
export async function oldAddressCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const title = `${job.job_title} renamed`;
	try {
		const { jobPage, dialog } = await openEditDialog(page, job);
		await renameInDialog(page, api, jobPage, dialog, title);
		// The site renames the job in the background, after the page and Desk first agree on the old
		// name: wait for the new name, or the old address would be compared with the old name.
		await expect
			.poll(() => jobNamed(api, title), { timeout: scaleTimeout(40000) })
			.not.toBe(job.name);
		const current = await jobNamed(api, title);

		await jobPage.goto(job.name);
		await expect(jobPage.title).toHaveText(title);
		await expect(jobPage.notFound).toHaveCount(0);
		await expect(page).toHaveURL(new RegExp(`/jobs/${current}$`));
	} finally {
		await seed.trackWhere("Job Opening", [["job_title", "=", title]]);
	}
}

/** Assignment tab: a bad link is refused, a valid link and days are saved and the Posting card shows them. */
export async function assignmentCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditDialog(page, job);
	await dialog.goTo("Assignment");
	await dialog.assignmentRequired.check();
	// Required with nothing else is accepted.
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();
	await expect
		.poll(
			async () =>
				(
					await api.getDocument("Job Opening", job.name)
				).custom_nh_assignment_required
		)
		.toBe(1);
	// The site fills the link by itself when an assignment is required: that value is the one to keep.
	const autoLink =
		(await api.getDocument("Job Opening", job.name)).custom_nh_assignment_link ?? "";

	await jobPage.editButton.click();
	await dialog.waitForForm();
	await dialog.goTo("Assignment");
	await dialog.typeInto(dialog.assignmentInstructions, "Build a tiny page");
	await dialog.assignmentLink.fill("notaurl");
	await dialog.assignmentDays.fill("5");
	await saveEdit(page, dialog);
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		/not a valid URL/i
	);
	await expect(dialog.root).toBeVisible();
	expect((await api.getDocument("Job Opening", job.name)).custom_nh_assignment_link ?? "").toBe(
		autoLink
	);

	const link = "https://example.com/e2e-assignment";
	await dialog.assignmentLink.fill(link);
	await dialog.assignmentDays.fill("400");
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();
	await expect
		.poll(async () => {
			const doc = await api.getDocument("Job Opening", job.name);
			return [doc.custom_nh_assignment_link, doc.custom_nh_assignment_days];
		})
		.toEqual([link, 400]);

	await jobPage.openPosting();
	await expect(jobPage.assignmentCard).toContainText("Candidates have 400 days to send it.");
	await expect(jobPage.assignmentCard).toContainText("Build a tiny page");
	await expect(
		jobPage.assignmentCard.getByRole("link", { name: /assignment link/i })
	).toHaveAttribute("href", link);
}

/** Details tab: job type, Closes On and a hiring manager save and show in the header, the plan and Desk. */
export async function detailsCase({ page, hiring, api }) {
	const manager = credentialsFor("hr-manager");
	const job = await hiring.createJob();
	const tz = await api.getSiteTimeZone();
	const closes = siteDate(tz, 20);
	const { jobPage, dialog } = await openEditDialog(page, job);

	await dialog.jobType("Private").click();
	await dialog.closesOn.click();
	await page.keyboard.type(closes);
	await page.keyboard.press("Enter");
	await dialog.addManager.click();
	const list = page.getByRole("listbox");
	await list.getByRole("combobox").fill(manager.name);
	await list
		.getByRole("option", { name: new RegExp(manager.name) })
		.first()
		.click();
	// Escape would also ask to discard the dialog: click the title to close the list.
	await dialog.root.getByRole("heading", { name: "Edit job" }).click();
	await expect(dialog.managerChips).toContainText(manager.name);
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();

	await expect(
		page.getByRole("button", { name: "Private job. Open the Posting tab" })
	).toBeVisible();
	await expect
		.poll(async () => {
			const doc = await api.getDocument("Job Opening", job.name);
			return [
				doc.custom_nh_job_type,
				doc.closes_on,
				doc.custom_nh_hiring_managers.map((row) => row.user),
			];
		})
		.toEqual(["Private", closes, [manager.email]]);
	await jobPage.openPlan();
	await expect(jobPage.teamCard).toContainText(manager.name);
	await expect(
		jobPage.page.getByRole("definition").filter({ hasText: /^Private$/ })
	).toBeVisible();
}

/** Closes On earlier than the posted date is refused and nothing is saved. */
export async function closesBeforePostedCase({ page, hiring, api }) {
	const job = await hiring.createJob({ openedDay: -10 });
	const tz = await api.getSiteTimeZone();
	const { dialog } = await openEditDialog(page, job);
	await dialog.closesOn.click();
	await page.keyboard.type(siteDate(tz, -30));
	await page.keyboard.press("Enter");
	await saveEdit(page, dialog);
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		/closes on|posting date|before/i
	);
	await expect(dialog.root).toBeVisible();
	expect((await api.getDocument("Job Opening", job.name)).closes_on ?? null).toBeNull();
}
