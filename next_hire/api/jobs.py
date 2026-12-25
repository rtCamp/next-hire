"""Jobs page endpoints. The Home jobs card uses `get_jobs` too.

A job's state is the stock Job Opening status: Open or Closed, and with job approval on
(job_approval.py) also Draft and Approved.
"""

from collections import Counter, defaultdict
from datetime import timedelta

import frappe
from frappe import _
from frappe.query_builder import Case, Criterion, CustomFunction, Order
from frappe.query_builder import functions as fn
from frappe.utils import cint, flt, getdate, now_datetime, today
from frappe.utils.html_utils import sanitize_html

from next_hire.api.people import people_by_email
from next_hire.utils import (
	COUNT,
	MAX_LIST_ROWS,
	NOT_CANCELLED,
	STAGES_FIELD,
	SUBMITTED,
	active_statuses,
	applicant_statuses,
	as_list,
	check_modified,
	check_read,
	count,
	designations_of,
	field_filters,
	in_open_jobs,
	job_approval,
	like_pattern,
	list_count,
	merge_rows,
	number_format,
	opened_on,
	page_size,
	paged,
	plain_text,
	posted_on,
	renamed_job,
	submitted_feedback,
	table_rows,
	user_info,
)
from next_hire.utils.constants import (
	APPLICATION_FORM_FIELD,
	DESIGNATION,
	HIRING_MANAGERS_FIELD,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_DETAIL,
	INTERVIEW_PIPELINE_TEMPLATE,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	JOB_APPLICANT_HIRED,
	JOB_HIRING_MANAGER,
	JOB_OFFER,
	JOB_OFFER_AWAITING,
	JOB_OFFER_CANCELLED,
	JOB_OPENING,
	JOB_OPENING_APPROVED,
	JOB_OPENING_CLOSED,
	JOB_OPENING_DRAFT,
	JOB_OPENING_OPEN,
	JOB_OPENING_STAGE,
	REQUIRED_SKILLS_FIELD,
	USER,
	VERSION,
)
from next_hire.utils.matching import designation_skills, job_skills
from next_hire.utils.pipeline import STAGE_COLUMNS, job_stages, split_emails
from next_hire.utils.referrals import careers_links
from next_hire.utils.settings import closed_statuses, fresh_since, get_settings

STATE_STATUS = {
	"open": JOB_OPENING_OPEN,
	"closed": JOB_OPENING_CLOSED,
	"draft": JOB_OPENING_DRAFT,
	"approved": JOB_OPENING_APPROVED,
}
JOB_STATES = {status: state for state, status in STATE_STATUS.items()}
# The states the bulk action sets.
BULK_STATES = ("open", "closed")
STATE_SAVEPOINT = "next_hire_set_state"
UNDO_DATE_FIELDS = ("closes_on", "custom_nh_opened_on")
SORTS = ("days_open", "newest", "title", "openings", "priority", "last_updated")
ORDERS = {"asc": Order.asc, "desc": Order.desc}
# Priority sorts by rank, not by name. A job without a priority ranks lowest.
PRIORITY_RANK = {"Low": 1, "Medium": 2, "High": 3, "Urgent": 4}
MAX_BULK_JOBS = 100
DateDiff = CustomFunction("DATEDIFF", ["end", "start"])
Greatest = CustomFunction("GREATEST", ["first", "second"])


def _days_between(start, end):
	"""Whole days from `start` to `end`, both dates. MariaDB has DATEDIFF. PostgreSQL
	has none, but subtracting two dates gives the days."""
	if frappe.db.db_type == "postgres":
		return end - start
	return DateDiff(end, start)


JOB_FIELDS = [
	"name",
	"job_title",
	"status",
	"department",
	"location",
	"employment_type",
	"vacancies",
	"posted_on",
	"custom_nh_opened_on",
	"creation",
	"closed_on",
	"modified",
	"custom_nh_priority",
	"custom_nh_work_mode",
	"custom_nh_job_type",
]


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_summary() -> dict:
	"""Jobs per state for the tabs, and the openings of open jobs. It reads Job Opening
	only, so it is fast. The candidate numbers of the subtitle are in `get_candidate_totals`."""
	check_read(JOB_OPENING)
	tabs = Counter()
	for row in frappe.get_list(JOB_OPENING, fields=["status", COUNT], group_by="status", order_by=None):
		tabs["all"] += row.count
		tabs[_state(row)] += row.count

	vacancies = frappe.get_list(
		JOB_OPENING, fields=["vacancies"], filters=[["status", "=", JOB_OPENING_OPEN]], order_by=None
	)
	return {
		"tabs": {state: tabs.get(state, 0) for state in ("all", *STATE_STATUS)},
		"openings": sum(cint(job.vacancies) for job in vacancies),
		"approval": job_approval.enabled(),
	}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_candidate_totals() -> dict:
	"""Filled and active candidates of all open jobs, for the page subtitle.

	It counts applicants, so it is the slow part of the subtitle. The page asks for it
	after the jobs list has loaded. The numbers are None when the user cannot read Job
	Applicant.
	"""
	check_read(JOB_OPENING)
	if not frappe.has_permission(JOB_APPLICANT, "read"):
		return {"filled": None, "active": None}
	counts = Counter(
		{
			row.status: cint(row.count)
			for row in frappe.get_list(
				JOB_APPLICANT,
				fields=["status", COUNT],
				filters=[in_open_jobs(JOB_APPLICANT)],
				group_by="status",
				order_by=None,
			)
		}
	)
	return {"filled": counts.get(JOB_APPLICANT_HIRED, 0), "active": _active(counts)}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_jobs(
	state: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	conditions: str | list | None = None,
	designation: str | list | None = None,
	sort: str = "last_updated",
	order: str = "desc",
	limit: int = 20,
	offset: int = 0,
) -> dict:
	"""One page of jobs with their candidates per status.

	The candidate numbers are None when the user cannot read the doctype they count:
	Job Applicant (status counts, filled, new, last activity), Interview and Job Offer.
	"""
	check_read(JOB_OPENING)
	page = job_page(
		state,
		search,
		department,
		conditions,
		designation,
		sort,
		order,
		offset,
		page_size(limit, MAX_LIST_ROWS),
	)
	return {**page, "statuses": active_statuses(), "departments": _departments()}


