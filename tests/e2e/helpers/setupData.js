import { uniqueName } from "../utils/names";

// Other specs import these from here, so they stay available.
export { darkModeIssues, tabThrough } from "./setupDataChecks";

/**
 * The Setup pages, in the sidebar's order (`SETUP_PAGES` in frontend/src/data/setup.ts).
 * `nameField` is the Desk field that holds the record's name, `nameLabel` the textbox
 * of the record dialog and `check` the one thing a person looks at in the list.
 */
export const SETUP_PAGES = [
	{
		key: "branch",
		doctype: "Branch",
		path: "branches",
		nameField: "branch",
		nameLabel: /^Branch \(required\)/,
		check: "the Branch name is the only column",
	},
	{
		key: "skill",
		doctype: "Skill",
		path: "skills",
		nameField: "skill_name",
		nameLabel: /^Skill Name/,
		check: "the Skill name, with Is Group set to No",
	},
	{
		key: "designation",
		doctype: "Designation",
		path: "designations",
		nameField: "designation_name",
		nameLabel: /^Designation \(required\)/,
		check: "the Designation name",
	},
	{
		key: "interview-type",
		doctype: "Interview Type",
		path: "interview-types",
		nameField: "interview_type_name",
		nameLabel: /^Interview Type Name/,
		check: "the Interview Type name and its Evaluation form button",
	},
	{
		key: "interview-question",
		doctype: "Interview Question",
		path: "interview-questions",
		nameField: "question",
		nameLabel: /^Question \(required\)/,
		check: "the question text is the name, with its Skill column",
	},
	{
		key: "pipeline-template",
		doctype: "Interview Pipeline Template",
		path: "pipeline-templates",
		nameField: "template_name",
		nameLabel: /^Template Name \(required\)/,
		check: "the Template Name",
	},
	{
		key: "email-template",
		doctype: "Email Template",
		path: "email-templates",
		nameField: "name",
		nameLabel: /^Name \(required\)/,
		check: "the template name with its Subject column",
	},
	{
		key: "rejection-reason",
		doctype: "Rejection Reason",
		path: "rejection-reasons",
		nameField: "reason",
		nameLabel: /^Reason \(required\)/,
		check: "the Reason with its Talent pool column (No)",
	},
	{
		key: "appointment-group",
		doctype: "Appointment Group",
		path: "appointment-groups",
		nameField: "group_name",
		nameLabel: /^Group Name \(required\)/,
		check: "the group lists as its doctype",
	},
	{
		key: "appointment-availability",
		doctype: "User Appointment Availability",
		path: "appointment-availability",
		nameField: "user",
		nameLabel: null,
		check: "the availability lists as its doctype",
	},
];

/** The Setup page of a doctype or key. */
export const setupPage = (key) => {
	const page = SETUP_PAGES.find((entry) => entry.key === key || entry.doctype === key);
	if (!page) throw new Error(`No Setup page "${key}"`);
	return page;
};

/** The pages whose records a role may create in a test: Designation is read only for HR Manager. */
export const CREATABLE_BY_UI = [
	"branch",
	"skill",
	"designation",
	"interview-type",
	"interview-question",
	"pipeline-template",
	"email-template",
	"rejection-reason",
];

/** The eight Setup pages a record can be made on from the README's list (no Appointment pages). */
export const CORE_PAGES = SETUP_PAGES.filter((entry) => !entry.key.startsWith("appointment"));

/** Whether the site has frappe_appointment: the two Appointment pages of Setup exist only then. */
export const appointmentInstalled = async (api) =>
	(
		await api.callApi("/api/method/frappe.client.get_count", {
			params: { doctype: "Appointment Group" },
		})
	).ok;

/** The Setup pages this site has: all of them, or without the two Appointment pages. */
export const setupPagesOf = async (api) =>
	(await appointmentInstalled(api)) ? SETUP_PAGES : CORE_PAGES;

/** The doc to insert for a plain record. A pipeline template needs `stage` (an Interview Stage name). */
export const recordPayload = (key, name, { stage } = {}) => {
	switch (key) {
		case "branch":
			return { branch: name };
		case "skill":
			return { skill_name: name };
		case "designation":
			return { designation_name: name };
		case "interview-type":
			return { interview_type_name: name };
		case "interview-question":
			return { question: name };
		case "pipeline-template":
			return { template_name: name, stages: [{ stage }] };
		case "email-template":
			return { name, subject: `${name} subject`, response: "<p>E2E body</p>" };
		case "rejection-reason":
			return { reason: name };
		default:
			throw new Error(`No payload for "${key}"`);
	}
};

/**
 * Creates one record of a Setup page through the API and returns it ({ name, doctype }).
 * The seeder deletes it when the test ends. `role` is the role that creates it (the
 * default is the project's role: pass "admin" for a record that role may not create).
 */
