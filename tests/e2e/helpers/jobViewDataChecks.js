import { expect } from "@playwright/test";
import { JobPage } from "../pageObjects/jobPage";
import { trackRequests } from "../utils/requests";
import { siteDate } from "../utils/dateUtils";
import { uniqueName } from "../utils/names";
import { deskRights } from "./setupData";
import {
	captions,
	deskTiles,
	pageSummary,
	seedJobWith,
	placeLabel,
	seedRichJob,
	shortDate,
	siteSettings,
	skipNearMidnight,
	statusCounts,
} from "./jobViewData";

// Checks that more than one role runs (HR Manager and HR User): the manual report repeats them
// per role. A spec calls the check under the id of its role. Each check seeds what it needs.

const fieldOptions = async (api, doctype, fieldname) => {
	const { body } = await api.callApi("/api/method/frappe.desk.form.load.getdoctype", {
		params: { doctype },
	});
	const field = body.docs[0].fields.find((row) => row.fieldname === fieldname);
	return (field?.options ?? "").split("\n").filter(Boolean);
};

/** The job opens on each tab as a fresh load with no failed request and no console error. */
export const loadsWithoutErrors = async ({ page, hiring }) => {
	const job = await hiring.createJob();
	await hiring.createApplicant({ job });
	const jobPage = new JobPage(page);
	const watcher = trackRequests(page);

	// Each load settles before the next: leaving a page with a request in flight logs a "Failed to fetch" of its own.
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	await watcher.settled();
	await jobPage.goto(job.name, { tab: "plan" });
	await expect(jobPage.stagesTable).toBeVisible();
	await watcher.settled();
	await jobPage.goto(job.name, { tab: "posting" });
	await expect(page.getByRole("heading", { name: "Job description" })).toBeVisible();
	await watcher.settled();

	expect(watcher.failures).toEqual([]);
};

/** The breadcrumb, badges and the facts line equal the Job Opening in Desk, for a full job and a bare one. */
export const headerFacts = async ({ page, hiring, api }) => {
	await skipNearMidnight(api);
	const masters = await hiring.masters();
	const [employment] = await api
		.as("hr-manager")
		.getDocList("Employment Type", [], { fields: ["name"], limit: 1 });
	const [mode] = await fieldOptions(api, "Job Opening", "custom_nh_work_mode");
	const full = await hiring.createJob({ priority: "High", openedDay: -3 });
	await api.as("hr-manager").updateDocument("Job Opening", full.name, {
		location: masters.branch,
		employment_type: employment.name,
		custom_nh_work_mode: mode,
	});
	const bare = await hiring.createJob();
	const jobPage = new JobPage(page);
	const zone = await api.getSiteTimeZone();

	await jobPage.goto(full.name);
	await expect(jobPage.title).toHaveText(full.job_title);
	await expect(jobPage.header.getByRole("link", { name: full.job_title })).toBeVisible();
	await expect(jobPage.breadcrumbJobs).toBeVisible();
	await expect(jobPage.stateBadge).toHaveText("Open");
	await expect(jobPage.jobTypeBadge).toHaveAttribute(
		"aria-label",
		"Public job. Open the Posting tab"
	);
	await expect(jobPage.priorityBadge).toHaveText("High priority");
	// Desk: the job's own fields, and the days between its Opened On date and today.
	const desk = await api.getDocument("Job Opening", full.name);
	expect(desk.custom_nh_priority).toBe("High");
	const opened = shortDate(siteDate(zone, -3));
	expect(await jobPage.factsTexts()).toEqual([
		masters.department,
		placeLabel(masters.branch, mode),
		employment.name,
		`Opened ${opened} · 3 days open`,
	]);

	await jobPage.goto(bare.name);
	await expect(jobPage.priorityBadge).toHaveCount(0);
	expect(await jobPage.factsTexts()).toEqual([
		masters.department,
		`Opened ${shortDate(siteDate(zone, 0))} · 0 days open`,
	]);
};

/** The four tiles and the Candidates tab count equal Desk, for a job with candidates in several states. */
export const tilesMatchDesk = async ({ page, hiring, api }) => {
	await skipNearMidnight(api);
	const { job, people } = await seedRichJob(hiring, { vacancies: 3 });
	const jobPage = new JobPage(page);
	const settings = await siteSettings(api);
	const desk = await deskTiles(api, job.name, { settings });
	const total = Object.values(desk.counts).reduce((sum, n) => sum + n, 0);

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	const shown = await jobPage.tileNumbers();

	expect(shown).toEqual({
		active: desk.active,
		new: settings.freshDays > 0 ? total : 0,
		inInterviews: desk.inInterviews,
		thisWeek: desk.thisWeek,
		filled: desk.filled,
		openings: 3,
		offersOut: desk.offersOut,
		daysOpen: desk.daysOpen,
		tabCount: desk.active,
	});
	// The seed makes each number non-zero, so a page that shows zeros cannot pass.
	expect(desk.active).toBeGreaterThan(0);
	expect(desk.inInterviews).toBeGreaterThan(0);
	expect(desk.thisWeek).toBeGreaterThan(0);
	expect(desk.offersOut).toBeGreaterThan(0);
	await expect(jobPage.tileCaption("In interviews")).toHaveText(
		captions.thisWeek(desk.thisWeek)
	);
	await expect(jobPage.tileCaption("Openings filled")).toHaveText(
		captions.filled(3, desk.offersOut)
	);
	expect(people.rejected.name).toBeTruthy();
};

