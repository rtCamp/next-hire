"""Candidates page endpoints: the list, the board columns and the stage counts.

A candidate's stage is the Job Applicant status. The stages are the status options of
the site, so a status that a site adds gets its own tab and board column.

Without a job, the page shows the candidates of open jobs. With a job, it shows that
job's candidates, also when the job is closed.
"""

import math
from datetime import timedelta

import frappe
from frappe import _
from frappe.query_builder import Case, Criterion, Order
from frappe.query_builder import functions as fn
from frappe.utils import cint, flt, get_datetime, getdate, now_datetime, sbool, today
from frappe.utils.html_utils import sanitize_html

from next_hire.utils import (
	COUNT,
	MAX_LIST_ROWS,
	NOT_CANCELLED,
	SUBMITTED,
	applicant_status_options,
	check_read,
	count,
	field_filters,
	first_assignee,
	in_open_jobs,
	like_pattern,
	list_count,
	overdue_criterion,
	page_size,
	paged,
	renamed_job,
	user_info,
)
from next_hire.utils.constants import (
	EMAIL_TEMPLATE,
	INTERVIEW,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	JOB_APPLICANT_REJECTED,
	JOB_OFFER,
	JOB_OFFER_AWAITING,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	JOB_OPENING_STAGE,
	REJECTION_REASON,
)
from next_hire.utils.email import send_template
from next_hire.utils.pipeline import email_context, job_stages, stage_interview
from next_hire.utils.settings import closed_statuses, get_settings

# Sort keys and the column each one sorts by. The direction comes from `order`.
SORTS = {
	"last_activity": "modified",
	"applied": "creation",
	"name": "applicant_name",
	"rating": "applicant_rating",
	"match": "custom_nh_match_score",
	"status": "status",
	"stage": "custom_nh_stage",
	"job": "job_title",
}
ORDERS = ("asc", "desc")
MAX_JOB_OPTIONS = 20
# Candidates a picker search returns, and the newest candidates a search inside names
# (a surname, say) reads when the start of a name, email or ID finds too few.
SEARCH_LIMIT = 10
SEARCH_RECENT = 2000

RATING_STARS = 5
# Candidates one bulk action can change. Each is saved as a document, in the request.
MAX_BULK_CANDIDATES = 200
# The fields the bulk edit dialog sets.
BULK_FIELDS = ("status", "custom_nh_stage")

CONDITIONS = {
	"rating": ("applicant_rating", ("=", ">=", "<=")),
	"source": ("source", ("=", "!=")),
	"applied_on": ("creation", ("between", "=", ">", "<")),
}
# Job Applicant fields the page filters with its own parameters, not with `conditions`:
# the job menu (`job`). Status is in the Filter menu; without it, closed candidates are left out.
SKIPPED_FILTER_FIELDS = ("job_title",)

FIELDS = [
	"name",
	"applicant_name",
	"designation",
	"custom_nh_current_title",
	"custom_nh_current_company",
	"job_title",
	"status",
	"custom_nh_stage",
	"custom_nh_stage_since",
	"custom_nh_match_score",
	"custom_nh_match_details",
	"source",
	"creation",
	"modified",
	"_assign",
]


@frappe.whitelist(methods=["GET"])
def get_candidates(
	job: str | None = None,
	status: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	sort: str = "last_activity",
	order: str = "desc",
	limit: int = 20,
	offset: int = 0,
	overdue: bool = False,
	all_jobs: bool = False,
) -> dict:
	"""One page of candidates, sorted by `sort` in `order` (asc or desc). Every status,
	Accepted and Rejected included, unless a status is picked. With `overdue`, only
	candidates past their stage's time limit. Without a job, the candidates of open jobs,
	or of every job with `all_jobs`."""
	check_read(JOB_APPLICANT)
	return candidate_page(
		job,
		status,
		search,
		conditions,
		sort,
		order,
		overdue,
		all_jobs,
		offset,
		page_size(limit, MAX_LIST_ROWS),
	)


def candidate_page(
	job: str | None = None,
	status: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	sort: str = "last_activity",
	order: str = "desc",
	overdue: bool = False,
	all_jobs: bool = False,
	offset: int = 0,
	limit: int = 20,
) -> dict:
	"""One page of the list, as `get_candidates` and Export read it."""
	rows = frappe.get_list(
		JOB_APPLICANT,
		fields=FIELDS,
		filters=_list_filters(job, status, conditions, overdue, search, all_jobs),
		or_filters=_search_filters(search),
		order_by=_order_by(sort, order),
		start=max(cint(offset), 0),
		# One row more than the page tells whether a next page exists, without a COUNT.
		limit=limit + 1,
	)
	page = paged(rows, limit)
	return {**page, "rows": _rows(page["rows"])}


