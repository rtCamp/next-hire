// Desk-side reads and seeds for the Candidates list tests. Every read goes through `api`, as the
// role that sees the page. Reads are POSTs: the open job names can make a GET URL too long.

const CANDIDATES = "next_hire.api.candidates";

/** The sort keys of the page, the label of each and the column it sorts by in Desk. */
export const SORTS = [
	{ key: "last_activity", label: "Last Updated On", column: "modified", order: "desc" },
	{ key: "applied", label: "Created On", column: "creation", order: "desc" },
	{ key: "name", label: "Applicant Name", column: "applicant_name", order: "asc" },
	{ key: "rating", label: "Applicant Rating", column: "applicant_rating", order: "desc" },
	{ key: "match", label: "Match Score", column: "custom_nh_match_score", order: "desc" },
	{ key: "status", label: "Status", column: "status", order: "asc" },
	{ key: "stage", label: "Stage", column: "custom_nh_stage", order: "asc" },
	{ key: "job", label: "Job Opening", column: "job_title", order: "asc" },
];

/** Every sort in both directions, with what the URL keeps: `sort` is left out for the default, `order` only when flipped. */
export const SORT_CASES = SORTS.flatMap((sort) =>
	["asc", "desc"].map((order) => ({
		sort,
		order,
		querySort: sort.key === "last_activity" ? null : sort.key,
		queryOrder: order === sort.order ? null : order,
	}))
);

/** GET one of Next Hire's candidates endpoints as the role of `api`. */
export const callCandidates = (api, method, args = {}) =>
	api.callMethod(`${CANDIDATES}.${method}`, args, { v2: true, httpMethod: "GET" });

/** POST one of them and return { ok, status, body } so a test can assert a refusal. */
export const postCandidates = (api, method, data) =>
	api.callApi(`/api/v2/method/${CANDIDATES}.${method}`, { method: "POST", data });

/** frappe.client.get_list through a POST. */
export async function deskList(
	api,
	doctype,
	{ fields = ["name"], filters = [], orFilters, orderBy, groupBy, limit = 20, start = 0 } = {}
) {
	const res = await api.callApi("/api/method/frappe.client.get_list", {
		method: "POST",
		data: {
			doctype,
			fields,
			filters,
			...(orFilters && { or_filters: orFilters }),
			...(orderBy && { order_by: orderBy }),
			...(groupBy && { group_by: groupBy }),
			limit_page_length: limit,
			limit_start: start,
		},
	});
	if (!res.ok)
		throw new Error(
			`Desk list of ${doctype} failed: ${res.status} ${JSON.stringify(res.body).slice(
				0,
				200
			)}`
		);
	return res.body.message;
}

/** How many rows match, as Desk counts them (frappe.client.get_count). */
export async function deskCount(api, doctype, filters = [], orFilters) {
	if (orFilters) {
		const [row] = await deskList(api, doctype, {
			fields: [{ COUNT: "*", as: "total" }],
			filters,
			orFilters,
			limit: 1,
		});
		return Number(row.total);
	}
	const res = await api.callApi("/api/method/frappe.client.get_count", {
		method: "POST",
		data: { doctype, filters },
	});
	if (!res.ok)
		throw new Error(
			`Desk count of ${doctype} failed: ${res.status} ${JSON.stringify(res.body).slice(
				0,
				200
			)}`
		);
	return Number(res.body.message);
}

let closed;

/** The Job Applicant statuses that end a candidate's process: Accepted, Rejected and the ones Next Hire Settings adds. */
export async function closedStatuses(api) {
	if (!closed) {
		const settings = await api
			.as("hr-manager")
			.getDocument("Next Hire Settings", "Next Hire Settings");
		const picked = (settings?.closed_statuses || "")
			.split("\n")
			.map((s) => s.trim())
			.filter(Boolean);
		closed = [...new Set(["Accepted", "Rejected", ...picked])];
	}
	return closed;
}

/** The open Job Openings the role can read: { name, job_title, posted_on, creation }. */
export const openJobs = (api) =>
	deskList(api, "Job Opening", {
		fields: ["name", "job_title", "posted_on", "creation"],
		filters: [["status", "=", "Open"]],
		limit: 0,
	});