/** A job nobody applied to: zero tiles with plain text, empty columns, an empty list. */
export const emptyJob = async ({ page, hiring, api }) => {
	await skipNearMidnight(api);
	const job = await hiring.createJob({ vacancies: 2 });
	const jobPage = new JobPage(page);
	const statuses = (await statusCounts(api, job.name)) ?? {};
	expect(statuses).toEqual({});

	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	expect(await jobPage.tileNumbers()).toEqual({
		active: 0,
		new: 0,
		inInterviews: 0,
		thisWeek: 0,
		filled: 0,
		openings: 2,
		offersOut: 0,
		daysOpen: 0,
		tabCount: 0,
	});
	await expect(jobPage.tileCaption("Active candidates")).toHaveText("None new");
	const names = await jobPage.columnNames();
	expect(names.length).toBeGreaterThan(2);
	for (const status of names) {
		await expect(
			jobPage.column(status).getByText("No candidates", { exact: true })
		).toBeVisible();
		await expect(jobPage.columnCount(status)).toHaveText("0");
	}
	await jobPage.viewList.click();
	await expect(page.getByText("No active candidates")).toBeVisible();
	await expect(page.getByText("Applications for this job will show here.")).toBeVisible();
};

/** A job that does not exist: the message and a way back, and no button that acts on the missing job. */
export const jobDoesNotExist = async ({ page }) => {
	const jobPage = new JobPage(page);
	const missing = `e2e-no-such-job-${uniqueName("x").replace(/\W+/g, "-").toLowerCase()}`;

	await jobPage.goto(missing);
	await expect(jobPage.notFoundTitle).toBeVisible();
	await expect(page.getByText(/not found/i).first()).toBeVisible();
	await expect(jobPage.backToJobs).toBeVisible();
	for (const button of [
		jobPage.careersButton,
		jobPage.editButton,
		jobPage.addCandidateButton,
		jobPage.moreButton,
	]) {
		await expect(button).toHaveCount(0);
	}
	await expect(jobPage.tabs.candidates).toHaveCount(0);
	await jobPage.backToJobs.click();
	await expect(page).toHaveURL(/\/next-hire\/jobs$/);
};

/** A failed candidates request shows an error toast when Refresh is pressed. */
export const failedRequestToast = async ({ page, hiring }) => {
	const job = await hiring.createJob();
	await hiring.createApplicant({ job });
	const jobPage = new JobPage(page);
	await jobPage.goto(job.name);
	await jobPage.candidatesReady();
	await expect(jobPage.column("Open").getByRole("link")).toHaveCount(1);

	await page.route("**/next_hire.api.candidates.get_candidates*", (route) =>
		route.fulfill({
			status: 500,
			contentType: "application/json",
			body: JSON.stringify({
				errors: [{ type: "ValidationError", message: "E2E forced failure" }],
			}),
		})
	);
	await jobPage.refreshButton.click();

	await expect(jobPage.shell.toast("E2E forced failure")).toBeVisible();
};

/** Whether the role may write the job, from Desk. */
export const canWriteJob = async (api, name) => {
	const { body } = await api.callApi("/api/method/frappe.client.has_permission", {
		params: { doctype: "Job Opening", docname: name, perm_type: "write" },
	});
	return Boolean(body.message?.has_permission ?? body.message);
};

/** Careers page, Edit, Add candidate and the ... menu: what shows, what the menu offers, and where each entry leads. */
export const headerButtons = async ({ page, hiring, api }) => {
	const { job } = await seedJobWith(hiring, 1);
	const jobPage = new JobPage(page);
	const { careers } = await pageSummary(api, job.name);
	const write = await canWriteJob(api, job.name);
	await jobPage.goto(job.name);

	// Careers page shows only when Next Hire Settings has a careers site; Edit follows write on the job.
	await expect(jobPage.careersButton).toHaveCount(careers ? 1 : 0);
	await expect(jobPage.editButton).toHaveCount(write ? 1 : 0);
	await expect(jobPage.addCandidateButton).toBeEnabled();
	await jobPage.moreButton.click();
	const items = page.getByRole("menuitem");
	// Close job follows write on the job, Delete job follows the delete right (both as Desk says).
	const { delete: canDelete } = await deskRights(api, "Job Opening", ["delete"]);
	await expect(items).toHaveText([
		...(write ? ["Close job"] : []),
		...(careers?.referral_parameter ? ["Copy my referral link"] : []),
		"View in Candidates",
		"Open in Desk",
		...(canDelete ? ["Delete job"] : []),
	]);

	// Open in Desk opens a new tab. The window.open call is recorded: a Desk page never loads here.
	await page.evaluate(() => {
		window.__opened = [];
		window.open = (...args) => (window.__opened.push(args), null);
	});
	await items.filter({ hasText: "Open in Desk" }).click();
	const [url, target] = await page.evaluate(() => window.__opened[0]);
	expect(url).toBe(`/desk/job-opening/${job.name}`);
	expect(target).toBe("_blank");

	await jobPage.moreButton.click();
	await items.filter({ hasText: "View in Candidates" }).click();
	await expect(page).toHaveURL(new RegExp(`/next-hire/candidates\\?job=${job.name}$`));
};
