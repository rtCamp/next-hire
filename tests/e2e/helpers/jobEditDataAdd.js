import { expect } from "@playwright/test";
import { JobEditPage } from "../pageObjects/jobEditPage";
import { AddCandidateDialog, AddCandidateMenu } from "../pageObjects/jobAddCandidate";
import { TalentPoolDialog } from "../pageObjects/jobAddCandidateDialogs";
import { uniqueEmail, uniqueName } from "../utils/names";
import { applicantsOf } from "./jobEditData";
import { credentialsFor } from "../utils/roles";

// Test bodies for the Add candidate menu and the "Add a candidate" dialog. A candidate the app
// makes is tracked with `seed.trackWhere` (it also tracks the Interview of a stage that has one).

/** Opens a job and its Add a candidate dialog. */
export const openAddCandidate = async (page, job) => {
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	const menu = new AddCandidateMenu(page);
	await menu.choose("Add a candidate");
	const dialog = new AddCandidateDialog(page);
	await dialog.root.waitFor();
	// The stage list loads with the job: the select is off until the stages are in.
	await expect(dialog.target.stage).toBeEnabled();
	return { jobPage, menu, dialog };
};

/** Tracks the Job Applicants of a job (and the Interviews the stage made) so the test cleans them up. */
export const trackApplicants = async (seed, job, { interviews = true } = {}) => {
	const rows = await seed.trackWhere("Job Applicant", [["job_title", "=", job.name]]);
	// A stage with an interview type makes the Interview itself: one query for all of them.
	if (interviews && rows.length) {
		await seed.trackWhere("Interview", [["job_applicant", "in", rows.map((row) => row.name)]]);
	}
	return rows;
};

/** The `added` list of an add_candidates answer: under `message` (a Frappe method) or under `data` (the v2 API). */
const addedOf = async (response) => {
	const body = await response.json();
	return (body.message ?? body.data).added;
};

/** Waits for add_candidates and returns its answer, for a click that adds. */
export const addingAnswered = (page) =>
	page.waitForResponse((res) => res.url().includes("sourcing.add_candidates"));

/** The menu lists every way to add, a bad email keeps Add off, a valid add lands in the first stage and a repeat is refused. */
export async function addCandidateCase({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	const menu = new AddCandidateMenu(page);
	await menu.open();
	for (const item of [
		"Add a candidate",
		"Upload resumes",
		"Import from spreadsheet",
		"Add from talent pool",
	]) {
		await expect(menu.item(item)).toBeVisible();
	}
	await menu.item("Add a candidate").click();
	const dialog = new AddCandidateDialog(page);
	await expect(dialog.target.stage).toBeEnabled();

	const email = uniqueEmail("added");
	const name = uniqueName("Cand");
	await dialog.fill({ first: name, email: "not-an-email" });
	await expect(dialog.add).toBeDisabled();
	await expect(dialog.addAnother).toBeDisabled();

	await dialog.email.fill(email);
	await expect(dialog.add).toBeEnabled();
	const answered = addingAnswered(page);
	await dialog.add.click();
	expect(await addedOf(await answered)).toHaveLength(1);
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);

	const rows = await applicantsOf(api, job.name, [
		"name",
		"applicant_name",
		"email_id",
		"custom_nh_stage",
	]);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({ email_id: email, custom_nh_stage: masters.stages.applied });
	// Every list reloads: the tab count and the board show the new candidate.
	await expect(jobPage.candidatesTab).toContainText("1");
	await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();

	// The same email again is refused with a message and nothing is added.
	await menu.choose("Add a candidate");
	await dialog.fill({ first: "Again", email });
	await dialog.add.click();
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		`${email} is already in this job.`
	);
	await expect(dialog.root).toBeVisible();
	expect(await applicantsOf(api, job.name)).toHaveLength(1);
}

