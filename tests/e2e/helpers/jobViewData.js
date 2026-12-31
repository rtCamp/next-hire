import { test } from "@playwright/test";
import { uniqueName } from "../utils/names";
import { minutesToMidnight, siteDate } from "../utils/dateUtils";

// Data for the Job page tests: seeds that put candidates of a job in several statuses and stages,
// and readers that give the Job page numbers back from Desk (plain doctype queries, not the page's API).

const LIST = "/api/method/frappe.client.get_list";

/** A test that reads days open or a date of today skips in the last minutes before midnight, site time. */
export const skipNearMidnight = async (api) => {
	test.skip(
		minutesToMidnight(await api.getSiteTimeZone()) < 20,
		"too close to midnight in the site's time zone"
	);
};

/** "Nov 17", with the year when it is not this year: the page's `shortDate`, in the browser's en-US. */
export const shortDate = (value) => {
	if (!value) return "—";
	const date = new Date(value.length <= 10 ? `${value}T00:00:00` : value.replace(" ", "T"));
	return date.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
	});
};

/** "Pune, India · Hybrid": the place and the work mode, the parts that are set. */
export const placeLabel = (location, workMode) => [location, workMode].filter(Boolean).join(" · ");

const plural = (count, one) => `${count} ${count === 1 ? one : `${one}s`}`;

/** The tile captions the page writes. */
export const captions = {
	thisWeek: (count) => `${plural(count, "interview")} this week`,
	filled: (openings, offersOut) =>
		[
			openings ? `of ${plural(openings, "opening")}` : "No openings set",
			`${offersOut} offers out`,
		]
			.filter(Boolean)
			.join(" · "),
};

const wholeDays = (from, to) =>
	Math.max(
		Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 864e5),
		0
	);

/** The Job Opening as Desk holds it. */
export const jobDoc = (api, name) => api.getDocument("Job Opening", name);

/** The statuses of a Job Applicant in the order Desk lists them, Rejected last (the board's columns). */
export const applicantStatuses = async (api) => {
	const { body } = await api.callApi("/api/method/frappe.desk.form.load.getdoctype", {
		params: { doctype: "Job Applicant" },
	});
	const field = body.docs[0].fields.find((row) => row.fieldname === "status");
	const all = field.options.split("\n").filter(Boolean);
	return [
		...all.filter((status) => status !== "Rejected"),
		...all.filter((s) => s === "Rejected"),
	];
};

/** Applicants of a job per status, from Desk: `{ Open: 2, Hold: 1 }`. */
export const statusCounts = async (api, job) => {
	const { ok, body } = await api.callApi(LIST, {
		params: {
			doctype: "Job Applicant",
			fields: ["status", { COUNT: "*", as: "count" }],
			filters: [["job_title", "=", job]],
			group_by: "status",
			limit_page_length: 0,
		},
	});
	if (!ok)
		throw new Error(
			`Could not count the applicants of ${job}: ${JSON.stringify(body).slice(0, 200)}`
		);
	return Object.fromEntries(body.message.map((row) => [row.status, Number(row.count)]));
};

/** The settings the numbers depend on, read as HR Manager (every role sees the same site). */
export const siteSettings = async (api) => {
	const settings = await api
		.as("hr-manager")
		.getDocument("Next Hire Settings", "Next Hire Settings");
	const picked = (settings?.closed_statuses || "").split("\n").filter(Boolean);
	return {
		closed: [...new Set(["Accepted", "Rejected", ...picked])],
		freshDays: Number(settings?.fresh_days || 0),
	};
};

/** Offers waiting for a reply on a job; null for a role that cannot read Job Offer (the page leaves that number out). */
const offersAwaiting = async (api, name) => {
	const { ok, body } = await api.callApi(LIST, {
		params: {
			doctype: "Job Offer",
			fields: ["name"],
			filters: [
				["job_applicant.job_title", "=", name],
				["status", "=", "Awaiting Response"],
				["docstatus", "=", 1],
			],
			limit_page_length: 0,
		},
	});
	return ok ? body.message.length : null;
};

/**
 * The four tiles of a job as Desk gives them: applicants not closed, Accepted applicants,
 * applicants with a Pending or Under Review interview, those interviews due today to 6 days
 * ahead, submitted offers waiting for a reply, and the days open. Counts a role cannot read are null.
 */
