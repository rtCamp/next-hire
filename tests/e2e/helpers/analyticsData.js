import { nowInZone, siteDate } from "../utils/dateUtils";
import { uniqueName } from "../utils/names";

// Shared by the three Analytics pages (Job pipeline, Candidate source, Time to hire): the period,
// the calls to the page's own endpoint, reads of Desk, and the small tools the checks use.
// The expected numbers come from Desk (`deskList`), never from typed values.

export const ANALYTICS = {
	"job-pipeline": {
		path: "/job-pipeline",
		title: "Job pipeline",
		method: "get_job_pipeline",
		csv: "job-pipeline.csv",
		needs: ["Job Opening", "Job Applicant"],
	},
	"candidate-source": {
		path: "/candidate-source",
		title: "Candidate source",
		method: "get_candidate_sources",
		csv: "candidate-source.csv",
		needs: ["Job Opening", "Job Applicant"],
	},
	"time-to-hire": {
		path: "/time-to-hire",
		title: "Time to hire",
		method: "get_time_to_hire",
		csv: "time-to-hire.csv",
		needs: ["Job Opening", "Job Applicant", "Employee"],
	},
};

export const ANALYTICS_URL = /next_hire\.api\.analytics\.get_/;
export const methodUrl = (key) =>
	`/api/v2/method/next_hire.api.analytics.${ANALYTICS[key].method}`;

// ---- Dates (the page works in the site's time zone) ----

const ms = (iso) => {
	const [year, month, day] = iso.slice(0, 10).split("-").map(Number);
	return Date.UTC(year, month - 1, day);
};
export const dayDiff = (later, earlier) => Math.round((ms(later) - ms(earlier)) / 86400000);
export const addIso = (iso, days) =>
	new Date(ms(iso) + days * 86400000).toISOString().slice(0, 10);

/** A Frappe datetime ("2026-11-17 14:26:36.383800") as milliseconds on one common clock. */
export const stamp = (text) => Date.parse(`${String(text).replace(" ", "T")}Z`);

/** "YYYY-MM-DD HH:MM:SS" now in the site's time zone. */
export const siteNow = (tz, at = new Date()) => {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-CA", {
			timeZone: tz,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23",
		})
			.formatToParts(at)
			.map(({ type, value }) => [type, value])
	);
	return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
};

/** The dates the page sends for a period button: "30" and "90" end today, "year" starts on 1 January. */
export const periodRange = (tz, period = "90") => {
	const to = nowInZone(tz).date;
	const from =
		period === "year" ? `${to.slice(0, 4)}-01-01` : siteDate(tz, -(Number(period) - 1));
	return { from, to };
};

/** The period of the same length just before. */
export const previousOf = (range) => {
	const length = dayDiff(range.to, range.from) + 1;
	const to = addIso(range.from, -1);
	return { from: addIso(to, -(length - 1)), to };
};

/** Python's round(): halves go to the even number. The page's numbers come from Python. */
export const pyRound = (value, digits = 0) => {
	const factor = 10 ** digits;
	const scaled = value * factor;
	const rounded = Math.round(scaled);
	const tie = Math.abs(scaled - Math.trunc(scaled)) === 0.5;
	return (tie && rounded % 2 !== 0 ? rounded - 1 : rounded) / factor;
};
export const average = (values) =>
	values.length
		? pyRound(values.reduce((sum, value) => sum + value, 0) / values.length, 1)
		: null;
export const medianOf = (values) => {
	if (!values.length) return null;
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	return pyRound(
		sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
		1
	);
};

// ---- The page's own endpoint ----

/**
 * The server keeps each answer for 10 minutes per user and filters. A time on `to_date` makes
 * the request new, so a number is as fresh as Desk (the server reads only the date).
 */
export const bustedDate = (to) =>
	`${to.slice(0, 10)} 00:00:00.${String(Math.floor(Math.random() * 1e6)).padStart(6, "0")}`;

/** Every analytics request of this page gets a new cache key. */
export const bustCache = (page) =>
	page.route(ANALYTICS_URL, (route) => {
		const url = new URL(route.request().url());
		url.searchParams.set("to_date", bustedDate(url.searchParams.get("to_date")));
		return route.continue({ url: url.toString() });
	});

