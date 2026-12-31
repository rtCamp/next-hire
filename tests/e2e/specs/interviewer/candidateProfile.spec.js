const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatePage } from "../../pageObjects/candidatePage";
import {
	activityOf,
	candidateOf,
	seedCandidate,
	setFields,
} from "../../helpers/candidateProfileData";
import { credentialsFor } from "../../utils/roles";
import { uniqueName } from "../../utils/names";

const deskOf = (api, name) => api.getDocument("Job Applicant", name);

test.describe("Interviewer: Candidate page", () => {
	/** @type {CandidatePage} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidate");
		candidate = new CandidatePage(page);
	});

	test(
		"C-91: Email, phone and salary are hidden from an Interviewer and there is no Send email",
		{ tag: "@pr" },
		async ({ hiring, api }) => {
			const { applicant } = await seedCandidate(hiring);
			await setFields(api.as("hr-manager"), applicant.name, { phone_number: "9000000091" });
			const data = await candidateOf(api, applicant.name);
			// The server sends nothing for them
			expect(data.can_email).toBe(false);
			expect([data.email_id, data.phone_number]).toEqual([null, null]);
			expect(data.can_see_salary).toBe(false);

			await candidate.goto(applicant.name);
			await expect(candidate.cell("Email")).toHaveCount(0);
			await expect(candidate.cell("Phone")).toHaveCount(0);
			await expect(candidate.cell("Expected salary")).toHaveCount(0);
			await expect(candidate.cell("Salary currency")).toHaveCount(0);
			await expect(candidate.panel.getByText(applicant.email_id)).toHaveCount(0);
			await expect(candidate.sendEmailButton).toHaveCount(0);
			// The Emails category of Activity lists nothing: the server sends no emails to this role
			await candidate.openActivity("Emails");
			await expect(candidate.activityItems).toHaveCount(0);
			// Name, stage and the rest of the profile are there
			await expect(candidate.heading).toHaveText(applicant.applicant_name);
			await expect(candidate.picker("Country")).toBeVisible();
		}
	);

	test("C-109: Assignment tab: an Interviewer adds a link", async ({ hiring, api }) => {
		const { applicant } = await seedCandidate(hiring);
		const link = `https://github.com/example/${uniqueName("qa-e2e").replace(/\s+/g, "-")}`;
		await candidate.goto(applicant.name, "?tab=assignment");
		await candidate.saveAssignmentLinks(link);
		await expect(candidate.assignmentDialog).toBeHidden();
		await expect(
			candidate.tabPanel.getByRole("link", { name: link.replace(/^https:\/\//, "") })
		).toHaveAttribute("href", link);
		expect(
			(await deskOf(api.as("hr-manager"), applicant.name)).custom_nh_assignment_link
		).toBe(link);
	});

	test("C-110: Edit a profile field (Current title) as an Interviewer", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const title = uniqueName("Tester (Interviewer)");
		await candidate.field("Current title").fill(title);
		await candidate.field("Current title").press("Tab");
		await expect
			.poll(
				async () =>
					(
						await deskOf(api.as("hr-manager"), applicant.name)
					).custom_nh_current_title
			)
			.toBe(title);
		await candidate.reload();
		await expect(candidate.field("Current title")).toHaveValue(title);
	});

	test("C-112: Notes: an Interviewer adds a note and it shows in Activity", async ({
		hiring,
		api,
		seed,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		await candidate.goto(applicant.name);
		const text = uniqueName("note from Interviewer");
		await candidate.addNote(text);
		await expect(candidate.noteBox).toBeEmpty();
		// access-control.md: an Interviewer reads the Activity tab of the candidates they can read (BC-08)
		await candidate.openActivity("Notes");
		await expect(candidate.tabPanel.getByText("Could not load the activity")).toHaveCount(0);
		const note = candidate.activityItems.filter({ hasText: text });
		await expect(note).toContainText(credentialsFor("interviewer").name);
		expect(
			(await activityOf(api, applicant.name, ["note"])).items.map((item) => item.text)
		).toEqual([text]);
	});

	test("C-N59: An Interviewer has no Send email and cannot read the candidate's emails", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring);
		// Emails come with the activity: the server sends none to this role.
		expect((await activityOf(api, applicant.name, ["email"])).items).toEqual([]);
		await candidate.goto(applicant.name);
		await expect(candidate.sendEmailButton).toHaveCount(0);
	});

	test("C-N60: Source is read only for an Interviewer, who cannot pick from the sources", async ({
		hiring,
		api,
	}) => {
		const { applicant } = await seedCandidate(hiring, { candidate: { source: "Walk In" } });
		const data = await candidateOf(api, applicant.name);
		// README: a link field needs select on its doctype; an Interviewer has none on Job Applicant Source
		expect(data.editable).not.toContain("source");
		await candidate.goto(applicant.name);
		await expect(candidate.cell("Source")).toHaveText("Walk In");
		await expect(candidate.cell("Source").getByRole("button")).toHaveCount(0);
	});
});
