const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import { RejectDialog, StageEmailDialog } from "../../pageObjects/candidatePageDialogs";
import {
	activityLine,
	activityOf,
	attachFile,
	browserToday,
	daysOfLimit,
	candidateOf,
	daysBetween,
	documentsOf,
	resumeFile,
	seedCandidate,
	shortDateLabel,
	sizeLabel,
	stageEmailJob,
	stageLogOf,
} from "../../helpers/candidateProfileData";
import { waitForMail } from "../../helpers/mail";
import { gates } from "../../utils/gates";
import { credentialsFor } from "../../utils/roles";
import { minutesToMidnight } from "../../utils/dateUtils";
import { uniqueName } from "../../utils/names";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);
const WHO = credentialsFor("hr-user").name;
const SAYS = {
	applied: "applied",
	status: "changed the status",
	stage: "moved the candidate",
	note: "added a note",
	interview: "scheduled",
	offer: "created an offer",
};

test.describe("HR User: Candidate page, status, stage, reject and activity", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test("C-44: Change status as HR User: Hold saves, then back to Open", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		await candidate.chooseStatus("Hold");
		await expect.poll(async () => (await deskOf(api, applicant.name)).status).toBe("Hold");
		await expect(candidate.panel.getByText("Hold", { exact: true }).first()).toBeVisible();
		await candidate.chooseStatus("Open");
		await expect.poll(async () => (await deskOf(api, applicant.name)).status).toBe("Open");
	});

	test("C-184: Change status to Rejected opens the Reject dialog and the status stays Open", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const dialog = new RejectDialog(candidate.page);
		await candidate.goto(applicant.name);
		await candidate.chooseStatus("Rejected");
		await expect(dialog.root).toBeVisible();
		await expect(dialog.root.getByText("(required)", { exact: true })).toBeVisible();
		await expect(dialog.rejectOnly).toBeDisabled();
		await dialog.cancel.click();
		await expect(dialog.root).toBeHidden();
		expect((await deskOf(api, applicant.name)).status).toBe("Open");
	});

	test("C-73: Move to stage both ways without emails as HR User, and the Activity log", async ({
		hiring,
		api,
		seed,
	}) => {
		const mail = await stageEmailJob(hiring, seed, api);
		const applicant = await hiring.createApplicant({ job: mail.job });
		test.skip(
			!(await candidateOf(api, applicant.name)).ask_stage_emails,
			"Next Hire Settings send the stage emails without asking"
		);
		const dialog = new StageEmailDialog(candidate.page);
		await candidate.goto(applicant.name);

		// The menu lists the job's stages in order, the current one checked and disabled
		await candidate.moveToStageButton.click();
		const entries = await candidate.page.getByRole("menuitem").allInnerTexts();
		const stages = (await candidateOf(api, applicant.name)).stages.map((row) => row.stage);
		expect(entries.map((entry) => entry.replace(" (current)", "").trim())).toEqual(stages);
		await expect(candidate.menuItem(`${mail.first} (current)`)).toBeDisabled();
		await candidate.menuItem(mail.stage).click();
		await dialog.withoutEmails.click();
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_stage)
			.toBe(mail.stage);
		await candidate.chooseStage(mail.first);
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_stage)
			.toBe(mail.first);
		await expect(candidate.stageLine).toContainText(`Stage ${mail.first}`);

		await candidate.openActivity("Stage and status");
		const log = (await stageLogOf(api, applicant.name)).filter((row) => row.from_stage);
		expect(log.map((row) => [row.from_stage, row.to_stage])).toEqual([
			[mail.first, mail.stage],
			[mail.stage, mail.first],
		]);
		const moves = candidate.activityItems.filter({ hasText: SAYS.stage });
		await expect(moves).toHaveCount(2);
		await expect(moves.nth(0)).toContainText(
			activityLine(WHO, SAYS.stage, mail.stage, mail.first)
		);
		await expect(moves.nth(1)).toContainText(
			activityLine(WHO, SAYS.stage, mail.first, mail.stage)
		);
		expect((await activityOf(api, applicant.name, ["email"])).items).toEqual([]);
	});

	test("C-47: Move and send emails as HR User: the candidate gets the stage email", async ({
		hiring,
		api,
		seed,
	}) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const mail = await stageEmailJob(hiring, seed, api);
		const applicant = await hiring.createApplicant({ job: mail.job });
		test.skip(
			!(await candidateOf(api, applicant.name)).ask_stage_emails,
			"Next Hire Settings send the stage emails without asking"
		);
		const dialog = new StageEmailDialog(candidate.page);
		await candidate.goto(applicant.name);
		await candidate.chooseStage(mail.stage);
		await dialog.withEmails.click();
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_stage)
			.toBe(mail.stage);
		// BC-05: the mail must reach the candidate, or an error must show
		const received = await waitForMail({ to: applicant.email_id, subject: mail.subject });
		expect(received.Subject).toContain(mail.subject);
	});

	test("C-74: Documents tab matches Desk (HR User)", async ({ hiring, api, seed }) => {
		const { applicant } = await seedCandidate(hiring);
		const file = await attachFile(seed, api, applicant.name, resumeFile("pdf"), {
			asResume: true,
		});
		const docs = await documentsOf(api, applicant.name);
		const [desk] = await api.getDocList(
			"File",
			[
				["attached_to_doctype", "=", "Job Applicant"],
				["attached_to_name", "=", applicant.name],
			],
			{ fields: ["file_name", "file_url", "file_size", "creation"] }
		);
		expect(docs.rows.map((row) => [row.file_name, row.file_url, row.size])).toEqual([
			[desk.file_name, desk.file_url, desk.file_size],
		]);
		await candidate.goto(applicant.name, "?tab=documents");
		const row = candidate.tabPanel.getByRole("row").filter({ hasText: file.file_name });
		await expect(row).toHaveCount(1);
		await expect(row).toContainText("Resume");
		await expect(row).toContainText(shortDateLabel(desk.creation));
		await expect(row).toContainText(sizeLabel(desk.file_size));
	});

	test("C-76: Reject dialog (HR User): a reason is required, both buttons wait for it and Cancel changes nothing", async ({
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring);
		const dialog = new RejectDialog(candidate.page);
		await candidate.goto(applicant.name);
		await candidate.rejectButton.click();
		await expect(dialog.root).toBeVisible();
		await expect(dialog.rejectOnly).toBeDisabled();
		await expect(dialog.rejectAndEmail).toBeDisabled();
		await dialog.pickReason(masters.rejectionReason);
		await expect(dialog.rejectOnly).toBeEnabled();
		const options = await api.callMethod(
			"next_hire.api.candidates.get_rejection_options",
			{ name: applicant.name, reason: masters.rejectionReason },
			{ v2: true, httpMethod: "GET" }
		);
		test.skip(!options.email, "this site has no rejection email for the reason");
		await expect(dialog.root.getByText(new RegExp(`To ${options.email.to}`))).toBeVisible();
		await dialog.cancel.click();
		await expect(dialog.root).toBeHidden();
		expect((await deskOf(api, applicant.name)).status).toBe("Open");
	});

	test("C-113: Reject only with a reason as HR User rejects the candidate", async ({
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring);
		const dialog = new RejectDialog(candidate.page);
		await candidate.goto(applicant.name);
		await candidate.rejectButton.click();
		await dialog.pickReason(masters.rejectionReason);
		await dialog.rejectOnly.click();
		await expect(dialog.root).toBeHidden();
		await expect.poll(async () => (await deskOf(api, applicant.name)).status).toBe("Rejected");
		expect((await deskOf(api, applicant.name)).custom_nh_rejection_reason).toBe(
			masters.rejectionReason
		);
		// A rejected candidate has no Reject button and shows the reason
		await expect(candidate.rejectButton).toHaveCount(0);
		await expect(candidate.cell("Rejection reason")).toHaveText(masters.rejectionReason);
	});

	test("C-195: A failed Reject request shows an error toast and rejects nothing (HR User)", async ({
		hiring,
		api,
		page,
	}) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring);
		const dialog = new RejectDialog(page);
		await candidate.goto(applicant.name);
		await candidate.rejectButton.click();
		await dialog.pickReason(masters.rejectionReason);
		await page.route("**/*next_hire.api.candidates.reject*", (route) =>
			route.fulfill({
				status: 417,
				contentType: "application/json",
				body: JSON.stringify({
					exc_type: "ValidationError",
					_server_messages: JSON.stringify([
						JSON.stringify({ message: "E2E forced failure" }),
					]),
				}),
			})
		);
		await dialog.rejectOnly.click();
		await expect(candidate.shell.toasts.getByText(/E2E forced failure/)).toBeVisible();
		await expect(dialog.root).toBeVisible();
		const desk = await deskOf(api, applicant.name);
		expect(desk.status).toBe("Open");
		expect(desk.custom_nh_rejection_reason || null).toBeNull();
	});

	test("C-77: Time in stage equals the stage date and shows the limit (HR User)", async ({
		hiring,
		api,
		page,
	}) => {
		const tz = await api.getSiteTimeZone();
		test.skip(minutesToMidnight(tz) < 20, "too close to midnight in the site's time zone");
		const masters = await hiring.masters();
		// The Interview stage has a limit of 5 days
		const { applicant } = await seedCandidate(hiring, {
			candidate: { stage: masters.stages.interview },
		});
		await hiring.setStageSince({ applicant, day: -3 });
		const data = await candidateOf(api, applicant.name);
		await candidate.goto(applicant.name);
		const days = daysBetween(data.stage_since, await browserToday(page));
		const limit = data.stages.find((row) => row.stage === data.stage).time_limit;
		expect(limit).toBe(5);
		await expect(candidate.stageLine).toContainText(daysOfLimit(days, limit));
		// The journey shows the date the candidate entered this stage
		const current = candidate.journeySteps.filter({ hasText: "(current)" });
		await expect(current).toContainText(shortDateLabel(data.stage_since));
		await expect(current).toContainText(masters.stages.interview);
	});

	test("C-114: Activity as HR User shows the whole trail, newest first, with the Interviewer's note", async ({
		hiring,
		api,
		page,
	}) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring);
		await hiring.moveStage({ applicant, stage: masters.stages.offer });
		await hiring.setApplicantStatus({ applicant, status: "Hold" });
		await hiring.createInterview({ applicant, day: -1 });
		await hiring.createOffer({ applicant });
		await hiring.addNote({
			applicant,
			text: uniqueName("Interviewer note"),
			as: "interviewer",
		});
		const items = (await activityOf(api, applicant.name)).items;
		expect(new Set(items.map((item) => item.kind))).toEqual(
			new Set(["applied", "stage", "status", "interview", "offer", "note"])
		);
		await candidate.goto(applicant.name, "?tab=activity");
		await expect(candidate.activityItems).toHaveCount(items.length);
		const times = items.map((item) => item.on);
		expect(times).toEqual([...times].sort().reverse());
		for (const [index, item] of items.entries()) {
			await expect(candidate.activityItems.nth(index)).toContainText(SAYS[item.kind]);
		}
		await expect(candidate.activityItems.filter({ hasText: SAYS.note })).toContainText(
			credentialsFor("interviewer").name
		);
		await expect(page.getByText("Could not load the activity")).toHaveCount(0);
	});

	test("C-115: Previous and Next follow the order of the list and keep the position in the address", async ({
		hiring,
		page,
	}) => {
		const job = await hiring.createJob();
		const tag = uniqueName("Nav");
		for (const letter of ["A", "B", "C", "D"]) {
			await hiring.createApplicant({ job, name: `${tag} ${letter}` });
		}
		await page.goto(`/next-hire/candidates?q=${encodeURIComponent(tag)}`);
		const rows = page.getByRole("table").getByRole("row").filter({ hasText: tag });
		await expect(rows).toHaveCount(4);
		const order = (await rows.allInnerTexts()).map(
			(text) => text.match(new RegExp(`${tag} [A-D]`))[0]
		);
		expect(order).toHaveLength(4);

		await rows.nth(1).getByRole("link").first().click();
		await expect(candidate.heading).toHaveText(order[1]);
		await expect(page).toHaveURL(/[?&]i=1(&|$)/);
		// The buttons need the neighbours: wait for them to be enabled
		await expect(candidate.nextButton).toBeEnabled();
		for (const [button, at] of [
			[candidate.nextButton, 2],
			[candidate.nextButton, 3],
			[candidate.previousButton, 2],
			[candidate.previousButton, 1],
			[candidate.previousButton, 0],
		]) {
			await button.click();
			await expect(candidate.heading).toHaveText(order[at]);
			await expect(page).toHaveURL(new RegExp(`[?&]i=${at}(&|$)`));
		}
		// First of the list: Previous has nowhere to go
		await expect(candidate.previousButton).toBeDisabled();
	});

	test("C-79: Add candidate from the Candidates page: the job is required and the candidate lands in its first stage", async ({
		hiring,
		api,
		seed,
		page,
	}) => {
		const job = await hiring.createJob();
		const masters = await hiring.masters();
		const first = uniqueName("Added").replace(/\s+/g, "");
		const email = `e2e-added-${first.toLowerCase().replace(/[^a-z0-9]/g, "")}@example.com`;
		await page.goto("/next-hire/candidates");
		await page.getByRole("button", { name: /Add candidate/ }).click();
		await page.getByRole("menuitem", { name: /^Add a candidate/ }).click();
		const dialog = page.getByRole("dialog", { name: "Add candidate" });
		await dialog.getByRole("textbox", { name: "First name (required)" }).fill(first);
		await dialog.getByRole("textbox", { name: "Email (required)" }).fill(email);
		// The job is required
		const add = dialog.getByRole("button", { name: "Add candidate", exact: true });
		await expect(add).toBeDisabled();

		await dialog.getByRole("button", { name: "Job (required)" }).click();
		await page.getByRole("combobox", { name: /job/i }).fill(job.job_title);
		await page
			.getByRole("option", { name: new RegExp(job.job_title) })
			.first()
			.click();
		await expect(add).toBeEnabled();
		await add.click();
		await expect(dialog).toBeHidden();

		const [created] = await seed.trackWhere("Job Applicant", [["email_id", "=", email]], {
			fields: ["name", "job_title", "custom_nh_stage", "status"],
		});
		expect(created.job_title).toBe(job.name);
		expect(created.custom_nh_stage).toBe(masters.stages.applied);
		expect(created.status).toBe("Open");
		expect(await candidateOf(api, created.name)).toMatchObject({
			stage: masters.stages.applied,
		});
	});
});