/**
 * The scope of the list without a job: candidates of open jobs that are not in a closed
 * status. `filters` is that scope as Desk filters, `jobs` the open jobs.
 */
export async function listScope(api) {
	const [jobs, closedList] = await Promise.all([openJobs(api), closedStatuses(api)]);
	const names = jobs.map((job) => job.name);
	return {
		jobs,
		closed: closedList,
		filters: [["job_title", "in", names]],
		active: [
			["job_title", "in", names],
			["status", "not in", closedList],
		],
	};
}

/**
 * The header of the list as Desk counts it: open roles, active and rejected candidates of open jobs.
 * `total` is every candidate of the open jobs, whatever the status: the list shows them all by default,
 * so the footer counts them.
 */
export async function deskHeader(api) {
	const scope = await listScope(api);
	const [active, rejected, total] = await Promise.all([
		deskCount(api, "Job Applicant", scope.active),
		deskCount(api, "Job Applicant", [...scope.filters, ["status", "=", "Rejected"]]),
		deskCount(api, "Job Applicant", scope.filters),
	]);
	return { roles: scope.jobs.length, active, rejected, total };
}

const SHORT = { month: "short", day: "numeric" };

/** "Nov 17", the way the list writes the applied date ("Nov 17, 2025" for another year). */
export function shortDate(creation) {
	const [year, month, day] = creation.slice(0, 10).split("-").map(Number);
	const date = new Date(year, month - 1, day);
	return date.toLocaleDateString(
		"en-US",
		year === new Date().getFullYear() ? SHORT : { ...SHORT, year: "numeric" }
	);
}

/** Desk rows in the shape the page rows are read in (`CandidatesPage.readRows`). */
export async function deskRows(
	api,
	{ filters, orFilters, orderBy = "modified desc, name desc", limit = 20 }
) {
	const rows = await deskList(api, "Job Applicant", {
		fields: [
			"name",
			"applicant_name",
			"job_title",
			"status",
			"custom_nh_stage",
			"source",
			"creation",
		],
		filters,
		orFilters,
		orderBy,
		limit,
	});
	const jobs = new Map((await openJobs(api)).map((job) => [job.name, job.job_title]));
	const titleOf = async (name) => {
		if (!name) return "—";
		if (!jobs.has(name)) {
			const [job] = await deskList(api, "Job Opening", {
				fields: ["job_title"],
				filters: [["name", "=", name]],
				limit: 1,
			});
			jobs.set(name, job?.job_title ?? name);
		}
		return jobs.get(name);
	};
	const out = [];
	for (const row of rows) {
		out.push({
			name: row.applicant_name,
			job: await titleOf(row.job_title),
			stage: row.custom_nh_stage || "—",
			status: row.status,
			source: row.source || "—",
			applied: shortDate(row.creation),
		});
	}
	return out;
}

/** "equal", or where two lists first differ: a poll that compares two lists shows what differs. */
export const sameList = (page, desk) => {
	if (JSON.stringify(page) === JSON.stringify(desk)) return "equal";
	const at = Array.isArray(page)
		? page.findIndex((row, i) => JSON.stringify(row) !== JSON.stringify(desk[i]))
		: -1;
	return at < 0
		? `page: ${JSON.stringify(page)}\ndesk: ${JSON.stringify(desk)}`
		: `first difference at ${at} of ${page.length} (desk has ${
				desk.length
		  })\npage: ${JSON.stringify(page[at])}\ndesk: ${JSON.stringify(desk[at])}`;
};

/** The same, for two numbers or two plain objects. */
export const same = sameList;

/** What the footer reads for `total` matching rows with `shown` rows loaded: "20 of 1000+", "20 of 591" or "3 of 3". */
export const footerFor = (total, shown = 20) =>
	total > 1000 ? `${shown} of 1000+` : `${Math.min(shown, total)} of ${total}`;

/** The status options of Job Applicant as Desk lists them, in order. */
export async function deskStatusOptions(api) {
	const res = await api.callApi("/api/method/frappe.desk.form.load.getdoctype", {
		params: { doctype: "Job Applicant" },
	});
	if (!res.ok) throw new Error(`getdoctype failed: ${res.status}`);
	const doc = res.body.docs.find((item) => item.name === "Job Applicant");
	const field = doc.fields.find((item) => item.fieldname === "status");
	return field.options.split("\n").filter(Boolean);
}

