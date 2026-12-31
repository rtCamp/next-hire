import { uniqueName } from "../utils/names";
import { deskList } from "../helpers/candidatesListData";

// Seeds, the Filter menu's conditions and small helpers of the Candidates list tests.

// ---- Seeds ----

/**
 * An open job of its own with `count` candidates. Filter the list by this job and every row is
 * yours. `candidate(i)` gives the extra fields of the i-th candidate (name, source, stage ...).
 */
export async function seedJobWithCandidates(
	hiring,
	{ count = 3, title, jobOptions = {}, candidate = () => ({}) } = {}
) {
	const job = await hiring.createJob({ title: title ?? uniqueName("List job"), ...jobOptions });
	const applicants = [];
	for (let i = 0; i < count; i++) {
		applicants.push(await hiring.createApplicant({ job, ...candidate(i) }));
	}
	return { job, applicants };
}

/** A job with no interview stage: only Applied and Offer. */
export async function jobWithoutInterviewStage(hiring) {
	const masters = await hiring.masters();
	const rows = masters.stageRows.filter((row) => !row.interview_type);
	return hiring.createJob({ title: uniqueName("No interview job"), stages: rows });
}

/** The candidate as Desk holds it now. */
export const applicantOf = (api, name) => api.getDocument("Job Applicant", name);

/** Runs `work` over `items`, `size` at a time. The shared site is slow under many calls at once. */
export async function inBatches(items, size, work) {
	// Playwright now and then drops a response of a busy site ("unexpected number of bytes"): that call is sent again.
	const again = async (item) => {
		for (let attempt = 1; ; attempt++) {
			try {
				return await work(item);
			} catch (err) {
				if (
					attempt >= 3 ||
					!/unexpected number of bytes|socket hang up|ECONNRESET/.test(err.message)
				)
					throw err;
			}
		}
	};
	const out = [];
	for (let i = 0; i < items.length; i += size) {
		out.push(...(await Promise.all(items.slice(i, i + size).map(again))));
	}
	return out;
}

// The operators checked for each kind of field, and the real value of one candidate to filter with.
const OPERATORS = {
	text: ["=", "!=", "like"],
	select: ["=", "!="],
	link: ["=", "!="],
	number: ["=", ">=", "<="],
	check: ["="],
};

/**
 * Conditions for the Filter menu's first `limit` fields: [field, operator, value] with a value taken from a real
 * candidate of the list's scope. A field nobody has a value for, a child table field and a date field are left out
 * (a date compares by whole days in the page and by the exact time in Desk).
 */
export async function filterConditions(api, scope, { limit = 80 } = {}) {
	const meta = await api.callMethod(
		"next_hire.api.filters.get_filter_meta",
		{ doctype: "Job Applicant" },
		{ v2: true, httpMethod: "GET" }
	);
	const fields = meta.fields
		.filter((field) => field.fieldname !== "job_title" && !field.fieldname.includes("."))
		.slice(0, limit);
	const sampled = await inBatches(fields, 6, async (field) => {
		const [row] = await deskList(api, "Job Applicant", {
			fields: [field.fieldname],
			filters: [...scope.active, [field.fieldname, "is", "set"]],
			limit: 1,
		});
		return { field, value: row?.[field.fieldname] };
	});
	const conditions = [];
	for (const { field, value } of sampled) {
		if (value === undefined || value === null || value === "") continue;
		const kind = field.kind;
		for (const operator of OPERATORS[kind] ?? []) {
			if (!field.operators.includes(operator)) continue;
			const typed =
				kind === "check"
					? "1"
					: operator === "like"
					? String(value).slice(0, 3)
					: String(value);
			// A text longer than a column or with line breaks makes a poor filter value.
			if (typed.length > 80 || /[\n\r%]/.test(typed)) continue;
			conditions.push([field.fieldname, operator, typed, field.fieldtype]);
		}
	}
	return conditions;
}

/** The Desk filter that means the same as a menu row. */
export const deskFilterOf = ([field, operator, value]) => [
	field,
	operator,
	operator === "like" ? `%${value}%` : value,
];

/**
 * The failed requests of a page without the 404 of a user's missing profile picture. Staging has one
 * (HR User's file is gone), and any row or card that draws that avatar logs it. The list endpoints are not involved.
 */
export const withoutMissingAvatars = (failures) =>
	failures.filter(
		(line) =>
			!/\/private\/files\/.+\.(jpe?g|png)/i.test(line) &&
			!/^console error: Failed to load resource: the server responded with a status of 404/.test(
				line
			)
	);
