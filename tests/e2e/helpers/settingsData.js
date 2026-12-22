import { expect } from "@playwright/test";

/** The Next Hire Settings fields the General, Jobs, Interviews and Offers tabs edit (SETTINGS_FIELDS in api/settings.py). */
export const SETTINGS_FIELDS = [
	"fresh_days",
	"offer_expiry_days",
	"offer_reminder_template",
	"default_rejection_reason",
	"email_account",
	"stage_email_mode",
	"closed_statuses",
	"hiring_manager_role",
	"default_pipeline_template",
	"interview_day_start",
	"interview_day_end",
	"slot_interval",
	"feedback_alerts",
	"assignment_stage",
	"assignment_status",
	"careers_site_url",
	"careers_job_path",
	"referral_parameter",
];

const SINGLE = "Next Hire Settings";

/** The Next Hire Settings values the dialog edits, as Desk holds them. */
export const readSettings = async (api, fields = SETTINGS_FIELDS) => {
	const doc = await api.getDocument(SINGLE, SINGLE);
	return Object.fromEntries(fields.map((field) => [field, doc[field] ?? null]));
};

/** A Single doctype of Desk, or null when the role may not read it. */
const readSingle = async (api, doctype) => {
	const result = await api.callApi(
		`/api/resource/${encodeURIComponent(doctype)}/${encodeURIComponent(doctype)}`
	);
	return result.ok ? result.body.data : null;
};

/** Everything the dialog shows, from Desk: Next Hire Settings, HR Settings, the stages and the funnel. */
export const deskSettings = async (api) => ({
	settings: await readSingle(api, SINGLE),
	hr: await readSingle(api, "HR Settings"),
	funnel: await readSingle(api, "Recruitment Funnel"),
	stages: await api.getDocList("Interview Stage", [], {
		fields: ["name", "description"],
		orderBy: "creation asc, name asc",
		limit: 500,
	}),
});

// What an empty link or time shows in the Settings tabs.
const EMPTY_TEXT = [
	"Not set",
	"No template",
	"The site's default",
	"Every desk user",
	"No assignment stage",
	"None",
];
const noPlaceholder = (text) => (EMPTY_TEXT.includes(text) ? "" : text);
const hhmm = (value, fallback) => (value ? String(value).slice(0, 5) : fallback);

/** The General values as the dialog should show them, from Desk's records. */
export const expectedGeneral = ({ settings, hr }) => ({
	fresh_days: String(settings.fresh_days ?? ""),
	stage_email_mode: settings.stage_email_mode || "Ask before sending",
	closed: new Set([
		"Accepted",
		"Rejected",
		...(settings.closed_statuses ?? "").split("\n").filter(Boolean),
	]).size,
	offer_expiry_days: String(settings.offer_expiry_days ?? ""),
	offer_reminder_template: settings.offer_reminder_template ?? "",
	email_account: settings.email_account ?? "",
	default_rejection_reason: settings.default_rejection_reason ?? "",
	interview_day_start: hhmm(settings.interview_day_start, "09:00"),
	interview_day_end: hhmm(settings.interview_day_end, "19:00"),
	slot_interval: `${settings.slot_interval || "30"} minutes`,
	hiring_manager_role: settings.hiring_manager_role ?? "",
	default_pipeline_template: settings.default_pipeline_template ?? "",
	assignment_stage: settings.assignment_stage ?? "",
	careers_site_url: settings.careers_site_url ?? "",
	feedback_alerts: Boolean(settings.feedback_alerts),
	interview_reminder: hr ? Boolean(hr.send_interview_reminder) : null,
	feedback_reminder: hr ? Boolean(hr.send_interview_feedback_reminder) : null,
});

/**
 * What the Settings tabs show now (General, Jobs, Interviews, Offers), in the same shape as
 * `expectedGeneral`. It opens each tab in turn and ends on General. An app that no longer has the
 * "Hiring manager role" field has nothing to show for it, so `expected` stands in for that one value.
 */