export const deskTiles = async (api, name, { settings, tz } = {}) => {
	const { closed } = settings ?? (await siteSettings(api));
	const zone = tz ?? (await api.getSiteTimeZone());
	const [job, counts] = await Promise.all([jobDoc(api, name), statusCounts(api, name)]);
	const undecided = [
		["job_opening", "=", name],
		["status", "in", ["Pending", "Under Review"]],
		["docstatus", "!=", 2],
	];
	const [interviews, week, offers] = await Promise.all([
		api.getDocList("Interview", undecided, { fields: ["job_applicant"], limit: 0 }),
		api.getDocList(
			"Interview",
			[...undecided, ["scheduled_on", "between", [siteDate(zone, 0), siteDate(zone, 6)]]],
			{ fields: ["name"], limit: 0 }
		),
		offersAwaiting(api, name),
	]);
	if (!job) return null;
	const opened = (job.custom_nh_opened_on || job.posted_on || job.creation).slice(0, 10);
	const end =
		job.status === "Closed" ? (job.closed_on || job.modified).slice(0, 10) : siteDate(zone, 0);
	return {
		active: Object.entries(counts).reduce(
			(sum, [s, n]) => sum + (closed.includes(s) ? 0 : n),
			0
		),
		filled: counts.Accepted ?? 0,
		inInterviews: new Set(interviews.map((row) => row.job_applicant)).size,
		thisWeek: week.length,
		offersOut: offers,
		openings: Number(job.vacancies || 0),
		daysOpen: wholeDays(opened, end),
		posted: (job.posted_on || job.creation).slice(0, 10),
		opened,
		counts,
	};
};

/** The page's own numbers for the job (`get_job`), for the checks that compare the page with its API. */
export const pageSummary = (api, name) =>
	api.callMethod("next_hire.api.jobs.get_job", { name }, { v2: true, httpMethod: "GET" });

/** The same, or null when the job is gone (another run deleted its own job while this one listed the site). */
export const pageSummaryOrGone = async (api, name) => {
	const { ok, status, body } = await api.callApi("/api/v2/method/next_hire.api.jobs.get_job", {
		params: { name },
	});
	if (status === 404) return null;
	if (!ok)
		throw new Error(`get_job ${name} failed: ${status} ${JSON.stringify(body).slice(0, 200)}`);
	return body.data;
};

/** Candidates the Job page lists for a job and a status, as Desk sees them, newest activity first. */
export const applicantsOf = (api, job, status) =>
	api.getDocList(
		"Job Applicant",
		[["job_title", "=", job], ...(status ? [["status", "=", status]] : [])],
		{
			fields: ["name", "applicant_name", "status", "custom_nh_stage", "email_id"],
			limit: 0,
			orderBy: "modified desc",
		}
	);

/**
 * A job with candidates in several states, for the tests that read tiles and columns.
 * Returns the job and the candidates by key. `interviewsToo` adds a scheduled interview and an offer.
 */
export const seedRichJob = async (hiring, { title, vacancies = 3, ...jobOptions } = {}) => {
	// About 15 requests to build: the shared site can take a minute for them.
	test.slow();
	const masters = await hiring.masters();
	const job = await hiring.createJob({
		title: title ?? uniqueName("View job"),
		vacancies,
		...jobOptions,
	});
	const make = (key, extra = {}) =>
		hiring.createApplicant({ job, name: uniqueName(`View ${key}`), ...extra });
	const people = {};
	people.open = await make("open");
	people.hold = await make("hold", { status: "Hold" });
	people.shortlisted = await make("shortlisted", { status: "Shortlisted" });
	// A stage with an interview type makes a Pending Interview with no date.
	people.interview = await make("interview", { stage: masters.stages.interview });
	people.screening = await make("screening", { stage: masters.stages.screening });
	people.rejected = await make("rejected");
	await hiring.rejectApplicant({ applicant: people.rejected });
	// Interview of the screening candidate in two days: it counts "this week".
	await hiring.createInterview({
		applicant: people.screening,
		day: 2,
		type: masters.interviewTypes.screening,
	});
	await hiring.createOffer({ applicant: people.shortlisted });
	return { job, people, masters };
};

/** A job with `count` candidates, all Open, for paging and moves. */
export const seedJobWith = async (hiring, count, jobOptions = {}) => {
	const job = await hiring.createJob({ title: uniqueName("View job"), ...jobOptions });
	const people = [];
	for (let i = 0; i < count; i++) {
		people.push(await hiring.createApplicant({ job, name: uniqueName(`View cand ${i + 1}`) }));
	}
	return { job, people };
};