/** The board's columns as Desk has them: every status option, Rejected last, with the count of open-job candidates. */
export async function deskColumns(api, extraFilters = [], jobFilter) {
	const scope = await listScope(api);
	const options = await deskStatusOptions(api);
	const counts = await deskList(api, "Job Applicant", {
		fields: ["status", { COUNT: "*", as: "total" }],
		filters: [...(jobFilter ?? scope.filters), ...extraFilters],
		groupBy: "status",
		limit: 0,
	});
	const byStatus = new Map(counts.map((row) => [row.status, Number(row.total)]));
	const ordered = [
		...options.filter((s) => s !== "Rejected"),
		...(options.includes("Rejected") ? ["Rejected"] : []),
	];
	return ordered.map((status) => ({ status, count: byStatus.get(status) ?? 0 }));
}

/** The scope of a list under a filter on one field, as Desk filters. The list shows every status by default (develop, Nov 26), so only the open jobs are kept. */
export const scopedFilters = (scope, extra) => [...scope.filters, ...extra];

/** What the list shows for a Desk filter: the first rows (names, newest change first) and the footer. */
export async function deskSummary(api, filters, { orFilters, shown = 20 } = {}) {
	const rows = await deskList(api, "Job Applicant", {
		fields: ["applicant_name"],
		filters,
		orFilters,
		orderBy: "modified desc, name desc",
		limit: shown,
	});
	const total = await deskCount(api, "Job Applicant", filters, orFilters);
	return {
		names: rows.map((row) => row.applicant_name),
		footer: rows.length ? footerFor(total, rows.length) : "none",
	};
}

/** The open jobs in the order of the job picker: newest posted first, the created date when none. */
export const newestOpenJobs = async (api, limit = 10) => {
	const jobs = await openJobs(api);
	const key = (job) => job.posted_on || job.creation;
	return jobs
		.sort((a, b) => (key(a) < key(b) ? 1 : key(a) > key(b) ? -1 : a.name < b.name ? 1 : -1))
		.slice(0, limit);
};

/** The active and rejected candidates of one job as Desk counts them. */
export async function deskJobCounts(api, job) {
	const closedList = await closedStatuses(api);
	const [active, rejected] = await Promise.all([
		deskCount(api, "Job Applicant", [
			["job_title", "=", job],
			["status", "not in", closedList],
		]),
		deskCount(api, "Job Applicant", [
			["job_title", "=", job],
			["status", "=", "Rejected"],
		]),
	]);
	return { active, rejected };
}

/** What the role may do with a doctype in Desk: { read, create, write }, from frappe.client.has_permission. */
export async function deskRights(api, doctype, kinds = ["read", "create", "write"]) {
	const rights = {};
	for (const kind of kinds) {
		const res = await api.callApi("/api/method/frappe.client.has_permission", {
			params: { doctype, docname: "", perm_type: kind },
		});
		rights[kind] = Boolean(res.body?.message?.has_permission);
	}
	return rights;
}

/** "equal", or how the first 10 candidates of a sort differ between the page's endpoint and Desk. Desk is read before and after (see `stable`). */
export async function sortDiff(api, scope, sort, order) {
	const readDesk = async () =>
		(
			await deskList(api, "Job Applicant", {
				filters: scope.filters,
				orderBy: `${sort.column} ${order}, name ${order}`,
				limit: 10,
			})
		).map((row) => row.name);
	return stable(readDesk, async () =>
		(
			await callCandidates(api, "get_candidates", { sort: sort.key, order, limit: 10 })
		).rows.map((row) => row.name)
	);
}

/**
 * Reads Desk, then the page, then Desk again. "equal" when they agree, and "changing" when Desk moved
 * while the page was read (other tests write to the shared site): a poll then reads everything again, so a
 * difference it reports is a real one.
 */
export async function stable(readDesk, readPage) {
	const before = await readDesk();
	const page = await readPage();
	const after = await readDesk();
	return JSON.stringify(before) === JSON.stringify(after)
		? same(page, after)
		: "changing: Desk changed while the page was read";
}
