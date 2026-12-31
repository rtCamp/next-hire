const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import { StageEmailDialog } from "../../pageObjects/candidatePageDialogs";
import {
	activityLine,
	activityOf,
	candidateOf,
	seedCandidate,
	stageEmailJob,
	stageLogOf,
} from "../../helpers/candidateProfileData";
import { waitForMail } from "../../helpers/mail";
import { gates } from "../../utils/gates";
import { minutesToMidnight } from "../../utils/dateUtils";
import { credentialsFor } from "../../utils/roles";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);
const WHO = credentialsFor("hr-manager").name;
const TIME = /· \d{1,2}:\d{2}\s?[AP]M/;
// What each activity kind says in its line
const SAYS = {
	applied: "applied",
	status: "changed the status",
	stage: "moved the candidate",
	note: "added a note",
	interview: "scheduled",
	offer: "created an offer",
};

test.describe("HR Manager: Candidate page, stage, status and activity", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test(
		"C-17: Move to stage both ways, and the Activity log shows each move",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			test.skip(
				minutesToMidnight(await api.getSiteTimeZone()) < 20,
				"too close to midnight in the site's time zone"
			);
			const masters = await hiring.masters();
			const { applicant } = await seedCandidate(hiring);
			await candidate.goto(applicant.name);

			await candidate.chooseStage(masters.stages.offer);
			await expect(candidate.stageLine).toContainText(`Stage ${masters.stages.offer}`);
			// A reload shows the saved stage
			await candidate.goto(applicant.name);
			await expect(candidate.stageLine).toContainText(`Stage ${masters.stages.offer}`);
			// The journey follows: Offer is current
			await expect(
				candidate.journeySteps.filter({ hasText: masters.stages.offer })
			).toContainText("(current)");

			await candidate.chooseStage(masters.stages.applied);
			await expect(candidate.stageLine).toContainText(`Stage ${masters.stages.applied}`);
			await candidate.goto(applicant.name);
			await expect(candidate.stageLine).toContainText(`Stage ${masters.stages.applied}`);
			await expect(
				candidate.journeySteps.filter({ hasText: masters.stages.applied })
			).toContainText("(current)");

			// Activity, Stage and status: the two moves this test made, with who, from and to, and the
			// time, newest first. The moves come from the test's own steps, not from Desk.
			await candidate.openActivity("Stage and status");
			const moves = candidate.activityItems.filter({ hasText: SAYS.stage });
			await expect(moves).toHaveCount(2);
			const newestFirst = [
				[masters.stages.offer, masters.stages.applied],
				[masters.stages.applied, masters.stages.offer],
			];
			for (const [index, [from, to]] of newestFirst.entries()) {
				await expect(moves.nth(index)).toContainText(
					activityLine(WHO, SAYS.stage, from, to)
				);
				await expect(moves.nth(index)).toContainText(TIME);
			}
			await expect(candidate.tabPanel.getByText("Today", { exact: true })).toBeVisible();
		}
	);

	test(
		"C-18: Change status to Hold and back to Open shows after a reload and in Activity",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const { applicant } = await seedCandidate(hiring);
			const data = await candidateOf(api, applicant.name);
			await candidate.goto(applicant.name);

			// The menu lists the site's statuses, the current one checked and disabled
			await candidate.changeStatusButton.click();
			const entries = await candidate.page.getByRole("menuitem").allInnerTexts();
			expect(entries.map((entry) => entry.replace(" (current)", "").trim())).toEqual(
				data.statuses
			);
			await expect(candidate.menuItem("Open (current)")).toBeDisabled();
			await candidate.menuItem("Hold").click();
			await expect(candidate.panel.getByText("Hold", { exact: true }).first()).toBeVisible();

			// A reload shows the saved status: the Change status menu marks it as the current one.
			await candidate.goto(applicant.name);
			await expect(candidate.panel.getByText("Hold", { exact: true }).first()).toBeVisible();
			await candidate.changeStatusButton.click();
			await expect(candidate.menuItem("Hold (current)")).toBeDisabled();
			await candidate.menuItem("Open").click();
			await expect(candidate.panel.getByText("Open", { exact: true }).first()).toBeVisible();

			await candidate.goto(applicant.name);
			await candidate.changeStatusButton.click();
			await expect(candidate.menuItem("Open (current)")).toBeDisabled();
			await candidate.page.keyboard.press("Escape");

			await candidate.openActivity("Stage and status");
			const changes = candidate.activityItems.filter({ hasText: SAYS.status });
			await expect(changes).toHaveCount(2);
			await expect(changes.nth(0)).toContainText(
				activityLine(WHO, SAYS.status, "Hold", "Open")
			);
			await expect(changes.nth(1)).toContainText(
				activityLine(WHO, SAYS.status, "Open", "Hold")
			);
		}
	);

	test("C-149: Change status to Declined and back to Open keeps the stage", async ({
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring, {
			candidate: { stage: masters.stages.screening },
		});
		await candidate.goto(applicant.name);
		await candidate.chooseStatus("Declined");
		await expect.poll(async () => (await deskOf(api, applicant.name)).status).toBe("Declined");
		expect((await deskOf(api, applicant.name)).custom_nh_stage).toBe(masters.stages.screening);
		await expect(candidate.stageLine).toContainText(masters.stages.screening);
		await candidate.chooseStatus("Open");
		await expect.poll(async () => (await deskOf(api, applicant.name)).status).toBe("Open");
		expect((await deskOf(api, applicant.name)).custom_nh_stage).toBe(masters.stages.screening);
	});

	test("C-19, C-70: Activity categories list their own items, add up to All and keep the choice in the URL", async ({
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { applicant } = await seedCandidate(hiring);
		await hiring.addNote({ applicant, text: "E2E activity note" });
		await hiring.moveStage({ applicant, stage: masters.stages.offer });
		await hiring.setApplicantStatus({ applicant, status: "Hold" });
		await hiring.createInterview({ applicant, day: -1 });
		await hiring.createOffer({ applicant });

		const categories = {
			// All is the default, so its address has no other category in it
			All: { url: /^(?!.*activity=(?!all(&|$)))/, kinds: [] },
			Emails: { url: /activity=emails(&|$)/, kinds: ["email"] },
			Notes: { url: /activity=notes(&|$)/, kinds: ["note"] },
			"Stage and status": {
				url: /activity=progress(&|$)/,
				kinds: ["applied", "stage", "status"],
			},
			Interviews: { url: /activity=interviews(&|$)/, kinds: ["interview", "feedback"] },
			Offers: { url: /activity=offers(&|$)/, kinds: ["offer"] },
		};
		await candidate.goto(applicant.name);
		const counts = {};
		for (const [label, { url, kinds }] of Object.entries(categories)) {
			const items = (await activityOf(api, applicant.name, kinds)).items;
			await candidate.openTab("Activity");
			await candidate.category(label).click();
			await expect(candidate.page).toHaveURL(url);
			// Each category lists its own items, or says it has none
			await expect(candidate.activityItems).toHaveCount(items.length);
			await expect(candidate.tabPanel.getByText(/^No .+ yet$/)).toHaveCount(
				Number(items.length === 0)
			);
			// Newest first, each line says what its kind does
			const times = items.map((item) => item.on);
			expect(times).toEqual([...times].sort().reverse());
			for (const [index, item] of items.entries()) {
				await expect(candidate.activityItems.nth(index)).toContainText(SAYS[item.kind]);
			}
			counts[label] = items.length;
		}
		// The categories add up to All
		const parts = Object.entries(counts)
			.filter(([label]) => label !== "All")
			.reduce((sum, [, count]) => sum + count, 0);
		expect(parts).toBe(counts.All);
		expect(counts.Notes).toBe(1);
		expect(counts.Offers).toBe(1);
		// A category in the address opens straight on it
		await candidate.goto(applicant.name, "?tab=activity&activity=notes");
		await expect(candidate.category("Notes")).toBeChecked();
	});

	test("C-N51: Activity of a candidate with nothing but the application says so", async ({
		hiring,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name, "?tab=activity&activity=notes");
		await expect(candidate.tabPanel.getByText("No notes yet")).toBeVisible();
		await expect(
			candidate.tabPanel.getByText("Pick All to see everything that happened.")
		).toBeVisible();
	});

	test("C-147: Move to stage asks before sending the stage emails and closing moves nothing", async ({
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
		await candidate.chooseStage(mail.stage);

		await expect(dialog.root).toBeVisible();
		await expect(dialog.root).toContainText(`${mail.stage} has email templates.`);
		await expect(dialog.withEmails).toBeVisible();
		await expect(dialog.withoutEmails).toBeVisible();
		await dialog.close.click();
		await expect(dialog.root).toBeHidden();
		await expect(candidate.stageLine).toContainText(`Stage ${mail.first}`);
		expect((await deskOf(api, applicant.name)).custom_nh_stage).toBe(mail.first);
		expect(await stageLogOf(api, applicant.name)).toHaveLength(1);
	});

	test("C-148: Move without emails changes the stage, queues no email and shows the progress", async ({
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
		await candidate.chooseStage(mail.stage);
		await dialog.withoutEmails.click();

		await expect(candidate.stageLine).toContainText(`Stage ${mail.stage}`);
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_stage)
			.toBe(mail.stage);
		await expect(candidate.journeySteps.filter({ hasText: mail.stage })).toContainText(
			"(current)"
		);
		// No stage email is sent: the Emails category stays empty
		expect((await activityOf(api, applicant.name, ["email"])).items).toEqual([]);
		// Back to the first stage: the first stage never asks
		await candidate.chooseStage(mail.first);
		await expect
			.poll(async () => (await deskOf(api, applicant.name)).custom_nh_stage)
			.toBe(mail.first);
		await expect(dialog.root).toBeHidden();
	});

	test("C-16: Move and send emails asks first, moves the candidate and mails them", async ({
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
		const received = await waitForMail({ to: applicant.email_id, subject: mail.subject });
		expect(received.Subject).toContain(mail.subject);
	});
});