# Names one `get_candidate_names` call returns at most.
MAX_NAME_PAGE = 50


@frappe.whitelist(methods=["GET"])
def get_candidate_names(
	job: str | None = None,
	status: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	sort: str = "last_activity",
	order: str = "desc",
	overdue: bool = False,
	start: int = 0,
	limit: int = 20,
	all_jobs: bool = False,
) -> list[dict]:
	"""A page of a list's candidates, names only, with the same filters and sort as
	`get_candidates`. The Candidate page's Previous and Next read the list it was opened
	from a page at a time, and step through a page without asking again."""
	check_read(JOB_APPLICANT)
	return frappe.get_list(
		JOB_APPLICANT,
		fields=["name", "applicant_name"],
		filters=_list_filters(job, status, conditions, overdue, search, all_jobs),
		or_filters=_search_filters(search),
		order_by=_order_by(sort, order),
		start=max(cint(start), 0),
		limit=page_size(limit, MAX_NAME_PAGE),
	)


def _order_by(sort: str, order: str) -> str:
	if sort not in SORTS:
		frappe.throw(_("Unknown sort: {0}").format(sort))
	if order not in ORDERS:
		frappe.throw(_("Unknown order: {0}").format(order))
	# The name breaks ties, so pages never repeat or skip a candidate.
	return f"{SORTS[sort]} {order}, name {order}"


@frappe.whitelist(methods=["GET"])
def get_candidates_count(
	job: str | None = None,
	status: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	exact: bool = False,
	overdue: bool = False,
	all_jobs: bool = False,
) -> dict:
	"""The number of candidates that `get_candidates` lists with the same filters. See `list_count`."""
	check_read(JOB_APPLICANT)
	return list_count(
		JOB_APPLICANT,
		_list_filters(job, status, conditions, overdue, search, all_jobs),
		or_filters=_search_filters(search),
		exact=exact,
	)


@frappe.whitelist(methods=["GET"])
def get_stages(
	job: str | None = None,
	search: str | None = None,
	conditions: str | list | None = None,
	all_jobs: bool = False,
) -> dict:
	"""Candidates per stage, with the same filters as the list."""
	check_read(JOB_APPLICANT)
	counts = {
		row.status: cint(row.count)
		for row in frappe.get_list(
			JOB_APPLICANT,
			fields=["status", COUNT],
			filters=_filters(job, conditions, search, all_jobs),
			or_filters=_search_filters(search),
			group_by="status",
			order_by=None,
		)
	}
	closed = closed_statuses()
	# Rejected candidates are out of the process, so their tab comes last.
	options = applicant_status_options()
	ordered = [status for status in options if status != JOB_APPLICANT_REJECTED]
	ordered += [JOB_APPLICANT_REJECTED] if JOB_APPLICANT_REJECTED in options else []
	return {
		"stages": [{"status": status, "count": counts.get(status, 0)} for status in ordered],
		"active": sum(n for status, n in counts.items() if status not in closed),
		"closed": [status for status in ordered if status in closed],
	}


@frappe.whitelist(methods=["GET"])
def get_job_options(search: str | None = None, selected: str | None = None, limit: int = 10) -> dict:
	"""The job menu: at most `limit` jobs, open jobs first, each newest posted first.
	A search by job title finds the others, open or closed. The selected job is always
	included. `total` is the number of open jobs.

	The menu shows no candidate counts: the page shows them already, and counting
	applicants per job for every open of the menu is the most expensive part.
	"""
	check_read(JOB_APPLICANT)
	if not frappe.has_permission(JOB_OPENING, "read"):
		return {"total": None, "jobs": []}

	filters = []
	if search and search.strip():
		filters.append(["job_title", "like", like_pattern(search.strip())])

	opening = frappe.qb.DocType(JOB_OPENING)
	jobs = (
		frappe.qb.get_query(
			JOB_OPENING, fields=["name", "job_title"], filters=filters, ignore_permissions=False
		)
		.orderby(Case().when(opening.status == JOB_OPENING_OPEN, 0).else_(1))
		.orderby(fn.Coalesce(opening.posted_on, opening.creation), order=Order.desc)
		.orderby(opening.name, order=Order.desc)
		.limit(page_size(limit, MAX_JOB_OPTIONS))
		.run(as_dict=True)
	)
	if selected and selected not in {row.name for row in jobs}:
		jobs += frappe.get_list(
			JOB_OPENING, fields=["name", "job_title"], filters=[["name", "=", selected]], order_by=None
		)

	return {
		"total": count(JOB_OPENING, [["status", "=", JOB_OPENING_OPEN]]),
		"jobs": [{"name": row.name, "title": row.job_title or row.name} for row in jobs],
	}


