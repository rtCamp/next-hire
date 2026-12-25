const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobsPage } from "../../pageObjects/jobsPage";
import { JobPage } from "../../pageObjects/jobPage";
import { JobEditPage, planField } from "../../pageObjects/jobEditPage";
import { deskRights, pickableDesignation, submittedPlanFor } from "../../helpers/jobsData";
import { gates } from "../../utils/gates";
import { uniqueName } from "../../utils/names";
import { siteDate } from "../../utils/dateUtils";

/** The Plan tab's short date, as the page shows it (the year only when it is not this year). */
const shownDate = (iso) => {
	const date = new Date(`${iso}T00:00:00`);
	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
	});
};

/** Opens Create job, fills a valid job and returns the page object, the title and the designation. */
const openForm = async (jobs, api, title) => {
	const designation = await pickableDesignation(api);
	await jobs.goto();
	await jobs.createButton.click();
	await jobs.dialog.waitForForm();
	return { designation, title };
};

test.describe("HR Manager: Create job", () => {
	/** @type {JobsPage} */ let jobs;
	/** @type {import("../../pageObjects/jobsFormDialog").JobsFormDialog} */ let form;

	test.beforeEach(async ({ page }) => {
		await allure.story("Jobs");
		jobs = new JobsPage(page);
		form = jobs.dialog;
	});

	/** The Desk records whose title carries `term`: they are tracked, so they are deleted at the end. */
	const jobsOf = (seed, term) =>
		seed.trackWhere("Job Opening", [["job_title", "like", `%${term}%`]], {
			fields: ["name", "job_title"],
		});

	test("J-38: Jobs shows Create job and the row checkboxes as Desk's rights say", async ({
		api,
	}) => {
		const rights = await deskRights(api, "Job Opening");

		await jobs.goto();
		await jobs.waitForHeader();

		await expect(jobs.createButton).toHaveCount(Number(rights.create));
		await expect(jobs.selectAll).toHaveCount(Number(rights.write));
		expect(rights).toEqual({ create: true, write: true });
	});

	test("J-103, J-65: Create job stays off until the title and the designation are set; the skills come from the designation", async ({
		api,
	}) => {
		const { designation } = await openForm(jobs, api, "");
		expect(
			designation.skills.length,
			"the designation needs skills for this to prove anything"
		).toBeGreaterThan(0);

		await expect(form.createButton).toBeDisabled();
		await form.titleBox.fill(uniqueName("Needs designation"));
		await expect(form.createButton).toBeDisabled();
		await form.pickDesignation(designation.name);

		await expect(form.createButton).toBeEnabled();
		for (const skill of designation.skills) await expect(form.skills).toContainText(skill);
	});

	test(
		"J-20, J-97: A job with its title, designation, stages, descriptions, benefits and assignment is saved with every field",
		{ tag: "@pr" },
		async ({ page, api, seed }) => {
			const term = uniqueName("Parts");
			const { designation } = await openForm(jobs, api, term);
			const closesOn = siteDate(await api.getSiteTimeZone(), 30);
			await form.titleBox.fill(term);
			await form.pickDesignation(designation.name);
			await form.jobType("Private").click();
			await form.workMode("Remote").click();
			await form.pickPriority("High");
			await form.closesOn.fill(closesOn);
			await form.closesOn.press("Enter");
			await form.pickTemplate("E2E Pipeline");
			await form.tab("Description").click();
			await form.summary.fill("E2E short summary");
			await form.typeInto(form.description, "E2E long description");
			await form.typeInto(form.benefits, "E2E benefits text");
			await form.tab("Assignment").click();
			await form.root.getByRole("checkbox", { name: "Assignment Required" }).check();
			await form.typeInto(form.assignmentInstructions, "E2E assignment steps");
			await form.root
				.getByRole("textbox", { name: /Assignment Link/ })
				.fill("https://example.com/e2e-assignment");
			await form.root.getByRole("spinbutton", { name: /Days to Complete/ }).fill("5");

			const answer = await form.submit();
			const [job] = await jobsOf(seed, term);

			expect(answer.status()).toBe(200);
			await expect(page).toHaveURL(new RegExp(`/next-hire/jobs/${job.name}$`));

			// A reload shows what the server saved: every value below is read on screen, not from the form.
			const jobPage = new JobPage(page);
			await jobPage.goto(job.name);
			await expect(jobPage.title).toHaveText(term);
			await expect(jobPage.stateBadge).toHaveText("Open");
			await expect(
				page.getByRole("button", { name: "Private job. Open the Posting tab" })
			).toBeVisible();
			await expect(page.getByText("High priority", { exact: true })).toBeVisible();

			const plan = new JobEditPage(page);
			await plan.openPlan();
			await expect(planField(page, "Designation")).toHaveText(designation.name);
			await expect(planField(page, "Job type")).toHaveText("Private");
			await expect(planField(page, "Work mode")).toHaveText("Remote");
			await expect(planField(page, "Priority")).toHaveText("High");
			await expect(planField(page, "Closes")).toHaveText(shownDate(closesOn));
			// The pipeline template gave the job its stages.
			expect((await plan.readStages()).length).toBeGreaterThan(0);

			// The Posting tab shows the summary, the description, the benefits and the assignment.
			await plan.openPosting();
			await expect(plan.descriptionCard).toContainText("E2E short summary");
			await expect(plan.descriptionCard).toContainText("E2E long description");
			await expect(plan.descriptionCard).toContainText("E2E benefits text");
			await expect(plan.assignmentCard).toContainText("Candidates have 5 days to send it.");
			await expect(plan.assignmentCard).toContainText("E2E assignment steps");
			await expect(
				page.getByRole("link", { name: "Open the assignment link" })
			).toHaveAttribute("href", "https://example.com/e2e-assignment");
		}
	);

	test("J-99: Escape, a click outside and Cancel ask before they drop a typed title; Keep editing keeps it", async ({
		page,
		api,
	}) => {
		const { designation } = await openForm(jobs, api, "");
		void designation;
		const title = uniqueName("Draft");
		await form.titleBox.fill(title);
		await expect(form.hint).toHaveText("Unsaved changes");

		await page.keyboard.press("Escape");
		await expect(form.discardQuestion).toBeVisible();
		await form.keepEditing.click();
		await expect(form.titleBox).toHaveValue(title);

		// A click on the dark area outside the dialog asks too.
		await page.mouse.click(5, 5);
		await expect(form.discardQuestion).toBeVisible();
		await form.keepEditing.click();
		await form.cancelButton.click();
		await expect(form.discardQuestion).toBeVisible();
		await form.discard.click();
		await expect(form.root).toHaveCount(0);

		// The form starts empty again.
		await jobs.createButton.click();
		await form.waitForForm();
		await expect(form.titleBox).toHaveValue("");
	});

	test("J-102, J-54: A title with HTML, an ampersand, quotes, a percent sign and an accent is kept as typed, the tags are dropped and nothing runs", async ({
		page,
		api,
		seed,
	}) => {
		const term = uniqueName("Odd");
		const typed = `${term} <b>Bold</b> & "quote" 'x' 100% é`;
		const dialogs = [];
		page.on("dialog", (dialog) => dialogs.push(dialog.message()));
		const { designation } = await openForm(jobs, api, term);
		await form.fillValid({
			title: typed,
			designation: designation.name,
			template: "E2E Pipeline",
		});

		await form.submit();
		const [job] = await jobsOf(seed, term);

		await expect(page).toHaveURL(new RegExp(`/next-hire/jobs/${job.name}$`));
		// The server keeps a title as plain text (plain_text in jobs.py): the tags go, everything else stays as typed.
		const stored = typed.replace("<b>", "").replace("</b>", "");
		expect((await api.getDocument("Job Opening", job.name)).job_title).toBe(stored);
		await jobs.gotoSearch(term);
		await expect(jobs.row(stored)).toBeVisible();
		await expect(page.locator("b", { hasText: "Bold" })).toHaveCount(0);
		expect(dialogs).toEqual([]);
	});

	test("J-104, J-32, J-69: A copy has the source's fields and stages with its own title, and starts with the title empty", async ({
		page,
		api,
		seed,
		hiring,
	}) => {
		const term = uniqueName("Copy");
		const source = await hiring.createJob({
			title: `${term} Source`,
			priority: "Urgent",
			vacancies: 3,
		});
		await jobs.goto();
		await jobs.createButton.click();
		await form.waitForForm();

		await form.pickJobToCopy(`${term} Source`);
		await expect(form.titleBox).toHaveValue("");
		await expect(form.createButton).toBeDisabled();
		await form.titleBox.fill(`${term} Copy`);
		await expect(form.createButton).toBeEnabled();
		await form.submit();
		const copy = (await jobsOf(seed, `${term} Copy`))[0];

		await expect(page).toHaveURL(new RegExp(`/next-hire/jobs/${copy.name}$`));
		const [from, to] = [
			await api.getDocument("Job Opening", source.name),
			await api.getDocument("Job Opening", copy.name),
		];
		expect(to.job_title).toBe(`${term} Copy`);
		expect({
			priority: to.custom_nh_priority,
			designation: to.designation,
			department: to.department,
			stages: to.custom_nh_stages.map((row) => row.stage),
		}).toEqual({
			priority: from.custom_nh_priority,
			designation: from.designation,
			department: from.department,
			stages: from.custom_nh_stages.map((row) => row.stage),
		});
		expect(to.name).not.toBe(from.name);
	});

	test("J-96, J-N51: The Staffing Plan list offers only the submitted plans that have the designation, and the job keeps the plan and its planned openings", async ({
		api,
		seed,
		hiring,
	}) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		const term = uniqueName("Plan");
		const { designation, plan } = await submittedPlanFor(api, seed, hiring, 3);
		await jobs.goto();
		await jobs.createButton.click();
		await form.waitForForm();
		await form.fillValid({ title: term, designation, template: "E2E Pipeline" });
		await form.tab("Details").click();

		await form.staffingPlan.click();
		// The list loads after it opens: wait for the plan, then read what else is offered.
		await expect(jobs.page.getByRole("option", { name: plan.name })).toBeVisible();
		const offered = await jobs.page.getByRole("option").allInnerTexts();
		const company = (await api.getDocument("Staffing Plan", plan.name)).company;
		const desk = await api.getDocList("Staffing Plan", [
			["docstatus", "=", 1],
			["company", "=", company],
			["Staffing Plan Detail", "designation", "=", designation],
		]);
		expect(
			offered
				.map((text) => text.split("\n")[0])
				.filter((text) => text !== "Not set")
				.sort()
		).toEqual(desk.map((row) => row.name).sort());
		await jobs.page.getByRole("option", { name: plan.name }).first().click();
		await form.submit();
		const [job] = await jobsOf(seed, term);

		const doc = await api.getDocument("Job Opening", job.name);
		expect([doc.staffing_plan, doc.planned_vacancies]).toEqual([plan.name, 3]);
	});

	test("J-N11: A job whose Staffing Plan is left empty takes the company's submitted plan for its designation", async ({
		api,
		seed,
		hiring,
	}) => {
		test.skip(!gates.admin.ok, gates.admin.why);
		const term = uniqueName("AutoPlan");
		const { designation, plan } = await submittedPlanFor(api, seed, hiring, 4);
		await jobs.goto();
		await jobs.createButton.click();
		await form.waitForForm();
		await form.fillValid({ title: term, designation, template: "E2E Pipeline" });

		await form.submit();
		const [job] = await jobsOf(seed, term);

		const doc = await api.getDocument("Job Opening", job.name);
		expect([doc.staffing_plan, doc.planned_vacancies]).toEqual([plan.name, 4]);
	});

	test("J-105: The form offers the three job types, Closes On, the staffing plan and vacancies; an unnamed question is refused", async ({
		page,
		api,
	}) => {
		await openForm(jobs, api, "");

		await expect(
			form.root.getByRole("radiogroup", { name: "Job Type" }).getByRole("radio")
		).toHaveText(["Public", "Private", "Campus"]);
		await expect(
			form.root.getByRole("radiogroup", { name: "Work Mode" }).getByRole("radio")
		).toHaveText(["In-Office", "Hybrid", "Remote"]);
		await expect(form.closesOn).toBeVisible();
		await expect(form.staffingPlan).toBeVisible();
		await expect(form.vacancies).toBeDisabled();

		await form.titleBox.fill(uniqueName("Question"));
		await form.tab("Application form").click();
		await form.addQuestionButton.click();
		await expect(form.hint).toHaveText("Question 1: The question needs a name.");
		await expect(form.createButton).toBeDisabled();
		await form.root.getByRole("button", { name: "Actions for question 1" }).click();
		await expect(page.getByRole("menuitem", { name: "Show details" })).toBeVisible();
		await expect(page.getByRole("menuitem", { name: "Remove" })).toBeVisible();
	});
});
