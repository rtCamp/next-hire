const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowCandidate } from "../../pageObjects/flowCandidate";
import { FlowCandidates } from "../../pageObjects/flowCandidates";
import { FlowSetup } from "../../pageObjects/flowSetup";
import { CandidateSourcePage } from "../../pageObjects/candidateSourcePage";
import { CandidateEvaluationTab } from "../../pageObjects/candidateEvaluationTab";
import { JobPage } from "../../pageObjects/jobPage";
import { StaffingPage } from "../../pageObjects/staffingPage";
import { makeDepartment } from "../../helpers/analyticsData";
import { sourcesMatchDesk } from "../../helpers/analyticsDataMatch";
import {
	createDesignation,
	createInSetup,
	managerMakesDesignations,
	setupOf,
} from "../../helpers/flowPlanningData";
import { captions, shortDate } from "../../helpers/jobViewData";
import { seedRecord } from "../../helpers/setupData";
import { deskPlans, diffRows } from "../../helpers/staffingData";
import { gates } from "../../utils/gates";
import { uniqueName } from "../../utils/names";
import { scaleTimeout } from "../../utils/timeouts";

test.describe("HR Manager: planning and setup flows", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test("FL-11: Source and referral", async ({ page, api, seed, hiring }) => {
		// The referral is made by the E2E Employee, which only the Administrator can create.
		test.skip(!gates.admin.ok, gates.admin.why);
		test.setTimeout(scaleTimeout(150000));
		const candidate = new FlowCandidate(page);
		const candidates = new FlowCandidates(page);
		const sources = new CandidateSourcePage(page);
		const m = await hiring.masters();
		// The analytics page is filtered by department: this one holds only this test's job.
		const department = await makeDepartment({ seed, hiring }, "Source flow");
		const job = await hiring.createJob({ department: department.name });
		const referred = await hiring.createApplicant({ job, referral: true });
		const campaign = await hiring.createApplicant({ job, source: "Campaign" });
		const plain = await hiring.createApplicant({ job, source: "Walk In" });
		// No Source, but the careers link carried a UTM source: the analytics page counts it under that name.
		const linked = await hiring.createApplicant({ job });
		await api.updateDocument("Job Applicant", campaign.name, {
			custom_nh_utm_source: "newsletter",
			custom_nh_utm_campaign: "E2E spring",
		});
		await api.updateDocument("Job Applicant", linked.name, {
			custom_nh_utm_source: "linkedin",
		});
		const referrer = (await api.as("admin").getDocument("Employee", m.employee)).employee_name;

		await test.step("Desk holds the source of each candidate", async () => {
			const doc = await api.getDocument("Job Applicant", referred.name);
			expect(doc).toMatchObject({ source: "Employee Referral", source_name: m.employee });
			const referral = await api
				.as("admin")
				.getDocument("Employee Referral", doc.employee_referral);
			expect(referral.referrer).toBe(m.employee);
			expect(await api.getDocument("Job Applicant", campaign.name)).toMatchObject({
				source: "Campaign",
				custom_nh_utm_source: "newsletter",
				custom_nh_utm_campaign: "E2E spring",
			});
			expect((await api.getDocument("Job Applicant", plain.name)).source).toBe("Walk In");
			expect((await api.getDocument("Job Applicant", linked.name)).source).toBeFalsy();
		});

		await test.step("The Candidate page shows the Source section of each kind", async () => {
			await candidate.open(referred.name);
			await expect(candidate.profileFact("Profile info", "Source")).toHaveText(
				"Employee Referral"
			);
			await expect(candidate.profileFact("Profile info", "Referred by")).toContainText(
				referrer
			);
			await expect(candidate.profileSection("Campaign")).toHaveCount(0);

			await candidate.open(campaign.name);
			await expect(candidate.profileFact("Profile info", "Source")).toHaveText("Campaign");
			await expect(candidate.profileFact("Profile info", "Referred by")).toHaveCount(0);
			await expect(candidate.profileFact("Campaign", "Source")).toHaveText("newsletter");
			await expect(candidate.profileFact("Campaign", "Campaign")).toHaveText("E2E spring");

			await candidate.open(plain.name);
			await expect(candidate.profileFact("Profile info", "Source")).toHaveText("Walk In");
			await expect(candidate.profileFact("Profile info", "Referred by")).toHaveCount(0);
			await expect(candidate.profileSection("Campaign")).toHaveCount(0);

			await candidate.open(linked.name);
			await expect(candidate.profileFact("Profile info", "Source")).toContainText("Not set");
			await expect(candidate.profileFact("Campaign", "Source")).toHaveText("linkedin");
		});

		await test.step("The Candidates list has the same Source column", async () => {
			await candidates.open(job.name);
			for (const [person, text] of [
				[referred, "Employee Referral"],
				[campaign, "Campaign"],
				[plain, "Walk In"],
				[linked, "—"],
			]) {
				await expect(await candidates.cell(person.applicant_name, "Source")).toHaveText(
					text
				);
			}
		});

		await test.step("Candidate source counts them per source exactly as Desk does", async () => {
			const { ui, desk } = await sourcesMatchDesk(sources, api, {
				department: [department.name],
			});
			const each = { "Employee Referral": 1, Campaign: 1, "Walk In": 1, Linkedin: 1 };
			expect(desk.counts).toEqual(each);
			for (const [name, count] of Object.entries(each)) {
				expect(ui.rows[name].applied, name).toBe(count);
			}
			expect(ui.tiles.applicants).toBe(4);
			expect(ui.totals.applied).toBe(4);
		});
	});

	test("FL-12: Planning to hiring", async ({ page, api, hiring }) => {
		// A hire is an Employee, which only the Administrator can create.
		test.skip(!gates.admin.ok, gates.admin.why);
		test.setTimeout(scaleTimeout(150000));
		const jobPage = new JobPage(page);
		const staffing = new StaffingPage(page);
		const { dialog } = staffing;
		const m = await hiring.masters();
		const plan = await hiring.createStaffingPlan({ vacancies: 3, submit: true });
		const designation = plan.staffing_details[0].designation;
		// HRMS links an open job to the submitted plan of its designation.
		const job = await hiring.createJob({ vacancies: 2, designation });

		// Both sides are read in each try: the page and Desk settle on the plan's own row.
		const rowEqualsDesk = () =>
			expect
				.poll(async () =>
					diffRows(await staffing.rows(), await deskPlans(api, { search: plan.name }))
				)
				.toBe("same");

		await test.step("Desk: the plan is submitted with 3 vacancies and the job follows it", async () => {
			const doc = await api.getDocument("Staffing Plan", plan.name);
			expect(doc.docstatus).toBe(1);
			expect(doc.staffing_details).toHaveLength(1);
			expect(doc.staffing_details[0]).toMatchObject({
				designation,
				vacancies: 3,
				number_of_positions: 3,
				current_count: 0,
			});
			expect(await api.getDocument("Job Opening", job.name)).toMatchObject({
				staffing_plan: plan.name,
				planned_vacancies: 3,
				vacancies: 2,
			});
		});

		await test.step("The Job page Hiring plan tab shows the plan and its link", async () => {
			await jobPage.goto(job.name, { tab: "plan" });
			await expect(jobPage.stagesTable).toBeVisible();
			const desk = await api.getDocument("Job Opening", job.name);
			expect(await jobPage.fields("Openings and dates")).toMatchObject({
				Openings: "2",
				"Staffing plan": `${plan.name} · 3 planned openings`,
				Posted: shortDate(desk.posted_on),
			});
			await expect(
				jobPage.card("Openings and dates").getByRole("link", { name: /planned openings$/ })
			).toHaveAttribute("href", /\/next-hire\/staffing-plans\?open=/);
		});

		await test.step("The Staffing Plan page lists the plan with Desk's numbers and dates", async () => {
			await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
			await rowEqualsDesk();
			const rows = await staffing.rows();
			expect(rows).toHaveLength(1);
			expect(rows[0]).toMatchObject({
				name: plan.name,
				designations: designation,
				positions: "3",
				jobs: "1",
				status: "Submitted",
			});
			await staffing.openRow(plan.name);
			await expect(dialog.fromDate).toHaveValue(plan.from_date);
			await expect(dialog.toDate).toHaveValue(plan.to_date);
			await expect(dialog.vacancies(1)).toHaveValue("3");
			await expect(dialog.positions(1)).toHaveValue("3");
		});

		const person = await hiring.createApplicant({ job });
		const employee = await hiring.createHire({ applicant: person, day: -1 });
		// HRMS counts the active employees of a designation, so the hire needs the plan's one.
		await api.as("admin").updateDocument("Employee", employee.name, { designation });

		await test.step("A hire fills one of the job's 2 openings", async () => {
			expect((await api.getDocument("Job Applicant", person.name)).status).toBe("Accepted");
			await jobPage.goto(job.name);
			await jobPage.candidatesReady();
			await expect(jobPage.tileValue("Openings filled")).toHaveText("1");
			await expect(jobPage.tileCaption("Openings filled")).toHaveText(captions.filled(2, 0));
		});

		await test.step("The submitted plan keeps its saved numbers, a new plan counts the employee", async () => {
			await staffing.goto(`?q=${encodeURIComponent(plan.name)}`);
			await rowEqualsDesk();
			expect((await staffing.rows())[0]).toMatchObject({ positions: "3", jobs: "1" });
			expect(
				(await api.getDocument("Staffing Plan", plan.name)).staffing_details[0]
			).toMatchObject({ vacancies: 3, current_count: 0 });

			// A plan counts its designation's employees and open jobs when its row is picked.
			const counts = await api.callMethod(
				"hrms.hr.doctype.staffing_plan.staffing_plan.get_designation_counts",
				{ designation, company: m.company },
				{ v2: false, httpMethod: "GET" }
			);
			expect(counts).toEqual({ employee_count: 1, job_openings: 1 });
			await staffing.newButton.click();
			await dialog.waitForNewForm();
			await dialog.addRow();
			await dialog.pickDesignation(1, designation);
			await dialog.vacancies(1).fill("3");
			// Number of positions is the vacancies to hire plus the people already working.
			await expect(dialog.positions(1)).toHaveValue(String(3 + counts.employee_count));
		});
	});

	test("FL-13: Setup to use", async ({ page, api, seed, hiring }) => {
		test.setTimeout(scaleTimeout(180000));
		// Stock HRMS lets HR Manager make a Designation. A site that does not has the Administrator make it.
		test.skip(
			!(await managerMakesDesignations(api)) && !gates.admin.ok,
			"HR Manager cannot make a Designation here and there is no Administrator login"
		);
		const ctx = { page, api, seed };
		const candidate = new FlowCandidate(page);
		const evaluation = new CandidateEvaluationTab(page);
		const flow = new FlowSetup(page);
		const m = await hiring.masters();
		const skill = uniqueName("Flow skill");
		const designation = uniqueName("Flow designation");
		const type = uniqueName("Flow type");
		const search = (name) => `?q=${encodeURIComponent(name)}`;

		await test.step("Setup: a Skill, a Designation and an Interview Type are made and listed", async () => {
			const skills = await createInSetup(ctx, "skill", skill);
			await skills.search(skill);
			await expect(skills.row(skill)).toBeVisible();
			expect(await api.getDocument("Skill", skill)).toMatchObject({ skill_name: skill });

			await createDesignation(ctx, designation);
			const designations = setupOf(page, "designation");
			await designations.goto(search(designation));
			await expect(designations.row(designation)).toBeVisible();
			expect(await api.getDocument("Designation", designation)).not.toBeNull();

			const types = await createInSetup(ctx, "interview-type", type);
			await types.search(type);
			await expect(types.row(type)).toBeVisible();
			expect(await api.getDocument("Interview Type", type)).toMatchObject({
				interview_type_name: type,
			});
		});

		await test.step("The Interview Type's evaluation form is set up with the new Skill", async () => {
			const types = setupOf(page, "interview-type");
			await types.goto(search(type));
			await flow.formButton(type).click();
			// A form needs 2 to 5 skills: the new one and a master.
			await flow.pickSkills([skill, m.skills[1]]);
			await flow.saveForm();
			await expect
				.poll(async () =>
					(await api.getDocument("Interview Type", type)).expected_skill_set
						.map((row) => row.skill)
						.sort()
				)
				.toEqual([skill, m.skills[1]].sort());
		});

		const job = await hiring.createJob({
			designation,
			stages: [
				{ stage: m.stages.applied },
				{ stage: m.stages.interview, interview_type: type, time_limit: 5 },
			],
		});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.interview });
		const interview = await hiring.createInterview({
			applicant: person,
			panel: ["interviewer"],
			day: -1,
			hour: 10,
			type,
		});

		await test.step("Use: the job, the candidate and the interview carry the new records", async () => {
			expect((await api.getDocument("Job Opening", job.name)).designation).toBe(designation);
			const stage = (await api.getDocument("Job Opening", job.name)).custom_nh_stages.find(
				(row) => row.stage === m.stages.interview
			);
			expect(stage.interview_type).toBe(type);
			expect(await api.getDocument("Job Applicant", person.name)).toMatchObject({
				designation,
				custom_nh_stage: m.stages.interview,
			});
			expect(await api.getDocument("Interview", interview.name)).toMatchObject({
				interview_type: type,
				status: "Pending",
			});
		});

		await test.step("The evaluation form shows the new Skill to the panel and to HR", async () => {
			const asked = await api
				.as("interviewer")
				.callApi("/api/v2/method/next_hire.api.evaluation.get_evaluation", {
					params: { interview: interview.name },
				});
			expect(asked.body.data.form.skills.map((row) => row.skill).sort()).toEqual(
				[skill, m.skills[1]].sort()
			);
			await hiring.submitFeedback({ interview, as: "interviewer" });
			await evaluation.goto(person.name);
			await expect(evaluation.skillRows).toHaveCount(2);
			await expect(evaluation.panel).toContainText(skill);
			await candidate.open(person.name, "interview");
			await expect(page.getByRole("tabpanel", { name: /^Interview/ })).toContainText(type);
		});

		await test.step("Negative: an Interview Type in use cannot be deleted", async () => {
			const types = setupOf(page, "interview-type");
			await types.goto(search(type));
			await types.askBulkDelete(type);
			await types.confirmDelete.click();
			await expect(types.shell.toasts).toContainText(`Could not delete ${type}`);
			await expect(types.row(type)).toBeVisible();
			expect(await api.getDocument("Interview Type", type)).not.toBeNull();
		});

		await test.step("Records nobody uses are deleted from the lists", async () => {
			const spareSkill = (await seedRecord(seed, "skill", "Spare skill")).name;
			const spareType = (await seedRecord(seed, "interview-type", "Spare type")).name;
			for (const [key, doctype, name] of [
				["skill", "Skill", spareSkill],
				["interview-type", "Interview Type", spareType],
			]) {
				const setup = setupOf(page, key);
				await setup.goto(search(name));
				await expect(setup.row(name)).toBeVisible();
				await setup.askBulkDelete(name);
				await setup.confirmDelete.click();
				await expect(setup.confirm).toBeHidden();
				await expect(setup.row(name)).toHaveCount(0);
				await expect.poll(() => api.getDocument(doctype, name)).toBeNull();
			}
		});
	});
});