def _rows(rows: list[frappe._dict]) -> list[dict]:
	names = [row.name for row in rows]
	steps = _next_steps(names)
	jobs = {row.job_title for row in rows if row.job_title}
	limits = _time_limits(jobs)
	kinds = _stage_kinds(jobs)
	now = now_datetime()
	titles = _job_titles({row.job_title for row in rows})
	owners = {row.name: first_assignee(row._assign) for row in rows}
	people = user_info(owners.values())
	return [
		{
			"name": row.name,
			"applicant_name": row.applicant_name,
			"designation": row.designation,
			"current_title": row.custom_nh_current_title,
			"current_company": row.custom_nh_current_company,
			"job_opening": row.job_title,
			"job_title": titles.get(row.job_title) or row.job_title,
			"status": row.status,
			"stage": row.custom_nh_stage,
			# What the stage is in the job's pipeline, for its badge color: "first", "interview" or "step".
			"stage_kind": kinds.get((row.job_title, row.custom_nh_stage)) if row.custom_nh_stage else None,
			# A Percent column stores "no score" as 0: a score counts only with its details.
			"match_score": row.custom_nh_match_score if row.custom_nh_match_details else None,
			# Days past the stage's time limit, or None when in time or without a limit.
			"overdue_days": _overdue_days(row, limits, now),
			"source": row.source,
			"applied_on": row.creation,
			"last_activity": row.modified,
			"next_step": steps.get(row.name),
			"owner": people.get(owners[row.name]),
		}
		for row in rows
	]


def _job_titles(job_names: set) -> dict[str, str]:
	"""The title of each job of a page. Read for the page rows only, not joined into the
	list query."""
	job_names = [name for name in job_names if name]
	if not job_names or not frappe.has_permission(JOB_OPENING, "read"):
		return {}
	return dict(
		frappe.get_list(
			JOB_OPENING,
			fields=["name", "job_title"],
			filters=[["name", "in", job_names]],
			order_by=None,
			as_list=True,
		)
	)


def _filters(
	job: str | None, conditions: str | list | None, search: str | None = None, all_jobs=False
) -> list:
	"""The job and the Filter menu rows. Without a job, the candidates of open jobs; a
	search, or `all_jobs` (the job menu's All jobs), looks through every job, so a
	candidate of a closed job can be found. An old name of a renamed job finds its
	candidates (`renamed_job`)."""
	if job:
		filters = [["job_title", "=", renamed_job(job)]]
	else:
		filters = [] if _searching(search) or sbool(all_jobs) else [in_open_jobs(JOB_APPLICANT)]
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions or []
	own = [row for row in rows if isinstance(row, list | tuple) and row and row[0] in CONDITIONS]
	fields = [row for row in rows if row not in own]
	filters += field_filters(JOB_APPLICANT, fields, SKIPPED_FILTER_FIELDS)
	for key, operator, value in _parse_conditions(own):
		fieldname = CONDITIONS[key][0]
		if key == "rating":
			filters.append([fieldname, operator, flt(value) / RATING_STARS])
		elif key == "applied_on" and operator == "between":
			start, end = _date_range(value)
			filters.append([fieldname, "between", [f"{start} 00:00:00", f"{end} 23:59:59.999999"]])
		elif key == "applied_on":
			day = getdate(value)
			if operator == "=":
				filters.append([fieldname, "between", [f"{day} 00:00:00", f"{day} 23:59:59.999999"]])
			elif operator == ">":
				filters.append([fieldname, ">", f"{day} 23:59:59.999999"])
			else:
				filters.append([fieldname, "<", f"{day} 00:00:00"])
		else:
			filters.append([fieldname, operator, value])
	return filters


def _date_range(value) -> tuple:
	"""Two dates, sent as a list or as "from,to". Whole days, both included."""
	parts = value if isinstance(value, list | tuple) else str(value).split(",")
	if len(parts) != 2 or not all(parts):
		frappe.throw(_("A date range needs a start and an end date"))
	start, end = getdate(parts[0]), getdate(parts[1])
	if start > end:
		frappe.throw(_("The start date must be on or before the end date"))
	return start, end


