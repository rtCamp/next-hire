import { expect } from "@playwright/test";
import { JobEditPage } from "../pageObjects/jobEditPage";
import { EditStagesDialog } from "../pageObjects/jobEditStages";

// Test bodies for the Hiring plan's stages and skills: the table, the stage dialog, Edit stages
// and Edit skills. The role's own `api` reads Desk back.

/** The stage rows of a job in Desk, as [{ stage, time_limit, interview_type, team }]. */
export const stagesInDesk = async (api, job) =>
	(await api.getDocument("Job Opening", job.name)).custom_nh_stages.map(
		({ stage, time_limit, interview_type, team }) => ({
			stage,
			time_limit,
			interview_type,
			team,
		})
	);

/** The names of a job's stages in Desk, in order. */
export const stageNamesInDesk = async (api, job) =>
	(await stagesInDesk(api, job)).map((row) => row.stage);

export const skillsInDesk = async (api, job) =>
	(await api.getDocument("Job Opening", job.name)).custom_nh_required_skills.map(
		(row) => row.skill
	);

/** The label the table shows for a time limit. */
export const limitLabel = (days) => (days ? `${days} days` : "None");

/** Opens a job on its Hiring plan tab. */
export const openPlan = async (page, job) => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name, "?tab=plan");
	await jobPage.stagesTable.waitFor();
	await jobPage.shell.waitForLoaded();
	return jobPage;
};

/** Opens a job's Hiring plan and its Edit stages dialog. */
export const openEditStages = async (page, job) => {
	const jobPage = await openPlan(page, job);
	await jobPage.editStagesButton.click();
	const dialog = new EditStagesDialog(page);
	await dialog.dialog.waitFor();
	await dialog.rows.first().waitFor();
	return { jobPage, dialog };
};

/** Saves Edit stages and waits for the update_job answer. */
export const saveStages = async (page, dialog) => {
	const answered = page.waitForResponse((res) => res.url().includes("jobs.update_job"));
	await dialog.save.click();
	return answered;
};

/** The Hiring plan table has the stages of Desk, in order, with interview, limit and people in each. */
export async function stagesTableCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const a = await hiring.createApplicant({ job });
	await hiring.createApplicant({ job });
	const b = await hiring.createApplicant({ job, stage: masters.stages.offer });
	await hiring.createApplicant({ job, stage: masters.stages.offer });
	await hiring.rejectApplicant({ applicant: b });
	await hiring.setStageSince({ applicant: a, day: -1 });

	const jobPage = await openPlan(page, job);
	const desk = (await api.getDocument("Job Opening", job.name)).custom_nh_stages;
	const people = await api.getDocList("Job Applicant", [["job_title", "=", job.name]], {
		fields: ["custom_nh_stage", "status"],
	});
	// A Rejected candidate is no longer in the process, so the stage does not count it.
	const active = (stage) =>
		people.filter((row) => row.custom_nh_stage === stage && row.status !== "Rejected").length;

	await expect
		.poll(() => jobPage.readStages())
		.toEqual(
			desk.map((row) => ({
				stage: row.stage,
				interview: row.interview_type || "No interview",
				team: "No team",
				limit: limitLabel(row.time_limit),
				count: active(row.stage),
				overdue: 0,
			}))
		);
	expect(active(masters.stages.offer)).toBe(1);
	await expect(jobPage.editStagesButton).toBeVisible();
	await expect(jobPage.stageRow(masters.stages.applied)).toHaveAttribute(
		"aria-label",
		`Edit stage ${masters.stages.applied}`
	);
}

/** A candidate in a stage past its limit makes a red "N overdue" badge next to the count. */
export async function overdueCase({ page, hiring }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const late = await hiring.createApplicant({ job, stage: masters.stages.screening });
	await hiring.createApplicant({ job, stage: masters.stages.screening });
	await hiring.setStageSince({ applicant: late, day: -10 });
	const onTime = await hiring.createApplicant({ job, stage: masters.stages.interview });
	await hiring.setStageSince({ applicant: onTime, day: -1 });

	const jobPage = await openPlan(page, job);
	// Screening has a limit of 3 days: one of its two candidates is 10 days in. Interview has 5: 1 day is fine.
	await expect(jobPage.stageRow(masters.stages.screening)).toContainText("1 overdue");
	await expect(jobPage.stageRow(masters.stages.interview)).not.toContainText("overdue");
	await expect(jobPage.stageRow(masters.stages.applied)).not.toContainText("overdue");
	expect(await jobPage.readStages()).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ stage: masters.stages.screening, count: 2, overdue: 1 }),
		])
	);
}

