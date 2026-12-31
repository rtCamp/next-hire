import { expect } from "@playwright/test";
import { siteDate } from "../utils/dateUtils";
import { uniqueName } from "../utils/names";
import { deskList } from "../helpers/candidatesListData";
import { applicantOf, seedJobWithCandidates } from "./candidatesListSeeds";
import { FlowCandidate } from "./flowCandidate";
import { chooseReason, expectReasonRule } from "../utils/rejectReason";
import { deskRights } from "../helpers/setupData";

// Flows the three roles share. Each seeds its own job, drives the page like a person and reads the
// result back from Desk as the role of `api`. `ctx` is { page, list, api, hiring, seed }.

export const POLL = { timeout: 60000, intervals: [1000, 2000, 4000] };

/** A job of its own with `count` candidates, the list opened on that job. */
export async function openSeededJob(ctx, options = {}) {
	const seeded = await seedJobWithCandidates(ctx.hiring, { count: 3, ...options });
	await ctx.list.goto({ job: seeded.job.name });
	await expect(ctx.list.rows).toHaveCount(seeded.applicants.length);
	return seeded;
}

/** The statuses and stages of candidates as Desk holds them now. */
export const deskStates = (api, applicants) =>
	Promise.all(
		applicants.map(async (applicant) => {
			const doc = await applicantOf(api, applicant.name);
			return {
				status: doc.status,
				stage: doc.custom_nh_stage,
				reason: doc.custom_nh_rejection_reason ?? null,
			};
		})
	);

/** Ticks the candidates and opens one bulk action's dialog. */
export async function openBulkDialog(ctx, applicants, action) {
	await ctx.list.tick(...applicants.map((applicant) => applicant.applicant_name));
	const dialog = await ctx.list.openBulk(action);
	await expect(dialog).toBeVisible();
	await ctx.shell?.waitForLoaded();
	return dialog;
}

/** The dialogs show a Loading spinner for their options. Wait for it, then read. */
export const dialogReady = async (ctx, dialog) => {
	await expect(dialog.getByRole("status", { name: /^Loading the/ })).toHaveCount(0);
	return dialog;
};

// ---- Bulk Edit ----

/** Edit stage or status > Status > Shortlisted > Apply: both change, the third stays, the selection clears. */
export async function bulkEditStatus(ctx) {
	const { list, api, page } = ctx;
	const { applicants } = await openSeededJob(ctx);
	const [first, second, third] = applicants;
	await list.tick(first.applicant_name, second.applicant_name);
	await expect(list.bar).toHaveAccessibleName("2 candidates selected");
	await list.barMenu.click();
	// Delete follows the delete right on Job Applicant, as Desk says.
	const { delete: canDelete } = await deskRights(api, "Job Applicant", ["delete"]);
	await expect(page.getByRole("menuitem")).toHaveText([
		"Edit stage or status",
		"Reject",
		"Schedule interviews",
		...(canDelete ? ["Delete"] : []),
	]);
	await page.getByRole("menuitem", { name: "Edit stage or status" }).click();
	const dialog = await dialogReady(ctx, list.dialog);
	await expect(dialog.getByRole("radio")).toHaveText(["Stage", "Status"]);
	await dialog.getByRole("radio", { name: "Status" }).click();
	await dialog.getByRole("combobox", { name: "Status" }).click();
	const options = await page.getByRole("option").allInnerTexts();
	// Rejected needs a reason, so the Reject action does it.
	expect(options.map((text) => text.trim())).not.toContain("Rejected");
	await page.getByRole("option", { name: "Shortlisted", exact: true }).click();
	await dialog.getByRole("button", { name: "Apply" }).click();

	await expect(dialog).toBeHidden();
	await expect(list.bar).toBeHidden();
	await expect
		.poll(async () => (await deskStates(api, applicants)).map((state) => state.status), POLL)
		.toEqual(["Shortlisted", "Shortlisted", "Open"]);
	return third;
}

