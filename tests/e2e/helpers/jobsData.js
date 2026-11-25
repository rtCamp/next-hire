import { uniqueName } from "../utils/names";
import { nowInZone, siteDate } from "../utils/dateUtils";

// Desk side of the Jobs page: what Desk says for the same question, so a test can compare
// the page with it. Nothing here asserts. Every call is made as the role of the test.

const JOB_FIELDS = [
	"name",
	"job_title",
	"status",
	"vacancies",
	"department",
	"designation",
	"posted_on",
	"custom_nh_opened_on",
	"creation",
	"closed_on",
	"modified",
	"custom_nh_priority",
	"custom_nh_job_type",
];
const PRIORITY_RANK = { Low: 1, Medium: 2, High: 3, Urgent: 4 };
// What the page calls each sort: the key the URL keeps and the label the menu shows.
export const SORTS = [
	{ key: "days_open", label: "Days Open", natural: "desc", flipped: "asc", url: "days_open" },
	{ key: "newest", label: "Posted On", natural: "desc", flipped: "asc", url: "newest" },
	{ key: "title", label: "Job Title", natural: "asc", flipped: "desc", url: "title" },
	{ key: "openings", label: "Vacancies", natural: "desc", flipped: "asc", url: "openings" },
	{ key: "priority", label: "Priority", natural: "desc", flipped: "asc", url: "priority" },
	{ key: "last_updated", label: "Last Updated On", natural: "desc", flipped: "asc", url: null },
];

/** Every Job Opening the role can read, as Desk lists them. */
export const deskJobs = (api, filters = []) =>
	api.getDocList("Job Opening", filters, { fields: JOB_FIELDS, limit: 0, orderBy: "name asc" });

/** The jobs of `names` as Desk holds them. A long list of names does not fit in a GET line, so all jobs are read and picked. */
export const deskJobsNamed = async (api, names) => {
	const wanted = new Set(names);
	return (await deskJobs(api)).filter((job) => wanted.has(job.name));
};

const listApplicants = async (api, filters, fields, groupBy) => {
	const { ok, status, body } = await api.callApi("/api/method/frappe.client.get_list", {
		method: "POST",
		data: {
			doctype: "Job Applicant",
			fields,
			filters,
			group_by: groupBy,
			limit_page_length: 0,
		},
	});
	if (!ok)
		throw new Error(
			`Could not group Job Applicant: ${status} ${JSON.stringify(body).slice(0, 200)}`
		);
	return body.message;
};

/** Statuses that end a candidate's process: Accepted and Rejected, plus those picked in Next Hire Settings. */
export const closedStatuses = async (api) => {
	const { body } = await api.as("hr-manager").callApi("/api/method/frappe.client.get", {
		params: { doctype: "Next Hire Settings", name: "Next Hire Settings" },
	});
	const picked = (body.message.closed_statuses || "").split("\n").filter(Boolean);
	return ["Accepted", "Rejected", ...picked];
};

/** The working-day New window of Next Hire Settings: from when an applicant counts as new ("YYYY-MM-DD HH:MM:SS"), or null for none. */
export const freshSince = async (api) => {
	const { body } = await api.as("hr-manager").callApi("/api/method/frappe.client.get", {
		params: { doctype: "Next Hire Settings", name: "Next Hire Settings" },
	});
	let days = Number(body.message.fresh_days) || 0;
	if (days <= 0) return null;
	const now = nowInZone(await api.getSiteTimeZone());
	const [year, month, day] = now.date.split("-").map(Number);
	const since = new Date(Date.UTC(year, month - 1, day));
	while (days) {
		since.setUTCDate(since.getUTCDate() - 1);
		if (![0, 6].includes(since.getUTCDay())) days -= 1;
	}
	const pad = (value) => String(value).padStart(2, "0");
	return `${since.toISOString().slice(0, 10)} ${pad(now.hour)}:${pad(now.minute)}:00`;
};

/**
 * Per job name: applicants per status (`statuses`), the newest applicant's creation (`last`) and the
 * applicants inside the New window (`fresh`). Jobs with no applicant are absent.
 */
export const deskApplicants = async (api, names) => {
	const result = {};
	if (!names.length) return result;
	const rows = await listApplicants(
		api,
		[["job_title", "in", names]],
		["job_title", "status", { COUNT: "name", as: "count" }, { MAX: "creation", as: "last" }],
		"job_title, status"
	);
	for (const row of rows) {
		const job = (result[row.job_title] ??= { statuses: {}, last: null, fresh: 0 });
		job.statuses[row.status] = row.count;
		if (!job.last || row.last > job.last) job.last = row.last;
	}
	const since = await freshSince(api);
	if (since) {
		const fresh = await listApplicants(
			api,
			[
				["job_title", "in", names],
				["creation", ">=", since],
			],
			["job_title", { COUNT: "name", as: "count" }],
			"job_title"
		);
		for (const row of fresh) result[row.job_title].fresh = row.count;
	}
	return result;
};

