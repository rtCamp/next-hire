import { expect } from "@playwright/test";
import { JobEditPage, searchAndPick } from "../pageObjects/jobEditPage";
import { trackRequests } from "../utils/requests";
import { openEditDialog, saveEdit } from "./jobEditDataDetails";
import { openPlan, skillsInDesk } from "./jobEditDataStages";

// Test bodies for Required skills (the card, Edit skills and the job form) and for the
// Hiring plan and Job page values that read straight from Desk.

/** A job with two skills in a set order (the designation's skill is E2E Skill). */
const jobWithSkills = async (hiring, api, skills) => {
	const job = await hiring.createJob();
	await api.updateDocument("Job Opening", job.name, {
		custom_nh_required_skills: skills.map((skill) => ({ skill })),
	});
	return job;
};

/** Saves Edit skills and waits for the update_job answer. */
const saveSkills = async (page, jobPage) => {
	const answered = page.waitForResponse((res) => res.url().includes("jobs.update_job"));
	await jobPage.skillsSave.click();
	await answered;
	await expect(jobPage.skillsDialog).toBeHidden();
};

/** The Required skills card lists the job's skills as chips, in Desk's order, with Edit skills for a role that may write. */
export async function skillsCardCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const [first, second] = [...masters.skills].reverse();
	const job = await jobWithSkills(hiring, api, [first, second]);
	const jobPage = await openPlan(page, job);
	await expect(jobPage.skillChips()).toHaveText(await skillsInDesk(api, job));
	await expect(jobPage.skillChips()).toHaveText([first, second]);
	await expect(jobPage.editSkillsButton).toBeVisible();
}

/** Edit skills: remove a skill. Save turns on with the change, the card and Desk follow. */
export async function removeSkillCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await jobWithSkills(hiring, api, masters.skills);
	const jobPage = await openPlan(page, job);
	await jobPage.editSkillsButton.click();
	await expect(jobPage.skillsSave).toBeDisabled();
	await jobPage.skillRemove(masters.skills[0]).click();
	await expect(jobPage.skillsSave).toBeEnabled();
	await saveSkills(page, jobPage);
	await expect(jobPage.skillChips()).toHaveText([masters.skills[1]]);
	expect(await skillsInDesk(api, job)).toEqual([masters.skills[1]]);
}

/** Edit skills: add a skill and save. Only the skills change, and a skill already in the list is not offered again. */
export async function addSkillCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const before = await api.getDocument("Job Opening", job.name);
	const jobPage = await openPlan(page, job);
	await jobPage.editSkillsButton.click();
	await jobPage.skillsAdd.click();
	// A skill already in the list is not offered again.
	await page.getByRole("listbox").getByRole("combobox").fill(masters.skills[0]);
	await expect(page.getByRole("option", { name: masters.skills[0], exact: true })).toHaveCount(
		0
	);
	await searchAndPick(page, masters.skills[1]);
	await expect(jobPage.skillsDialog).toContainText(masters.skills[1]);
	await saveSkills(page, jobPage);

	await expect(jobPage.skillChips()).toHaveText([masters.skills[0], masters.skills[1]]);
	const after = await api.getDocument("Job Opening", job.name);
	expect(after.custom_nh_required_skills.map((row) => row.skill)).toEqual(masters.skills);
	// The save writes the skills and nothing else.
	for (const field of [
		"job_title",
		"designation",
		"status",
		"vacancies",
		"custom_nh_priority",
	]) {
		expect(after[field]).toEqual(before[field]);
	}
	expect(after.custom_nh_stages.map((row) => row.stage)).toEqual(
		before.custom_nh_stages.map((row) => row.stage)
	);
}

/** "Use <designation>'s skills" puts the designation's skills back and the unsaved change goes away. */
export async function useDesignationSkillsCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const jobPage = await openPlan(page, job);
	await jobPage.editSkillsButton.click();
	await jobPage.addSkill(masters.skills[1]);
	await expect(jobPage.skillsSave).toBeEnabled();
	await expect(jobPage.skillsDialog).toContainText("Unsaved changes");

	await jobPage.skillsDialog
		.getByRole("button", { name: `Use ${masters.designation}'s skills` })
		.click();
	await expect(
		jobPage.skillsDialog.getByRole("button", { name: `Remove ${masters.skills[1]}` })
	).toHaveCount(0);
	await expect(jobPage.skillRemove(masters.skills[0])).toBeVisible();
	await expect(jobPage.skillsSave).toBeDisabled();
	expect(await skillsInDesk(api, job)).toEqual([masters.skills[0]]);
}