/** Edit stage or status > Stage: the job's stages, move forward (to a stage with no interview), then back. */
export async function bulkEditStage(ctx) {
	const { list, api, page } = ctx;
	const masters = await ctx.hiring.masters();
	const { job, applicants } = await openSeededJob(ctx, { count: 2 });
	const jobStages = (await api.getDocument("Job Opening", job.name)).custom_nh_stages.map(
		(row) => row.stage
	);

	for (const target of [masters.stages.offer, masters.stages.applied]) {
		// Back on the job's list: the previous pass opened each candidate's page.
		await list.goto({ job: job.name });
		await expect(list.rows).toHaveCount(applicants.length);
		const dialog = await openBulkDialog(ctx, applicants, "Edit stage or status");
		await dialogReady(ctx, dialog);
		await expect(dialog.getByRole("radio", { name: "Stage" })).toBeChecked();
		await expect(
			dialog.getByRole("checkbox", { name: "Send the stage emails" })
		).not.toBeChecked();
		await dialog.getByRole("combobox", { name: "Stage" }).click();
		const offered = (await page.getByRole("option").allInnerTexts()).map((text) =>
			text.trim()
		);
		expect(offered).toEqual(jobStages);
		await page.getByRole("option", { name: target, exact: true }).click();
		await dialog.getByRole("button", { name: "Apply" }).click();
		await expect(dialog).toBeHidden();
		await expect(list.bar).toBeHidden();
		// Each candidate, opened again, shows the stage the bulk edit saved.
		for (const applicant of applicants) {
			await new FlowCandidate(page).open(applicant.name);
			await expect(new FlowCandidate(page).stageLine(target)).toBeVisible();
		}
	}
}

// ---- Bulk Reject ----

/** Reject > reason > Reject only: both are rejected with the reason, the third stays, the counts refresh. */
export async function bulkRejectOnly(ctx) {
	const { list, api, page } = ctx;
	const masters = await ctx.hiring.masters();
	const { job, applicants } = await openSeededJob(ctx);
	const dialog = await openBulkDialog(ctx, applicants.slice(0, 2), "Reject");
	await expect(dialog).toHaveAccessibleName("Reject 2 candidates");
	// A reason is required, unless Settings has a default one.
	await expectReasonRule(dialog, api);
	await chooseReason(page, dialog, masters.rejectionReason);
	await dialog.getByRole("button", { name: "Reject only" }).click();

	await expect(dialog).toBeHidden();
	// Each candidate, opened again, shows its status, and the two rejected ones show the reason.
	for (const applicant of applicants.slice(0, 2)) {
		const candidate = new FlowCandidate(page);
		await candidate.open(applicant.name);
		await expect(candidate.side).toContainText("Rejected");
		await expect(candidate.side).toContainText(masters.rejectionReason);
	}
	const kept = new FlowCandidate(page);
	await kept.open(applicants[2].name);
	await expect(kept.side).toContainText("Open");
	// The list and the counts follow: back on the job's list, one active candidate left, two rejected.
	// The list shows every status by default (develop), so all three candidates are still rows.
	await list.goto({ job: job.name });
	await expect(list.rows).toHaveCount(3);
	await expect(list.subtitle).toContainText("1 active, 2 rejected");
}

/** The Reject dialog needs a reason, and a failed Reject shows one error toast and rejects nobody. */
export async function bulkRejectFailure(ctx) {
	const { list, api, page, shell } = ctx;
	const masters = await ctx.hiring.masters();
	const { applicants } = await openSeededJob(ctx, { count: 2 });
	const [first, second] = applicants;

	// The server answers that each candidate failed: one toast names both, nobody is half rejected.
	const failed = [first, second].map((row) => ({ name: row.name, error: `no go ${row.name}` }));
	const result = { changed: [], failed, skipped: [], emailed: 0 };
	await page.route("**/next_hire.api.candidates.reject*", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ message: result, data: result }),
		})
	);
	const dialog = await openBulkDialog(ctx, applicants, "Reject");
	await chooseReason(page, dialog, masters.rejectionReason);
	await dialog.getByRole("button", { name: "Reject only" }).click();
	// One toast names each candidate with its own reason.
	const reasons = [first, second].map((row) => `${row.name}: no go ${row.name}`).join(" ");
	await expect(shell.toasts.getByText(reasons)).toHaveCount(1);
	await page.unroute("**/next_hire.api.candidates.reject*");
	expect((await deskStates(api, applicants)).map((state) => state.status)).toEqual([
		"Open",
		"Open",
	]);

	// A request that fails altogether: an error toast, the dialog stays open, nobody is rejected.
	await list.refresh.click();
	await page.route("**/next_hire.api.candidates.reject*", (route) =>
		route.fulfill({
			status: 417,
			contentType: "application/json",
			body: JSON.stringify({
				exc_type: "ValidationError",
				_server_messages: JSON.stringify([
					JSON.stringify({ message: "E2E forced failure" }),
				]),
			}),
		})
	);
	const again = await openBulkDialog(ctx, applicants, "Reject");
	await chooseReason(page, again, masters.rejectionReason);
	await again.getByRole("button", { name: "Reject only" }).click();
	await expect(shell.toasts.getByText(/E2E forced failure/)).toBeVisible();
	await expect(again).toBeVisible();
	expect((await deskStates(api, applicants)).map((state) => state.status)).toEqual([
		"Open",
		"Open",
	]);
}