def job_page(
	state: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	conditions: str | list | None = None,
	designation: str | list | None = None,
	sort: str = "last_updated",
	order: str = "desc",
	offset: int = 0,
	limit: int = 20,
) -> dict:
	"""One page of the list, as `get_jobs` and Export read it."""
	if sort not in SORTS:
		frappe.throw(_("Unknown sort: {0}").format(sort))
	if order not in ORDERS:
		frappe.throw(_("Unknown order: {0}").format(order))

	filters = _filters(state, search, department, conditions, designation)
	current = getdate(today())
	# One row more than the page tells whether a next page exists, without a COUNT.
	page = _page(filters, sort, ORDERS[order], current, limit + 1, max(cint(offset), 0))
	page = paged(page, limit)
	for job in page["rows"]:
		job.days_open = _days_open(job, current)
	return {**page, "rows": _rows(page["rows"])}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_jobs_count(
	state: str | None = None,
	search: str | None = None,
	department: str | list | None = None,
	conditions: str | list | None = None,
	exact: bool = False,
	designation: str | list | None = None,
) -> dict:
	"""The number of jobs that `get_jobs` lists with the same filters. See `list_count`."""
	check_read(JOB_OPENING)
	return list_count(JOB_OPENING, _filters(state, search, department, conditions, designation), exact=exact)


@frappe.whitelist(methods=["POST"])
def set_state(names: str | list, state: str, restore: str | dict | None = None) -> dict:
	"""Open or close several jobs, for the bulk action on the Jobs page.

	Each job is saved as a document, so its write permission, validation and hooks
	apply. A job that fails is reported and the others are still saved. `dates` holds
	the dates of each closed job, and the status and dates each opened or reopened job had;
	Undo sends them back as `restore` to put the job as it was.
	"""
	restore = (frappe.parse_json(restore) if isinstance(restore, str) else restore) or {}
	if state not in BULK_STATES:
		frappe.throw(_("Unknown job state: {0}").format(state))
	names = frappe.parse_json(names) if isinstance(names, str) else names
	names = list(dict.fromkeys(names or []))
	if len(names) > MAX_BULK_JOBS:
		frappe.throw(_("Change at most {0} jobs at a time").format(MAX_BULK_JOBS))

	approval = job_approval.enabled()
	changed, failed, dates = [], [], {}
	commit_callbacks = (frappe.db.before_commit, frappe.db.after_commit)
	for name in names:
		frappe.db.savepoint(STATE_SAVEPOINT)
		queued = [len(callbacks) for callbacks in commit_callbacks]
		try:
			doc = frappe.get_doc(JOB_OPENING, name)
			status = STATE_STATUS[state]
			kept = restore.get(name) if isinstance(restore.get(name), dict) else None
			if approval and status == JOB_OPENING_OPEN and doc.status == JOB_OPENING_CLOSED:
				# With job approval a reopened job waits for approval again.
				status = JOB_OPENING_DRAFT
			# A job already in the state is not counted, so Undo leaves it as it was.
			if doc.status == status:
				continue
			before = {field: str(doc.get(field)) if doc.get(field) else None for field in UNDO_DATE_FIELDS}
			old, closed_on = doc.status, str(doc.closed_on) if doc.closed_on else None
			if status == JOB_OPENING_CLOSED and kept and kept.get("status"):
				if kept["status"] in job_approval.WAITING:
					status = kept["status"]
				doc.custom_nh_opened_on = kept.get("custom_nh_opened_on")
				doc.closed_on = kept.get("closed_on")
			doc.status = status
			if status == JOB_OPENING_OPEN and kept:
				doc.closes_on = kept.get("closes_on")
				doc.flags.opened_on = kept.get("custom_nh_opened_on")
			doc.save()
			changed.append(name)
			dates[name] = {**before, "status": old, "closed_on": closed_on}
		except Exception as error:
			frappe.db.rollback(save_point=STATE_SAVEPOINT)
			# A savepoint rollback keeps the commit callbacks, so drop the ones this job added.
			for callbacks, count in zip(commit_callbacks, queued, strict=True):
				callbacks.truncate(count)
			frappe.clear_last_message()
			failed.append({"name": name, "error": str(error) or type(error).__name__})
	return {"changed": changed, "failed": failed, "dates": dates}


DETAIL_FIELDS = [
	*JOB_FIELDS,
	"designation",
	"company",
	"closes_on",
	"currency",
	"lower_range",
	"upper_range",
	"salary_per",
	"staffing_plan",
	"planned_vacancies",
	"route",
	"description",
	"custom_nh_summary",
	"custom_nh_benefits",
	"custom_nh_assignment_required",
	"custom_nh_assignment_instructions",
	"custom_nh_assignment_link",
	"custom_nh_assignment_days",
	"owner",
]


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_job(name: str) -> dict:
	"""One job for the Job page: its fields and the numbers of its summary strip.

	The candidate numbers are None when the user cannot read the doctype they count.
	A renamed job is found under its new name (see `utils.renamed_job`); its `name` then
	differs from the one asked for, and the page moves to the new address.
	"""
	name = renamed_job(name)
	frappe.has_permission(JOB_OPENING, "read", doc=name, throw=True)
	job = frappe.db.get_value(JOB_OPENING, name, DETAIL_FIELDS, as_dict=True)
	if not job:
		frappe.throw(_("Job Opening {0} not found").format(name), frappe.DoesNotExistError)

	current = getdate(today())
	job.days_open = _days_open(job, current)
	careers = careers_links(job.name, job.route)
	return {
		**{
			field: job[field]
			for field in DETAIL_FIELDS
			if field != "modified" and not field.startswith("custom_nh_")
		},
		"work_mode": job.custom_nh_work_mode or None,
		"job_type": job.custom_nh_job_type or None,
		"title": job.job_title,
		"state": _state(job),
		"priority": job.custom_nh_priority or None,
		"hiring_managers": list(hiring_managers([name]).get(name, [])),
		"required_skills": job_skills(name),
		"posted_on": posted_on(job),
		"opened_on": opened_on(job) if job.status == JOB_OPENING_OPEN or job.custom_nh_opened_on else None,
		"days_open": job.days_open,
		"vacancies": cint(job.vacancies),
		"salary_format": number_format(job.currency),
		# The page shows the description as HTML, so it is cleaned the same way Frappe
		# cleans user HTML: scripts, event handlers and unsafe links are removed.
		"description": sanitize_html(job.description or "") or None,
		# `summary` is the numbers strip; this is the job's own short text.
		"short_summary": job.custom_nh_summary or None,
		"benefits": sanitize_html(job.custom_nh_benefits or "") or None,
		"assignment": {
			"required": bool(cint(job.custom_nh_assignment_required)),
			"instructions": sanitize_html(job.custom_nh_assignment_instructions or "") or None,
			"link": job.custom_nh_assignment_link or None,
			"days": cint(job.custom_nh_assignment_days) or None,
		},
		"application_form": frappe.get_all(
			APPLICATION_FORM_FIELD,
			fields=["label", "fieldtype", "required"],
			filters={"parent": name, "parenttype": JOB_OPENING, "parentfield": "custom_nh_application_form"},
			order_by="idx asc",
		),
		"summary": _job_summary(name, current),
		"careers": careers if careers["url"] else None,
		"can_write": bool(frappe.has_permission(JOB_OPENING, "write", doc=name)),
		# None while job approval is off.
		"approval": job_approval.approval_info(job),
	}