export const seedRecord = async (seed, key, label, { role } = {}) => {
	const page = setupPage(key);
	const name = uniqueName(label ?? page.doctype);
	const options = role ? { role } : {};
	let stage;
	if (key === "pipeline-template") {
		// A template needs a stage. It is made first, so it is deleted last.
		stage = (
			await seed.create("Interview Stage", { stage_name: uniqueName("Stage") }, options)
		).name;
	}
	const doc = await seed.create(page.doctype, recordPayload(key, name, { stage }), options);
	return { name: doc.name, doctype: page.doctype, stage };
};

/** Desk's order for a Setup list sort, as the page sorts it (ties by ID in the same direction). */
export const deskOrder = (sort, order) => `${sort} ${order}, name ${order}`;

/**
 * The failures of `trackRequests` without the console line frappe-ui logs when the app
 * replaces a request that is still running (a new search or a refresh while one loads).
 * Typing in the search box does this on purpose, so it is not a failed request. Chrome words the
 * message two ways, by version: "signal is aborted" and "The user aborted a request".
 */
export const withoutAborts = (failures) =>
	failures.filter(
		(line) => !/AbortError: (signal is aborted|The user aborted a request)/.test(line)
	);

/**
 * Compares the first rows a list shows with Desk's order for the same sort. Returns "same",
 * or both lists as text, so `expect.poll(...).toBe("same")` shows what differed. Both sides
 * are read on every call, so a list that is still loading or changing settles by itself.
 */
export const orderDiff = async (setup, api, sort, order, limit = 20) => {
	const desk = (
		await api.getDocList(setup.entity.doctype, [], {
			orderBy: deskOrder(sort, order),
			limit,
		})
	).map((row) => row.name);
	const shown = (await setup.names()).slice(0, limit);
	return shown.join("\n") === desk.join("\n")
		? "same"
		: `page:\n${shown.join("\n")}\ndesk:\n${desk.join("\n")}`;
};

/**
 * What a role may do with a doctype in Desk, from frappe.client.has_permission: an object
 * with one key per kind asked for ("read", "create", "write", "delete").
 */
export const deskRights = async (api, doctype, kinds = ["create", "delete"]) => {
	const rights = {};
	for (const kind of kinds) {
		const result = await api.callApi("/api/method/frappe.client.has_permission", {
			params: { doctype, docname: "", perm_type: kind },
		});
		rights[kind] = Boolean(result.body?.message?.has_permission);
	}
	return rights;
};

/** Desk's count of records whose name has `text` in it (Desk's name search). */
export const nameSearchCount = (api, doctype, text) =>
	api.getCount(doctype, [["name", "like", `%${text}%`]]);

// The standard fields Desk's list filter offers on every doctype.
const STANDARD_FILTER_FIELDS = [
	"Assigned To",
	"Created By",
	"Created On",
	"ID",
	"Index",
	"Last Updated By",
	"Last Updated On",
	"Liked By",
	"Tags",
];
const NO_FILTER_TYPES = [
	"Section Break",
	"Column Break",
	"Tab Break",
	"HTML",
	"Button",
	"Fold",
	"Heading",
	"Image",
	"Table",
	"Table MultiSelect",
];

/** The labels the Filter menu offers on a doctype without child tables: Name first, then A to Z. */
export const deskFilterFields = async (api, doctype) => {
	const result = await api.callApi("/api/method/frappe.desk.form.load.getdoctype", {
		params: { doctype },
	});
	const meta = result.body.docs.find((doc) => doc.name === doctype);
	const own = meta.fields
		.filter((field) => field.label && !NO_FILTER_TYPES.includes(field.fieldtype))
		.map((field) => field.label);
	return ["Name", ...[...STANDARD_FILTER_FIELDS, ...own].sort()];
};

/** A value of `field` that a record holds and that has no comma or percent sign, else a placeholder. */
export const existingValue = async (api, doctype, field) => {
	const rows = await api.getDocList(doctype, [[field, "is", "set"]], {
		fields: [field],
		limit: 50,
	});
	const found = rows.map((row) => String(row[field])).find((value) => !/[,%]/.test(value));
	return found ?? "E2E none";
};

/** The pages of Setup a role may read in Desk, and the ones it may not (two lists of entries). */
export const splitByRead = async (api) => {
	const read = [];
	const refused = [];
	for (const entry of await setupPagesOf(api)) {
		const rights = await deskRights(api, entry.doctype, ["read"]);
		(rights.read ? read : refused).push(entry);
	}
	return { read, refused };
};

/**
 * The failures of `trackRequests` without a 404 for an uploaded image (a user photo whose file is
 * gone, as HR User's on the shared site) and the console line the browser logs for it. Any other
 * failed request stays. It is a data problem of the site, not of the page.
 */
export const withoutMissingImages = (failures) => {
	const images = failures.filter((line) =>
		/^404 GET \S+\/files\/\S+\.(jpe?g|png|gif|webp)$/i.test(line)
	);
	let consoleLines = images.length;
	return failures.filter((line) => {
		if (images.includes(line)) return false;
		if (consoleLines && /^console error: Failed to load resource: .* 404/.test(line)) {
			consoleLines -= 1;
			return false;
		}
		return true;
	});
};
