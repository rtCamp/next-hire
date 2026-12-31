import { expect } from "@playwright/test";
import { uniqueName } from "../utils/names";
import { scaleTimeout } from "../utils/timeouts";
import { siteDate } from "../utils/dateUtils";
import { createAsFirstAllowed } from "./masters";

// Data helpers of the Staffing plans specs: plans with chosen dates and rows, and what Desk
// says about the same plans, so a test can compare the page with Desk. See "BUILDERS" in AUTHORING.md.

// The role that makes plans, whatever role the test runs as.
const HR = "hr-manager";
const PLAN_FIELDS = [
	"name",
	"company",
	"department",
	"from_date",
	"to_date",
	"total_estimated_budget",
	"docstatus",
	"modified",
];
const STATES = ["Draft", "Submitted", "Cancelled"];

/**
 * A Designation the Vacancies row picker lists. The Designation search hides the ones whose `enabled`
 * (or, on an older site, `custom_enabled`) is off, so both are set. A site without a field ignores it.
 */
export const createDesignation = async ({ seed, api }, label = "Plan designation") => {
	const { doc, role } = await createAsFirstAllowed(api, "Designation", {
		designation_name: uniqueName(label),
		enabled: 1,
		custom_enabled: 1,
	});
	seed.track("Designation", doc.name, role, doc.creation);
	return doc.name;
};

/**
 * A Staffing Plan. `from` and `to` are offsets in days from today in the site's time zone.
 * `rows` is `[{ designation, vacancies }]`, else one row with a new Designation. HRMS refuses a
 * second SUBMITTED plan for one designation in overlapping dates, so a plan that is submitted
 * gets its own designation (the default). Returns the plan doc.
 */
export const createPlan = async (
	{ seed, hiring, api },
	{
		name = uniqueName("Staffing plan"),
		from = -30,
		to = 180,
		vacancies = 2,
		rows,
		state = "Draft",
		department,
	} = {}
) => {
	const timeZone = await api.getSiteTimeZone();
	const { company } = await hiring.masters();
	const details = rows ?? [{ designation: await createDesignation({ seed, api }), vacancies }];
	const plan = await seed.create(
		"Staffing Plan",
		{
			__newname: name,
			company,
			department,
			from_date: siteDate(timeZone, from),
			to_date: siteDate(timeZone, to),
			staffing_details: details.map((row) => ({
				designation: row.designation,
				vacancies: row.vacancies,
				number_of_positions: row.vacancies,
				estimated_cost_per_position: 1000,
			})),
		},
		{ role: HR }
	);
	if (state !== "Draft") await seed.submit("Staffing Plan", plan.name, { role: HR });
	if (state === "Cancelled")
		await api.as(HR).callApi("/api/method/frappe.client.cancel", {
			method: "POST",
			data: { doctype: "Staffing Plan", name: plan.name },
		});
	return plan;
};

/** Names `base 01` to `base NN`: Desk lists them newest name first, so a search for `base` is a stable list. */
export const planNames = (base, count) =>
	Array.from({ length: count }, (_, index) => `${base} ${String(index + 1).padStart(2, "0")}`);

/** Plans named `base 01` to `base NN` (draft, one row each, one shared designation: HRMS refuses a second SUBMITTED plan only). */
export const createManyPlans = async (ctx, base, count = 21) => {
	const designation = await createDesignation(ctx);
	const names = planNames(base, count);
	for (const name of names) {
		await createPlan(ctx, { name, rows: [{ designation, vacancies: 1 }] });
	}
	return names;
};

/** The site's today moved by `days`, for a date typed into a form. */
export const dateIn = async (api, days) => siteDate(await api.getSiteTimeZone(), days);

/** The plans named `name` as Desk lists them (an empty list: nothing was saved). */
export const plansNamed = (api, name) =>
	api.getDocList("Staffing Plan", [["name", "=", name]], { fields: ["name", "docstatus"] });

/** Whether Desk lets the role do `kind` ("read", "create", "write", "submit", "cancel", "delete") on the doctype or on one plan. */
export const deskCan = async (api, kind, plan = "", doctype = "Staffing Plan") => {
	const result = await api.callApi("/api/method/frappe.client.has_permission", {
		params: { doctype, docname: plan, perm_type: kind },
	});
	return Boolean(result.body?.message?.has_permission);
};

/** Desk's rights on the doctype for the role of `api`: { read, create, write, submit, cancel, delete }. */
export const deskRights = async (api) => {
	const kinds = ["read", "create", "write", "submit", "cancel", "delete"];
	const answers = await Promise.all(kinds.map((kind) => deskCan(api, kind)));
	return Object.fromEntries(kinds.map((kind, index) => [kind, answers[index]]));
};