@frappe.whitelist(methods=["POST"])
def decide_job(name: str, decision: str, note: str | None = None) -> dict:
	"""Approve, send back or reject a Draft job (job approval). Send back and reject need a
	note. The job is saved as a document, so its write permission applies."""
	doc = frappe.get_doc(JOB_OPENING, renamed_job(name))
	doc.check_permission("write")
	job_approval.decide(doc, decision, note)
	return {"status": doc.status}


@frappe.whitelist(methods=["POST"])
def confirm_job_needed(name: str) -> dict:
	"""Confirm that an open job is still needed, after the still-needed reminder."""
	doc = frappe.get_doc(JOB_OPENING, renamed_job(name))
	doc.check_permission("write")
	job_approval.confirm_still_needed(doc)
	return {"status": doc.status}


@frappe.whitelist(methods=["POST"])
def ask_job_approval(name: str) -> dict:
	"""Send a job that was sent back for approval again."""
	doc = frappe.get_doc(JOB_OPENING, renamed_job(name))
	doc.check_permission("write")
	job_approval.ask_again(doc)
	return {"status": doc.status}


# The fields the job form shows, in its order. `custom_nh_stages` is the Stages tab.
FORM_FIELDS = (
	"job_title",
	"status",
	"designation",
	"department",
	"location",
	"custom_nh_work_mode",
	"employment_type",
	"custom_nh_job_type",
	"vacancies",
	"staffing_plan",
	"closes_on",
	"custom_nh_priority",
	HIRING_MANAGERS_FIELD,
	REQUIRED_SKILLS_FIELD,
	"currency",
	"lower_range",
	"upper_range",
	"salary_per",
	"publish_salary_range",
	"custom_nh_summary",
	"description",
	"custom_nh_benefits",
	"custom_nh_pipeline_template",
	STAGES_FIELD,
	"custom_nh_reminder_email_template",
	"custom_nh_application_form",
	"custom_nh_assignment_required",
	"custom_nh_assignment_instructions",
	"custom_nh_assignment_link",
	"custom_nh_assignment_days",
)
HTML_FIELDS = ("description", "custom_nh_benefits", "custom_nh_assignment_instructions")
PLAIN_TEXT_TYPES = ("Data", "Small Text", "Text", "Long Text")
APPLICATION_FORM = "custom_nh_application_form"
# Question cells kept as typed: "< 1 year" is an option and "(?<year>...)" a pattern, not tags.
RAW_COLUMNS = ("options", "pattern")
QUESTION_FIELDS = (
	"label",
	"fieldtype",
	"required",
	"placeholder",
	"options",
	"description",
	"pattern",
	"link_doctype",
	"applicant_field",
	"read_only",
)

TABLES = {
	STAGES_FIELD: STAGE_COLUMNS,
	APPLICATION_FORM: QUESTION_FIELDS,
	HIRING_MANAGERS_FIELD: ("user",),
	REQUIRED_SKILLS_FIELD: ("skill",),
}
# Field types the form can draw for a required field a site adds (for example a required
# excerpt), and the Job Applicant field types an application answer can be saved to.
INPUT_FIELD_TYPES = (
	"Data",
	"Small Text",
	"Text",
	"Long Text",
	"Int",
	"Float",
	"Select",
	"Link",
	"Date",
	"Check",
)
# Fields the form never shows or sets itself: the server or another flow sets them.
# HRMS sets and clears closed_on when the status changes.
SKIPPED_FIELDS = ("company", "route", "posted_on", "closed_on")
# Fields a copy starts without: the new job gets its own dates, route, requisition and
# assignment link. A Closes On copied from an old job would be past, and HRMS closes
# such a job overnight.
NOT_COPIED = (
	"route",
	"posted_on",
	"closes_on",
	"closed_on",
	"job_requisition",
	"staffing_plan",
	"planned_vacancies",
	"custom_nh_assignment_link",
)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_job_form(name: str | None = None, copy_from: str | None = None) -> dict:
	"""Values and field settings of the job form, for `name`, a copy of `copy_from`, or a new job.
	`extra` lists required fields a site adds. `missing_tables` lists required tables the form
	cannot fill."""
	name = renamed_job(name) if name else None
	doc, source = _form_source(name, copy_from)
	meta = frappe.get_meta(JOB_OPENING)

	fields = {}
	for fieldname in FORM_FIELDS:
		df = meta.get_field(fieldname)
		if df and not df.hidden and doc.has_permlevel_access_to(fieldname, df):
			fields[fieldname] = _field(doc, df)
	extra = [
		{**_field(doc, df), "fieldname": df.fieldname, "fieldtype": df.fieldtype, "doctype": df.options}
		for df in meta.fields
		if df.reqd
		and not df.hidden
		and df.fieldtype in INPUT_FIELD_TYPES
		and df.fieldname not in FORM_FIELDS
		and df.fieldname not in SKIPPED_FIELDS
		and doc.has_permlevel_access_to(df.fieldname, df)
	]
	missing_tables = [
		_(df.label)
		for df in meta.fields
		if df.reqd
		and df.fieldtype in ("Table", "Table MultiSelect")
		and df.fieldname not in FORM_FIELDS
		and not source.get(df.fieldname)
	]

	approval = job_approval.enabled()
	if approval and "status" in fields:
		# The approval actions on the Job page change the status, not the form.
		fields["status"]["read_only"] = True
	return {
		"values": _form_values(source, fields, extra, name, copy_from, approval),
		"fields": fields,
		"extra": extra,
		"missing_tables": missing_tables,
		"applicant_fields": _applicant_fields() if APPLICATION_FORM in fields else [],
		"company": doc.company,
		"modified": str(doc.modified) if name else None,
		"hiring_managers": user_info(row.user for row in source.get(HIRING_MANAGERS_FIELD) or []),
		"job_approval": approval,
	}


