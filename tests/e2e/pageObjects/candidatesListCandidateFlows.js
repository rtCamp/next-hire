import { expect } from "@playwright/test";
import { uniqueName } from "../utils/names";
import { credentialsFor } from "../utils/roles";
import { CandidateView } from "./candidatesListCandidate";
import { darkModeIssues, increasing, positions, tabStops } from "./candidatesListA11y";
import { openSeededJob } from "./candidatesListFlows";

// Flows that open a Candidate page from the list, and the list by keyboard and in dark mode.
// ctx is { page, list, api, hiring, seed, shell }.

// ---- Candidate page, opened from the list ----

/** Seeds a job with an Interview-stage candidate whose only interview was cancelled with a panelist on it. */
export async function seedCancelledInterview(hiring) {
	const masters = await hiring.masters();
	const job = await hiring.createJob({ title: uniqueName("Cancelled job") });
	const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
	const interview = await hiring.createInterview({
		applicant,
		panel: ["interviewer2"],
		day: -1,
		hour: 10,
	});
	await hiring.setInterviewStatus({ interview, status: "Cancelled" });
	return { job, applicant, interview };
}

/**
 * A cancelled interview owes no feedback (BC-15): its round card says no "pending", its panelist
 * has no "Feedback due" and there is no Send reminder. Opens the Interview tab, and the
 * Evaluation tab when `evaluation` is true.
 */
export async function cancelledInterviewOwesNothing(ctx, { evaluation = false } = {}) {
	const { page, hiring } = ctx;
	const { applicant } = await seedCancelledInterview(hiring);
	const candidate = new CandidateView(page);
	await candidate.goto(applicant.name, {}, applicant.applicant_name);
	await candidate.openTab(/^Interview/);
	await expect(candidate.panel.getByText("Cancelled")).toBeVisible();
	// The round cards come with the schedule: wait for them, so the checks below do not pass on an empty tab.
	await expect(candidate.panel.getByRole("heading", { name: /^Round \d/ })).toBeVisible();
	await expect(candidate.panel.getByText(/\bpending\b/i)).toHaveCount(0);
	await expect(candidate.panel.getByText(/Feedback due/i)).toHaveCount(0);
	await expect(page.getByRole("button", { name: /Send reminder/ })).toHaveCount(0);
	if (evaluation) {
		await candidate.openTab(/^Evaluation/);
		await expect(candidate.panel.getByText(/Feedback due|Waiting on/i)).toHaveCount(0);
	}
}

// ---- Evaluation tab by keyboard ----

/** Evaluation tab: Tab from the top reaches the page's controls in document order, each with a focus ring. */
export async function evaluationTabKeyboard(ctx) {
	const { page, hiring } = ctx;
	const masters = await hiring.masters();
	const job = await hiring.createJob({ title: uniqueName("Keyboard job") });
	const applicant = await hiring.createApplicant({ job, stage: masters.stages.interview });
	const interview = await hiring.createInterview({
		applicant,
		panel: ["interviewer"],
		day: -1,
		hour: 10,
	});
	await hiring.submitFeedback({ interview, as: "interviewer", verdict: "Yes" });
	const candidate = new CandidateView(page);
	await candidate.goto(applicant.name, { tab: "evaluation" }, applicant.applicant_name);
	await expect(candidate.tab("Evaluation")).toHaveAttribute("aria-selected", "true");
	await expect(candidate.panel.getByRole("heading").first()).toBeVisible();
	const stops = await tabStops(page, { limit: 80 });
	const own = stops.slice(stops.findIndex((stop) => stop.label.startsWith("Refresh")));
	// Document order until focus leaves the page and wraps to the start.
	const wrapAt = own.findIndex((stop, i) => i > 0 && stop.order <= own[i - 1].order);
	const inOrder = wrapAt === -1 ? own : own.slice(0, wrapAt);
	expect(inOrder.length, "the page's controls were reached").toBeGreaterThan(8);
	expect(inOrder.some((stop) => stop.role === "tab")).toBe(true);
	expect(inOrder.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);
	const orders = inOrder.map((stop) => stop.order);
	expect(new Set(orders).size).toBe(orders.length);
}

// ---- The list by keyboard and in dark mode ----

/** Tab from the top: the toolbar in order, then the first row's link and checkbox, each with a focus ring, no trap. */
export async function listKeyboard(ctx, { selectable = true } = {}) {
	const { page, list } = ctx;
	await openSeededJob(ctx, { count: 2 });
	const [first] = await list.names();
	// A role that cannot change candidates gets no checkboxes.
	const rowStops = selectable ? ["Select all", first, `Select ${first}`] : [first];
	const stops = await tabStops(page, {
		limit: 90,
		until: (stop) => stop.label === rowStops.at(-1),
	});
	const toolbar = [
		"Refresh",
		"Search candidates",
		"Overdue",
		"Filter",
		"Descending",
		"Last Updated On",
		"List",
		...rowStops,
	];
	expect(
		increasing(positions(stops, toolbar)),
		JSON.stringify(stops.map((stop) => stop.label))
	).toBe(true);
	const own = stops.slice(stops.findIndex((stop) => stop.label.startsWith("Refresh")));
	const orders = own.map((stop) => stop.order);
	expect(orders).toEqual([...orders].sort((a, b) => a - b));
	expect(new Set(orders).size).toBe(own.length);
	expect(own.filter((stop) => !stop.ring).map((stop) => stop.label)).toEqual([]);
}

/** Dark mode from the user menu, then the list: no large light block, and the rows, badges and cards stay readable. */
export async function listDarkMode(ctx, role) {
	const { page, list } = ctx;
	await list.goto();
	await list.shell.userMenu(credentialsFor(role).name).click();
	await page.getByRole("menuitem", { name: /^(Dark|Toggle) theme$/ }).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	await expect(list.rows.first()).toBeVisible();
	return darkModeIssues(page, "body");
}