// ---- Bulk Schedule ----

/** Picks a time in a time box of the Schedule dialog: typed text is kept as typed, so pick from the list. */
export async function pickTime(ctx, dialog, label, time) {
	await dialog.getByRole("combobox", { name: new RegExp(`^${label}`) }).click();
	await ctx.page.getByRole("option", { name: time, exact: true }).click();
}

/** Types the date of the Schedule dialog. */
export async function typeDate(ctx, dialog, isoDate) {
	const box = dialog.getByRole("combobox", { name: /^Date/ });
	await box.fill(isoDate);
	await box.press("Enter");
}

/** The interviews Desk holds for a candidate. */
export const interviewsOf = (api, applicant) =>
	deskList(api, "Interview", {
		fields: ["name", "scheduled_on", "from_time", "to_time", "interview_type"],
		filters: [["job_applicant", "=", applicant.name]],
		limit: 20,
	});

/** Schedule interviews > stage, date, times > Schedule: both candidates move to the stage and get the Interview. */
export async function bulkScheduleRun(ctx, { day = 3 } = {}) {
	const { list, api, page, seed } = ctx;
	const masters = await ctx.hiring.masters();
	const tz = await api.getSiteTimeZone();
	const date = siteDate(tz, day);
	const { applicants } = await openSeededJob(ctx, { count: 2 });
	const dialog = await openBulkDialog(ctx, applicants, "Schedule interviews");
	await dialogReady(ctx, dialog);
	await dialog.getByRole("combobox", { name: /^Stage/ }).click();
	// Only stages of their jobs that have an Interview Type.
	const offered = (await page.getByRole("option").allInnerTexts()).map((text) => text.trim());
	expect(offered).toEqual([
		`${masters.stages.screening} · ${masters.interviewTypes.screening}`,
		`${masters.stages.interview} · ${masters.interviewTypes.interview}`,
	]);
	await page
		.getByRole("option", { name: new RegExp(`^${masters.stages.interview} · `) })
		.click();
	await typeDate(ctx, dialog, date);
	await dialog.getByRole("checkbox", { name: "Send the stage emails" }).uncheck();
	await dialog.getByRole("button", { name: "Schedule" }).click();
	await expect(dialog).toBeHidden();
	await expect(list.bar).toBeHidden();

	for (const applicant of applicants) {
		await expect
			.poll(async () => {
				const rows = await interviewsOf(api, applicant);
				await seed.trackWhere("Interview", [["job_applicant", "=", applicant.name]], {
					role: "hr-manager",
				});
				const doc = await applicantOf(api, applicant.name);
				return {
					stage: doc.custom_nh_stage,
					interviews: rows.map((row) => [
						row.scheduled_on,
						row.from_time,
						row.to_time,
						row.interview_type,
					]),
				};
			}, POLL)
			.toEqual({
				stage: masters.stages.interview,
				interviews: [[date, "10:00:00", "11:00:00", masters.interviewTypes.interview]],
			});
	}
}

/** From after To keeps Schedule off and says so; a later To lets it run (nothing is saved while it is off). */
export async function bulkScheduleRules(ctx) {
	const { api, page } = ctx;
	const masters = await ctx.hiring.masters();
	const date = siteDate(await api.getSiteTimeZone(), 3);
	const { applicants } = await openSeededJob(ctx, { count: 1 });
	const dialog = await openBulkDialog(ctx, applicants, "Schedule interviews");
	await dialogReady(ctx, dialog);
	const schedule = dialog.getByRole("button", { name: "Schedule" });
	// Nothing picked: Schedule is off.
	await expect(schedule).toBeDisabled();
	await dialog.getByRole("combobox", { name: /^Stage/ }).click();
	await page
		.getByRole("option", { name: new RegExp(`^${masters.stages.interview} · `) })
		.click();
	await typeDate(ctx, dialog, date);
	await expect(schedule).toBeEnabled();
	await pickTime(ctx, dialog, "From", "13:00");
	await pickTime(ctx, dialog, "To", "11:00");
	await expect(dialog.getByText("Ends after it starts.")).toBeVisible();
	await expect(schedule).toBeDisabled();
	expect(await interviewsOf(api, applicants[0])).toEqual([]);
	await pickTime(ctx, dialog, "To", "14:00");
	await expect(dialog.getByText("Ends after it starts.")).toBeHidden();
	await expect(schedule).toBeEnabled();
	// Nothing was saved before Schedule was pressed.
	expect((await applicantOf(api, applicants[0].name)).custom_nh_stage).toBe(
		masters.stages.applied
	);
	return { dialog, applicants, date };
}

/** A name that is easy to find and unique. */
export const flowName = (label) => uniqueName(label);