def _form_source(name: str | None, copy_from: str | None) -> tuple:
	"""The job the form edits, or a new one, and the job its values come from: the same
	job, or `copy_from` for a copy."""
	if name:
		frappe.has_permission(JOB_OPENING, "write", doc=name, throw=True)
		doc = source = frappe.get_doc(JOB_OPENING, name)
	else:
		frappe.has_permission(JOB_OPENING, "create", throw=True)
		doc = source = frappe.new_doc(JOB_OPENING)
		doc.company = frappe.defaults.get_user_default("Company")
		if copy_from:
			frappe.has_permission(JOB_OPENING, "read", doc=copy_from, throw=True)
			source = frappe.get_doc(JOB_OPENING, copy_from)
			doc.company = source.company
	source.apply_fieldlevel_read_permissions()
	return doc, source


def _form_values(
	source, fields: dict, extra: list[dict], name: str | None, copy_from: str | None, approval: bool
) -> dict:
	values = {fieldname: source.get(fieldname) for fieldname in fields if fieldname not in TABLES}
	values.update({row["fieldname"]: source.get(row["fieldname"]) for row in extra})
	if not name and "status" in values:
		# A new job starts open, even a copy of a closed one. HR can pick Closed. With job
		# approval it starts as Draft.
		values["status"] = JOB_OPENING_DRAFT if approval else JOB_OPENING_OPEN
	if copy_from and not name:
		# Two openings of a company cannot share a title, so a copy starts without one.
		values["job_title"] = ""
		for fieldname in NOT_COPIED:
			if fieldname in values:
				values[fieldname] = None
	for fieldname in HTML_FIELDS:
		if fieldname in values:
			values[fieldname] = sanitize_html(values[fieldname] or "")
	for table, columns in TABLES.items():
		if table in fields:
			values[table] = [
				{**{column: row.get(column) for column in columns}, **({"name": row.name} if name else {})}
				for row in source.get(table) or []
			]
	if not name and not copy_from and STAGES_FIELD in fields and not values[STAGES_FIELD]:
		# A blank job starts from the default pipeline template, as it would on save.
		default = get_settings().default_pipeline_template
		if default and frappe.has_permission(INTERVIEW_PIPELINE_TEMPLATE, "read", doc=default):
			values[STAGES_FIELD] = _template_rows(default)
			if "custom_nh_pipeline_template" in fields:
				values["custom_nh_pipeline_template"] = default
	return values


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_designation_skills(designation: str) -> list[str]:
	"""A designation's skills, which fill the job form's required skills when the
	designation is picked."""
	frappe.has_permission(DESIGNATION, "read", doc=designation, throw=True)
	return designation_skills(designation)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_pipeline_template(name: str) -> list[dict]:
	"""The stage rows of a pipeline template, for the job form's Stages tab."""
	frappe.has_permission(INTERVIEW_PIPELINE_TEMPLATE, "read", doc=name, throw=True)
	return _template_rows(name)


def _template_rows(name: str) -> list[dict]:
	from next_hire.next_hire.doctype.interview_pipeline_template.interview_pipeline_template import (
		template_stages,
	)

	return [{column: row.get(column) for column in STAGE_COLUMNS} for row in template_stages(name)]


@frappe.whitelist(methods=["POST"])
def update_job(name: str, values: str | dict, modified: str | None = None) -> str:
	"""Save the job form and return the job's name. The job is saved as a document, so
	write permission, permission levels, validation and the hooks of other apps apply.
	The name comes back because a hook may rename the job (see `_current_name`)."""
	name = renamed_job(name)
	frappe.has_permission(JOB_OPENING, "write", doc=name, throw=True)
	doc = frappe.get_doc(JOB_OPENING, name)
	check_modified(doc, modified)
	_set_values(doc, frappe.parse_json(values))
	doc.save()
	return _current_name(doc)


def _current_name(doc) -> str:
	"""The job's name after the save. Another app's save hook may rename the job by its
	title (`frappe.rename_doc` leaves `doc.name` as it was): then the job is found again
	by its title and creation time, so the page can move to the new address."""
	if frappe.db.exists(JOB_OPENING, doc.name):
		return doc.name
	return (
		frappe.db.get_value(JOB_OPENING, {"job_title": doc.job_title, "creation": doc.creation}, "name")
		or doc.name
	)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_job_stages(name: str) -> dict:
	"""The job's stages with their active and overdue candidates. Empty for a user who cannot read
	permission level 1."""
	name = renamed_job(name)
	frappe.has_permission(JOB_OPENING, "read", doc=name, throw=True)
	doc = frappe.get_doc(JOB_OPENING, name)
	if not doc.has_permlevel_access_to(STAGES_FIELD, permission_type="read"):
		return {"stages": [], "can_edit": False, "hidden": True}
	counts, overdue = _stage_counts(name, doc.get(STAGES_FIELD))
	people = people_by_email({email for row in doc.get(STAGES_FIELD) for email in split_emails(row.team)})
	return {
		"stages": [
			{
				**{column: row.get(column) for column in STAGE_COLUMNS},
				"time_limit": cint(row.time_limit) or None,
				"team_people": [people.get(email) or {"email": email} for email in split_emails(row.team)],
				"candidates": counts.get(row.stage),
				"overdue": overdue.get(row.stage),
			}
			for row in doc.get(STAGES_FIELD)
		],
		"can_edit": bool(
			frappe.has_permission(JOB_OPENING, "write", doc=name)
			and doc.has_permlevel_access_to(STAGES_FIELD, permission_type="write")
		),
		"hidden": False,
	}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_job_timeline(name: str) -> dict:
	"""The Job page's Timeline: the job's latest approval round as steps, and who acts next
	(`job_approval.timeline`)."""
	name = renamed_job(name)
	frappe.has_permission(JOB_OPENING, "write", doc=name, throw=True)
	return job_approval.timeline(frappe.get_doc(JOB_OPENING, name))