/** The numbers of one row, as the page must show them. `counts` is `deskApplicants(...)[name]`. */
export const expectedCounts = (counts, closed) => {
	const statuses = counts?.statuses ?? {};
	const active = Object.entries(statuses).filter(([status]) => !closed.includes(status));
	return {
		filled: statuses.Accepted ?? 0,
		active: active.reduce((sum, [, count]) => sum + count, 0),
		new: counts?.fresh ?? 0,
		// The status bar's accessible text lists the active statuses with candidates, in the page's order.
		statuses: Object.fromEntries(active.filter(([, count]) => count > 0)),
	};
};

/** The numbers under the title: Open jobs, their vacancies, and the Accepted and active applicants of those jobs. */
export const deskHeader = async (api) => {
	const open = await deskJobs(api, [["status", "=", "Open"]]);
	const counts = await deskApplicants(
		api,
		open.map((job) => job.name)
	);
	const closed = await closedStatuses(api);
	const totals = Object.values(counts).map((job) => expectedCounts(job, closed));
	return {
		open: open.length,
		openings: open.reduce((sum, job) => sum + (job.vacancies || 0), 0),
		filled: totals.reduce((sum, job) => sum + job.filled, 0),
		active: totals.reduce((sum, job) => sum + job.active, 0),
	};
};

const day = (value) => String(value).slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

/** Days open: from when the job last opened to today, or for a closed job to its closed date. */
export const deskDaysOpen = (job, today) => {
	const opened = day(job.custom_nh_opened_on || job.posted_on || job.creation);
	const end = job.status === "Closed" ? day(job.closed_on || job.modified) : today;
	return Math.max(daysBetween(opened, end), 0);
};

/** Desk's own number for the Days open colour: gray, amber from 30 days, red from 60, gray for a closed job. */
export const daysTone = (job, days) => {
	if (job.status === "Closed") return "gray";
	if (days >= 60) return "red";
	return days >= 30 ? "amber" : "gray";
};

/**
 * The names of `jobs` in the order the page must list them for `sort` and `order`, worked out
 * from Desk's values as jobs.py does: the job name ends each tie, in the same direction.
 * `last` is `{ jobName: newest applicant creation }`.
 */
export const deskOrder = (jobs, sort, order, { today, last = {} }) => {
	const key = {
		days_open: (job) => deskDaysOpen(job, today),
		newest: (job) => String(job.posted_on || job.creation),
		title: (job) => (job.job_title || "").toLowerCase(),
		openings: (job) => job.vacancies || 0,
		priority: (job) => PRIORITY_RANK[job.custom_nh_priority] ?? 0,
		last_updated: (job) =>
			[String(job.modified), last[job.name] ? String(last[job.name]) : ""].sort().pop(),
	}[sort];
	const sign = order === "asc" ? 1 : -1;
	const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
	return [...jobs]
		.sort((a, b) => {
			// Days Open keeps open jobs first in both directions.
			if (sort === "days_open" && (a.status === "Open") !== (b.status === "Open")) {
				return a.status === "Open" ? -1 : 1;
			}
			return sign * compare(key(a), key(b)) || sign * compare(a.name, b.name);
		})
		.map((job) => job.name);
};

/** Today in the site's time zone. */
export const siteToday = async (api) => siteDate(await api.getSiteTimeZone());

/**
 * Five open jobs that tell every sort apart, all with `term` in their title so one search finds
 * them. Echo has the newest applicant, so it comes first in Last Updated On. Charlie is closed.
 */
export const seedSortJobs = async (hiring, term) => {
	const plan = [
		{ name: "Echo", vacancies: 5, priority: "Low", openedDay: -80 },
		{ name: "Alpha", vacancies: 1, priority: "Urgent", openedDay: -5 },
		{ name: "Delta", vacancies: 3, priority: undefined, openedDay: -35 },
		{ name: "Bravo", vacancies: 2, priority: "High", openedDay: -50 },
		{ name: "Charlie", vacancies: 4, priority: "Medium", openedDay: -20 },
	];
	const jobs = {};
	for (const { name, ...rest } of plan) {
		jobs[name] = await hiring.createJob({ title: `${term} ${name}`, ...rest });
	}
	// Closing changes the job, so it comes before the applicant that must be the newest activity.
	await hiring.setJobStatus({ job: jobs.Charlie, status: "Closed" });
	await hiring.createApplicant({ job: jobs.Echo });
	return jobs;
};

/** A unique title for jobs one test makes: its search term. */
export const jobTerm = (label = "Jobs") => uniqueName(label);

/** The hiring managers of a job (full names) and the addresses on its stage teams, in order, as Desk holds them. */
export const deskTeam = async (api, name) => {
	const doc = await api.getDocument("Job Opening", name);
	const managers = (doc.custom_nh_hiring_managers ?? []).map((row) => row.user);
	const panel = (doc.custom_nh_stages ?? []).flatMap((row) =>
		(row.team || "")
			.split(/[,\s]+/)
			.map((email) => email.trim())
			.filter(Boolean)
	);
	return { managers, panel };
};