export const shownGeneral = async (settings, expected) => {
	const link = async (panel, name) =>
		noPlaceholder(await panel.getByRole("button", { name }).first().innerText());
	const optionalSwitch = async (panel, name) => {
		const toggle = panel.getByRole("switch", { name });
		return (await toggle.count()) ? await toggle.isChecked() : null;
	};

	await settings.openTab("General");
	const general = settings.panel("General");
	const closed = await general.getByRole("button", { name: /^Closed statuses/ }).innerText();
	const shown = {
		fresh_days: await settings.newFor.inputValue(),
		stage_email_mode: await settings.stageEmails.innerText(),
		closed: Number(closed.match(/^(\d+) selected$/)?.[1] ?? 0),
		email_account: await link(general, /^Outgoing email account/),
		default_rejection_reason: await link(general, /^Default rejection reason/),
	};

	await settings.openTab("Jobs");
	const jobs = settings.panel("Jobs");
	const hasHiringRole = await jobs.getByRole("button", { name: /^Hiring manager role/ }).count();
	Object.assign(shown, {
		hiring_manager_role: hasHiringRole
			? await link(jobs, /^Hiring manager role/)
			: expected.hiring_manager_role,
		default_pipeline_template: await link(jobs, /^Default pipeline template/),
		assignment_stage: await link(jobs, /^Assignment stage/),
		careers_site_url: await jobs
			.getByRole("textbox", { name: /^Careers site URL/ })
			.inputValue(),
	});

	await settings.openTab("Interviews");
	const interviews = settings.panel("Interviews");
	Object.assign(shown, {
		interview_day_start: await settings.dayStarts.inputValue(),
		interview_day_end: await settings.dayEnds.inputValue(),
		slot_interval: await settings.slotInterval.innerText(),
		feedback_alerts: await interviews
			.getByRole("switch", { name: "Feedback alerts" })
			.isChecked(),
		interview_reminder: await optionalSwitch(interviews, "Interview reminder"),
		feedback_reminder: await optionalSwitch(interviews, "Feedback reminder"),
	});

	await settings.openTab("Offers");
	const offers = settings.panel("Offers");
	Object.assign(shown, {
		offer_expiry_days: await settings.offerExpiry.inputValue(),
		offer_reminder_template: await link(offers, /^Offer reminder template/),
	});

	await settings.openTab("General");
	return shown;
};

/**
 * Puts Next Hire Settings back to `original` through the API and reads it again. Run it in a
 * `finally`, so a test that changed Settings restores them even when it fails.
 */
export const restoreSettings = async (api, original) => {
	await api.updateDocument(SINGLE, SINGLE, original);
	expect(await readSettings(api, Object.keys(original)), "Settings were not restored").toEqual(
		original
	);
};

/** The tabs the dialog should list for a role, from what Desk lets it read (the order of AppSettings.vue). */
/** The tabs a role sees. `notifications` is false on an app that no longer has a Notifications tab. */
export const expectedTabs = async (api, { notifications = true } = {}) => {
	const reads = async (doctype) => {
		const result = await api.callApi("/api/method/frappe.client.has_permission", {
			params: { doctype, docname: "", perm_type: "read" },
		});
		return Boolean(result.body?.message?.has_permission);
	};
	const workspace = await reads("Next Hire Settings");
	const stages = workspace && (await reads("Interview Stage"));
	const funnel = workspace && (await reads("Recruitment Funnel"));
	return [
		"Profile",
		...(notifications ? ["Notifications"] : []),
		...(workspace ? ["General", "Jobs", "Interviews", "Offers"] : []),
		...(stages ? ["Hiring stages"] : []),
		...(funnel ? ["Recruitment funnel"] : []),
		...(workspace ? ["Match scoring"] : []),
		"Integrations",
	];
};

/** The "New" count the Jobs list shows for a job (get_jobs), which follows New for (working days). */
export const jobNewCount = async (api, job) => {
	const result = await api.callMethod(
		"next_hire.api.jobs.get_jobs",
		{ search: job.job_title },
		{ v2: true, httpMethod: "GET" }
	);
	return result.rows.find((row) => row.name === job.name).new;
};

/**
 * The days an offer has left (Offers in flight, get_offers), null when offers do not expire.
 * The card lists the oldest offers first, so the test makes its offer very old (see OLD_OFFER_DAY).
 */
export const offerExpiresIn = async (api, offer) => {
	const result = await api.callMethod(
		"next_hire.api.home.get_offers",
		{ limit: 10 },
		{ v2: true, httpMethod: "GET" }
	);
	return result.rows.find((row) => row.name === offer.name).expires_in;
};

/** The funnel steps of Desk as plain rows, for a comparison and for restoring them. */
export const funnelRows = async (api) => {
	const doc = await api.getDocument("Recruitment Funnel", "Recruitment Funnel");
	return doc.steps.map((step) => ({ step_name: step.step_name, stages: step.stages }));
};

/** Puts the funnel steps back (the table is replaced by the rows given) and reads it again. */
export const restoreFunnel = async (api, rows) => {
	await api.updateDocument("Recruitment Funnel", "Recruitment Funnel", { steps: rows });
	expect(await funnelRows(api), "The funnel was not restored").toEqual(rows);
};

/** The Interview Stage names and descriptions of Desk, in the order they were added. */
export const stageRowsOfDesk = (api) =>
	api.getDocList("Interview Stage", [], {
		fields: ["name", "description"],
		orderBy: "creation asc, name asc",
		limit: 500,
	});

/** The offer date (days from today) that puts a test offer first in Offers in flight. */
export const OLD_OFFER_DAY = -300;