ACTIVITY_KINDS = ("approval", "change")
MAX_ACTIVITY = 100
QUIET_FIELDS = {"modified", "custom_nh_opened_on", "closed_on", "planned_vacancies", "route", "status"}
LONG_TEXT_TYPES = {
	"Text Editor",
	"Text",
	"Small Text",
	"Long Text",
	"HTML Editor",
	"Markdown Editor",
	"Code",
	"JSON",
}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_job_activity(name: str, kind: str | None = None, limit: int = 50) -> dict:
	"""What happened to the job, newest first: its creation, its approval events (the audit
	trail, `job_approval.history`) and its saved edits with each field from what to what
	(Version rows). `kind` keeps only "approval" or "change" items. A field the user may not
	read is left out; a status change shows as an approval event. Edits come from Track
	Changes, which Next Hire turns on for Job Opening; with it off (Customize Form) only the
	approval events and the creation show, and `tracks_changes` is False."""
	name = renamed_job(name)
	# Approval notes are for people who can change the job.
	frappe.has_permission(JOB_OPENING, "write", doc=name, throw=True)
	if kind and kind not in ACTIVITY_KINDS:
		frappe.throw(_("Unknown activity kind: {0}").format(kind))
	limit = page_size(limit, MAX_ACTIVITY)
	doc = frappe.get_doc(JOB_OPENING, name)
	items = []
	if kind in (None, "approval"):
		items += [
			{
				"kind": "approval",
				"on": entry["at"],
				"by": entry["by"],
				"event": entry["event"],
				"title": entry["title"],
				"note": entry["note"],
			}
			for entry in job_approval.history(doc)[:limit]
		]
	tracks_changes = bool(doc.meta.track_changes)
	if kind in (None, "change"):
		if tracks_changes:
			items += _changes(doc, limit)
		items.append({"kind": "created", "on": str(doc.creation), "by": doc.owner})
	items.sort(key=lambda item: item["on"], reverse=True)
	items = items[:limit]
	return {
		"items": items,
		"people": user_info(item["by"] for item in items),
		"tracks_changes": tracks_changes,
	}


def _replaced_alike(data: dict, fieldname: str) -> bool:
	"""Rows of a form table removed and added again with the same values: no change. Saves
	before the form kept unchanged rows replaced them all."""
	if fieldname not in TABLES or any(row[0] == fieldname for row in data.get("row_changed") or []):
		return False
	removed, added = (
		sorted(
			(row[1] for row in data.get(key) or [] if row[0] == fieldname),
			key=lambda row: row.get("idx") or 0,
		)
		for key in ("removed", "added")
	)
	return _cells(removed, TABLES[fieldname]) == _cells(added, TABLES[fieldname])


def _changes(doc, limit: int) -> list[dict]:
	"""The job's saved edits, from its Version rows: each field the user may read, from what to
	what, and each table (stages, skills, questions) whose rows changed."""
	meta = doc.meta
	items = []
	for save in frappe.get_all(
		VERSION,
		filters={"ref_doctype": JOB_OPENING, "docname": doc.name},
		fields=["data", "owner", "creation"],
		order_by="creation desc",
		limit=limit,
	):
		data = frappe.parse_json(save.data) or {}
		fields = []
		for fieldname, old, new in data.get("changed") or []:
			df = meta.get_field(fieldname)
			if fieldname in QUIET_FIELDS or not df or not doc.has_permlevel_access_to(fieldname, df, "read"):
				continue
			if df.fieldtype in LONG_TEXT_TYPES:
				fields.append({"label": _(df.label), "from": None, "to": None})
				continue
			fields.append(
				{
					"label": _(df.label),
					"from": _version_value(old, df, doc),
					"to": _version_value(new, df, doc),
				}
			)
		tables = {row[0] for key in ("added", "removed", "row_changed") for row in data.get(key) or [] if row}
		for fieldname in sorted(tables):
			df = meta.get_field(fieldname)
			if _replaced_alike(data, fieldname):
				continue
			if df and doc.has_permlevel_access_to(fieldname, df, "read"):
				fields.append({"label": _(df.label), "from": None, "to": None})
		if fields:
			items.append({"kind": "change", "on": str(save.creation), "by": save.owner, "fields": fields})
	return items


def _version_value(value, df, doc) -> str | None:
	"""A value of a Version row as shown. Frappe stores most values already formatted
	("₹ 1,50,000"); formatting such a string again reads it as 0."""
	if value in (None, ""):
		return None
	return value if isinstance(value, str) else frappe.format_value(value, df, doc)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_job_team(name: str) -> list[dict]:
	"""The hiring managers, then the stage teams, each person once, with role, rounds and pending
	feedback. Empty for a user who cannot read permission level 1."""
	name = renamed_job(name)
	frappe.has_permission(JOB_OPENING, "read", doc=name, throw=True)
	doc = frappe.get_doc(JOB_OPENING, name)
	if not doc.has_permlevel_access_to(STAGES_FIELD, permission_type="read"):
		return []
	rounds = defaultdict(list)
	for row in doc.get(STAGES_FIELD):
		for email in split_emails(row.team):
			rounds[email].append(row.stage)
	people = people_by_email(set(rounds))
	# One key per person: their User when an address has one, else the address, so a
	# manager on a stage's Team (by an email that is not their user ID) shows once.
	key_of = {email: (people.get(email, {}).get("user") or email).lower() for email in rounds}
	rounds_by_key = defaultdict(list)
	for email, stages in rounds.items():
		rounds_by_key[key_of[email]].extend(stages)
	managers = hiring_managers([name]).get(name, [])
	users = [person["user"] for person in managers] + [
		people[email]["user"] for email in rounds if people.get(email, {}).get("user")
	]
	designations = designations_of(users)
	pending = _pending_feedback(name)

	team, seen = [], set()
	for person in managers:
		key = person["user"].lower()
		seen.add(key)
		team.append(
			{
				**person,
				"role": "manager",
				"designation": designations.get(person["user"]),
				"rounds": rounds_by_key.get(key, []),
				"pending": pending.get(person["user"], 0),
				"kind": "user",
			}
		)
	for email in rounds:
		key = key_of[email]
		if key in seen:
			continue
		seen.add(key)
		found = people.get(email) or {}
		user = found.get("user")
		team.append(
			{
				"user": user,
				"email": email,
				"full_name": found.get("name") or email,
				"image": found.get("image"),
				"role": "panel",
				"designation": designations.get(user) if user else found.get("designation"),
				"rounds": rounds_by_key[key],
				"pending": pending.get(user, 0) if user else 0,
				"kind": found.get("kind"),
			}
		)
	return team


def _pending_feedback(job: str) -> Counter:
	"""Per interviewer, the interviews of the job waiting for their feedback: undecided,
	held today or before, on their panel, and no feedback of theirs submitted."""
	if not frappe.has_permission(INTERVIEW, "read"):
		return Counter()
	interviews = frappe.get_list(
		INTERVIEW,
		filters=[
			["job_opening", "=", job],
			["status", "in", INTERVIEW_UNDECIDED],
			["scheduled_on", "<=", today()],
		],
		pluck="name",
		limit_page_length=0,
	)
	if not interviews:
		return Counter()
	panel = frappe.get_all(
		INTERVIEW_DETAIL,
		fields=["parent", "interviewer"],
		filters={"parent": ["in", interviews], "parenttype": INTERVIEW},
	)
	given = submitted_feedback(interviews)
	return Counter(row.interviewer for row in panel if (row.parent, row.interviewer) not in given)