export const analyticsParams = (range, { department = [], hiringManager = "" } = {}) => ({
	from_date: range.from,
	to_date: bustedDate(range.to),
	...(department.length && { department: JSON.stringify(department) }),
	...(hiringManager && { hiring_manager: hiringManager }),
});

/**
 * Sends the request again when the connection broke before an answer came (a busy shared site cuts
 * a long answer short). An answer with an error status is returned as it is, never sent again.
 */
export const retryTransport = async (send, attempts = 3) => {
	for (let attempt = 1; ; attempt += 1) {
		try {
			return await send();
		} catch (error) {
			if (
				attempt >= attempts ||
				!/data stream|socket|ECONNRESET|aborted|terminated/i.test(error.message)
			) {
				throw error;
			}
			await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
		}
	}
};

/** What the endpoint answers: `{ ok, status, body, data }`. Fresh, not from the server's cache. */
export const callAnalytics = async (api, key, range, filters) => {
	const result = await retryTransport(() =>
		api.callApi(methodUrl(key), { params: analyticsParams(range, filters) })
	);
	return { ...result, data: result.ok ? result.body.data : null };
};

/** The answer, or a thrown error that says why. */
export const analyticsData = async (api, key, range, filters) => {
	const result = await callAnalytics(api, key, range, filters);
	if (!result.ok) {
		throw new Error(
			`${key} failed for ${api.role}: ${result.status} ${JSON.stringify(result.body).slice(
				0,
				200
			)}`
		);
	}
	return result.data;
};

// ---- Desk ----

/**
 * Lists rows as the role sees them (Frappe's own get_list, with permissions), all of them.
 * `denied: true` gives null when the role has no read right, as the page treats it.
 * POST, because a list of many names is too long for a URL.
 */
export const deskList = async (api, doctype, options = {}) => {
	const { fields = ["name"], filters = [], parent, orderBy, groupBy, denied = false } = options;
	const result = await retryTransport(() =>
		api.callApi("/api/method/frappe.client.get_list", {
			method: "POST",
			data: {
				doctype,
				fields,
				filters,
				limit_page_length: 0,
				...(parent && { parent }),
				...(orderBy && { order_by: orderBy }),
				...(groupBy && { group_by: groupBy }),
			},
		})
	);
	if (result.status === 403 && denied) return null;
	if (!result.ok) {
		throw new Error(
			`Could not list ${doctype} as ${api.role}: ${result.status} ${JSON.stringify(
				result.body
			).slice(0, 200)}`
		);
	}
	return result.body.message;
};

/** Runs `read` on the names in batches and joins the rows. */
export const inBatches = async (names, read, size = 300) => {
	const rows = [];
	for (let start = 0; start < names.length; start += size) {
		rows.push(...(await read(names.slice(start, start + size))));
	}
	return rows;
};

/** Whether the role may read a doctype in Desk. */
export const canRead = async (api, doctype) => {
	const result = await api.callApi("/api/method/frappe.client.get_count", {
		params: { doctype, filters: [] },
	});
	return result.ok;
};

/** The statuses that end a candidate's process: Accepted, Rejected and those ticked in Settings. */
export const closedStatuses = async (api) => {
	const result = await api.as("hr-manager").callApi("/api/method/frappe.client.get_value", {
		params: { doctype: "Next Hire Settings", fieldname: "closed_statuses" },
	});
	const picked = (result.body?.message?.closed_statuses ?? "").split("\n").filter(Boolean);
	return [...new Set(["Accepted", "Rejected", ...picked])];
};

/** Open jobs (or all jobs), by department and hiring manager, as the role sees them. */
export const deskJobs = async (api, { open, department = [], hiringManager = "" } = {}) => {
	const filters = [];
	if (open) filters.push(["status", "=", "Open"]);
	if (department.length) filters.push(["department", "in", department]);
	if (hiringManager) {
		// The picked manager sits on a child table. The HR Manager reads it for every role.
		const rows = await deskList(api.as("hr-manager"), "Job Hiring Manager", {
			parent: "Job Opening",
			fields: ["parent"],
			filters: [["user", "=", hiringManager]],
		});
		filters.push(["name", "in", [...new Set(rows.map((row) => row.parent))]]);
	}
	return deskList(api, "Job Opening", {
		fields: [
			"name",
			"job_title",
			"department",
			"posted_on",
			"custom_nh_opened_on",
			"creation",
			"status",
		],
		filters,
	});
};

