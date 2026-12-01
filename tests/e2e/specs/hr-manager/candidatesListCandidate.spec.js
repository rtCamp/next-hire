const { test, expect } = require("../../playwright.fixture.cjs");
import * as allure from "allure-js-commons";
import { CandidatesPage } from "../../pageObjects/candidatesPage";
import { CandidateView } from "../../pageObjects/candidatesListCandidate";
import {
	cancelledInterviewOwesNothing,
	evaluationTabKeyboard,
} from "../../pageObjects/candidatesListCandidateFlows";
import { deskList } from "../../helpers/candidatesListData";
import { deskRights } from "../../helpers/setupData";
import { seedJobWithCandidates } from "../../pageObjects/candidatesListSeeds";
import { increasing, positions, tabStops } from "../../pageObjects/candidatesListA11y";
import { trackRequests } from "../../utils/requests";
import { uniqueName } from "../../utils/names";
import { readListParam } from "../../utils/candidateList";

test.describe("HR Manager: Candidates list and the Candidate page", () => {
	// Seeding a job and its candidates takes a while when the shared site is busy.
	test.describe.configure({ timeout: 180000 });
	/** @type {CandidatesPage} */ let list;
	/** @type {CandidateView} */ let candidate;

	test.beforeEach(async ({ page }) => {
		await allure.story("Candidates list");
		list = new CandidatesPage(page);
		candidate = new CandidateView(page);
	});

	test("C-161, C-162, C-163: The Candidates list and a Candidate page open without a failed request", async ({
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

	test("C-169: Each row checkbox and link is named after the candidate", async ({ hiring }) => {
		const { job, applicants } = await seedJobWithCandidates(hiring, { count: 3 });
		await list.goto({ job: job.name });
		const names = (
			await deskList(hiring.api, "Job Applicant", {
				fields: ["applicant_name"],
				filters: [["job_title", "=", job.name]],
				orderBy: "modified desc, name desc",
			})
		).map((row) => row.applicant_name);
		expect(names.sort()).toEqual(applicants.map((row) => row.applicant_name).sort());
		await expect(list.rowLinks).toHaveCount(3);
		for (const name of names) {
			await expect(list.checkbox(name)).toBeVisible();
			await expect(list.table.getByRole("link", { name, exact: true })).toHaveAttribute(
				"href",
				/^\/next-hire\/candidates\/JA\d+/
			);
		}
		await expect(list.selectAll).toBeVisible();
		await expect(list.rowCheckboxes).toHaveCount(3);
	});

	test("C-31: Next and Previous on the Candidate page walk the list it was opened from and keep its filters", async ({
		page,
		hiring,
		api,
	}) => {
		const { job } = await seedJobWithCandidates(hiring, {
			count: 5,
			candidate: (i) => ({ name: uniqueName(`Nav ${"ABCDE"[i]}`) }),
		});
		const order = await deskList(api, "Job Applicant", {
			fields: ["name", "applicant_name"],
			filters: [["job_title", "=", job.name]],
			orderBy: "applicant_name asc, name asc",
		});
		await list.goto({ job: job.name, sort: "name" });
		await list
			.names()
			.then((names) => expect(names).toEqual(order.map((row) => row.applicant_name)));
		// Open the third candidate from the list.
		await list.rows.nth(2).getByRole("link").click();
		await expect(candidate.heading).toHaveText(order[2].applicant_name);
		await expect(page).toHaveURL(/i=2/);
		expect(await readListParam(page)).toMatchObject({ job: job.name, sort: "name" });

		await candidate.next.click();
		await expect(candidate.heading).toHaveText(order[3].applicant_name);
		for (const index of [2, 1]) {
			await candidate.previous.click();
			await expect(candidate.heading).toHaveText(order[index].applicant_name);
		}
		expect(candidate.currentName()).toBe(order[1].name);
		expect(await readListParam(page)).toMatchObject({
			job: job.name,
			sort: "name",
		});
		expect(new URL(page.url()).searchParams.get("i")).toBe("1");
	});

	test("C-15: Header ... menu: Copy profile link, Download resume and Open in Desk", async ({
		page,
		hiring,
		api,
		context,
	}) => {
		const resume = "https://example.com/e2e-resume.pdf";
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		await api.updateDocument("Job Applicant", applicants[0].name, { resume_link: resume });
		await context.grantPermissions(["clipboard-read", "clipboard-write"]);
		await context.route("https://example.com/**", (route) =>
			route.fulfill({ status: 200, contentType: "text/plain", body: "resume" })
		);
		await candidate.goto(applicants[0].name, {}, applicants[0].applicant_name);

		await candidate.more.click();
		// Delete candidate follows the delete right on Job Applicant, as Desk says.
		const { delete: canDelete } = await deskRights(api, "Job Applicant", ["delete"]);
		await expect(page.getByRole("menuitem")).toHaveText([
			"Copy profile link",
			"Download resume",
			"Open in Desk",
			...(canDelete ? ["Delete candidate"] : []),
		]);
		await page.getByRole("menuitem", { name: "Copy profile link" }).click();
		await expect
			.poll(() => page.evaluate(() => navigator.clipboard.readText()))
			.toBe(`${new URL(page.url()).origin}/next-hire/candidates/${applicants[0].name}`);

		// A resume link of another site opens in a new tab.
		await candidate.more.click();
		const popup = page.waitForEvent("popup");
		await page.getByRole("menuitem", { name: "Download resume" }).click();
		expect((await popup).url()).toBe(resume);

		// Desk is never opened in a test: the call is recorded (a new tab, the applicant's form).
		await candidate.recordWindowOpen();
		await candidate.more.click();
		await page.getByRole("menuitem", { name: "Open in Desk" }).click();
		expect(await candidate.opened()).toEqual([
			[`/desk/job-applicant/${applicants[0].name}`, "_blank"],
		]);
	});

	test("C-37, C-71: Keyboard on the Candidate page: Tab order, focus rings and the tab strip", async ({
		page,
		hiring,
	}) => {
		test.slow();
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		await candidate.goto(applicants[0].name, {}, applicants[0].applicant_name);
		const stops = await tabStops(page, { limit: 70, until: (stop) => stop.role === "tab" });
		const toolbar = [
			"Refresh",
			"Send email",
			"Schedule interview",
			"More actions",
			"Change status",
			"Move to stage",
			"Reject",
		];
		expect(
			increasing(positions(stops, toolbar)),
			JSON.stringify(stops.map((s) => s.label))
		).toBe(true);
		const orders = stops.map((stop) => stop.order);
		expect(orders).toEqual([...orders].sort((a, b) => a - b));
		expect(new Set(orders).size).toBe(stops.length);
		// Every stop of the page itself shows a focus ring (the sidebar is checked on its own).
		const own = stops.slice(stops.findIndex((stop) => stop.label.startsWith("Refresh")));
		expect(own.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);

		// The tab strip works with the arrow keys.
		expect(stops.at(-1).role).toBe("tab");
		await page.keyboard.press("ArrowRight");
		await expect(candidate.tab("Documents")).toHaveAttribute("aria-selected", "true");
		await expect(candidate.tab("Documents")).toBeFocused();
		await page.keyboard.press("ArrowLeft");
		await expect(candidate.tab("Overview")).toBeFocused();
	});

	test("C-200: A cancelled interview with a panelist owes no feedback: no pending, no Feedback due, no Send reminder", async ({
		page,
		hiring,
	}) => {
		test.fail(
			true,
			"BC-15: the Interview tab still shows a cancelled interview's panelist as owing feedback, with Send reminder"
		);
		await cancelledInterviewOwesNothing({ page, hiring });
	});

	test("C-193: Evaluation tab by keyboard: every control is reachable in order with a visible focus ring", async ({
		page,
		hiring,
	}) => {
		test.slow();
		await evaluationTabKeyboard({ page, hiring });
	});

	test("C-123: The Candidate page shows what the HR User saved, the Activity tab lists the change and the salary shows for HR Manager", async ({
		page,
		hiring,
		api,
	}) => {
		const { applicants } = await seedJobWithCandidates(hiring, { count: 1 });
		const [applicant] = applicants;
		await api.as("hr-user").updateDocument("Job Applicant", applicant.name, {
			custom_nh_current_title: "E2E HRU Title",
			custom_nh_current_company: "E2E HRU Co",
			phone_number: "9000000123",
			status: "Hold",
		});
		await api.updateDocument("Job Applicant", applicant.name, {
			lower_range: 200000,
			upper_range: 300000,
		});
		const data = await api.callMethod(
			"next_hire.api.candidate.get_candidate",
			{ name: applicant.name },
			{ v2: true, httpMethod: "GET" }
		);
		expect(data.can_see_salary).toBe(true);

		await candidate.goto(applicant.name, {}, applicant.applicant_name);
		await expect(page.getByRole("textbox", { name: "Current title" })).toHaveValue(
			"E2E HRU Title"
		);
		await expect(page.getByRole("textbox", { name: "Current company" })).toHaveValue(
			"E2E HRU Co"
		);
		await expect(page.getByRole("textbox", { name: "Phone" })).toHaveValue("9000000123");
		await expect(
			page.getByRole("complementary").getByText("Hold", { exact: true }).first()
		).toBeVisible();
		const salary = page
			.locator("dt")
			.filter({ hasText: /^Expected salary$/ })
			.locator("xpath=following-sibling::dd[1]");
		await expect(salary).toContainText(/2,00,000.+3,00,000/);

		await candidate.openTab("Activity");
		await page.getByRole("radio", { name: "Stage and status" }).click();
		await expect(candidate.panel.getByText("Hold").first()).toBeVisible();
	});
});