/** Time limit in the stage dialog: it shows the stage and its candidates, a custom limit is saved and the table follows. */
export async function stageDialogCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	await hiring.createApplicant({ job, stage: masters.stages.screening });
	await hiring.createApplicant({ job, stage: masters.stages.screening });
	const jobPage = await openPlan(page, job);

	await jobPage.stageRow(masters.stages.screening).click();
	await expect(
		jobPage.stageDialog.getByRole("heading", { name: masters.stages.screening })
	).toBeVisible();
	await expect(jobPage.stageDialog).toContainText("2 candidates in this stage");
	await expect(jobPage.stageLimit).toHaveText("3 days");
	await expect(jobPage.stageDialog).toContainText(masters.interviewTypes.screening);

	await jobPage.pickLimit("Custom");
	await jobPage.stageCustomDays.fill("9");
	await jobPage.stageSave.click();
	await expect(jobPage.stageDialog).toBeHidden();
	await expect(jobPage.stageRow(masters.stages.screening)).toContainText("9 days");
	const rows = await stagesInDesk(api, job);
	expect(rows.find((row) => row.stage === masters.stages.screening).time_limit).toBe(9);
}

/** Edit stages: add a stage with a time limit, save, then raise the limit in the stage dialog. */
export async function addStageCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob({
		stages: masters.stageRows.slice(0, 2),
	});
	const { jobPage, dialog } = await openEditStages(page, job);
	await expect(dialog.save).toBeDisabled();

	await dialog.addStage.click();
	// A new row has no stage yet, so the dialog cannot be saved.
	await expect(dialog.stagePicker(3)).toHaveText("Pick a stage");
	await dialog.pickStage(3, masters.stages.interview);
	await dialog.setLimit(3, "7 days");
	await expect(dialog.unsaved).toBeVisible();
	await saveStages(page, dialog);
	await expect(dialog.dialog).toBeHidden();

	const desk = await stagesInDesk(api, job);
	expect(desk.map((row) => row.stage)).toEqual([
		masters.stages.applied,
		masters.stages.screening,
		masters.stages.interview,
	]);
	expect(desk[2].time_limit).toBe(7);
	await expect(jobPage.stageRow(masters.stages.interview)).toContainText("7 days");

	await jobPage.stageRow(masters.stages.interview).click();
	await jobPage.pickLimit("Custom");
	await jobPage.stageCustomDays.fill("14");
	await jobPage.stageSave.click();
	await expect(jobPage.stageDialog).toBeHidden();
	await expect(jobPage.stageRow(masters.stages.interview)).toContainText("14 days");
	expect((await stagesInDesk(api, job))[2].time_limit).toBe(14);
}

/** Move up, Save: the new order is saved. */
export async function reorderCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openEditStages(page, job);
	await dialog.choose(4, "Move up");
	await expect
		.poll(() => dialog.stageNames())
		.toEqual([
			masters.stages.applied,
			masters.stages.screening,
			masters.stages.offer,
			masters.stages.interview,
		]);
	await saveStages(page, dialog);
	await expect(dialog.dialog).toBeHidden();
	expect(await stageNamesInDesk(api, job)).toEqual([
		masters.stages.applied,
		masters.stages.screening,
		masters.stages.offer,
		masters.stages.interview,
	]);
	await expect
		.poll(async () => (await jobPage.readStages()).map((row) => row.stage))
		.toEqual([
			masters.stages.applied,
			masters.stages.screening,
			masters.stages.offer,
			masters.stages.interview,
		]);
}