/** The day a job last opened: Opened On, else Posted On, else created. */
export const openedOn = (job) =>
	(job.custom_nh_opened_on || job.posted_on || job.creation).slice(0, 10);

/** Each job's stages in order: `Map(job name => [{ stage, limit }])`. */
export const deskStages = async (api, jobNames) => {
	const rows = await inBatches(jobNames, (names) =>
		deskList(api, "Job Opening Stage", {
			parent: "Job Opening",
			fields: ["parent", "stage", "time_limit", "idx"],
			filters: [["parent", "in", names]],
			orderBy: "parent asc, idx asc",
		})
	);
	const stages = new Map();
	for (const row of rows) {
		if (!stages.has(row.parent)) stages.set(row.parent, []);
		stages.get(row.parent).push({ stage: row.stage, limit: row.time_limit || 0 });
	}
	return stages;
};

/** Every Interview Stage in the order they were added: the order of the funnel across jobs. */
export const deskStageOrder = async (api) =>
	(await deskList(api, "Interview Stage", { orderBy: "creation asc, name asc" })).map(
		(row) => row.name
	);

/** The applicants of these jobs who applied in the range. */
export const deskCohort = (api, jobNames, range, extra = []) =>
	inBatches(jobNames, (names) =>
		deskList(api, "Job Applicant", {
			fields: [
				"name",
				"job_title",
				"status",
				"creation",
				"custom_nh_stage",
				"custom_nh_stage_since",
				"source",
				"custom_nh_utm_source",
				"custom_nh_match_score",
			],
			filters: [
				["job_title", "in", names],
				["creation", "between", [`${range.from} 00:00:00`, `${range.to} 23:59:59.999999`]],
				...extra,
			],
		})
	);

/** `Map(applicant => [{ to_stage, changed_on }])`, oldest first. */
export const deskLogs = async (api, applicantNames) => {
	const rows = await inBatches(applicantNames, (names) =>
		deskList(api, "Stage Log", {
			fields: ["applicant", "to_stage", "changed_on"],
			filters: [["applicant", "in", names]],
			orderBy: "changed_on asc",
		})
	);
	const logs = new Map();
	for (const row of rows) {
		if (!logs.has(row.applicant)) logs.set(row.applicant, []);
		logs.get(row.applicant).push(row);
	}
	return logs;
};

/** `Map(applicant => date of joining)`: the applicants an Employee links to. Empty when the role cannot read Employee. */
export const deskHired = async (api, applicantNames) => {
	const hired = new Map();
	// A joining date still to come is not a hire yet.
	const today = siteDate(await api.getSiteTimeZone(), 0);
	const batches = await inBatches(applicantNames, async (names) => {
		const rows = await deskList(api, "Employee", {
			fields: ["job_applicant", "date_of_joining"],
			filters: [
				["job_applicant", "in", names],
				["date_of_joining", "<=", today],
			],
			denied: true,
		});
		return rows ?? [];
	});
	for (const row of batches) hired.set(row.job_applicant, row.date_of_joining);
	return hired;
};

/** The stages of the job a candidate reached: up to the furthest one they entered or are in. */
export const reachedStages = (applicant, logs, stages) => {
	const names = stages.map((row) => row.stage);
	const entered = new Set((logs ?? []).map((log) => log.to_stage));
	if (applicant.custom_nh_stage) entered.add(applicant.custom_nh_stage);
	const furthest = Math.max(-1, ...[...entered].map((stage) => names.indexOf(stage)));
	return names.slice(0, furthest + 1);
};

// ---- Comparing ----

/**
 * Lists how two values differ, one line per difference, at most `max`. Numbers may differ by
 * `tolerance[last key]`. An empty list means the same: `expect(diff(a, b)).toEqual([])` shows what differed.
 */
