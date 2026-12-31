const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidateInterviewTab } from "../../pageObjects/candidateInterviewTab";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { CandidateEvaluationDialog } from "../../pageObjects/candidateEvaluationDialog";
import { panelCase, readFeedback, trackFeedback } from "../../helpers/candidateEvaluationData";
import { signedInAsRole } from "../../helpers/storageStateHelper";
import { credentialsFor } from "../../utils/roles";
import { gates } from "../../utils/gates";

// A cell of an analytics table row, found by the text of its column header. The Source quality
// table has a group header row above the real one, so only the row that starts with Job or Source counts.
const cellOf = async (table, row, column) => {
	const headerRow = table
		.getByRole("row")
		.filter({ has: table.page().getByRole("columnheader", { name: /^(Job|Source)$/ }) })
		.first();
	const headers = await headerRow.getByRole("columnheader").allInnerTexts();
	const index = headers.findIndex((text) => text.trim().startsWith(column));
	return row.getByRole("cell").nth(index);
};
const analyticsLoaded = async (page, marker) => {
	await page.getByText(marker).first().waitFor();
	await expect(page.getByRole("status", { name: "Loading" })).toHaveCount(0);
};
import { createAsFirstAllowed } from "../../helpers/masters";
import { uniqueEmail, uniqueName } from "../../utils/names";

// A department of its own: the analytics pages cache per filter, so a filter no one else uses shows fresh numbers.
const ownDepartment = async (api, seed, masters) => {
	const { doc, role } = await createAsFirstAllowed(api, "Department", {
		department_name: uniqueName("Dept"),
		company: masters.company,
	});
	seed.track("Department", doc.name, role, doc.creation);
	return doc.name;
};
const analyticsUrl = (path, department, period = "90") =>
	`/next-hire/${path}?period=${period}&department=${encodeURIComponent(
		JSON.stringify([department])
	)}`;