/** Source, referrer, owner, Save and add another keeps the choices, and a repeat email in capitals is refused. */
export async function sourceOwnerCase({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const owner = await hiring.userOf("hr-user");
	// The HR User login of this run: its name comes from .env, so no person's name is in the suite.
	const ownerName = credentialsFor("hr-user").name;
	const job = await hiring.createJob();
	const { dialog } = await openAddCandidate(page, job);
	const email = uniqueEmail("source");

	await dialog.fill({
		first: uniqueName("Src"),
		email,
		phone: "9000000123",
		title: "Test engineer",
		company: "Samplesoft",
	});
	await dialog.target.chooseStage(masters.stages.offer);
	await dialog.target.pick(dialog.target.source, "Walk In");
	await dialog.target.pick(dialog.target.owner, ownerName);
	await expect(dialog.target.owner).toContainText(ownerName);

	const answered = addingAnswered(page);
	await dialog.addAnother.click();
	expect(await addedOf(await answered)).toHaveLength(1);
	// The dialog stays open: names are empty, stage, source and owner are kept.
	await expect(dialog.root).toBeVisible();
	await expect(dialog.firstName).toHaveValue("");
	await expect(dialog.email).toHaveValue("");
	await expect(dialog.target.stage).toHaveText(masters.stages.offer);
	await expect(dialog.target.source).toContainText("Walk In");
	await expect(dialog.target.owner).toContainText(ownerName);
	await trackApplicants(seed, job);

	const [saved] = await applicantsOf(api, job.name, [
		"name",
		"applicant_name",
		"email_id",
		"phone_number",
		"source",
		"custom_nh_stage",
		"custom_nh_current_title",
		"custom_nh_current_company",
	]);
	expect(saved).toMatchObject({
		email_id: email,
		phone_number: "9000000123",
		source: "Walk In",
		custom_nh_stage: masters.stages.offer,
		custom_nh_current_title: "Test engineer",
		custom_nh_current_company: "Samplesoft",
	});
	const todos = await api.getDocList(
		"ToDo",
		[
			["reference_type", "=", "Job Applicant"],
			["reference_name", "=", saved.name],
		],
		{ fields: ["allocated_to", "status"] }
	);
	expect(todos).toEqual([{ allocated_to: owner, status: "Open" }]);
	await seed.trackWhere("ToDo", [["reference_name", "=", saved.name]]);

	// The same email in capitals is the same person.
	await dialog.fill({ first: "Repeat", email: email.toUpperCase() });
	await dialog.add.click();
	await expect(page.getByRole("region", { name: /Notifications/ })).toContainText(
		"is already in this job."
	);
	expect(await applicantsOf(api, job.name)).toHaveLength(1);
}

/** Source Campaign: a Campaign box appears and the candidate is saved with the source and the campaign. */
export async function campaignCase({ page, hiring, api, seed }) {
	const job = await hiring.createJob();
	const { dialog } = await openAddCandidate(page, job);
	const email = uniqueEmail("campaign");
	const campaign = uniqueName("Job fair");
	await expect(dialog.target.campaign).toBeHidden();
	await dialog.fill({ first: uniqueName("Camp"), email });
	await dialog.target.pick(dialog.target.source, "Campaign");
	await dialog.target.campaign.fill(campaign);

	const answered = addingAnswered(page);
	await dialog.add.click();
	await answered;
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);
	const [saved] = await applicantsOf(api, job.name, [
		"email_id",
		"source",
		"custom_nh_utm_campaign",
	]);
	expect(saved).toMatchObject({
		email_id: email,
		source: "Campaign",
		custom_nh_utm_campaign: campaign,
	});
}

/** The stage emails checkbox names the stage once: "Send the <stage> stage emails", and "Send the stage emails" with no stage. */
export async function stageEmailsLabelCase({ page, hiring }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const { dialog } = await openAddCandidate(page, job);
	// No stage is picked yet: the label does not name one, and says "stage" once.
	await expect(dialog.target.emails).toHaveAccessibleName(/^Send the stage emails/);
	await expect(dialog.target.emails).not.toHaveAccessibleName(/stage stage/i);
	await dialog.target.chooseStage(masters.stages.offer);
	await expect(dialog.target.emails).toHaveAccessibleName(
		new RegExp(`^Send the ${masters.stages.offer} stage emails`)
	);
	await expect(dialog.target.emails).not.toHaveAccessibleName(/stage stage/i);
}