@frappe.whitelist(methods=["POST"])
def update_job_stage(
	name: str, stage: str, time_limit: int | None = None, interview_type: str | None = None
) -> None:
	"""Change one stage of the job: its time limit (days, none when empty or 0) and its
	interview type. The job is saved as a document, so permissions and validation apply."""
	name = renamed_job(name)
	frappe.has_permission(JOB_OPENING, "write", doc=name, throw=True)
	doc = frappe.get_doc(JOB_OPENING, name)
	row = next((row for row in doc.get(STAGES_FIELD) if row.stage == stage), None)
	if not row:
		frappe.throw(_("Stage {0} is not in this job").format(stage))
	row.time_limit = _time_limit(time_limit, stage) or None
	row.interview_type = interview_type or None
	doc.save()


def _time_limit(value, stage: str | None) -> int:
	"""A stage's time limit in whole days, 0 for none. Anything else is refused, not changed."""
	days = flt(value)
	if days < 0 or days != int(days):
		frappe.throw(
			_("The time limit of {0} must be a whole number of days, 1 or more, or empty for none.").format(
				stage
			)
		)
	return int(days)


def _stage_counts(job: str, rows) -> tuple[dict, dict]:
	"""Active and overdue candidates per stage, counting only what the user may read."""
	if not frappe.has_permission(JOB_APPLICANT, "read"):
		return {}, {}
	filters = [["job_title", "=", job], ["status", "not in", closed_statuses()]]
	counts = {
		row.custom_nh_stage: row.count
		for row in frappe.get_list(
			JOB_APPLICANT,
			filters=filters,
			fields=["custom_nh_stage", COUNT],
			group_by="custom_nh_stage",
			order_by=None,
		)
	}
	now = now_datetime()
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	terms = [
		(applicant.custom_nh_stage == row.stage)
		& (applicant.custom_nh_stage_since < now - timedelta(days=cint(row.time_limit)))
		for row in rows
		if cint(row.time_limit) and counts.get(row.stage)
	]
	overdue = {}
	if terms:
		query = frappe.qb.get_query(
			JOB_APPLICANT, fields=["custom_nh_stage", COUNT], filters=filters, ignore_permissions=False
		)
		overdue = {
			row.custom_nh_stage: row.count
			for row in query.where(Criterion.any(terms)).groupby(applicant.custom_nh_stage).run(as_dict=True)
		}
	return counts, overdue


@frappe.whitelist(methods=["POST"])
def create_job(values: str | dict, company: str | None = None, copy_from: str | None = None) -> str:
	"""Create a job from the job form and return its name.

	With `copy_from`, the new job starts as a copy of that job, so the fields the form
	does not show (a site's own fields, such as an application form) come along. The
	copy leaves out what each job has of its own: dates, route, requisition and the
	fields the doctype marks No Copy.
	"""
	frappe.has_permission(JOB_OPENING, "create", throw=True)
	if copy_from:
		frappe.has_permission(JOB_OPENING, "read", doc=copy_from, throw=True)
		doc = frappe.copy_doc(frappe.get_doc(JOB_OPENING, copy_from))
		for fieldname in NOT_COPIED:
			doc.set(fieldname, None)
	else:
		doc = frappe.new_doc(JOB_OPENING)
	doc.company = company or doc.company or frappe.defaults.get_user_default("Company")
	# Open unless the form says otherwise: a copy of a closed job must not stay closed.
	doc.status = JOB_OPENING_OPEN
	_set_values(doc, frappe.parse_json(values))
	doc.insert()
	return doc.name


def _field(doc, df) -> dict:
	return {
		"label": _(df.label),
		"reqd": bool(df.reqd),
		"read_only": bool(df.read_only)
		or not doc.has_permlevel_access_to(df.fieldname, df, permission_type="write"),
		"options": [option for option in (df.options or "").split("\n") if option]
		if df.fieldtype == "Select"
		else None,
	}


def _set_values(doc, values: dict) -> None:
	"""Set the form's fields that the user may change. Permission levels are checked
	again by Frappe on save; read-only and hidden fields are never set here."""
	meta = frappe.get_meta(JOB_OPENING)
	allowed = set(FORM_FIELDS) | {
		df.fieldname
		for df in meta.fields
		if df.reqd and df.fieldtype in INPUT_FIELD_TYPES and df.fieldname not in SKIPPED_FIELDS
	}
	approval = job_approval.enabled()
	for fieldname, value in values.items():
		df = meta.get_field(fieldname)
		if fieldname not in allowed or not df or df.read_only or df.hidden:
			continue
		if fieldname == "status" and approval:
			# With job approval the status changes through the approval actions only.
			continue
		if value in (None, "") and doc.get(fieldname) in (None, ""):
			# None to "" would read as an edit in the job's Activity.
			continue
		if fieldname in TABLES:
			columns = TABLES[fieldname]
			# A row without its first column (the stage, the user, the skill) is an empty
			# row. An application question without its name is refused on save instead.
			rows = [row for row in table_rows(value) if fieldname == APPLICATION_FORM or row.get(columns[0])]
			if fieldname == STAGES_FIELD:
				for row in rows:
					_time_limit(row.get("time_limit"), row.get("stage"))
			rows = [
				{
					**row,
					**{
						column: plain_text(row.get(column)) for column in columns if column not in RAW_COLUMNS
					},
				}
				for row in rows
			]
			if _cells(rows, columns) != _cells(doc.get(fieldname), columns):
				merge_rows(doc, fieldname, rows, columns)
		elif fieldname in HTML_FIELDS and value:
			# The form loads it sanitized (`get_job_form`): that is no change either.
			if value not in (doc.get(fieldname), sanitize_html(doc.get(fieldname) or "")):
				doc.set(fieldname, _normal_spaces(value))
		elif df.fieldtype in PLAIN_TEXT_TYPES:
			doc.set(fieldname, plain_text(value))
		else:
			if fieldname == "staffing_plan" and value != doc.get("staffing_plan"):
				# HRMS keeps the planned openings it found first, and checks the
				# vacancies against them before Next Hire's validation reads the new plan.
				doc.planned_vacancies = None
			doc.set(fieldname, value)


def _cells(rows: list, columns: tuple) -> list[dict]:
	"""Table rows to compare. Empty, None and 0 mean the same (a stage without a time limit)."""
	return [{column: row.get(column) or None for column in columns} for row in rows]


def _normal_spaces(html: str) -> str:
	"""Non-breaking spaces as normal spaces. Text copied from Desk's editor arrives with
	one between every two words; a line cannot break there, so the job post overflows."""
	return html.replace("&nbsp;", " ").replace("\u00a0", " ")