test.describe("HR Manager: the hiring journey, apply to hire", () => {
	test.beforeEach(async () => {
		await allure.story("Candidate hiring journey");
	});

	test("C-97: Apply (Add candidate) and the numbers that follow", async ({
		page,
		hiring,
		api,
		seed,
	}) => {
		const masters = await hiring.masters();
		const department = await ownDepartment(api, seed, masters);
		const job = await hiring.createJob({ department });
		const email = uniqueEmail("flow-one");
		const last = uniqueName("Flow One");
		await page.goto(`/next-hire/jobs/${job.name}`);
		await page
			.getByRole("button", { name: /Add candidate/ })
			.first()
			.click();
		await page.getByRole("menuitem", { name: /Add a candidate/ }).click();
		const dialog = page.getByRole("dialog", { name: "Add candidate" });
		await dialog.getByRole("textbox", { name: /^First name/ }).fill("E2E");
		await dialog.getByRole("textbox", { name: "Last name" }).fill(last);
		await dialog.getByRole("textbox", { name: /^Email/ }).fill(email);
		await dialog.getByRole("textbox", { name: "Phone" }).fill("9000000099");
		await dialog.getByRole("button", { name: "Add candidate", exact: true }).click();
		await expect(dialog).toBeHidden();

		// A Job Applicant in the first stage of the job, status Open.
		await expect
			.poll(
				async () =>
					(
						await seed.trackWhere("Job Applicant", [["email_id", "=", email]], {
							fields: ["name", "custom_nh_stage", "status", "job_title"],
						})
					).length
			)
			.toBe(1);
		const [desk] = await api.getDocList("Job Applicant", [["email_id", "=", email]], {
			fields: ["name", "custom_nh_stage", "status", "job_title", "applicant_name"],
		});
		expect(desk).toMatchObject({
			custom_nh_stage: masters.stages.applied,
			status: "Open",
			job_title: job.name,
		});
		expect(desk.applicant_name).toBe(`E2E ${last}`);

		// Job pipeline and Candidate source, filtered to this job's own department: one applicant, in the first stage.
		await page.goto(analyticsUrl("job-pipeline", department, "30"));
		await analyticsLoaded(page, "Pipeline by job");
		const pipeline = page.getByRole("table");
		const jobRow = pipeline.getByRole("row").filter({ hasText: job.job_title });
		await expect(await cellOf(pipeline, jobRow, "Applied")).toHaveText("1");
		await expect(await cellOf(pipeline, jobRow, masters.stages.applied)).toHaveText("1");
		await expect(await cellOf(pipeline, jobRow, masters.stages.screening)).toHaveText("0");
		await page.goto(analyticsUrl("candidate-source", department, "30"));
		await analyticsLoaded(page, "Source quality");
		const quality = page.getByRole("table").filter({ hasText: "Avg. time to hire" });
		const total = quality.getByRole("row").filter({ hasText: "All sources" });
		await expect(await cellOf(quality, total, "Applied")).toHaveText("1");
	});

	test("C-98: Move to stage with Move and send emails", async ({ page, hiring, api, seed }) => {
		test.skip(!gates.mail.ok, gates.mail.why);
		test.fixme(
			true,
			"BC-05 (to confirm): Move and send emails sends no email and shows no message"
		);
		const masters = await hiring.masters();
		const template = await seed.create(
			"Email Template",
			{ name: uniqueName("Stage mail"), subject: "E2E stage mail", response: "<p>E2E</p>" },
			{ role: "hr-manager" }
		);
		const job = await hiring.createJob({
			stages: [
				{ stage: masters.stages.applied },
				{ stage: masters.stages.screening, candidate_email_template: template.name },
			],
		});
		const applicant = await hiring.createApplicant({ job });
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await tab.moveToStage.click();
		await tab.stageItem(masters.stages.screening).click();
		await page
			.getByRole("dialog", { name: "Send the stage emails?" })
			.getByRole("button", { name: "Move and send emails" })
			.click();
		await expect
			.poll(
				async () =>
					(
						await api.getDocument("Job Applicant", applicant.name)
					).custom_nh_stage
			)
			.toBe(masters.stages.screening);
		// The stage email is sent or queued and shows on the candidate.
		await expect
			.poll(
				async () =>
					(
						await api.getDocList("Communication", [
							["reference_name", "=", applicant.name],
						])
					).length
			)
			.toBeGreaterThan(0);
	});

	test("C-101: Feedback from the panel and the decision", async ({
		page,
		browser,
		hiring,
		api,
		seed,
	}) => {
		test.slow();
		const { applicant, interview } = await panelCase(hiring, {
			panel: ["interviewer", "interviewer2", "interviewer3"],
			hiringManagers: ["hr-manager"],
		});
		// Each panelist gives feedback through the Evaluate modal, from their own session.
		for (const role of ["interviewer", "interviewer2", "interviewer3"]) {
			const context = await signedInAsRole(browser, role);
			const own = await context.newPage();
			const tab = new CandidateEvaluationTab(own);
			const dialog = new CandidateEvaluationDialog(own);
			await tab.goto(applicant.name);
			await tab.addEvaluation.click();
			await dialog.ready();
			await dialog.rate("E2E Question A", "Yes");
			await dialog.next.click();
			await dialog.next.click();
			await dialog.recommend("Yes", uniqueName(`Comment ${role}`));
			await dialog.submit.click();
			await expect(dialog.done).toBeVisible();
			await trackFeedback(seed, api, interview.name);
			await context.close();
		}
		const given = await api.getDocList("Interview Feedback", [
			["interview", "=", interview.name],
			["docstatus", "=", 1],
		]);
		expect(given).toHaveLength(3);

		// HR sees all three and decides: Cleared. The decision does not submit the interview.
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await expect(tab.row(interview.name)).toContainText("3 of 3 feedback in");
		await expect(tab.roundCards.first()).toContainText("All say yes");
		await tab.statusButtons.first().click();
		await tab.statusItem("Cleared").click();
		await expect
			.poll(async () => (await api.getDocument("Interview", interview.name)).status)
			.toBe("Cleared");
		expect((await api.getDocument("Interview", interview.name)).docstatus).toBe(0);

		const scores = await Promise.all(given.map(({ name }) => readFeedback(api, name)));
		const evaluation = new CandidateEvaluationTab(page);
		await evaluation.goto(applicant.name);
		await expect(evaluation.overall()).toHaveText(`${scores[0].score}/5`);
		await expect(evaluation.cell("Who gave feedback")).toContainText("3 of 3");
		await expect(evaluation.evaluations).toHaveCount(3);
		expect(credentialsFor("interviewer").name).toBeTruthy();
	});

	test("C-102: Offer and the numbers that follow", async ({ page, hiring, api, seed }) => {
		test.slow();
		const masters = await hiring.masters();
		const department = await ownDepartment(api, seed, masters);
		const job = await hiring.createJob({ department });
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		await tab.moveToStage.click();
		await tab.stageItem(masters.stages.offer).click();
		await expect
			.poll(
				async () =>
					(
						await api.getDocument("Job Applicant", applicant.name)
					).custom_nh_stage
			)
			.toBe(masters.stages.offer);
		// The app has no offer form: the offer is made through the API, as the manual run did.
		const offer = await hiring.createOffer({ applicant });
		expect(offer).toMatchObject({ docstatus: 1, status: "Awaiting Response" });
		await tab.goto(applicant.name);
		await expect(page.getByRole("button", { name: "View job offer" })).toBeVisible();

		// Job pipeline: the candidate reached the Offer stage. Candidate source: one offered applicant.
		await page.goto(analyticsUrl("job-pipeline", department, "90"));
		await analyticsLoaded(page, "Pipeline by job");
		const pipeline = page.getByRole("table");
		const jobRow = pipeline.getByRole("row").filter({ hasText: job.job_title });
		await expect(await cellOf(pipeline, jobRow, masters.stages.offer)).toHaveText("1");
		await page.goto(analyticsUrl("candidate-source", department, "90"));
		await analyticsLoaded(page, "Source quality");
		const quality = page.getByRole("table").filter({ hasText: "Avg. time to hire" });
		const total = quality.getByRole("row").filter({ hasText: "All sources" });
		await expect(await cellOf(quality, total, "Offered")).toHaveText("1");
	});

	test("C-104: Hire (Joined)", async ({ page, browser, hiring, api, seed }) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		test.slow();
		const masters = await hiring.masters();
		const department = await ownDepartment(api, seed, masters);
		const job = await hiring.createJob({ department });
		const applicant = await hiring.createApplicant({ job, stage: masters.stages.offer });
		await hiring.createOffer({ applicant, status: "Accepted" });
		await hiring.createHire({ applicant });
		const tab = new CandidateInterviewTab(page);
		await tab.goto(applicant.name);
		// Joined: the candidate is Accepted and out of the process.
		await expect
			.poll(async () => (await api.getDocument("Job Applicant", applicant.name)).status)
			.toBe("Accepted");
		await expect(tab.reject).toHaveCount(0);

		// The hire figures need Employee, which only the Administrator reads: Hired is 1 on the Job pipeline.
		const context = await signedInAsRole(browser, "admin");
		const admin = await context.newPage();
		await admin.goto(analyticsUrl("job-pipeline", department, "90"));
		await analyticsLoaded(admin, "Pipeline by job");
		const pipeline = admin.getByRole("table");
		const jobRow = pipeline.getByRole("row").filter({ hasText: job.job_title });
		await expect(await cellOf(pipeline, jobRow, "Hired")).toHaveText("1");
		await context.close();
	});
});