/** A stage with a candidate cannot be removed: the dialog says so, and the server refuses the same save. */
export async function removeWithCandidateCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	await hiring.createApplicant({ job, stage: masters.stages.offer });
	const { dialog } = await openEditStages(page, job);

	await dialog.choose(4, "Remove stage");
	await expect(dialog.blockedAlert).toContainText(
		`Move the candidate in ${masters.stages.offer} to another stage first.`
	);
	await expect(dialog.stagePicker(4)).toHaveText(masters.stages.offer);
	await expect(dialog.save).toBeDisabled();

	// The server holds the same rule for any other caller.
	const rows = (await api.getDocument("Job Opening", job.name)).custom_nh_stages;
	const refused = await api.callApi("/api/method/next_hire.api.jobs.update_job", {
		method: "POST",
		data: { name: job.name, values: { custom_nh_stages: rows.slice(0, 3) } },
	});
	expect(refused.ok).toBe(false);
	expect(JSON.stringify(refused.body)).toContain("to another stage first");
	expect(await stageNamesInDesk(api, job)).toContain(masters.stages.offer);
}

/** Duplicate, Move up, Remove with Undo, a repeated stage refused, and Cancel saves nothing. */
export async function stageActionsCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const before = await stageNamesInDesk(api, job);
	const { dialog } = await openEditStages(page, job);

	await dialog.choose(2, "Move up");
	await expect
		.poll(() => dialog.stageNames())
		.toEqual([before[1], before[0], before[2], before[3]]);

	await dialog.choose(1, "Duplicate");
	await expect(dialog.rows).toHaveCount(5);
	// The same stage twice cannot be saved: the app says so and Desk keeps the old list.
	await saveStages(page, dialog);
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		/is in the pipeline more than once/
	);
	expect(await stageNamesInDesk(api, job)).toEqual(before);

	await dialog.choose(2, "Remove stage");
	await expect(dialog.rows).toHaveCount(4);
	await expect(dialog.removedBar).toContainText(`Removed ${before[1]}.`);
	await dialog.undo.click();
	await expect(dialog.rows).toHaveCount(5);

	await dialog.cancel.click();
	await expect(dialog.dialog).toBeHidden();
	expect(await stageNamesInDesk(api, job)).toEqual(before);
	expect(masters.stages.applied).toBe(before[0]);
}

/** Move handle with the arrow keys: the stage moves up and down and Save switches on and off. */
export async function keyboardReorderCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const { dialog } = await openEditStages(page, job);
	const original = [
		masters.stages.applied,
		masters.stages.screening,
		masters.stages.interview,
		masters.stages.offer,
	];

	await expect(dialog.save).toBeDisabled();
	await dialog.handle(3).focus();
	await page.keyboard.press("ArrowUp");
	await expect
		.poll(() => dialog.stageNames())
		.toEqual([original[0], original[2], original[1], original[3]]);
	await expect(dialog.save).toBeEnabled();

	await dialog.handle(2).focus();
	await page.keyboard.press("ArrowDown");
	await expect.poll(() => dialog.stageNames()).toEqual(original);
	await expect(dialog.save).toBeDisabled();
	expect(await stageNamesInDesk(api, job)).toEqual(original);
}

/** A stage's team email is typed, saved and removed again; the job keeps its name. */
export async function teamEmailCase({ page, hiring, api }) {
	const { uniqueEmail } = await import("../utils/names");
	const email = uniqueEmail("team");
	const job = await hiring.createJob();
	const { dialog } = await openEditStages(page, job);

	await dialog.choose(2, "Edit details");
	const details = dialog.details(2);
	await details.teamInput.fill(email);
	await details.teamInput.press("Enter");
	await expect(dialog.row(2)).toContainText(email);
	await saveStages(page, dialog);
	await expect(dialog.dialog).toBeHidden();
	expect((await stagesInDesk(api, job))[1].team).toBe(email);
	expect((await api.getDocument("Job Opening", job.name)).name).toBe(job.name);

	const reopened = await openEditStages(page, job);
	await reopened.dialog.choose(2, "Edit details");
	await reopened.dialog
		.row(2)
		.getByRole("button", { name: new RegExp(`Remove .*${email}`) })
		.click();
	await saveStages(page, reopened.dialog);
	await expect(reopened.dialog.dialog).toBeHidden();
	expect((await stagesInDesk(api, job))[1].team ?? null).toBeNull();
}