def _parse_conditions(conditions: str | list | None) -> list[tuple[str, str, object]]:
	"""The filter menu's [field, operator, value] rows, checked against CONDITIONS."""
	if not conditions:
		return []
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions
	parsed = []
	for row in rows or []:
		if not isinstance(row, list | tuple) or len(row) != 3:
			frappe.throw(_("A filter needs a field, an operator and a value"))
		key, operator, value = row
		if key not in CONDITIONS or operator not in CONDITIONS[key][1]:
			frappe.throw(_("Unknown filter: {0} {1}").format(key, operator))
		if value in (None, ""):
			continue
		parsed.append((key, operator, value))
	return parsed


def _list_filters(
	job: str | None,
	status: str | None,
	conditions: str | list | None,
	overdue=False,
	search: str | None = None,
	all_jobs=False,
) -> list:
	"""The list's filters: the job, the Filter menu rows, the status and Overdue."""
	filters = _filters(job, conditions, search, all_jobs)
	if status:
		filters.append(["status", "=", status])
	if sbool(overdue):
		filters.append(_overdue_filter(job))
	return filters


def _time_limits(jobs) -> dict[tuple[str, str], int]:
	"""Each stage's time limit in days, by (job, stage), for the given jobs. Read without
	permissions: only the jobs' stage settings, for candidates the user can read."""
	jobs = [job for job in jobs if job]
	if not jobs:
		return {}
	return {
		(row.parent, row.stage): cint(row.time_limit)
		for row in frappe.get_all(
			JOB_OPENING_STAGE,
			fields=["parent", "stage", "time_limit"],
			filters={
				"parent": ["in", jobs],
				"parenttype": JOB_OPENING,
				"parentfield": "custom_nh_stages",
				"time_limit": [">", 0],
			},
		)
	}


def _stage_kinds(jobs) -> dict[tuple[str, str], str]:
	"""What each stage is in its job's pipeline, by (job, stage): the job's first stage
	("first", where new candidates start), a stage with an Interview Type ("interview"),
	or another step such as screening or an assignment ("step"). Read without
	permissions, like the time limits: only the jobs' stage settings."""
	jobs = [job for job in jobs if job]
	if not jobs:
		return {}
	kinds, started = {}, set()
	for row in frappe.get_all(
		JOB_OPENING_STAGE,
		fields=["parent", "stage", "interview_type", "idx"],
		filters={"parent": ["in", jobs], "parenttype": JOB_OPENING, "parentfield": "custom_nh_stages"},
		order_by="idx asc",
	):
		first = row.parent not in started
		started.add(row.parent)
		kinds[(row.parent, row.stage)] = "first" if first else ("interview" if row.interview_type else "step")
	return kinds


def _overdue_filter(job: str | None):
	"""Candidates past their stage's time limit, as the daily overdue reminder counts them:
	in the stage since before now minus the limit. One condition per job and stage with a
	limit, for the selected job or the open jobs the user can read."""
	jobs = (
		[renamed_job(job)]
		if job
		else frappe.get_list(
			JOB_OPENING, filters=[["status", "=", JOB_OPENING_OPEN]], pluck="name", order_by=None
		)
	)
	now = now_datetime()
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	limits = _time_limits(jobs)
	# No stage has a time limit: nobody is overdue.
	return overdue_criterion(applicant, limits, now) if limits else applicant.name.isnull()


def _overdue_days(row, limits: dict, now) -> int | None:
	days = limits.get((row.job_title, row.custom_nh_stage))
	if not days or not row.custom_nh_stage_since:
		return None
	over = (now - row.custom_nh_stage_since).total_seconds() / 86400 - days
	return math.ceil(over) if over > 0 else None


def _searching(search: str | None) -> bool:
	return bool(search and search.strip())


def _search_filters(search: str | None) -> list | None:
	if not _searching(search):
		return None
	pattern = like_pattern(search.strip())
	return [["applicant_name", "like", pattern], ["email_id", "like", pattern]]