def _applicant_fields() -> list[dict]:
	"""Job Applicant fields an application question can save its answer to."""
	return [
		{"fieldname": df.fieldname, "label": _(df.label)}
		for df in frappe.get_meta(JOB_APPLICANT).fields
		if df.fieldtype in INPUT_FIELD_TYPES and not df.hidden and not df.read_only and df.label
	]


def _job_summary(name: str, current) -> dict:
	"""Active candidates and new this week, candidates in interviews, filled and offers out."""
	summary = {
		"active": None,
		"new": None,
		"filled": None,
		"in_interviews": None,
		"interviews_this_week": None,
		"offers_out": None,
	}
	if frappe.has_permission(JOB_APPLICANT, "read"):
		counts = applicant_statuses([name]).get(name, Counter())
		summary["active"] = _active(counts)
		summary["filled"] = counts.get(JOB_APPLICANT_HIRED, 0)
		summary["new"] = _new_applicants([name]).get(name, 0)
	if frappe.has_permission(INTERVIEW, "read"):
		undecided = [
			["job_opening", "=", name],
			["status", "in", INTERVIEW_UNDECIDED],
			NOT_CANCELLED,
		]
		summary["in_interviews"] = len(
			set(frappe.get_list(INTERVIEW, filters=undecided, pluck="job_applicant", order_by=None))
		)
		week_end = current + timedelta(days=6)
		summary["interviews_this_week"] = count(
			INTERVIEW, [*undecided, ["scheduled_on", "between", [current, week_end]]]
		)
	if frappe.has_permission(JOB_OFFER, "read"):
		summary["offers_out"] = count(
			JOB_OFFER,
			[
				["job_applicant.job_title", "=", name],
				["status", "=", JOB_OFFER_AWAITING],
				SUBMITTED,
			],
		)
	return summary


def _rows(jobs: list[frappe._dict]) -> list[dict]:
	names = [job.name for job in jobs]
	can_read_applicants = frappe.has_permission(JOB_APPLICANT, "read")
	statuses = applicant_statuses(names) if can_read_applicants else {}
	new = _new_applicants(names) if can_read_applicants else {}
	last = _last_applications(names) if can_read_applicants else {}
	interviewed = _interviewed(names) if frappe.has_permission(INTERVIEW, "read") else None
	offered = _offered(names) if frappe.has_permission(JOB_OFFER, "read") else None
	managers = hiring_managers(names)
	teams = _hiring_teams(jobs, managers)
	closed = closed_statuses()

	rows = []
	for job in jobs:
		counts = statuses.get(job.name, Counter())
		activity = max(filter(None, [job.modified, last.get(job.name)]))
		applicants = (
			{
				"applied": sum(counts.values()),
				"active": _active(counts),
				"filled": counts.get(JOB_APPLICANT_HIRED, 0),
				"status_counts": {status: n for status, n in counts.items() if status not in closed},
				"new": new.get(job.name, 0),
			}
			if can_read_applicants
			else dict.fromkeys(("applied", "active", "filled", "status_counts", "new"))
		)
		rows.append(
			{
				"name": job.name,
				"title": job.job_title,
				"state": _state(job),
				"department": job.department,
				"location": job.location,
				"work_mode": job.custom_nh_work_mode or None,
				"employment_type": job.employment_type,
				"vacancies": cint(job.vacancies),
				"days_open": job.days_open,
				"last_activity": activity,
				**applicants,
				"interviewed": len(interviewed.get(job.name, ())) if interviewed is not None else None,
				"offered": offered.get(job.name, 0) if offered is not None else None,
				"priority": job.custom_nh_priority or None,
				"job_type": job.custom_nh_job_type or None,
				"hiring_managers": managers.get(job.name, []),
				"team": teams.get(job.name, []),
			}
		)
	return rows


def hiring_managers(job_names: list[str]) -> dict[str, list[dict]]:
	"""Each job's hiring managers, with their name, photo and designation.
	They are on permission level 1, so a user who cannot read it gets none."""
	meta = frappe.get_meta(JOB_OPENING)
	field = meta.get_field(HIRING_MANAGERS_FIELD)
	if not job_names or not field or field.permlevel not in meta.get_permlevel_access("read"):
		return {}
	rows = frappe.get_all(
		JOB_HIRING_MANAGER,
		fields=["parent", "user"],
		filters={
			"parent": ["in", job_names],
			"parenttype": JOB_OPENING,
			"parentfield": HIRING_MANAGERS_FIELD,
		},
	)
	people = user_info(row.user for row in rows)
	managers = defaultdict(list)
	for row in rows:
		if person := people.get(row.user):
			managers[row.parent].append(person)
	return managers


def _hiring_teams(jobs: list[frappe._dict], managers: dict[str, list[dict]]) -> dict[str, list[dict]]:
	"""Each job's hiring team: the hiring managers, then the people of its stages
	(`team` on each stage row), each once, with their role ("manager" or "panel").

	The stage teams are on permission level 1, so they are left out for a user who
	cannot read that level. A team address without a User shows as the address.
	"""
	meta = frappe.get_meta(JOB_OPENING)
	stages = meta.get_field(STAGES_FIELD)
	panels: dict[str, list[str]] = defaultdict(list)
	if jobs and stages and stages.permlevel in meta.get_permlevel_access("read"):
		for row in frappe.get_all(
			JOB_OPENING_STAGE,
			fields=["parent", "team"],
			filters={
				"parent": ["in", [job.name for job in jobs]],
				"parenttype": JOB_OPENING,
				"parentfield": STAGES_FIELD,
				"team": ["is", "set"],
			},
			order_by="idx asc",
		):
			panels[row.parent].extend(split_emails(row.team))

	# Stage teams hold email addresses; managers and user_info are keyed by user ID, which from
	# Frappe v17 is not the email. An address without a User stays as the address.
	emails = {email for team in panels.values() for email in team}
	user_of = {
		(row.email or "").lower(): row.name
		for row in frappe.get_all(
			USER, filters={"email": ["in", list(emails) or [""]]}, fields=["name", "email"]
		)
	}
	people = user_info(user_of.values())
	teams = {}
	for job in jobs:
		members, seen = [], set()
		heads = [(person["user"], "manager") for person in managers.get(job.name, [])]
		panel = [(user_of.get(email, email), "panel") for email in panels.get(job.name, [])]
		for user, role in heads + panel:
			if not user or user in seen:
				continue
			seen.add(user)
			person = (
				next((p for p in managers.get(job.name, []) if p["user"] == user), None)
				or people.get(user)
				or {"user": user, "full_name": user, "image": None}
			)
			members.append({**person, "role": role})
		teams[job.name] = members
	return teams


