const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { CandidateView } from "../../pageObjects/candidatesListCandidate";
import { POLL, openSeededJob } from "../../pageObjects/candidatesListFlows";
import {
	cancelledInterviewOwesNothing,
	evaluationTabKeyboard,
} from "../../pageObjects/candidatesListCandidateFlows";
import {
	callCandidates,
	deskColumns,
	deskCount,
	deskList,
	listScope,
	deskRights,
	sameList,
} from "../../helpers/candidatesListData";
import {
	applicantOf,
	seedJobWithCandidates,
	withoutMissingAvatars,
} from "../../pageObjects/candidatesListSeeds";
import { trackRequests } from "../../utils/requests";
import { uniqueName } from "../../utils/names";
import { chooseReason, reasonPicker } from "../../utils/rejectReason";

test.describe("Interviewer: Candidates list", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	/** @type {CandidatesPage} */ let list;
	/** @type {CandidateView} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		candidate = new CandidateView(page);
	});

	test("C-95: The list shows for the Interviewer; Add candidate and the bulk checkboxes follow the Desk rights", async ({
		hiring,
		api,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 2 });
		const rights = await deskRights(api, "Job Applicant", ["read", "create", "write"]);
		expect(rights.read).toBe(true);
		await list.goto({ job: job.name });
		await expect(list.rows).toHaveCount(2);
		expect(await list.names().then((names) => names.sort())).toEqual(
			applicants.map((row) => row.applicant_name).sort()
		);
		await expect(list.addCandidate).toHaveCount(rights.create ? 1 : 0);
		await expect(list.rowCheckboxes).toHaveCount(rights.write ? 2 : 0);
		await expect(list.selectAll).toHaveCount(rights.write ? 1 : 0);
	});

	test("C-106: Search and Overdue: the counts equal Desk and Overdue is in the URL", async ({
		page,
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 3,
			candidate: (i) => ({
				name: uniqueName(`Cand ${"ABC"[i]}`),
				stage: masters.stages.screening,
			}),
		});
		await hiring.setStageSince({ applicant: applicants[0], day: -10 });
		await list.goto({ job: job.name });
		await list.searchFor("Cand");
		await expect(list.rows).toHaveCount(3);
		const desk = await deskList(api, "Job Applicant", {
			fields: ["applicant_name"],
			filters: [["job_title", "=", job.name]],
			orFilters: [
				["applicant_name", "like", "%Cand%"],
				["email_id", "like", "%Cand%"],
			],
		});
		expect(desk).toHaveLength(3);
		await list.overdue.click();
		await expect(list.overdue).toHaveAttribute("aria-pressed", "true");
		expect(new URL(page.url()).searchParams.get("overdue")).toBe("1");
		await expect.poll(() => list.names(), POLL).toEqual([applicants[0].applicant_name]);
		const { rows } = await callCandidates(api, "get_candidates", {
			job: job.name,
			search: "Cand",
			overdue: 1,
		});
		expect(rows.map((row) => row.name)).toEqual([applicants[0].name]);
	});

	test("C-107: Bulk Reject as the Interviewer: the reasons load and the rejection can be made (BC-07)", async ({
		page,
		hiring,
		api,
	}) => {
		const masters = await hiring.masters();
		const { applicants } = await openSeededJob(
			{ page, list, api, hiring, shell: list.shell },
			{ count: 2 }
		);
		await list.tick(applicants[0].applicant_name);
		const dialog = await list.openBulk("Reject");
		await expect(reasonPicker(dialog)).not.toContainText("No reasons yet");
		await chooseReason(page, dialog, masters.rejectionReason);
		await dialog.getByRole("button", { name: "Reject only" }).click();
		await expect(dialog).toBeHidden();
		await expect
			.poll(async () => (await applicantOf(api, applicants[0].name)).status, POLL)
			.toBe("Rejected");
		expect((await applicantOf(api, applicants[1].name)).status).toBe("Open");
	});

	test("C-130: Filter and Board: the active Walk In candidates list, the board shows every status with Desk's counts", async ({
		hiring,
		api,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, {
			count: 3,
			candidate: (i) => ({ source: ["Walk In", "Walk In", "Campaign"][i] }),
		});
		await hiring.rejectApplicant({ applicant: applicants[1] });
		const filters = JSON.stringify([["source", "=", "Walk In"]]);
		await list.goto({ job: job.name, filters });
		// The rejected Walk In candidate is hidden by default.
		await expect.poll(() => list.names(), POLL).toEqual([applicants[0].applicant_name]);
		await list.showBoard();
		const scoped = [
			["job_title", "=", job.name],
			["source", "=", "Walk In"],
		];
		await expect
			.poll(
				async () => sameList(await list.columns(), await deskColumns(api, [], scoped)),
				POLL
			)
			.toBe("equal");
		expect((await list.columns()).at(-1)).toEqual({ status: "Rejected", count: 1 });
	});

	test("C-134: The list loads 2500 rows at a time without an error", async ({ page, api }) => {
		const total = await deskCount(api, "Job Applicant", (await listScope(api)).active);
		test.skip(
			total < 2500,
			"needs 2500 active candidates on open jobs to fill a page of 2500"
		);
		const watcher = trackRequests(page);
		await list.goto();
		const answer = page.waitForResponse(
			(response) =>
				response.url().includes("candidates.get_candidates?") &&
				response.url().includes("limit=2500")
		);
		await list.pageSizes.getByRole("radio", { name: "2500", exact: true }).click();
		const response = await answer;
		expect(response.ok()).toBe(true);
		expect((await response.json()).data.rows).toHaveLength(2500);
		await expect(list.footerCount).toContainText("2500 of", { timeout: 60000 });
		await watcher.settled();
		expect(withoutMissingAvatars(watcher.failures)).toEqual([]);
		await expect(list.rows.first()).toBeVisible();
	});

	test("C-163: The Candidates list and a Candidate page open without a failed request", async ({
		page,
		hiring,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 2 });
		const watcher = trackRequests(page);
		await list.goto({ job: job.name });
		await expect(list.rows).toHaveCount(2);
		await list.row(applicants[0].applicant_name).getByRole("link").click();
		await expect(candidate.heading).toHaveText(applicants[0].applicant_name);
		await candidate.shell.waitForLoaded();
		await expect(candidate.error).toHaveCount(0);
		await watcher.settled();
		expect(watcher.failures).toEqual([]);
	});

	test("C-180: Each row checkbox and link is named after the candidate; a list the role cannot change shows no checkboxes", async ({
		page,
		hiring,
		api,
	}) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 2 });
		const canWrite = (await deskRights(api, "Job Applicant", ["write"])).write;
		await list.goto({ job: job.name });
		expect((await list.names()).sort()).toEqual(
			applicants.map((row) => row.applicant_name).sort()
		);
		const labels = await list.rowCheckboxes.evaluateAll((boxes) =>
			boxes.map((box) => box.getAttribute("aria-label"))
		);
		expect(labels.sort()).toEqual(
			canWrite ? applicants.map((row) => `Select ${row.applicant_name}`).sort() : []
		);
		// The Jobs list: no row checkboxes unless the role may change jobs.
		const canWriteJobs = (await deskRights(api, "Job Opening", ["write"])).write;
		await page.goto("/next-hire/jobs");
		await expect(page.getByRole("heading", { name: "All jobs", level: 1 })).toBeVisible();
		await list.shell.waitForLoaded();
		await expect(page.getByRole("checkbox", { name: "Select all" })).toHaveCount(
			canWriteJobs ? 1 : 0
		);
	});

	test("C-N11: The Candidate page hides email, phone and salary from the Interviewer", async ({
		hiring,
		api,
	}) => {
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		await hiring.api
			.as("hr-manager")
			.updateDocument("Job Applicant", applicants[0].name, { phone_number: "9000000141" });
		const data = await api.callMethod(
			"next_hire.api.candidate.get_candidate",
			{ name: applicants[0].name },
			{ v2: true, httpMethod: "GET" }
		);
		await candidate.goto(applicants[0].name, {}, applicants[0].applicant_name);
		const row = (label) =>
			candidate.page.locator("dt").filter({ hasText: new RegExp(`^${label}$`) });
		await expect(row("Email")).toHaveCount(data.can_email ? 1 : 0);
		await expect(row("Phone")).toHaveCount(data.can_email ? 1 : 0);
		await expect(row("Expected salary")).toHaveCount(data.can_see_salary ? 1 : 0);
		await expect(candidate.page.getByText(applicants[0].email_id)).toHaveCount(
			data.can_email ? 1 : 0
		);
		await expect(candidate.page.getByText("9000000141")).toHaveCount(0);
	});

	test("C-132: The Source field of the Candidate page is read only for the Interviewer, with no permission error", async ({
		hiring,
		api,
	}) => {
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		await candidate.goto(applicants[0].name, {}, applicants[0].applicant_name);
		const source = candidate.page
			.locator("dt")
			.filter({ hasText: /^Source$/ })
			.locator("xpath=following-sibling::dd[1]");
		await expect(source).toBeVisible();
		await expect(source.getByRole("button")).toHaveCount(0);
		await expect(candidate.shell.toasts.getByText(/Insufficient Permission/)).toHaveCount(0);
		expect((await applicantOf(api, applicants[0].name)).source ?? null).toBe(null);
	});

	test("C-133: Change Country on the Candidate page and read the Designation list as the Interviewer", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		await candidate.goto(applicants[0].name, {}, applicants[0].applicant_name);
		await page.getByRole("button", { name: "India" }).click();
		await page.getByRole("option", { name: "Albania", exact: true }).click();
		await expect
			.poll(async () => (await applicantOf(api, applicants[0].name)).country, POLL)
			.toBe("Albania");
		await page
			.getByRole("button", { name: /Designation|E2E Designation/ })
			.first()
			.click();
		await expect(page.getByRole("option").first()).toBeVisible();
		await expect(candidate.shell.toasts.getByText(/Insufficient Permission/)).toHaveCount(0);
	});

	test("C-183: Evaluation tab by keyboard: every control is reachable in order with a visible focus ring", async ({
		page,
		hiring,
	}) => {
		test.slow();
		await evaluationTabKeyboard({ page, hiring });
	});

	test("C-197: A cancelled interview with a panelist owes no feedback on the Interview tab", async ({
		page,
		hiring,
	}) => {
		test.fail(
			true,
			"BC-15: the Interview tab still shows a cancelled interview's panelist as owing feedback"
		);
		await cancelledInterviewOwesNothing({ page, hiring });
	});
});