def _next_steps(applicant_names: list[str]) -> dict[str, dict]:
	"""What each candidate waits for, from their interviews and offers:

	1. feedback: an interview took place and waits for a decision.
	2. interview: the next interview, today or later.
	3. offer: a submitted offer waits for a reply.
	"""
	if not applicant_names:
		return {}
	current = getdate(today())
	steps = {}

	if frappe.has_permission(INTERVIEW, "read"):
		upcoming, waiting = {}, {}
		for row in frappe.get_list(
			INTERVIEW,
			fields=["job_applicant", "interview_type", "scheduled_on"],
			filters=[
				["job_applicant", "in", applicant_names],
				["status", "in", INTERVIEW_UNDECIDED],
				NOT_CANCELLED,
			],
			order_by="scheduled_on asc",
		):
			step = {"label": row.interview_type, "date": row.scheduled_on}
			if getdate(row.scheduled_on) >= current:
				upcoming.setdefault(row.job_applicant, {"kind": "interview", **step})
			else:
				waiting.setdefault(row.job_applicant, {"kind": "feedback", **step})
		steps = {**upcoming, **waiting}

	if frappe.has_permission(JOB_OFFER, "read"):
		for applicant in frappe.get_list(
			JOB_OFFER,
			filters=[
				["job_applicant", "in", applicant_names],
				["status", "=", JOB_OFFER_AWAITING],
				SUBMITTED,
			],
			pluck="job_applicant",
			order_by=None,
		):
			steps.setdefault(applicant, {"kind": "offer", "label": None, "date": None})
	return steps


# Bulk actions


@frappe.whitelist(methods=["POST"])
def get_bulk_options(names: str | list) -> dict:
	"""What the bulk dialogs offer for the checked candidates: the stages of their jobs,
	in pipeline order, each with how many of them can move there, its Interview Type
	and whether it sends stage emails, and the status options."""
	names = _bulk_names(names)
	frappe.has_permission(JOB_APPLICANT, "write", throw=True)
	jobs = frappe.get_list(
		JOB_APPLICANT,
		filters=[["name", "in", names]],
		fields=["job_title", COUNT],
		group_by="job_title",
		order_by=None,
	)
	per_job = {row.job_title: cint(row.count) for row in jobs if row.job_title}
	stages: dict[str, dict] = {}
	for row in frappe.get_all(
		JOB_OPENING_STAGE,
		fields=["parent", "stage", "interview_type", "candidate_email_template", "team_email_template"],
		filters={
			"parent": ["in", list(per_job)],
			"parenttype": JOB_OPENING,
			"parentfield": "custom_nh_stages",
		},
		order_by="idx asc",
	):
		entry = stages.setdefault(
			row.stage, {"stage": row.stage, "candidates": 0, "interview_types": [], "has_email": False}
		)
		entry["candidates"] += per_job.get(row.parent, 0)
		entry["has_email"] |= bool(row.candidate_email_template or row.team_email_template)
		if row.interview_type and row.interview_type not in entry["interview_types"]:
			entry["interview_types"].append(row.interview_type)
	return {"stages": list(stages.values()), "statuses": applicant_status_options(), "total": len(names)}


@frappe.whitelist(methods=["POST"])
def bulk_update(names: str | list, field: str, value: str, send_emails: bool = False) -> dict:
	"""Set the status or the stage of several candidates, for the bulk edit dialog.

	Each candidate is saved as a document, so write permission, the stage check (the
	stage must be in the candidate's job), the Stage Log, the stage's Interview and the
	assignment start apply as for one move. `send_emails` sends the stage emails of a
	stage move; `emails_skipped` counts the moves whose emails could not go because the
	site has no outgoing Email Account. A candidate that fails is reported and the
	others are still saved."""
	if field not in BULK_FIELDS:
		frappe.throw(_("Bulk edit cannot set {0}").format(field))
	if not value:
		frappe.throw(_("Pick a value"))
	if field == "status" and value not in applicant_status_options():
		frappe.throw(_("{0} is not a Job Applicant status").format(value))
	if field == "status" and value == JOB_APPLICANT_REJECTED:
		# A rejection needs its reason, and maybe its email: `reject`.
		frappe.throw(_("Use Reject to reject candidates, with a reason"))
	changed, failed = [], []
	emails_skipped = 0
	for name in _bulk_names(names):
		try:
			doc = frappe.get_doc(JOB_APPLICANT, name)
			if doc.get(field) != value:
				doc.set(field, value)
				doc.flags.send_stage_emails = bool(cint(send_emails))
				doc.save()
				emails_skipped += bool(doc.flags.get("stage_emails_skipped"))
			changed.append(name)
		except Exception as error:
			frappe.clear_last_message()
			failed.append({"name": name, "error": str(error) or type(error).__name__})
	return {"changed": changed, "failed": failed, "emails_skipped": emails_skipped}


