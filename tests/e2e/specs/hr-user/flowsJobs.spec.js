const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { FlowCandidate } from "../../pageObjects/flowCandidate";
import { FlowHome } from "../../pageObjects/flowHome";
import { FlowJobs } from "../../pageObjects/flowJobs";
import { JobPage } from "../../pageObjects/jobPage";
import { JobEditPage, planField } from "../../pageObjects/jobEditPage";
import { SLOW } from "../../helpers/flowData";
import { scaleTimeout } from "../../utils/timeouts";
import { uniqueEmail, uniqueName } from "../../utils/names";
import { credentialsFor } from "../../utils/roles";

test.describe("HR User: flows", () => {
	test.beforeEach(async () => {
		await allure.story("Flows");
	});

	test("FL-01: A recruiter opens a job", { tag: "@pr" }, async ({ page, api, seed, hiring }) => {
		test.setTimeout(scaleTimeout(150000));
		const jobs = new FlowJobs(page);
		const home = new FlowHome(page);
		const title = uniqueName("Recruiter job");
		const masters = await hiring.masters();
		// The first designation and department the pickers offer: the records differ by site.
		let chosen;
		const pickTemplate = async () => {
			await jobs.stagesTab.click();
			await jobs.templateButton.click();
			// The picker lists the first templates only: type the name to find it.
			await page.keyboard.type(masters.pipeline);
			await page.getByRole("option", { name: masters.pipeline, exact: true }).click();
			// The stages arrive after the pick. Saving before they show sends a job with no stage.
			await expect(jobs.dialog.getByText(/^[1-9]\d* stages?$/)).toBeVisible();
		};

		await test.step("Create job: fill title, designation, department, work mode, stages and save", async () => {
			await jobs.open();
			await jobs.openCreateDialog();
			chosen = await jobs.fillDetails({
				title,
				designation: "first",
				department: "first",
				mode: "Remote",
			});
			await pickTemplate();
			await jobs.saveButton.click();
			await expect(jobs.jobHeading(title)).toBeVisible();
			await expect(page.getByText(`${chosen.department} Remote`)).toBeVisible();
			await expect(page.getByRole("tab", { name: "Candidates 0" })).toBeVisible();
			await expect(jobs.summary).toContainText(/Active candidates\s*0/);
		});

		const [row] = await seed.trackWhere("Job Opening", [["job_title", "=", title]], {
			role: "hr-user",
		});

		await test.step("The job page shows the saved fields after a reload", async () => {
			await expect(page).toHaveURL(new RegExp(`/jobs/${row.name}$`));
			const job = new JobEditPage(page);
			await job.goto(row.name);
			await expect(job.title).toHaveText(title);
			await expect(new JobPage(page).stateBadge).toHaveText("Open");
			await job.openPlan();
			await expect(planField(page, "Designation")).toHaveText(chosen.designation);
			await expect(planField(page, "Department")).toHaveText(chosen.department);
			await expect(planField(page, "Work mode")).toHaveText("Remote");
			const stages = (await job.readStages()).map((stage) => stage.stage);
			expect(stages).toEqual(masters.stageRows.map((stage) => stage.stage));
		});

		await test.step("Jobs list: status Open and no candidates", async () => {
			await jobs.open();
			await jobs.search.fill(title);
			await expect(jobs.rowLink(title)).toBeVisible();
			await expect(
				jobs.row(title).getByRole("cell", { name: "Open", exact: true })
			).toBeVisible();
			await expect(jobs.row(title)).toContainText("0 active");
		});

		await test.step("Home Jobs card lists the job", async () => {
			await page.route("**/next_hire.api.jobs.get_jobs*", (route) =>
				route.continue({
					url: route
						.request()
						.url()
						.replace(/limit=\d+/, "limit=100"),
				})
			);
			await home.open();
			await expect(home.jobLink(title)).toBeVisible();
			await page.unroute("**/next_hire.api.jobs.get_jobs*");
		});

		await test.step("Negative: the same title again is refused", async () => {
			await jobs.open();
			await jobs.openCreateDialog();
			await jobs.fillDetails({ title, designation: "first" });
			await pickTemplate();
			await jobs.saveButton.click();
			// A site that names a job by its title says "already exists"; one that numbers jobs says the title is taken.
			await expect(
				jobs.shell.toast(
					new RegExp(`Job Opening ${row.name} already (exists|has the title)`)
				)
			).toBeVisible();
			await expect(jobs.dialog).toBeVisible();
			expect(await api.getCount("Job Opening", [["job_title", "=", title]])).toBe(1);
		});

		await test.step("Negative: a title of only spaces cannot be saved", async () => {
			await jobs.detailsTab.click();
			await jobs.titleField.fill("     ");
			await expect(jobs.saveButton).toBeDisabled();
		});

		const ghost = uniqueName("Escaped job");

		await test.step("Negative: Escape asks, Discard drops the dialog and saves nothing", async () => {
			await jobs.titleField.fill(ghost);
			await page.keyboard.press("Escape");
			await expect(jobs.dialog.getByText("Discard changes?")).toBeVisible();
			await jobs.dialog.getByRole("button", { name: "Keep editing" }).click();
			await expect(jobs.titleField).toHaveValue(ghost);
			await page.keyboard.press("Escape");
			await jobs.dialog.getByRole("button", { name: "Discard" }).click();
			await expect(jobs.dialog).toBeHidden();
			expect(await api.getCount("Job Opening", [["job_title", "=", ghost]])).toBe(0);
		});
	});

	test(
		"FL-02: A candidate applies and the recruiter adds them",
		{ tag: "@pr" },
		async ({ page, api, seed, hiring }) => {
			test.setTimeout(scaleTimeout(150000));
			const jobs = new FlowJobs(page);
			const masters = await hiring.masters();
			const job = await hiring.createJob({});
			const first = uniqueName("Cand");
			const last = "Flow";
			const fullName = `${first} ${last}`;
			const email = uniqueEmail("flow");
			const recruiter = credentialsFor("hr-user");

			await test.step("Add candidate with name, email, phone, source and owner", async () => {
				await jobs.shell.goto(`/jobs/${job.name}`);
				await expect(jobs.jobHeading(job.job_title)).toBeVisible();
				await jobs.shell.waitForLoaded();
				await expect(page.getByRole("tab", { name: "Candidates 0" })).toBeVisible();
				await jobs.openAddCandidate();
				await jobs.fillCandidate({
					first,
					last,
					email,
					phone: "9876543210",
					source: "Walk In",
					owner: recruiter.name,
				});
				await jobs.addFields.stage.click();
				await page
					.getByRole("option", { name: masters.stages.applied, exact: true })
					.click();
				// The click on Add candidate is lost while the stage list is still closing: wait for it to go.
				await expect(page.getByRole("listbox")).toBeHidden();
				await expect(jobs.addFields.submit).toBeEnabled();
				await jobs.addFields.submit.click();
				await expect(jobs.addDialog).toBeHidden({ timeout: scaleTimeout(60000) });
			});

			const [ja] = await seed.trackWhere("Job Applicant", [["email_id", "=", email]], {
				role: "hr-user",
			});
			await seed.trackWhere("ToDo", [["reference_name", "=", ja.name]], { role: "hr-user" });

			await test.step("Job page: tile and board", async () => {
				await expect(page.getByRole("tab", { name: "Candidates 1" })).toBeVisible();
				await expect(jobs.summary).toContainText(/Active candidates\s*1\s*1\s*new/);
				await expect(
					jobs.boardColumn("Open").getByRole("link", { name: fullName })
				).toBeVisible(SLOW);
			});

			await test.step("Candidates list shows them", async () => {
				await jobs.shell.goto(`/candidates?job=${job.name}`);
				await expect(page.getByRole("link", { name: fullName, exact: true })).toBeVisible(
					SLOW
				);
			});

			await test.step("Desk holds the same values and the owner has a ToDo", async () => {
				const doc = await api.getDocument("Job Applicant", ja.name);
				expect(doc).toMatchObject({
					applicant_name: fullName,
					email_id: email,
					phone_number: "9876543210",
					source: "Walk In",
					job_title: job.name,
					custom_nh_stage: masters.stages.applied,
					status: "Open",
				});
				const todos = await api.getDocList("ToDo", [["reference_name", "=", ja.name]], {
					fields: ["allocated_to", "status", "reference_type"],
				});
				expect(todos).toEqual([
					{
						allocated_to: recruiter.email,
						status: "Open",
						reference_type: "Job Applicant",
					},
				]);
			});

			const count = () => api.getCount("Job Applicant", [["job_title", "=", job.name]]);

			await test.step("Negative: same email on the same job is refused", async () => {
				await jobs.shell.goto(`/jobs/${job.name}`);
				await jobs.shell.waitForLoaded();
				await jobs.openAddCandidate();
				await jobs.fillCandidate({ first: uniqueName("Twin"), email });
				await jobs.addFields.submit.click();
				await expect(jobs.shell.toast(`${email} is already in this job.`)).toBeVisible();
				expect(await count()).toBe(1);
				await jobs.addFields.email.fill("no-at-sign.example.com");
				await expect(jobs.addFields.submit).toBeDisabled();
			});

			await test.step("Negative: a phone with letters is refused", async () => {
				await jobs.shell.goto(`/jobs/${job.name}`);
				await jobs.shell.waitForLoaded();
				await jobs.openAddCandidate();
				await jobs.fillCandidate({
					first: uniqueName("Letters"),
					email: uniqueEmail("letters"),
					phone: "abc123",
				});
				await jobs.addFields.submit.click();
				await expect(jobs.shell.toast("abc123 is not a valid Phone Number")).toBeVisible();
				expect(await count()).toBe(1);
			});

			await test.step("The job's counts did not change after the refusals", async () => {
				await jobs.shell.goto(`/jobs/${job.name}`);
				await expect(page.getByRole("tab", { name: "Candidates 1" })).toBeVisible();
				await expect(jobs.summary).toContainText(/Active candidates\s*1\s*1\s*new/);
			});
		}
	);

	test("FL-10: Reject with a reason", { tag: "@pr" }, async ({ page, api, seed, hiring }) => {
		test.setTimeout(scaleTimeout(150000));
		const candidate = new FlowCandidate(page);
		const jobs = new FlowJobs(page);
		const recruiter = credentialsFor("hr-user");
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const other = await hiring.createJob({});
		const rejected = await hiring.createApplicant({ job });
		const kept = await hiring.createApplicant({ job });
		const refused = await hiring.createApplicant({ job });

		await test.step("Reject with the talent pool reason: Reject only", async () => {
			await candidate.open(rejected.name);
			await candidate.reject({ reason: m.talentPoolReason });
			await expect(candidate.rejectButton).toBeHidden();
			await expect(candidate.side).toContainText("Rejected");
		});

		await test.step("Desk: status Rejected and the reason", async () => {
			await expect
				.poll(async () => {
					const doc = await api.getDocument("Job Applicant", rejected.name);
					return [doc.status, doc.custom_nh_rejection_reason];
				})
				.toEqual(["Rejected", m.talentPoolReason]);
		});

		await test.step("Activity logs the rejection with the reason", async () => {
			await candidate.open(rejected.name, "activity");
			// The log names who changed the status and from what to what. The reason is not in the entry (see DISCREPANCIES).
			await expect(
				candidate.activityRows
					.filter({ hasText: recruiter.name })
					.filter({ hasText: /changed the status\s*Open\s*Rejected/ })
			).toHaveCount(1);
		});

		await test.step("Job page: Rejected column and the Candidates list", async () => {
			await jobs.shell.goto(`/jobs/${job.name}?status=Rejected`);
			await expect(jobs.jobHeading(job.job_title)).toBeVisible();
			await expect(
				jobs.boardColumn("Rejected").getByRole("link", { name: rejected.applicant_name })
			).toBeVisible(SLOW);
			await jobs.shell.goto(
				`/candidates?job=${job.name}&filters=${encodeURIComponent(
					'[["status","=","Rejected"]]'
				)}`
			);
			await expect(
				page.getByRole("link", { name: rejected.applicant_name, exact: true })
			).toBeVisible();
			await expect(
				page.getByRole("link", { name: kept.applicant_name, exact: true })
			).toHaveCount(0);
			await expect(page.getByText(/One job/)).toContainText("1 rejected");
		});

		await test.step("A failed request shows an error toast and changes nothing", async () => {
			await page.route("**/next_hire.api.candidates.reject*", (route) =>
				route.fulfill({
					status: 500,
					contentType: "application/json",
					body: JSON.stringify({ exc_type: "ServerError", exception: "boom" }),
				})
			);
			await candidate.open(refused.name);
			await candidate.reject({ reason: m.rejectionReason });
			await expect(candidate.shell.toast("Internal Server Error")).toBeVisible();
			await page.unroute("**/next_hire.api.candidates.reject*");
			const doc = await api.getDocument("Job Applicant", refused.name);
			expect([doc.status, doc.custom_nh_rejection_reason ?? null]).toEqual(["Open", null]);
		});

		await test.step("The silver medalist shows in Add from talent pool of another job", async () => {
			await jobs.shell.goto(`/jobs/${other.name}`);
			await expect(jobs.jobHeading(other.job_title)).toBeVisible();
			await jobs.shell.waitForLoaded();
			await jobs.addCandidateButton.click();
			await page.getByRole("menuitem", { name: /^Add from talent pool/ }).click();
			const pool = page.getByRole("dialog", { name: "Add from talent pool" });
			await pool
				.getByRole("textbox", { name: "Search the talent pool" })
				.fill(rejected.applicant_name);
			const row = pool.getByRole("listitem").filter({ hasText: rejected.applicant_name });
			await expect(row).toContainText("Silver medalist", SLOW);
			await expect(row).toContainText(`Kept for later: ${m.talentPoolReason}`);
		});
	});

	test("FL-N10: Reject a candidate with an open interview", async ({ page, hiring }) => {
		test.fixme(
			true,
			"Q-C10: should the job's In interviews tile count a rejected candidate's pending interview? The Job README says it does (Pending or Under Review)."
		);
		test.setTimeout(scaleTimeout(150000));
		const candidate = new FlowCandidate(page);
		const jobs = new FlowJobs(page);
		const m = await hiring.masters();
		const job = await hiring.createJob({});
		const person = await hiring.createApplicant({ job });
		await hiring.moveStage({ applicant: person, stage: m.stages.interview });
		await hiring.createInterview({
			applicant: person,
			panel: ["interviewer"],
			day: 1,
			hour: 11,
		});
		await candidate.open(person.name);
		await candidate.reject({ reason: m.rejectionReason });
		await jobs.shell.goto(`/jobs/${job.name}`);
		await expect(jobs.summary).toContainText(/In interviews\s*1/);
	});
});