/** Full names of users, by user id. A user the role cannot read keeps its id. */
export const userNames = async (api, ids) => {
	if (!ids.length) return {};
	const rows = await api.getDocList("User", [["name", "in", ids]], {
		fields: ["name", "full_name"],
	});
	return Object.fromEntries(rows.map((row) => [row.name, row.full_name]));
};

const searchDesignations = async (api, txt) => {
	const { body } = await api.callApi("/api/method/frappe.desk.search.search_link", {
		params: { doctype: "Designation", txt, page_length: 10 },
	});
	return body.message.map((row) => row.value);
};

/** The first `count` designations the pickers offer (a site may leave some out of the search). */
export const pickableDesignations = async (api, count) =>
	(await searchDesignations(api, "")).slice(0, count);

/** A designation the Create job picker offers that has skills, with its skills: the picker lists only some designations. */
export const pickableDesignation = async (api) => {
	const names = [
		...new Set([
			...(await searchDesignations(api, "Software")),
			...(await searchDesignations(api, "QA")),
			...(await searchDesignations(api, "E2E")),
			...(await searchDesignations(api, "")),
		]),
	];
	for (const name of names) {
		const doc = await api.getDocument("Designation", name);
		const skills = (doc.skills ?? []).map((row) => row.skill);
		if (skills.length) return { name, skills };
	}
	return { name: names[0], skills: [] };
};

/**
 * A Last activity label as a sortable pair [kind, value] where a larger pair is older: "Just now"
 * and "5m ago" (minutes), "3h ago" (minutes), "Today", "Yesterday" and a date ("Nov 3", "Dec 12, 2025").
 */
export const activityRank = (label, year = new Date().getFullYear()) => {
	if (label === "Just now") return [0, 0];
	const minutes = label.match(/^(\d+)m ago$/);
	if (minutes) return [0, Number(minutes[1])];
	const hours = label.match(/^(\d+)h ago$/);
	if (hours) return [1, Number(hours[1]) * 60];
	if (label === "Today") return [2, 0];
	if (label === "Yesterday") return [3, 0];
	const date = new Date(/\d{4}/.test(label) ? label : `${label}, ${year}`);
	return [4, Math.round((Date.now() - date.getTime()) / 86400000)];
};

/** Rows older than one before them, as "row n: label": an empty list means the labels never get newer going down. */
export const outOfOrder = (labels, { descending = true } = {}) => {
	const ranks = labels.map((label) => activityRank(label));
	const wrong = [];
	for (let index = 1; index < ranks.length; index += 1) {
		const [kindA, valueA] = ranks[index - 1];
		const [kindB, valueB] = ranks[index];
		const newer = kindB < kindA || (kindB === kindA && valueB < valueA);
		// Hours are rounded to the hour, so two rows in the same hour may differ by 30 minutes.
		const sameHour = kindA === 1 && kindB === 1 && Math.abs(valueA - valueB) <= 60;
		if ((descending ? newer : !newer && (kindB !== kindA || valueB !== valueA)) && !sameHour) {
			wrong.push(`row ${index + 1}: ${labels[index - 1]} then ${labels[index]}`);
		}
	}
	return wrong;
};

/** What the role may do with Job Opening in Desk: { create, write, read }. */
export const deskRights = async (api, doctype = "Job Opening", kinds = ["create", "write"]) => {
	const rights = {};
	for (const kind of kinds) {
		const result = await api.callApi("/api/method/frappe.client.has_permission", {
			params: { doctype, docname: "", perm_type: kind },
		});
		rights[kind] = Boolean(result.body?.message?.has_permission);
	}
	return rights;
};

/** True when the site has the app installed (Frappe's own list of app versions). */
export const siteHasApp = async (api, app) => {
	const { body } = await api.callApi("/api/method/frappe.utils.change_log.get_versions");
	return Object.keys(body.message ?? {}).includes(app);
};

export * from "./jobsDataFilters";

/** A link to the list without the jobs the suite makes (they come and go while the tests run). */
export const REAL_JOBS = `?filters=${encodeURIComponent(
	JSON.stringify([["job_title", "not like", "E2E "]])
)}`;

/** Desk's count of those jobs. */
export const realJobsCount = (api) =>
	api.getCount("Job Opening", [["job_title", "not like", "%E2E %"]]);

/**
 * Opens the list and compares its header with Desk's, read before and after the page: a job made
 * by another test in between must not fail the check. Returns "same" or what differed.
 */
export const compareHeader = async (jobs, api) => {
	const before = await deskHeader(api);
	await jobs.goto();
	await jobs.waitForHeader();
	const page = JSON.stringify(await jobs.header());
	const after = await deskHeader(api);
	return [before, after].some((desk) => JSON.stringify(desk) === page)
		? "same"
		: `page ${page} desk before ${JSON.stringify(before)} after ${JSON.stringify(after)}`;
};