@frappe.whitelist(methods=["POST"])
def bulk_schedule(
	names: str | list,
	stage: str,
	scheduled_on: str,
	from_time: str,
	to_time: str,
	send_emails: bool = True,
) -> dict:
	"""Move several candidates to an interview stage and schedule its Interview, as
	careers' Desk "Schedule Interview" did.

	Entering a stage with an Interview Type creates the candidate's Interview (see
	`pipeline.create_stage_interview`); this gives it the date and times. A candidate
	already in the stage with an Interview of that type waiting for a decision gets
	that one scheduled. A candidate whose job's stage has no Interview Type fails."""
	if not (scheduled_on and from_time and to_time):
		frappe.throw(_("Pick the date and the times"))
	if from_time >= to_time:
		frappe.throw(_("The interview must end after it starts"))
	# A past interview would owe feedback at once and set off the panel's reminders.
	if get_datetime(f"{scheduled_on} {from_time}") <= now_datetime():
		frappe.throw(_("Pick a date and time that has not passed"))
	frappe.has_permission(INTERVIEW, "write", throw=True)
	scheduled, failed = [], []
	for name in _bulk_names(names):
		try:
			interview = stage_interview(name, stage, bool(cint(send_emails)))
			interview.update({"scheduled_on": scheduled_on, "from_time": from_time, "to_time": to_time})
			interview.save()
			scheduled.append({"candidate": name, "interview": interview.name})
		except Exception as error:
			frappe.clear_last_message()
			failed.append({"name": name, "error": str(error) or type(error).__name__})
	return {"scheduled": scheduled, "failed": failed}


# Rolls back one candidate's rejection when it fails, keeping the others.
REJECT_SAVEPOINT = "next_hire_reject"


@frappe.whitelist(methods=["GET"])
def get_rejection_options(name: str | None = None, reason: str | None = None) -> dict:
	"""What the Reject dialog needs besides the reason picker, which searches Rejection
	Reason itself: whether any reason exists (`has_reasons`), the reason to start with
	(`default_reason`, Next Hire Settings' Default Rejection Reason), whether the user may email
	candidates (`can_email`), for a `reason` the email template it sends (`template`, the
	reason's own, else the Default Rejection Reason's), and, for one candidate
	(`name`), the email they would get (`email`, rendered). `reason` comes back so the
	dialog can tell which pick an answer is for. The email shows the candidate's address,
	so it needs the email permission, as sending does."""
	frappe.has_permission(JOB_APPLICANT, "write", throw=True)
	can_email = bool(
		frappe.has_permission(JOB_APPLICANT, "email", doc=name)
		if name
		else frappe.has_permission(JOB_APPLICANT, "email")
	)
	default = get_settings().get("default_rejection_reason")
	result = {
		"can_email": can_email,
		"has_reasons": bool(frappe.get_list(REJECTION_REASON, pluck="name", limit=1)),
		# Next Hire Settings' Default Rejection Reason, which the dialog starts with.
		"default_reason": default if default and frappe.db.exists(REJECTION_REASON, default) else None,
		"reason": reason,
		"template": _rejection_template(reason) if reason else None,
		"email": None,
	}
	if name and can_email and (template := result["template"]):
		doc = frappe.get_doc(JOB_APPLICANT, name)
		doc.check_permission("read")
		email = frappe.get_doc(EMAIL_TEMPLATE, template).get_formatted_email(_rejection_context(doc))
		result["email"] = {
			"reason": reason,
			"to": doc.email_id,
			"template": template,
			"subject": email["subject"],
			# Rendered with what the candidate typed on the careers site: shown as HTML
			# in the dialog, so it is sanitized.
			"message": sanitize_html(email["message"]),
		}
	return result


@frappe.whitelist(methods=["POST"])
def reject(names: str | list, reason: str, send_email: bool = False) -> dict:
	"""Reject candidates: status Rejected, with the `reason` (only the hiring team sees
	it). With `send_email`, each gets the reason's email template, or the Default Rejection
	Reason's; the reason itself is not in the email unless the template adds it.

	Each candidate is saved as a document, so write permission and other apps' hooks
	apply; `flags.next_hire_rejection` tells them Next Hire handles the email. A
	candidate that fails is reported and the others are still rejected."""
	frappe.has_permission(JOB_APPLICANT, "write", throw=True)
	if not reason or not frappe.db.exists(REJECTION_REASON, reason):
		frappe.throw(_("Pick a rejection reason"))
	template = _rejection_template(reason) if sbool(send_email) else None
	if sbool(send_email) and not template:
		frappe.throw(
			_(
				"Set an email template on the reason, or a Default Rejection Reason with one in Next Hire Settings, first"
			)
		)
	changed, failed, skipped, emailed = [], [], [], 0
	for name in _bulk_names(names):
		# Each candidate is all or nothing: a failed email undoes their rejection too.
		frappe.db.savepoint(REJECT_SAVEPOINT)
		try:
			doc = frappe.get_doc(JOB_APPLICANT, name)
			if doc.status == JOB_APPLICANT_REJECTED:
				# Already rejected: no second email, and their reason stays.
				skipped.append(name)
				continue
			context = None
			if template and doc.email_id:
				frappe.has_permission(JOB_APPLICANT, "email", doc=doc, throw=True)
				context = _rejection_context(doc)
				# Render first, so a broken template stops before anything is saved.
				frappe.get_doc(EMAIL_TEMPLATE, template).get_formatted_email(context)
			doc.status = JOB_APPLICANT_REJECTED
			doc.custom_nh_rejection_reason = reason
			doc.flags.next_hire_rejection = True
			doc.save()
			if context is not None:
				send_template(template, [doc.email_id], context, JOB_APPLICANT, doc.name)
				emailed += 1
			changed.append(name)
		except Exception as error:
			frappe.db.rollback(save_point=REJECT_SAVEPOINT)
			frappe.clear_last_message()
			failed.append({"name": name, "error": str(error) or type(error).__name__})
	return {"changed": changed, "failed": failed, "skipped": skipped, "emailed": emailed}


