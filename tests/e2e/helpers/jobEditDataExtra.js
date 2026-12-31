import { expect } from "@playwright/test";
import { JobEditPage } from "../pageObjects/jobEditPage";
import { AddCandidateMenu } from "../pageObjects/jobAddCandidate";
import { ReferralDialog, TalentPoolDialog } from "../pageObjects/jobAddCandidateDialogs";
import { credentialsFor } from "../utils/roles";
import { uniqueEmail, uniqueName } from "../utils/names";
import { openPlan, skillsInDesk, stagesInDesk } from "./jobEditDataStages";
import { openEditStages } from "./jobEditDataStages";

// Test bodies that do not fit the other topics: the Hiring team card, the talent pool counts,
// the referral dialog, dark mode, and what a role without write sees.

/** The Hiring plan cards equal Desk: hiring managers and stage teams on the Hiring team card, the Team column and the skills. */
export async function planCardsCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	const manager = credentialsFor("hr-manager");
	const panel = credentialsFor("interviewer");
	const job = await hiring.createJob({ hiringManagers: ["hr-manager"] });
	const rows = (await api.getDocument("Job Opening", job.name)).custom_nh_stages;
	rows[1].team = panel.email;
	await api.updateDocument("Job Opening", job.name, { custom_nh_stages: rows });

	const jobPage = await openPlan(page, job);
	// The manager is on all rounds, the panel member on the round whose Team lists them.
	const managerRow = jobPage.teamCard.getByRole("listitem").filter({ hasText: manager.name });
	await expect(managerRow).toContainText("Hiring manager");
	await expect(managerRow).toContainText("All rounds");
	const panelRow = jobPage.teamCard.getByRole("listitem").filter({ hasText: panel.name });
	await expect(panelRow).toContainText("Panel");
	await expect(panelRow).toContainText(masters.stages.screening);
	await expect(jobPage.teamCard.getByRole("listitem")).toHaveCount(2);

	const stages = await jobPage.readStages();
	expect(stages.map((row) => row.team === "No team")).toEqual([true, false, true, true]);
	await expect(jobPage.skillChips()).toHaveText(await skillsInDesk(api, job));
	expect((await stagesInDesk(api, job))[1].team).toBe(panel.email);
}

/** Position of the stage in its dialog: "Stage 2 of 4". */
export async function stagePositionCase({ page, hiring }) {
	const masters = await hiring.masters();
	const job = await hiring.createJob();
	const jobPage = await openPlan(page, job);
	await jobPage.stageRow(masters.stages.screening).click();
	await expect(jobPage.stageDialog).toContainText("Stage 2 of 4");
}

/** After a Move with the arrow keys the focus stays on the moved handle, so the next arrow press works. */
export async function focusStaysCase({ page, hiring }) {
	const job = await hiring.createJob();
	const { dialog } = await openEditStages(page, job);
	await dialog.handle(3).focus();
	await page.keyboard.press("ArrowUp");
	await expect.poll(async () => (await dialog.stageNames())[1]).toBeTruthy();
	await expect(dialog.handle(2)).toBeFocused();
}

/** Dark mode from the app menu: the theme is kept and the Hiring plan, Posting and Edit job stay readable and inside the page. */
export async function darkModeCase({ page, hiring }) {
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await jobPage.shell.nav.getByRole("button", { name: /NextHire/ }).click();
	await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
	await expect.poll(() => page.evaluate(() => localStorage.getItem("theme"))).toBe("dark");

	const overflow = () =>
		page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
	const contrast = (locator) =>
		locator.evaluate((el) => {
			const color = getComputedStyle(el).color;
			const background = getComputedStyle(document.body).backgroundColor;
			return { color, background };
		});
	await jobPage.openPlan();
	await expect(jobPage.stagesTable).toBeVisible();
	expect(await overflow()).toBeLessThanOrEqual(0);
	const text = await contrast(jobPage.title);
	// Light text on a dark page: the text colour is lighter than the background.
	const level = (rgb) =>
		rgb
			.match(/\d+/g)
			.slice(0, 3)
			.map(Number)
			.reduce((a, b) => a + b, 0);
	expect(level(text.color)).toBeGreaterThan(level(text.background));
	await jobPage.openPosting();
	expect(await overflow()).toBeLessThanOrEqual(0);
	await jobPage.editButton.click();
	const dialog = page.getByRole("dialog", { name: "Edit job" });
	await expect(dialog).toBeVisible();
	const box = await dialog.boundingBox();
	const view = page.viewportSize();
	expect(box.x).toBeGreaterThanOrEqual(0);
	expect(box.x + box.width).toBeLessThanOrEqual(view.width);
	expect(box.y + box.height).toBeLessThanOrEqual(view.height);
}