/** Adding to a chosen stage: the candidate lands there and the tab count, the board and the stage table follow. */
export async function chosenStageCase({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const { jobPage, dialog } = await openAddCandidate(page, job);
	const name = uniqueName("Staged");
	await dialog.fill({ first: name, email: uniqueEmail("staged") });
	await dialog.target.chooseStage(masters.stages.offer);
	await expect(dialog.target.emails).toHaveAccessibleName(
		new RegExp(`^Send the ${masters.stages.offer} stage emails`)
	);
	const answered = addingAnswered(page);
	await dialog.add.click();
	await answered;
	await expect(dialog.root).toBeHidden();
	await trackApplicants(seed, job);

	const [saved] = await applicantsOf(api, job.name, ["custom_nh_stage"]);
	expect(saved.custom_nh_stage).toBe(masters.stages.offer);
	await expect(jobPage.candidatesTab).toContainText("1");
	await expect(page.getByRole("link", { name: new RegExp(name) })).toBeVisible();
	await jobPage.openPlan();
	await expect
		.poll(
			async () =>
				(await jobPage.readStages()).find((row) => row.stage === masters.stages.offer)
					?.count
		)
		.toBe(1);
}

/** The Add candidate button of a Closed job is off, with a tooltip that says why. */
export async function closedJobAddOffCase({ page, hiring }) {
	const job = await hiring.createJob({ status: "Closed" });
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await expect(page.getByText("Closed", { exact: true }).first()).toBeVisible();
	await expect(jobPage.addCandidateButton).toBeDisabled();
	await expect(jobPage.addCandidateButton).toHaveAttribute(
		"title",
		"This job is not open, so it takes no new candidates"
	);
	await expect(jobPage.editButton).toBeEnabled();
	await expect(page.getByRole("link", { name: "Careers page" })).toHaveCount(0);
}

/** Past applicants of other jobs are in the talent pool: search finds one, adding makes a new application linked to the old one. */
export async function talentPoolCase({ page, hiring, api, seed }) {
	const masters = await hiring.masters();
	const past = await hiring.createJob();
	const person = await hiring.createApplicant({ job: past });
	await hiring.rejectApplicant({ applicant: person, reason: masters.talentPoolReason });
	const job = await hiring.createJob();

	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await new AddCandidateMenu(page).choose("Add from talent pool");
	const pool = new TalentPoolDialog(page);
	await pool.root.waitFor();
	await expect(pool.add).toBeDisabled();
	await pool.search.fill(person.email_id);
	const row = pool.person(person.applicant_name);
	await expect(row).toBeVisible();
	await expect(pool.root.getByText("Silver medalist", { exact: true }).first()).toBeVisible();
	await expect(pool.root).toContainText(`Kept for later: ${masters.talentPoolReason}`);
	await row.check();
	await expect(pool.add).toHaveText(/^Add 1/);
	const answered = page.waitForResponse((res) => res.url().includes("sourcing.add_from_pool"));
	await pool.add.click();
	expect(await addedOf(await answered)).toHaveLength(1);
	await expect(pool.root).toBeHidden();
	await trackApplicants(seed, job);

	const [added] = await applicantsOf(api, job.name, [
		"name",
		"email_id",
		"applicant_name",
		"custom_nh_previous_application",
		"custom_nh_stage",
	]);
	expect(added).toMatchObject({
		email_id: person.email_id,
		applicant_name: person.applicant_name,
		custom_nh_previous_application: person.name,
		custom_nh_stage: masters.stages.applied,
	});
	// Adding is the end of it for that person: they are in the job now, so the pool no longer lists them.
	await new AddCandidateMenu(page).choose("Add from talent pool");
	await pool.search.fill(person.email_id);
	await expect(pool.empty).toBeVisible();
}