/** Job form, Details tab: remove a skill and save, then add it again and save. */
export async function formSkillsCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const job = await jobWithSkills(hiring, api, masters.skills);
	const { dialog } = await openEditDialog(page, job);
	await dialog.removeSkill(masters.skills[1]).click();
	await saveEdit(page, dialog);
	await expect(dialog.root).toBeHidden();
	expect(await skillsInDesk(api, job)).toEqual([masters.skills[0]]);

	const second = await openEditDialog(page, job);
	await second.dialog.pickSkill(masters.skills[1]);
	await saveEdit(page, second.dialog);
	await expect(second.dialog.root).toBeHidden();
	expect(await skillsInDesk(api, job)).toEqual(masters.skills);
}

/** Opens the Hiring plan of a Closed job and a job with no candidates: badge, buttons, days open and empty columns. */
export async function closedJobCase({ page, hiring, api }) {
	const job = await hiring.createJob({ status: "Closed", openedDay: -5 });
	const empty = await hiring.createJob();
	const desk = await api.getDocument("Job Opening", job.name);
	const days = Math.round(
		(new Date(desk.closed_on) - new Date(desk.custom_nh_opened_on)) / 86400000
	);

	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await expect(jobPage.header.getByRole("link", { name: "Careers page" })).toHaveCount(0);
	await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
	await expect(jobPage.addCandidateButton).toBeDisabled();
	await expect(jobPage.editButton).toBeEnabled();
	await expect(page.getByText(`${days} days open`)).toBeVisible();
	await jobPage.planTab.click();
	await expect(page.getByRole("term").filter({ hasText: /^Closed$/ })).toBeVisible();

	// A job with no candidates: the tiles read zero and each column says so.
	await jobPage.goto(empty.name);
	await expect(page.getByText("No candidates", { exact: true }).first()).toBeVisible();
	await expect(jobPage.candidatesTab).toContainText("0");
}

/** The Hiring plan values equal Desk, and a field with no value reads "Not set". */
export async function planValuesCase({ page, hiring, api }) {
	const job = await hiring.createJob({ priority: "High", openedDay: -3 });
	const desk = await api.getDocument("Job Opening", job.name);
	const jobPage = await openPlan(page, job);
	const terms = await page.getByRole("term").allInnerTexts();
	const definitions = await page.getByRole("definition").allInnerTexts();
	const shown = Object.fromEntries(terms.map((term, index) => [term, definitions[index]]));
	const short = (iso) =>
		new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(
			new Date(`${iso.slice(0, 10)}T12:00:00`)
		);
	expect(shown).toMatchObject({
		Openings: String(desk.vacancies),
		Priority: desk.custom_nh_priority,
		"Staffing plan": "Not set",
		Posted: short(desk.posted_on),
		Closes: "Not set",
		"Days open": "3",
		Designation: desk.designation,
		Department: desk.department,
		"Employment type": "Not set",
		"Job type": desk.custom_nh_job_type,
		Location: "Not set",
		"Work mode": "Not set",
		Company: desk.company,
		"Salary range": "Not set",
	});
	await expect(jobPage.editStagesButton).toBeVisible();
	await expect(jobPage.editSkillsButton).toBeVisible();
}

/** Every tab of the job page loads with no failed request and no error card. */
export async function noFailedRequestsCase({ page, hiring }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob({ hiringManagers: ["hr-manager"] });
	await hiring.createApplicant({ job });
	await hiring.createApplicant({ job, stage: masters.stages.screening });
	const watcher = trackRequests(page);
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await expect(page.getByText("Active candidates")).toBeVisible();
	await jobPage.planTab.click();
	await expect(jobPage.stageRows.first()).toBeVisible();
	await jobPage.postingTab.click();
	await expect(jobPage.descriptionCard).toBeVisible();
	await watcher.settled();
	expect(watcher.failures).toEqual([]);
	await expect(page.getByText("Could not load")).toHaveCount(0);
}
