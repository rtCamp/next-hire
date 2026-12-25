const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { JobPage } from "../../pageObjects/jobPage";
import {
	applicantsOf,
	deskTiles,
	seedJobWith,
	seedRichJob,
	siteSettings,
	statusCounts,
} from "../../helpers/jobViewData";

/** Whether the role holds a right on a doctype in Desk (`docname` for one record). */
const may = async (api, doctype, permType, docname) => {
	const { body } = await api.callApi("/api/method/frappe.client.has_permission", {
		params: { doctype, perm_type: permType, ...(docname && { docname }) },
	});
	return Boolean(body.message?.has_permission ?? body.message);
};

test.describe("Interviewer: Job page", () => {
	test.beforeEach(async () => {
		await allure.story("Job page");
	});

	test("JP-84: Job page is read only for the Interviewer", async ({ page, hiring, api }) => {
		const { job } = await seedJobWith(hiring, 1);
		const jobPage = new JobPage(page);
		const stages = await api.callMethod(
			"next_hire.api.jobs.get_job_stages",
			{ name: job.name },
			{ v2: true, httpMethod: "GET" }
		);
		// Desk gives an Interviewer no write on a Job Opening: that is what the page must follow.
		expect(await may(api, "Job Opening", "write", job.name)).toBe(false);

		await jobPage.goto(job.name, { tab: "plan" });
		await expect(jobPage.title).toHaveText(job.job_title);
		await expect(jobPage.editButton).toHaveCount(0);
		await expect(jobPage.editStagesButton).toHaveCount(0);
		await expect(jobPage.editSkillsButton).toHaveCount(0);
		// The stages need read on their permission level: a role without it gets no card, else a table to read.
		await expect(jobPage.stagesCard).toHaveCount(stages.hidden ? 0 : 1);
		await expect(page.getByText("Click a stage to edit it.")).toHaveCount(0);
		await expect(page.getByRole("row", { name: /^Edit stage/ })).toHaveCount(0);

		await jobPage.tabs.posting.click();
		await expect(page.getByRole("heading", { name: "Job description" })).toBeVisible();
		await expect(jobPage.panel.getByRole("button", { name: "Edit" })).toHaveCount(0);
	});

	test("JP-86: Job page tiles, List view and status filters for the Interviewer", async ({
		page,
		hiring,
		api,
	}) => {
		const { job } = await seedRichJob(hiring);
		const jobPage = new JobPage(page);
		const settings = await siteSettings(api);
		const desk = await deskTiles(api, job.name, { settings });

		await jobPage.goto(job.name);
		await jobPage.candidatesReady();
		const shown = await jobPage.tileNumbers();
		// A number the role cannot read is left out by the page (null), and Desk gives null for it too.
		expect(shown).toMatchObject({
			active: desk.active,
			filled: desk.filled,
			inInterviews: desk.inInterviews,
			thisWeek: desk.thisWeek,
			offersOut: desk.offersOut,
			daysOpen: desk.daysOpen,
			tabCount: desk.active,
		});
		expect(desk.active).toBeGreaterThan(0);

		await jobPage.viewList.click();
		await expect(page).toHaveURL(/view=list/);
		const names = async (status) =>
			(await applicantsOf(api, job.name, status))
				.filter((row) => status || !settings.closed.includes(row.status))
				.map((row) => row.applicant_name)
				.sort();
		await expect.poll(async () => (await jobPage.listNames()).sort()).toEqual(await names());
		await jobPage.chooseStatus("Open");
		await expect(page).toHaveURL(/status=Open/);
		await expect
			.poll(async () => (await jobPage.listNames()).sort())
			.toEqual(await names("Open"));

		await jobPage.goto(job.name, { view: "list", status: "Rejected" });
		const counts = await statusCounts(api, job.name);
		expect(counts.Rejected).toBeGreaterThan(0);
		await expect
			.poll(async () => (await jobPage.listNames()).sort())
			.toEqual(await names("Rejected"));
		await expect(page).toHaveURL(/view=list/);
		await expect(page).toHaveURL(/status=Rejected/);
	});

	test("JP-95: Move a card on the Job page board to Declined and back (Interviewer)", async ({
		page,
		hiring,
		api,
	}) => {
		const { job, people } = await seedJobWith(hiring, 1);
		const [person] = people;
		const canMove = await may(api, "Job Applicant", "write", person.name);
		test.skip(
			!canMove,
			"stock permissions give an Interviewer no write on Job Applicant: no Move menu"
		);
		const jobPage = new JobPage(page);
		const status = () =>
			api.getDocument("Job Applicant", person.name).then((doc) => doc.status);

		await jobPage.goto(job.name);
		await jobPage.candidatesReady();
		await jobPage.moveWithMenu("Open", person.applicant_name, "Declined");
		await expect(jobPage.card_("Declined", person.applicant_name)).toBeVisible();
		await expect.poll(status).toBe("Declined");

		// Back to Open from the candidate page: the board follows.
		await jobPage.card_("Declined", person.applicant_name).click();
		await page.getByRole("button", { name: "Change status" }).click();
		await page.getByRole("menuitem", { name: "Open", exact: true }).click();
		await expect.poll(status).toBe("Open");
		await jobPage.goto(job.name);
		await expect(jobPage.card_("Open", person.applicant_name)).toBeVisible();
	});

	test("JP-N08: Add candidate and the Move menu follow the Interviewer's rights in Desk", async ({
		page,
		hiring,
		api,
	}) => {
		const { job, people } = await seedJobWith(hiring, 1);
		const [person] = people;
		const canCreate = await may(api, "Job Applicant", "create", person.name);
		const canWrite = await may(api, "Job Applicant", "write", person.name);
		const jobPage = new JobPage(page);

		await jobPage.goto(job.name);
		await jobPage.candidatesReady();

		// The page gives no control the role cannot use: the server would refuse it.
		await expect(jobPage.addCandidateButton).toHaveCount(canCreate ? 1 : 0);
		await expect(jobPage.moveButton(person.applicant_name)).toHaveCount(canWrite ? 1 : 0);
		await expect(jobPage.cardBox("Open", person.applicant_name)).toHaveAttribute(
			"draggable",
			String(canWrite)
		);
	});
});