/** The pool's group counts as Desk would count them: the newest 200 past applications, one per email, silver medalists apart. */
const poolCountsInDesk = async (api, jobName) => {
	const emailsInJob = new Set(
		(
			await api.getDocList("Job Applicant", [["job_title", "=", jobName]], {
				fields: ["email_id"],
			})
		).map((row) => (row.email_id ?? "").toLowerCase())
	);
	const reasons = (
		await api.getDocList("Rejection Reason", [["talent_pool", "=", 1]], { fields: ["name"] })
	).map((row) => row.name);
	const base = [
		["job_title", "!=", jobName],
		["job_title", "is", "set"],
		["status", "in", ["Rejected", "Hold"]],
	];
	const fields = ["name", "email_id", "custom_nh_rejection_reason"];
	const kept = reasons.length
		? await api.getDocList(
				"Job Applicant",
				[...base, ["custom_nh_rejection_reason", "in", reasons]],
				{
					fields,
					limit: 200,
					orderBy: "creation desc",
				}
		  )
		: [];
	const latest = await api.getDocList("Job Applicant", base, {
		fields,
		limit: 200,
		orderBy: "creation desc",
	});
	const seen = new Map();
	for (const row of [...kept, ...latest]) {
		const email = (row.email_id ?? "").toLowerCase();
		if (email && !emailsInJob.has(email) && !seen.has(email)) seen.set(email, row);
	}
	const silver = [...seen.values()].filter((row) =>
		reasons.includes(row.custom_nh_rejection_reason)
	).length;
	return { all: seen.size, silver, past: seen.size - silver };
};

/** The talent pool counts equal Desk. Both sides are read together and the dialog is opened again on each try, because other people add candidates. */
export async function poolCountsCase({ page, hiring, api }) {
	const masters = await hiring.masters();
	// One silver medalist and one plain past applicant of our own, so the counts are not zero.
	const past = await hiring.createJob();
	const silver = await hiring.createApplicant({ job: past });
	await hiring.rejectApplicant({ applicant: silver, reason: masters.talentPoolReason });
	const plain = await hiring.createApplicant({ job: past });
	await hiring.rejectApplicant({ applicant: plain });
	const job = await hiring.createJob();
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	const menu = new AddCandidateMenu(page);
	const pool = new TalentPoolDialog(page);

	await expect
		.poll(
			async () => {
				await menu.choose("Add from talent pool");
				await expect(pool.group("All")).toBeVisible();
				const shown = {
					all: await pool.count("All"),
					silver: await pool.count("Silver medalists"),
					past: await pool.count("Past applicants"),
					referral: await pool.count("Referrals"),
				};
				await pool.cancel.click();
				await expect(pool.root).toBeHidden();
				const desk = await poolCountsInDesk(api, job.name);
				// What the page shows minus what Desk has: zero in every group when they agree.
				return {
					// "All" also lists the referrals: Desk's past applications are the rest.
					all: shown.all - shown.referral - desk.all,
					silver: shown.silver - desk.silver,
					past: shown.past - desk.past,
				};
			},
			{ timeout: 60000, intervals: [1000] }
		)
		.toEqual({ all: 0, silver: 0, past: 0 });
	await menu.choose("Add from talent pool");
	const shown = await pool.count("All");
	expect(shown).toBeGreaterThanOrEqual(2);
	await expect(pool.group("Referrals")).toBeVisible();
}

/** Ask the team for referrals: the menu item and the dialog (Departments, Also send to, a message), Send off until a person is picked. */
export async function referralMenuCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const context = await api.callMethod(
		"next_hire.api.sourcing.get_add_context",
		{ job: job.name },
		{
			v2: true,
			httpMethod: "GET",
		}
	);
	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	const menu = new AddCandidateMenu(page);
	await menu.open();
	await expect(menu.item("Ask the team for referrals")).toBeVisible();
	await menu.item("Ask the team for referrals").click();
	const dialog = new ReferralDialog(page);
	await expect(dialog.root).toBeVisible();
	await expect(dialog.departments).toBeVisible();
	await expect(dialog.employees).toBeVisible();
	await expect(dialog.message).toHaveValue(new RegExp(`we are hiring for ${job.job_title}`));
	await expect(dialog.send).toBeDisabled();
	expect(context.referral_parameter).toBeTruthy();
	await dialog.cancel.click();
	await expect(dialog.root).toBeHidden();
}

/** A role without write on the job sees the job read only: no Edit, no Add candidate, and ?edit= opens nothing. */
export async function readOnlyCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	const write = await api.callMethod(
		"frappe.client.has_permission",
		{ doctype: "Job Opening", docname: job.name, perm_type: "write" },
		{ httpMethod: "GET" }
	);
	expect(write.has_permission ?? write).toBe(false);

	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name, "?tab=posting");
	await expect(jobPage.descriptionCard).toBeVisible();
	await expect(jobPage.editButton).toHaveCount(0);
	await expect(jobPage.addCandidateButton).toHaveCount(0);
	await expect(jobPage.descriptionEditButton).toHaveCount(0);

	await page.goto(`/next-hire/jobs/${job.name}?edit=details`);
	await expect(jobPage.title).toBeVisible();
	await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** A role that cannot create a Job Applicant gets no Add candidate button and so no import dialog or template. */
export async function noAddCandidateCase({ page, hiring, api }) {
	const job = await hiring.createJob();
	// The role may not create a Job Applicant: Desk refuses it (nothing is saved).
	const refused = await api.callApi("/api/resource/Job Applicant", {
		method: "POST",
		data: {
			applicant_name: uniqueName("Nobody"),
			email_id: uniqueEmail("nobody"),
			job_title: job.name,
		},
	});
	expect(refused.status).toBe(403);

	const jobPage = new JobEditPage(page);
	await jobPage.goto(job.name);
	await expect(jobPage.addCandidateButton).toHaveCount(0);
	await expect(jobPage.editButton).toHaveCount(0);
	await expect(page.getByRole("button", { name: /Import|Upload resumes/ })).toHaveCount(0);
	// What is left is what the role may do: the More actions menu.
	await expect(jobPage.moreButton).toBeVisible();
}
