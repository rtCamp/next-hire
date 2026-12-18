import { uniqueName } from "../utils/names";

// Filter menu, staffing plan and team helpers of the Jobs page (re-exported by jobsData.js). Nothing here asserts.

/** The Filter menu's fields as the page's endpoint sends them: [{ fieldname, label, kind, fieldtype, operators, ... }]. */
export const filterFields = async (api) => {
	const { body } = await api.callApi("/api/v2/method/next_hire.api.filters.get_filter_meta", {
		params: { doctype: "Job Opening" },
	});
	return body.data.fields;
};

const EXCLUDE_TEST_JOBS = ["job_title", "not like", "%E2E %"];

/**
 * The page's own count for one Filter menu row and Desk's count for the same condition, both
 * limited to the jobs the suite did not make (they change while it runs). Returns { page, desk }.
 */
export const countsForRow = async (api, [field, operator, value]) => {
	const pageCall = await api.callApi("/api/v2/method/next_hire.api.jobs.get_jobs_count", {
		params: {
			exact: 1,
			conditions: [
				[field, operator, value],
				["job_title", "not like", "E2E "],
			],
		},
	});
	if (!pageCall.ok)
		throw new Error(
			`get_jobs_count refused ${field} ${operator} ${value}: ${JSON.stringify(
				pageCall.body
			).slice(0, 200)}`
		);
	const wrap = { like: `%${value}%`, "not like": `%${value}%` };
	const desk = {
		in: [value],
		"not in": [value],
	};
	const condition = [field, operator, wrap[operator] ?? desk[operator] ?? value];
	return {
		page: pageCall.body.data.count,
		desk: await api.getCount("Job Opening", [condition, EXCLUDE_TEST_JOBS]),
	};
};

/** A real value of a field from a job the suite did not make, as text, or null when no job has one. */
export const sampleValue = async (api, fieldname) => {
	const rows = await api.getDocList(
		"Job Opening",
		[
			[fieldname, "is", "set"],
			["job_title", "not like", "%E2E %"],
		],
		{ fields: [fieldname], limit: 30 }
	);
	// A value with a comma cannot go in a list (In, Not In): the menu splits it.
	const value = rows.map((row) => String(row[fieldname])).find((text) => !text.includes(","));
	return value ?? null;
};

/**
 * A new Designation the pickers offer and a submitted Staffing Plan for it (needs the Administrator for the Designation).
 * Both are tracked, so the test's cleanup deletes them. Returns { designation, plan }.
 */
export const submittedPlanFor = async (api, seed, hiring, vacancies) => {
	const designation = uniqueName("Plan designation");
	// custom_enabled is a staging field that the picker's search filters on; another site ignores it.
	await seed.create(
		"Designation",
		{ designation_name: designation, custom_enabled: 1 },
		{ role: "admin" }
	);
	const plan = await hiring.createStaffingPlan({ designation, vacancies, submit: true });
	return { designation, plan };
};

/**
 * For each field of `fieldnames`, takes a real value and compares the page's count with Desk's for every operator that
 * needs a plain value. Returns { compared, mismatches: ["field operator value: page n, Desk m"] }.
 */
export const compareFilterMatrix = async (api, fieldnames) => {
	const mismatches = [];
	let compared = 0;
	for (const field of (await filterFields(api)).filter((item) =>
		fieldnames.includes(item.fieldname)
	)) {
		const value = await sampleValue(api, field.fieldname);
		if (value === null) continue;
		for (const operator of field.operators.filter(
			(item) => !["between", "timespan", "is"].includes(item)
		)) {
			const { page, desk } = await countsForRow(api, [field.fieldname, operator, value]);
			compared += 1;
			if (page !== desk)
				mismatches.push(
					`${field.fieldname} ${operator} ${value}: page ${page}, Desk ${desk}`
				);
		}
	}
	return { compared, mismatches };
};

/** How the page names a team member: "Full Name (manager)" or "(panel)". `names` is `userNames(...)`. */
export const teamLabel = (names, managers, user) =>
	`${names[user] ?? user} (${managers.includes(user) ? "manager" : "panel"})`;

/** The hiring managers (user ids) of every job the role can read, in their order: { jobName: [user] }. One call. */
export const deskManagers = async (api) => {
	const { ok, status, body } = await api.callApi("/api/method/frappe.client.get_list", {
		method: "POST",
		data: {
			doctype: "Job Hiring Manager",
			parent: "Job Opening",
			fields: ["parent", "user"],
			order_by: "idx asc",
			limit_page_length: 0,
		},
	});
	if (!ok)
		throw new Error(
			`Could not list the hiring managers: ${status} ${JSON.stringify(body).slice(0, 200)}`
		);
	const managers = {};
	for (const row of body.message) (managers[row.parent] ??= []).push(row.user);
	return managers;
};