/** What the form call says the role may do with one plan (what the dialog offers). */
export const formRights = async (api, plan) => {
	const form = await api.callMethod(
		"next_hire.api.records.get_record_form",
		{ doctype: "Staffing Plan", name: plan },
		{ v2: true, httpMethod: "GET" }
	);
	return {
		write: form.can_write,
		delete: form.can_delete,
		submit: form.can_submit,
		cancel: form.can_cancel,
		docstatus: form.docstatus,
	};
};

const dateText = (iso, withYear = false) => {
	const [year, month, day] = iso.split("-").map(Number);
	return new Date(year, month - 1, day).toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		// The app leaves the year out for the current one, unless the period crosses a year.
		year: withYear || year !== new Date().getFullYear() ? "numeric" : undefined,
	});
};

/** The Period column: both dates with their year when the period crosses a year. */
const periodText = (from, to) => {
	const crosses = from.slice(0, 4) !== to.slice(0, 4);
	return `${dateText(from, crosses)} – ${dateText(to, crosses)}`;
};

/**
 * Desk's rows for the page's list, newest period first as the page sorts them, in the form the
 * page shows them. `search` is the search box: part of the name or of the department.
 */
export const deskPlans = async (api, { filters = [], search, limit = 20, jobs } = {}) => {
	const pattern = `%${(search ?? "").trim()}%`;
	const listed = await api.callApi("/api/method/frappe.client.get_list", {
		params: {
			doctype: "Staffing Plan",
			fields: PLAN_FIELDS,
			filters,
			...(search?.trim()
				? {
						or_filters: [
							["name", "like", pattern],
							["department", "like", pattern],
						],
				  }
				: {}),
			order_by: "to_date desc, name desc",
			limit_page_length: limit,
		},
	});
	if (!listed.ok) throw new Error(`Could not list Staffing Plan: ${listed.status}`);
	const plans = listed.body.message;
	if (!plans.length) return [];
	const names = plans.map((plan) => plan.name);
	// The rows of every plan in one call. A child table is read through its parent.
	const details = await api.callApi("/api/method/frappe.client.get_list", {
		params: {
			doctype: "Staffing Plan Detail",
			parent: "Staffing Plan",
			fields: ["parent", "designation", "vacancies"],
			filters: [["parent", "in", names]],
			order_by: "idx asc",
			limit_page_length: 5000,
		},
	});
	const canReadJobs = jobs ?? (await readsJobs(api));
	const jobRows = canReadJobs
		? await api.getDocList("Job Opening", [["staffing_plan", "in", names]], {
				fields: ["staffing_plan"],
				limit: 5000,
		  })
		: [];
	return plans.map((plan) => {
		const own = details.body.message.filter((row) => row.parent === plan.name);
		return {
			name: plan.name,
			plan: `${plan.name} ${plan.department || plan.company}`,
			period: periodText(plan.from_date, plan.to_date),
			designations: own.map((row) => row.designation).join(", ") || "—",
			positions: String(own.reduce((sum, row) => sum + (row.vacancies || 0), 0)),
			budget: plan.total_estimated_budget
				? Math.round(plan.total_estimated_budget).toLocaleString("en-US")
				: "—",
			jobs: canReadJobs
				? String(jobRows.filter((job) => job.staffing_plan === plan.name).length)
				: "—",
			status: STATES[plan.docstatus],
		};
	});
};

/** True when Desk lets the role read Job Opening (the Jobs column shows "—" when not). */
export const readsJobs = (api) => deskCan(api, "read", "", "Job Opening");

/**
 * Compares the rows the page shows (`StaffingPage.rows()`) with `deskPlans`. Returns "same" or
 * the differences as text, so `expect.poll(...).toBe("same")` shows what differed. The budget
 * ignores the currency code, and Last updated is left out: it changes every minute.
 */
export const diffRows = (shown, desk) => {
	const lines = [];
	const count = Math.max(shown.length, desk.length);
	for (let index = 0; index < count; index += 1) {
		const page = shown[index];
		const expected = desk[index];
		if (!page || !expected) {
			lines.push(
				`#${index + 1}: page ${page?.name ?? "none"}, Desk ${expected?.name ?? "none"}`
			);
			continue;
		}
		const actual = { ...page, budget: page.budget.replace(/^[A-Z]{3} /, "") };
		for (const key of [
			"name",
			"plan",
			"period",
			"designations",
			"positions",
			"budget",
			"jobs",
			"status",
		]) {
			if (actual[key] !== expected[key]) {
				lines.push(
					`${expected.name} ${key}: page "${actual[key]}", Desk "${expected[key]}"`
				);
			}
		}
	}
	return lines.length ? lines.join("\n") : "same";
};

/** Waits until Desk has the plan with this docstatus (0 draft, 1 submitted, 2 cancelled): a save lands a moment after the click. */
export const expectDocstatus = (api, name, docstatus) =>
	expect
		.poll(async () => (await api.getDocument("Staffing Plan", name))?.docstatus, {
			timeout: scaleTimeout(15000),
		})
		.toBe(docstatus);