export const diff = (actual, expected, tolerance = {}, max = 12, path = "") => {
	const found = [];
	const walk = (a, b, where) => {
		if (found.length >= max) return;
		if (typeof a === "number" && typeof b === "number") {
			const allowed = tolerance[where.split(".").pop()] ?? 0;
			if (!(Math.abs(a - b) <= allowed)) found.push(`${where}: page ${a}, Desk ${b}`);
		} else if (a && b && typeof a === "object" && typeof b === "object") {
			const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
			for (const key of keys) walk(a[key], b[key], where ? `${where}.${key}` : key);
		} else if (a !== b) {
			found.push(`${where}: page ${JSON.stringify(a)}, Desk ${JSON.stringify(b)}`);
		}
	};
	walk(actual, expected, path);
	return found;
};

// ---- CSV (the page's Export) ----

/** Reads the CSV the way a spreadsheet does: quotes keep commas and line breaks, "" is a quote. */
export const parseCsv = (text) => {
	const rows = [];
	let row = [];
	let cell = "";
	let quoted = false;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (quoted) {
			if (char === '"' && text[index + 1] === '"') {
				cell += '"';
				index += 1;
			} else if (char === '"') quoted = false;
			else cell += char;
		} else if (char === '"') quoted = true;
		else if (char === ",") {
			row.push(cell);
			cell = "";
		} else if (char === "\n") {
			row.push(cell);
			rows.push(row);
			row = [];
			cell = "";
		} else cell += char;
	}
	row.push(cell);
	rows.push(row);
	return rows;
};

/** The text a spreadsheet would show for a cell the page wrote: a leading ' keeps a formula text. */
export const csvNumber = (cell) => (cell === "" ? null : Number(cell));

/** The query string the page keeps its filters in: `?period=30&department=["Sales - RTIN"]&hiring_manager=...`. */
export const queryFor = ({ period = "90", department = [], hiringManager = "" } = {}) => {
	const query = new URLSearchParams();
	if (period !== "90") query.set("period", period);
	if (department.length) query.set("department", JSON.stringify(department));
	if (hiringManager) query.set("hiring_manager", hiringManager);
	const text = query.toString();
	return text ? `?${text}` : "";
};

/**
 * A Department of this test. A job in it, with the page filtered to it, makes the numbers cover
 * only the data the test made, so other people's data cannot move them. `seed` deletes it.
 */
export const makeDepartment = async ({ seed, hiring }, label = "Analytics") => {
	const masters = await hiring.masters();
	return seed.create(
		"Department",
		{
			department_name: uniqueName(label),
			company: masters.company,
			parent_department: "All Departments",
		},
		{ role: "hr-manager" }
	);
};

/** Desk's count of the candidates of the matching jobs who applied in the range (`open: false` for every job). */
export const deskApplied = async (api, range, { open = true, ...filters } = {}) => {
	const names = (await deskJobs(api, { open, ...filters })).map((job) => job.name);
	if (!names.length) return 0;
	// POST: the list of job names is too long for a URL.
	const result = await api.callApi("/api/method/frappe.client.get_count", {
		method: "POST",
		data: {
			doctype: "Job Applicant",
			filters: [
				["job_title", "in", names],
				["creation", "between", [`${range.from} 00:00:00`, `${range.to} 23:59:59.999999`]],
			],
		},
	});
	if (!result.ok) {
		throw new Error(
			`Could not count Job Applicant as ${api.role}: ${result.status} ${JSON.stringify(
				result.body
			).slice(0, 200)}`
		);
	}
	return result.body.message;
};

/** What a change figure shows for a count: from 1,000 on the tile writes it short ("1.2K"), so the figure keeps 2 digits. */
export const compactNumber = (value) =>
	value < 1000
		? value
		: Number(
				new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })
					.format(value)
					.replace("K", "e3")
					.replace("M", "e6")
		  );

/**
 * On a shared site other people's records change every second, so a number that covers the whole
 * site never settles. The open jobs of one department of real data (no E2E name) that nobody
 * changes make numbers that stay still. A clean site (CI) has no such department: `{}`, the whole
 * site, which is quiet there because nothing else runs in the read-only phase.
 */
export const stableScope = async (api) => {
	const counts = new Map();
	for (const job of await deskJobs(api, { open: true })) {
		if (job.department && !/^E2E/i.test(job.department)) {
			counts.set(job.department, (counts.get(job.department) ?? 0) + 1);
		}
	}
	const [best] = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
	return best ? { department: [best[0]] } : {};
};
