const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import {
	EmailDialog,
	RejectDialog,
	SkillsMatchDialog,
} from "../../pageObjects/candidatePageDialogs";
import {
	activityOf,
	attachFile,
	candidateOf,
	resumeFile,
	seedCandidate,
	shortDateLabel,
} from "../../helpers/candidateProfileData";
import { waitForMail } from "../../helpers/mail";
import { gates } from "../../utils/gates";
import { siteDate } from "../../utils/dateUtils";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";
import { expectReasonRule } from "../../utils/rejectReason";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);
const UNSAFE = /cannot be opened safely as a link/;
const link = (label) => `https://example.com/${uniqueName(label).replace(/\s+/g, "-")}`;

test.describe("HR Manager: Candidate page, Assignment, Email, Skills and Reject", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test("C-29, C-69, C-145, C-146: Assignment: unsafe links are refused, links and a past deadline show", async ({
		hiring,
		api,
	}) => {
		const tz = await api.getSiteTimeZone();
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name, "?tab=assignment");
		await candidate.assignmentAdd.click();

		// javascript:, data: and vbscript: links are refused, the dialog stays and nothing is saved
		for (const unsafe of [
			"javascript:alert(1)",
			"data:text/html,<b>x</b>",
			"vbscript:msgbox(1)",
		]) {
			await candidate.assignmentLinks.fill(unsafe);
			await candidate.assignmentSave.click();
			await expect(candidate.shell.toasts.getByText(UNSAFE).first()).toBeVisible();
			await expect(candidate.assignmentDialog).toBeVisible();
			expect((await deskOf(api, applicant.name)).custom_nh_assignment_link || "").toBe("");
		}

		// A web link and a plain line save; a past deadline shows red
		const work = link("work");
		await candidate.assignmentLinks.fill(`${work}\nA plain line`);
		await candidate.assignmentDeadline.fill(`${siteDate(tz, -3)} 10:00:00`);
		await candidate.assignmentDeadline.press("Enter");
		await candidate.assignmentSave.click();
		await expect(candidate.assignmentDialog).toBeHidden();

		const shown = work.replace(/^https:\/\//, "");
		await expect(candidate.tabPanel.getByRole("link", { name: shown })).toHaveAttribute(
			"href",
			work
		);
		await expect(candidate.tabPanel.getByText("A plain line")).toBeVisible();
		await expect(candidate.tabPanel.getByRole("link", { name: "A plain line" })).toHaveCount(
			0
		);
		const late = candidate.tabPanel.getByText(/^Was due /);
		await expect(late).toHaveText(`Was due ${shortDateLabel(siteDate(tz, -3))}`);
		await expect(late).toHaveClass(/text-ink-red-6/);
		expect((await deskOf(api, applicant.name)).custom_nh_assignment_link).toBe(
			`${work}\nA plain line`
		);
	});

	test("C-157: Assignment deadline is saved and can be cleared", async ({ hiring, api }) => {
		const tz = await api.getSiteTimeZone();
		const { applicant } = await seedCandidate(hiring);
		const day = siteDate(tz, 10);
		await candidate.goto(applicant.name, "?tab=assignment");
		await candidate.assignmentAdd.click();
		await candidate.assignmentDeadline.fill(`${day} 10:00:00`);
		await candidate.assignmentDeadline.press("Enter");
		await candidate.assignmentSave.click();
		await expect(candidate.assignmentDialog).toBeHidden();
		await expect(candidate.tabPanel.getByText(/^Due /)).toHaveText(
			`Due ${shortDateLabel(day)}`
		);
		expect((await deskOf(api, applicant.name)).custom_nh_assignment_deadline).toContain(day);

		// Edit, clear the deadline, save
		await candidate.assignmentAdd.click();
		await candidate.assignmentDeadline.fill("");
		await candidate.assignmentDeadline.press("Enter");
		await candidate.assignmentSave.click();
		await expect(candidate.assignmentDialog).toBeHidden();
		await expect(candidate.tabPanel.getByText(/^(Due|Was due) /)).toHaveCount(0);
		expect(
			(await deskOf(api, applicant.name)).custom_nh_assignment_deadline || null
		).toBeNull();
	});

	test("C-N52: An empty assignment says there are no links, and an empty save keeps it empty", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name, "?tab=assignment");
		await expect(candidate.tabPanel.getByText("No links yet.")).toBeVisible();
		await candidate.assignmentAdd.click();
		await candidate.assignmentLinks.fill("   \n  ");
		await candidate.assignmentSave.click();
		await expect(candidate.assignmentDialog).toBeHidden();
		await expect(candidate.tabPanel.getByText("No links yet.")).toBeVisible();
		expect((await deskOf(api, applicant.name)).custom_nh_assignment_link || "").toBe("");
	});

	test("C-30: Email tab and Send email dialog: no emails yet, a bad Cc adds nothing, Send waits for a message", async ({
		hiring,
		api,
	}) => {
		const { job, applicant } = await seedCandidate(hiring);
		const dialog = new EmailDialog(candidate.page);
		await candidate.goto(applicant.name, "?tab=email");
		await expect(candidate.tabPanel.getByText("No emails yet")).toBeVisible();

		await candidate.sendEmailButton.click();
		await expect(dialog.root).toBeVisible();
		await expect(dialog.toChips).toHaveCount(1);
		await expect(
			dialog.root.getByRole("button", { name: `Remove ${applicant.email_id}` })
		).toBeVisible();
		await expect(dialog.subject).toHaveValue(`Your application for ${job.job_title}`);
		await expect(dialog.send).toBeDisabled();

		// Not an address: it is not added as a chip
		await dialog.ccButton.click();
		await dialog.root.getByText("Add an address").click();
		await candidate.page.keyboard.type("not-an-address");
		await candidate.page.keyboard.press("Enter");
		await expect(
			dialog.root.getByRole("button", { name: "Remove not-an-address" })
		).toHaveCount(0);

		await dialog.body.fill("E2E message");
		await expect(dialog.send).toBeEnabled();
		await dialog.discard.click();
		await expect(dialog.root).toBeHidden();
		// Nothing was sent
		expect((await activityOf(api, applicant.name, ["email"])).items).toEqual([]);
	});

	test("C-N53: Send email queues the mail, it reaches the candidate and shows in the Email tab", async ({
		hiring,
		api,
	}) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		const { applicant } = await seedCandidate(hiring);
		const dialog = new EmailDialog(candidate.page);
		const subject = uniqueName("Mail subject");
		await candidate.goto(applicant.name, "?tab=email");
		await candidate.sendEmailButton.click();
		await dialog.subject.fill(subject);
		await dialog.body.fill("Hello from the E2E suite");
		await dialog.send.click();
		await expect(dialog.root).toBeHidden();
		await waitForMail({ to: applicant.email_id, subject, timeout: scaleTimeout(45000) });
		await expect(candidate.tabPanel.getByText(subject)).toBeVisible();
		expect((await activityOf(api, applicant.name, ["email"])).items).toHaveLength(1);
	});

	test("C-32: Reject dialog needs a reason and previews the email", async ({ hiring, api }) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring);
		const dialog = new RejectDialog(candidate.page);
		await candidate.goto(applicant.name);
		await candidate.rejectButton.click();

		await expect(dialog.root).toBeVisible();
		await expect(dialog.root.getByText("(required)", { exact: true })).toBeVisible();
		await expectReasonRule(dialog.root, api);

		await dialog.pickReason(masters.rejectionReason);
		await expect(dialog.rejectOnly).toBeEnabled();
		// The preview names the candidate's address (the site has a default rejection email)
		const options = await api.callMethod(
			"next_hire.api.candidates.get_rejection_options",
			{ name: applicant.name, reason: masters.rejectionReason },
			{ v2: true, httpMethod: "GET" }
		);
		test.skip(!options.email, "this site has no rejection email for the reason");
		await expect(dialog.root.getByText(new RegExp(`To ${options.email.to}`))).toBeVisible();

		// Cancel changes nothing
		await dialog.cancel.click();
		await expect(dialog.root).toBeHidden();
		expect((await deskOf(api, applicant.name)).status).toBe("Open");
	});

	test("C-192, C-195: A failed Reject request shows an error toast and rejects nothing", async ({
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
		await expect(dialog.rejectOnly).toBeEnabled();
		const desk = await deskOf(api, applicant.name);
		expect(desk.status).toBe("Open");
		expect(desk.custom_nh_rejection_reason || null).toBeNull();
	});

	test("C-33: Skills and match dialog agrees with the job's skills, and Read resume again works", async ({
		hiring,
		api,
		seed,
		page,
	}) => {
		// The resume is read in the background, so this test waits for it
		test.slow();
		const masters = await hiring.masters();
		const { job, applicant } = await seedCandidate(hiring);
		// The job asks for both E2E skills, the resume names only the first
		await api.updateDocument("Job Opening", job.name, {
			custom_nh_required_skills: masters.skills.map((skill) => ({ skill })),
		});
		await attachFile(seed, api, applicant.name, resumeFile("txt", ["E2E Skill"]), {
			asResume: true,
		});
		// The resume is read in the background
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills, {
				timeout: scaleTimeout(60000),
			})
			.toEqual(["E2E Skill"]);
		const data = await candidateOf(api, applicant.name);
		const skills = data.match.providers.find((provider) => provider.provider === "skills");

		const dialog = new SkillsMatchDialog(page);
		await candidate.goto(applicant.name);
		await expect(candidate.skillsButton).toContainText("E2E Skill");
		await candidate.skillsButton.click();
		await expect(dialog.root).toBeVisible();
		await expect(dialog.meets).toBeVisible();
		const block = dialog.provider("Skills");
		await expect(block).toContainText(`${Math.round(skills.score)}%`);
		await expect(block).toContainText(`In the resume (${skills.matched.length})`);
		await expect(block).toContainText(`Missing (${skills.missing.length})`);
		for (const word of skills.matched)
			await expect(block.getByText(word, { exact: true })).toBeVisible();
		for (const word of skills.missing)
			await expect(block.getByText(word, { exact: true })).toBeVisible();
		expect(skills.matched).toEqual(["E2E Skill"]);
		expect(skills.missing).toEqual(["E2E Skill B"]);

		// Read resume again starts a new reading
		const request = page.waitForResponse(
			(response) => response.url().includes("next_hire.resume.refresh") && response.ok()
		);
		await dialog.readAgain.click();
		await request;
		await expect
			.poll(async () => (await candidateOf(api, applicant.name)).skills)
			.toEqual(["E2E Skill"]);
	});

	test("C-N54: A candidate without a resume scores 0%, says no skills were found and cannot read the resume again", async ({
		hiring,
		api,
		page,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		const data = await candidateOf(api, applicant.name);
		const dialog = new SkillsMatchDialog(page);
		await candidate.goto(applicant.name);
		await expect(candidate.panel.getByText("No skills found yet.")).toBeVisible();
		await candidate.skillsButton.click();
		await expect(dialog.root).toBeVisible();
		await expect(
			dialog.root.getByText(`${Math.round(data.match.score)}%`).first()
		).toBeVisible();
		await expect(dialog.meets).toContainText("Meets 0 of");
		// Read resume again needs a resume
		await expect(dialog.readAgain).toHaveCount(0);
	});
});