def _filters(
	state: str | None,
	search: str | None,
	department: str | list | None,
	conditions: str | list | None = None,
	designation: str | list | None = None,
) -> list:
	if state and state not in STATE_STATUS:
		frappe.throw(_("Unknown job state: {0}").format(state))
	filters = [["status", "=", STATE_STATUS[state]]] if state else []
	if search and search.strip():
		filters.append(["job_title", "like", like_pattern(search.strip())])
	if departments := as_list(department):
		filters.append(["department", "in", departments])
	if designations := as_list(designation):
		filters.append(["designation", "in", designations])
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions
	return filters + field_filters(JOB_OPENING, rows)


def _page(filters: list, sort: str, order, current, limit: int, offset: int) -> list[frappe._dict]:
	"""One page of jobs, sorted by the database. The query builder is used because `get_list` cannot
	order by an expression; it applies the same permissions.

	`current` is the site's date; CURDATE() is the server's. The last-updated sort ignores Job
	Applicant permissions, so the order can hint at a hidden application.
	"""
	job = frappe.qb.DocType(JOB_OPENING)
	query = frappe.qb.get_query(
		JOB_OPENING, fields=JOB_FIELDS, filters=filters, ignore_permissions=False, db_query_compat=True
	)
	posted = fn.Coalesce(job.posted_on, job.creation)
	opened = fn.Coalesce(job.custom_nh_opened_on, job.posted_on, job.creation)
	if sort == "days_open":
		# Open jobs always come first. Closed jobs follow, by the days they were open.
		end = (
			Case()
			.when(job.status.isin(job_approval.WAITING) | job.custom_nh_opened_on.isnull(), fn.Date(opened))
			.when(job.status == JOB_OPENING_CLOSED, fn.Date(fn.Coalesce(job.closed_on, job.modified)))
			.else_(str(current))
		)
		query = query.orderby(job.status != JOB_OPENING_OPEN)
		key = Greatest(_days_between(fn.Date(opened), end), 0)
	elif sort == "title":
		key = fn.Lower(fn.Coalesce(job.job_title, ""))
	elif sort == "newest":
		key = posted
	elif sort == "openings":
		key = fn.Coalesce(job.vacancies, 0)
	elif sort == "priority":
		rank = Case()
		for priority, value in PRIORITY_RANK.items():
			rank = rank.when(job.custom_nh_priority == priority, value)
		key = rank.else_(0)
	elif frappe.has_permission(JOB_APPLICANT, "read"):
		applicant = frappe.qb.DocType(JOB_APPLICANT)
		last = (
			frappe.qb.from_(applicant)
			.select(fn.Max(applicant.creation))
			.where(applicant.job_title == job.name)
		)
		key = Greatest(job.modified, fn.Coalesce(last, job.modified))
	else:
		key = job.modified
	query = query.orderby(key, order=order).orderby(job.name, order=order)
	return query.limit(limit).offset(offset).run(as_dict=True)


def _state(job: frappe._dict) -> str:
	return JOB_STATES.get(job.status, "open")


def _days_open(job: frappe._dict, current) -> int:
	"""Days from when the job last opened (`opened_on`) to today, or to the closed date
	for a closed job. A job that never opened (Draft, Approved, or Closed without Opened On): 0."""
	if job.status in job_approval.WAITING or (
		job.status == JOB_OPENING_CLOSED and not job.get("custom_nh_opened_on")
	):
		return 0
	posted = getdate(opened_on(job))
	end = current
	if job.status == JOB_OPENING_CLOSED:
		end = getdate(job.closed_on or job.modified)
	return max((end - posted).days, 0)


def _active(counts: Counter) -> int:
	closed = closed_statuses()
	return sum(n for status, n in counts.items() if status not in closed)


def _new_applicants(job_names: list[str]) -> dict[str, int]:
	"""New applicants per job: those who applied within the New window of Next Hire Settings."""
	since = fresh_since()
	if not job_names or not since:
		return {}
	return {
		row.job_title: cint(row.count)
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["job_title", COUNT],
			filters=[["job_title", "in", job_names], ["creation", ">=", since]],
			group_by="job_title",
			order_by=None,
		)
	}


def _last_applications(job_names: list[str]) -> dict:
	if not job_names:
		return {}
	return {
		row.job_title: row.last
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["job_title", {"MAX": "creation", "as": "last"}],
			filters=[["job_title", "in", job_names]],
			group_by="job_title",
			order_by=None,
		)
	}


def _interviewed(job_names: list[str]) -> dict[str, set]:
	"""Per job, the applicants who have an interview that is not cancelled."""
	interviewed = defaultdict(set)
	if not job_names:
		return interviewed
	for row in frappe.get_list(
		INTERVIEW,
		fields=["job_opening", "job_applicant"],
		filters=[["job_opening", "in", job_names], ["status", "!=", INTERVIEW_CANCELLED], NOT_CANCELLED],
		order_by=None,
	):
		interviewed[row.job_opening].add(row.job_applicant)
	return interviewed


def _offered(job_names: list[str]) -> Counter:
	"""Offers per job, not cancelled. A Job Offer links the applicant, and the applicant links the job."""
	if not job_names:
		return Counter()
	rows = frappe.get_list(
		JOB_OFFER,
		fields=["job_applicant.job_title as job"],
		filters=[
			["job_applicant.job_title", "in", job_names],
			["status", "!=", JOB_OFFER_CANCELLED],
			NOT_CANCELLED,
		],
		order_by=None,
	)
	return Counter(row.job for row in rows)


def _departments() -> list[str]:
	return sorted(
		name
		for name in frappe.get_list(
			JOB_OPENING,
			filters=[["department", "is", "set"]],
			pluck="department",
			distinct=True,
			order_by=None,
		)
		if name
	)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
@frappe.validate_and_sanitize_search_inputs
def search_job_stages(doctype, txt, searchfield, start, page_len, filters):
	"""The stages of one job, in its order, for the Stage field on Job Applicant in Desk."""
	# Job Opening often has Guest read; its stages are on level 1.
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	job = (filters or {}).get("job")
	if not job:
		return []
	frappe.has_permission(JOB_OPENING, "read", doc=job, throw=True)
	text = (txt or "").lower()
	matches = [row.stage for row in job_stages(job) if text in row.stage.lower()]
	start, page_len = cint(start), cint(page_len) or 20
	return [[stage] for stage in matches[start : start + page_len]]