def _rejection_context(doc) -> dict:
	"""What a rejection template can use: the same as a stage email of the candidate's
	stage (`pipeline.email_context`), with what other apps add to it."""
	stage = doc.get("custom_nh_stage")
	row = next((row for row in job_stages(doc.job_title) if row.stage == stage), None) if stage else None
	return email_context(doc, row)


def _rejection_template(reason: str) -> str | None:
	"""The reason's own email template, else the one of Next Hire Settings' Default
	Rejection Reason."""
	default = get_settings().get("default_rejection_reason")
	return frappe.db.get_value(REJECTION_REASON, reason, "email_template") or (
		default and frappe.db.get_value(REJECTION_REASON, default, "email_template")
	)


def _bulk_names(names: str | list) -> list[str]:
	names = frappe.parse_json(names) if isinstance(names, str) else names
	names = list(dict.fromkeys(names or []))
	if not names:
		frappe.throw(_("Pick at least one candidate"))
	if len(names) > MAX_BULK_CANDIDATES:
		frappe.throw(_("Change at most {0} candidates at a time").format(MAX_BULK_CANDIDATES))
	return names


@frappe.whitelist(methods=["GET"])
def search_candidates(txt: str = "", limit: int = SEARCH_LIMIT) -> list[dict]:
	"""Active candidates (not Accepted or Rejected) for a picker, newest first, with their
	email and job title: the Calendar's Schedule interview.

	A search matches the start of the name, email or ID, through their indexes. When
	that finds too few, it also matches inside the name and email of the newest
	SEARCH_RECENT candidates, so a surname finds recent candidates without reading
	every row.

	The email goes only to users who may email candidates, as on the Candidate page and
	the Calendar. For the others the search does not match on it either, so a typed
	address cannot tell whether a candidate has it."""
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	can_email = bool(frappe.has_permission(JOB_APPLICANT, "email"))
	limit = min(max(cint(limit), 1), SEARCH_LIMIT)
	filters = [["status", "not in", closed_statuses()]]
	fields = ["name", "applicant_name", "email_id", "job_title"]
	searched = ["applicant_name", "email_id"] if can_email else ["applicant_name"]
	txt = (txt or "").strip()
	if not txt:
		rows = frappe.get_list(
			JOB_APPLICANT, fields=fields, filters=filters, order_by="creation desc", limit=limit
		)
	else:
		start = like_pattern(txt, inside=False)
		rows = frappe.get_list(
			JOB_APPLICANT,
			fields=fields,
			filters=filters,
			or_filters=[
				*([field, "like", start] for field in searched),
				["name", "like", start],
			],
			order_by="creation desc",
			limit=limit,
		)
		if len(rows) < limit:
			rows += _search_recent(
				txt, filters, fields, searched, limit - len(rows), [row.name for row in rows]
			)
	titles = dict(
		frappe.get_all(
			JOB_OPENING,
			filters={"name": ["in", list({row.job_title for row in rows if row.job_title}) or [""]]},
			fields=["name", "job_title"],
			as_list=True,
		)
	)
	return [
		{
			"name": row.name,
			"applicant_name": row.applicant_name or row.name,
			"email": row.email_id if can_email else None,
			"job_title": titles.get(row.job_title) or row.job_title,
		}
		for row in rows
	]


def _search_recent(
	txt: str, filters: list, fields: list, searched: list[str], limit: int, skip: list[str]
) -> list:
	"""Candidates among the newest SEARCH_RECENT with `txt` inside one of the `searched` fields."""
	oldest = frappe.db.get_all(
		JOB_APPLICANT, fields=["creation"], order_by="creation desc", start=SEARCH_RECENT - 1, limit=1
	)
	inside = like_pattern(txt)
	return frappe.get_list(
		JOB_APPLICANT,
		fields=fields,
		filters=[
			*filters,
			["name", "not in", skip or [""]],
			*([["creation", ">=", oldest[0].creation]] if oldest else []),
		],
		or_filters=[[field, "like", inside] for field in searched],
		order_by="creation desc",
		limit=limit,
	)


# Cards on the Top matches strip, and the most it can show.
TOP_MATCHES = 4
MAX_TOP_MATCHES = 12


@frappe.whitelist(methods=["GET"])
def get_top_matches(job: str | None = None, limit: int = TOP_MATCHES) -> dict:
	"""The Top matches strip of the Candidates page, while scoring with AI is on: the
	active candidates of `job` with the highest match score above 0, each with the job's skills
	they have, their AI assessment's reason, and the day they were last scored. Without `job`,
	the open job with the newest AI assessment. `total` is the job's active candidates with a
	score. Off (`enabled` false) and empty while scoring with AI is off."""
	from next_hire.utils.ai import PROVIDER as AI_PROVIDER
	from next_hire.utils.ai import ai_settings

	check_read(JOB_APPLICANT)
	if not ai_settings():
		return {"enabled": False, "job": None, "title": None, "total": 0, "updated": None, "rows": []}
	job = job or _newest_scored_job()
	# A job the user may not read shows nothing, not even its title.
	title = (
		frappe.db.get_value(JOB_OPENING, job, "job_title")
		if job and frappe.has_permission(JOB_OPENING, "read", doc=job)
		else None
	)
	if not job or title is None:
		return {"enabled": True, "job": None, "title": None, "total": 0, "updated": None, "rows": []}

	filters = [
		["job_title", "=", job],
		["status", "not in", closed_statuses()],
		["custom_nh_match_details", "is", "set"],
		["custom_nh_match_score", ">", 0],
	]
	rows = frappe.get_list(
		JOB_APPLICANT,
		filters=filters,
		fields=[
			"name",
			"applicant_name",
			"designation",
			"custom_nh_current_title",
			"custom_nh_current_company",
			"custom_nh_match_score",
			"custom_nh_match_details",
		],
		order_by="custom_nh_match_score desc, creation desc",
		limit_page_length=page_size(limit, MAX_TOP_MATCHES),
	)
	cards, updated = [], None
	for row in rows:
		results = frappe.parse_json(row.custom_nh_match_details) or []
		by_provider = {result.get("provider"): result for result in results if isinstance(result, dict)}
		skills, ai = by_provider.get("skills") or {}, by_provider.get(AI_PROVIDER) or {}
		updated = max(updated or "", ai.get("scored_on") or "") or None
		cards.append(
			{
				"name": row.name,
				"applicant_name": row.applicant_name,
				"designation": row.designation,
				"current_title": row.custom_nh_current_title,
				"current_company": row.custom_nh_current_company,
				"score": flt(row.custom_nh_match_score),
				"skills_matched": skills.get("matched") or [],
				"skills_total": len(skills.get("matched") or []) + len(skills.get("missing") or []),
				"reason": ai.get("reason") or None,
				# The AI assessment is marked "Check this one" (hidden text, or words aimed at an AI).
				"check": bool(ai.get("check")),
			}
		)
	return {
		"enabled": True,
		"job": job,
		"title": title,
		"total": count(JOB_APPLICANT, filters),
		"updated": updated,
		"rows": cards,
	}


def _newest_scored_job() -> str | None:
	"""The open job the user may read whose candidate was scored most recently."""
	readable = frappe.get_list(
		JOB_OPENING,
		filters=[["status", "=", JOB_OPENING_OPEN]],
		pluck="name",
		limit_page_length=MAX_LIST_ROWS,
	)
	if not readable:
		return None
	applicant = frappe.qb.DocType(JOB_APPLICANT)
	rows = (
		frappe.qb.from_(applicant)
		.select(applicant.job_title)
		.where(applicant.job_title.isin(readable))
		.where(applicant.status.notin(closed_statuses()))
		.where(applicant.custom_nh_match_details.isnotnull())
		.where(applicant.custom_nh_match_score > 0)
		.orderby(applicant.modified, order=Order.desc)
		.limit(1)
		.run()
	)
	return rows[0][0] if rows else None
