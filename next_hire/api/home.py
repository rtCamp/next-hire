"""Home endpoints, one per card, so each card loads on its own.

Each endpoint checks read permission on the doctypes its card shows, and reads through
`frappe.get_list`, so the user's role permissions, user permissions and permission
query conditions apply. The jobs card uses `next_hire.api.jobs.get_jobs`.
"""

import html
from collections import defaultdict
from datetime import date, timedelta

import frappe
from frappe import _
from frappe.query_builder.functions import Count
from frappe.utils import cint, get_datetime, getdate, now_datetime, strip_html, today

from next_hire.utils import (
	COUNT,
	NOT_CANCELLED,
	SUBMITTED,
	Period,
	accepted_invites,
	check_once_a_day,
	check_read,
	clock_time,
	count,
	count_by,
	interview_ended,
	interview_panels,
	interview_rounds,
	interview_scope,
	is_hr_staff,
	page_size,
	round_of,
	submitted_feedback,
	user_info,
)
from next_hire.utils.constants import (
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	HIRING_DOCTYPES,
	HR_SETTINGS,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	JOB_APPLICANT_OPEN,
	JOB_OFFER,
	JOB_OFFER_ACCEPTED,
	JOB_OFFER_AWAITING,
	JOB_OFFER_REJECTED,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	LEAVE_APPLICATION,
	LEAVE_APPROVED,
	TODO,
	TODO_OPEN,
	USER,
)
from next_hire.utils.email import send_template
from next_hire.utils.feedback import reminder_context
from next_hire.utils.settings import fresh_since, get_settings

INTERVIEW_RANGES = ("today", "week", "past", "day")
MAX_INTERVIEW_ROWS = 20
# Evaluations and pending feedback look at interviews held in the last this many days.
REVIEW_WINDOW_DAYS = 30
# Interviews read for Pending feedback. Far more than a team holds in the window.
MAX_REVIEW_INTERVIEWS = 500
# Evaluations the Home card loads at a time, and its tabs.
EVALUATION_PAGE = 5
EVALUATION_TABS = ("all", "waiting", "ready")
OFFER_HISTORY_DAYS = 90
FEEDBACK_HISTORY_DAYS = 90
MAX_OUT_OF_OFFICE_PEOPLE = 5
TASK_TITLE_LENGTH = 140
MAX_TASKS = 50


@frappe.whitelist(methods=["GET"])
def get_summary() -> dict:
	"""The greeting line and the KPI tiles. A number is None when the user cannot read its doctype."""
	current = getdate(today())
	last_7_days = Period(current - timedelta(days=6), current)
	last_30_days = Period(current - timedelta(days=29), current)
	week = _calendar_week(current)
	summary = dict.fromkeys(
		(
			"open_jobs",
			"new_applicants",
			"applicants_since_yesterday",
			"interviews_today",
			"interviews_this_week",
			"offers_out",
			"hires",
			"overdue_tasks",
		)
	)

	staff = is_hr_staff()
	if staff and _can_read(JOB_APPLICANT):
		summary["new_applicants"] = _metric(
			_count_applicants(last_7_days), _count_applicants(last_7_days.previous)
		)
		since = current - timedelta(days=1)
		summary["applicants_since_yesterday"] = count(
			JOB_APPLICANT, [["creation", ">=", f"{since} 00:00:00"]]
		)

	if staff and _can_read(JOB_OPENING):
		totals = frappe.get_list(
			JOB_OPENING,
			fields=[COUNT, {"SUM": "vacancies", "as": "openings"}],
			filters=[["status", "=", JOB_OPENING_OPEN]],
			order_by=None,
		)[0]
		summary["open_jobs"] = {"jobs": cint(totals.count), "openings": cint(totals.openings)}

	if _can_read(INTERVIEW):
		summary["interviews_today"] = _count_interviews(Period(current, current))
		summary["interviews_this_week"] = _metric(_count_interviews(week), _count_interviews(week.previous))

	if staff and _can_read(JOB_OFFER):
		awaiting = [["status", "=", JOB_OFFER_AWAITING], SUBMITTED]
		summary["offers_out"] = {
			"value": count(JOB_OFFER, awaiting),
			"sent": count(JOB_OFFER, [*awaiting, last_7_days.date_filter("offer_date")]),
		}

	if staff and _can_read(EMPLOYEE):
		summary["hires"] = _metric(_count_hires(last_30_days), _count_hires(last_30_days.previous))

	if _can_read(TODO):
		summary["overdue_tasks"] = count(TODO, [*_my_open_tasks(), ["date", "<", current]], HIRING_TASK)

	return summary


@frappe.whitelist(methods=["GET"])
def get_interviews(when: str = "today", day: str | None = None) -> dict:
	"""Interviews today, this week (Monday to Sunday), in the past, or on one day
	(`when="day"` with `day`), with their panel."""
	check_read(INTERVIEW)
	if when not in INTERVIEW_RANGES:
		frappe.throw(_("Unknown interview range: {0}").format(when))

	current = getdate(today())
	filters = [["status", "!=", INTERVIEW_CANCELLED], NOT_CANCELLED, *interview_scope()]
	order_by = "scheduled_on asc, from_time asc"
	if when == "today":
		filters.append(["scheduled_on", "=", current])
	elif when == "day":
		if not day:
			frappe.throw(_("Pick a day"))
		filters.append(["scheduled_on", "=", getdate(day)])
	elif when == "week":
		filters.append(_calendar_week(current).date_filter("scheduled_on"))
	else:
		filters.append(["scheduled_on", "<", current])
		order_by = "scheduled_on desc, from_time desc"

	interviews = frappe.get_list(
		INTERVIEW,
		fields=[*_INTERVIEW_FIELDS, "status", "from_time", "to_time"],
		filters=filters,
		order_by=order_by,
		limit=MAX_INTERVIEW_ROWS,
	)
	panels = interview_panels([row.name for row in interviews])
	people = user_info(user for users in panels.values() for user in users)
	accepted = accepted_invites([row.name for row in interviews])
	rounds = interview_rounds(interviews)
	return {
		"rows": [
			{
				**_interview_row(row),
				"status": row.status,
				# The stage the interview belongs to, for the bar color the Calendar uses too.
				"round": round_of(row, rounds),
				"from_time": clock_time(row.from_time),
				"to_time": clock_time(row.to_time),
				"interviewers": [
					{**people[user], "accepted": (row.name, user) in accepted}
					for user in panels.get(row.name, [])
					if user in people
				],
			}
			for row in interviews
		]
	}


@frappe.whitelist(methods=["GET"])
def get_interview_days(from_date: str, to_date: str) -> dict:
	"""Interviews per day in a range, for the dots on the month calendar."""
	check_read(INTERVIEW)
	period = Period.from_args(from_date, to_date)
	rows = frappe.get_list(
		INTERVIEW,
		fields=["scheduled_on", COUNT],
		filters=[
			period.date_filter("scheduled_on"),
			["status", "!=", INTERVIEW_CANCELLED],
			NOT_CANCELLED,
			*interview_scope(),
		],
		group_by="scheduled_on",
		order_by=None,
	)
	return {"days": {str(row.scheduled_on): cint(row.count) for row in rows if row.scheduled_on}}


@frappe.whitelist(methods=["GET"])
def get_out_of_office() -> dict:
	"""Interviewers of today's interviews who are on approved leave today."""
	check_read(LEAVE_APPLICATION, INTERVIEW)
	current = getdate(today())
	interviews = frappe.get_list(
		INTERVIEW,
		filters=[
			["scheduled_on", "=", current],
			["status", "!=", INTERVIEW_CANCELLED],
			NOT_CANCELLED,
			*interview_scope(),
		],
		pluck="name",
		order_by=None,
	)
	interviewers = {user for users in interview_panels(interviews).values() for user in users}
	# Employee and Leave Application are read without their permissions, as the
	# Calendar's free times do: only who is away today is returned, for the interviewers
	# of interviews the user can read. Leave's status is permission level 1, which many
	# sites give only to Leave Approver, so a permission-checked filter on it would fail.
	employees = (
		dict(
			frappe.get_all(
				EMPLOYEE,
				filters={"user_id": ["in", list(interviewers)]},
				fields=["name", "user_id"],
				as_list=True,
			)
		)
		if interviewers
		else {}
	)
	if not employees:
		return {"total": 0, "people": []}
	leaves = frappe.get_all(
		LEAVE_APPLICATION,
		fields=["employee", "employee_name"],
		filters=[
			["employee", "in", list(employees)],
			["status", "=", LEAVE_APPROVED],
			["from_date", "<=", current],
			["to_date", ">=", current],
			SUBMITTED,
		],
		order_by="employee_name asc",
	)
	people = {leave.employee: leave.employee_name for leave in leaves}
	shown = list(people.items())[:MAX_OUT_OF_OFFICE_PEOPLE]
	users = user_info(employees[employee] for employee, _name in shown)
	return {
		"total": len(people),
		"people": [
			{
				"employee": employee,
				"name": name,
				"image": users.get(employees[employee], {}).get("image"),
			}
			for employee, name in shown
		],
	}


@frappe.whitelist(methods=["GET"])
def get_applicants_to_review(limit: int = 4) -> dict:
	"""The newest Open applications, and how many of them are new (the New window of
	Next Hire Settings)."""
	check_read(JOB_APPLICANT)
	if not is_hr_staff():
		# A panel member reviews no applicants; the page hides the card too.
		return {"new": 0, "rows": []}
	open_status = ["status", "=", JOB_APPLICANT_OPEN]
	since = fresh_since()
	rows = frappe.get_list(
		JOB_APPLICANT,
		fields=[
			"name",
			"applicant_name",
			"job_title",
			"job_title.job_title as job_name",
			"source",
			"custom_nh_match_score as match_score",
			"custom_nh_match_details as match_details",
			"creation",
		],
		filters=[open_status],
		order_by="creation desc",
		limit=page_size(limit, 10),
	)
	return {
		"new": count(JOB_APPLICANT, [open_status, ["creation", ">=", since]]) if since else 0,
		"rows": [_review_row(row, since) for row in rows],
	}


def _review_row(row: frappe._dict, since) -> dict:
	details = row.pop("match_details")
	return {
		**row,
		# No provider result means no score. A Percent column stores empty as 0.
		"match_score": row.match_score if details else None,
		"is_new": bool(since) and get_datetime(row.creation) >= since,
	}


@frappe.whitelist(methods=["GET"])
def get_tasks(limit: int = 5) -> dict:
	"""The user's open hiring ToDos: dated ones by due date first, then undated ones, newest first.

	A hiring ToDo is linked to a recruitment document (`HIRING_TASK`) or to none, like
	the ones the card's Add creates. ToDos from CRM, Helpdesk or Projects are left out.
	"""
	check_read(TODO)
	size = page_size(limit, MAX_TASKS)
	base = _my_open_tasks()
	fields = ["name", "description", "date", "priority", "reference_type", "reference_name"]
	rows = frappe.get_list(
		TODO,
		fields=fields,
		filters=[*base, ["date", "is", "set"]],
		or_filters=HIRING_TASK,
		order_by="date asc, creation asc",
		limit=size,
	)
	if len(rows) < size:
		rows += frappe.get_list(
			TODO,
			fields=fields,
			filters=[*base, ["date", "is", "not set"]],
			or_filters=HIRING_TASK,
			order_by="creation desc",
			limit=size - len(rows),
		)

	titles = _reference_titles(rows)
	return {
		"total": count(TODO, base, HIRING_TASK),
		"overdue": count(TODO, [*base, ["date", "<", getdate(today())]], HIRING_TASK),
		"rows": [
			{
				"name": row.name,
				"title": _task_title(row.description),
				"date": row.date,
				"priority": row.priority,
				"reference_type": row.reference_type,
				"reference_name": row.reference_name,
				"reference_title": titles.get((row.reference_type, row.reference_name)),
			}
			for row in rows
		],
	}


@frappe.whitelist(methods=["GET"])
def get_offers(limit: int = 3) -> dict:
	"""Submitted offers waiting for a reply, oldest first, and the replies of the last 90 days."""
	check_read(JOB_OFFER)
	current = getdate(today())
	awaiting = [["status", "=", JOB_OFFER_AWAITING], SUBMITTED]
	rows = frappe.get_list(
		JOB_OFFER,
		fields=["name", "job_applicant", "applicant_name", "designation", "offer_date"],
		filters=awaiting,
		order_by="offer_date asc",
		limit=page_size(limit, 10),
	)
	since = current - timedelta(days=OFFER_HISTORY_DAYS - 1)
	history = count_by(JOB_OFFER, "status", [SUBMITTED, ["offer_date", ">=", since]])
	settings = get_settings()
	expiry_days = cint(settings.offer_expiry_days)
	return {
		"waiting": count(JOB_OFFER, awaiting),
		"can_nudge": bool(settings.offer_reminder_template) and is_hr_staff(),
		"rows": [
			{
				**row,
				"days_waiting": (current - getdate(row.offer_date)).days if row.offer_date else None,
				"expires_in": (getdate(row.offer_date) + timedelta(days=expiry_days) - current).days
				if expiry_days and row.offer_date
				else None,
			}
			for row in rows
		],
		"history_days": OFFER_HISTORY_DAYS,
		"history": {
			"accepted": history.get(JOB_OFFER_ACCEPTED, 0),
			"rejected": history.get(JOB_OFFER_REJECTED, 0),
			"waiting": history.get(JOB_OFFER_AWAITING, 0),
		},
	}


@frappe.whitelist(methods=["GET"])
def get_pending_feedback(limit: int = 5, offset: int = 0) -> dict:
	"""Panel members who have not submitted feedback for an interview that took place,
	most late first, one page of them (`limit` from `offset`), with how many there are in
	all (`total`), and how long feedback took on average in the last 90 days."""
	check_read(INTERVIEW)
	current = getdate(today())
	interviews = _held_interviews()
	submitted = submitted_feedback([row.name for row in interviews])
	panels = interview_panels([row.name for row in interviews])

	staff = is_hr_staff()
	missing = [
		(row, interviewer)
		for row in interviews
		for interviewer in panels.get(row.name, [])
		if (row.name, interviewer) not in submitted
		# A panel member sees the feedback they owe, not their colleagues'.
		and (staff or interviewer == frappe.session.user)
	]
	missing.sort(key=lambda item: item[0].scheduled_on)
	start = max(cint(offset), 0)
	shown = missing[start : start + page_size(limit)]
	people = user_info(interviewer for _row, interviewer in shown)
	return {
		"total": len(missing),
		"can_remind": staff
		and bool(frappe.db.get_single_value(HR_SETTINGS, "feedback_reminder_notification_template")),
		"overdue": sum(1 for row, _interviewer in missing if getdate(row.scheduled_on) < current),
		"avg_days_to_submit": _average_feedback_days()
		if frappe.has_permission(INTERVIEW_FEEDBACK, "read")
		else None,
		"rows": [
			{
				**_interview_row(row),
				"interviewer": people.get(interviewer) or {"user": interviewer, "full_name": interviewer},
				"days_late": (current - getdate(row.scheduled_on)).days,
			}
			for row, interviewer in shown
		],
	}


@frappe.whitelist(methods=["GET"])
def get_evaluations(tab: str = "all", limit: int = EVALUATION_PAGE, offset: int = 0) -> dict:
	"""One page of the interviews that took place and wait for a decision, with how much
	of the panel has submitted feedback. The newest first. `tab` is "all", "waiting"
	(feedback still due) or "ready" (the whole panel is in). The tab and the page are
	applied in the query, so only the rows of the page are read. The first page also
	says how many there are in all (`total`)."""
	check_read(INTERVIEW)
	if tab not in EVALUATION_TABS:
		frappe.throw(_("Unknown evaluations tab: {0}").format(tab))
	size = page_size(limit)
	now = now_datetime()
	current = now.date()
	window = Period(current - timedelta(days=REVIEW_WINDOW_DAYS - 1), current)
	interview = frappe.qb.DocType(INTERVIEW)
	ended = (interview.scheduled_on < current) | (
		(interview.scheduled_on == current) & (interview.to_time <= now.strftime("%H:%M:%S"))
	)
	tab_filter = []
	if tab == "ready":
		tab_filter = [interview.name.isin(_ready_interviews(window))]
	elif tab == "waiting":
		tab_filter = [interview.name.notin(_ready_interviews(window))]
	filters = [
		window.date_filter("scheduled_on"),
		["status", "in", INTERVIEW_UNDECIDED],
		NOT_CANCELLED,
		ended,
		*interview_scope(),
		*tab_filter,
	]
	interviews = frappe.get_list(
		INTERVIEW,
		fields=_INTERVIEW_FIELDS,
		filters=filters,
		order_by="scheduled_on desc, to_time desc, name desc",
		limit_start=max(cint(offset), 0),
		# One more than the page, to know whether another page follows.
		limit_page_length=size + 1,
	)
	page = interviews[:size]
	total = None
	if not cint(offset):
		total = len(page)
		if len(interviews) > size:
			total = cint(frappe.get_list(INTERVIEW, fields=[COUNT], filters=filters, order_by=None)[0].count)
	names = [row.name for row in page]
	submitted = submitted_feedback(names)
	panels = interview_panels(names)
	return {
		"rows": [
			{
				**_interview_row(row),
				"panel": len(panels.get(row.name, [])),
				"submitted": sum(
					1 for interviewer in panels.get(row.name, []) if (row.name, interviewer) in submitted
				),
			}
			for row in page
		],
		"has_more": len(interviews) > size,
		"total": total,
	}


def _ready_interviews(window: Period):
	"""A subquery of the interviews in the window whose whole panel has submitted feedback.
	Read without permissions: it only narrows the permitted list of `get_evaluations`."""
	detail = frappe.qb.DocType(INTERVIEW_DETAIL)
	feedback = frappe.qb.DocType(INTERVIEW_FEEDBACK)
	held = frappe.qb.DocType(INTERVIEW).as_("held")
	return (
		frappe.qb.from_(detail)
		.join(held)
		.on(held.name == detail.parent)
		.left_join(feedback)
		.on(
			(feedback.interview == detail.parent)
			& (feedback.interviewer == detail.interviewer)
			& (feedback.docstatus == DOCSTATUS_SUBMITTED)
		)
		.select(detail.parent)
		.where(
			(detail.parenttype == INTERVIEW)
			& detail.interviewer.isnotnull()
			& held.scheduled_on.between(window.start, window.end)
		)
		.groupby(detail.parent)
		.having(Count(feedback.interviewer).distinct() == Count(detail.interviewer).distinct())
	)


@frappe.whitelist(methods=["GET"])
def get_time_off() -> dict:
	"""The user's leave balances, from HRMS. Empty when the user is not an active employee."""
	check_read(LEAVE_APPLICATION)
	from hrms.hr.doctype.leave_application.leave_application import get_leave_details

	# The user's own Employee record.
	employee = frappe.db.get_value(
		EMPLOYEE, {"user_id": frappe.session.user, "status": EMPLOYEE_ACTIVE}, "name"
	)
	if not employee:
		return {"employee": None, "rows": []}

	allocation = get_leave_details(employee, today()).get("leave_allocation") or {}
	return {
		"employee": employee,
		"rows": [
			{
				"leave_type": leave_type,
				"remaining": details.get("remaining_leaves"),
				"total": details.get("total_leaves"),
			}
			for leave_type, details in allocation.items()
		],
	}


@frappe.whitelist(methods=["POST"])
def nudge_offer(name: str) -> None:
	"""Email the candidate the Job Offer Reminder Template of Next Hire Settings, about
	an offer waiting for a reply. At most once a day per offer."""
	frappe.has_permission(JOB_OFFER, "email", doc=name, throw=True)
	_check_hr_staff()
	template = get_settings().offer_reminder_template
	if not template:
		frappe.throw(_("Set a Job Offer Reminder Template in Next Hire Settings first"))
	offer = frappe.get_doc(JOB_OFFER, name)
	if offer.docstatus != 1 or offer.status != JOB_OFFER_AWAITING:
		frappe.throw(_("Only an offer waiting for a reply can be nudged"))
	if not offer.applicant_email:
		frappe.throw(_("The offer has no candidate email"))
	check_once_a_day(JOB_OFFER, name, offer.applicant_email, template)
	send_template(template, [offer.applicant_email], offer.as_dict(), JOB_OFFER, name)


@frappe.whitelist(methods=["POST"])
def remind_feedback(interview: str, interviewer: str) -> dict:
	"""Email one panel member the stock HRMS feedback reminder template (HR Settings),
	for an interview they have not given feedback on. At most once a day per person
	and interview. Returns the sent email (`email`, its Communication), for users who
	may read the candidate's emails (`candidate.get_email`)."""
	frappe.has_permission(INTERVIEW, "email", doc=interview, throw=True)
	_check_hr_staff()
	if interviewer == frappe.session.user:
		frappe.throw(_("You cannot send a reminder to yourself"))
	template = frappe.db.get_single_value(HR_SETTINGS, "feedback_reminder_notification_template")
	if not template:
		frappe.throw(_("Set the Interview Feedback Reminder template in HR Settings first"))
	status, docstatus = frappe.db.get_value(INTERVIEW, interview, ["status", "docstatus"]) or (None, None)
	if status == INTERVIEW_CANCELLED or docstatus == DOCSTATUS_CANCELLED:
		frappe.throw(_("A cancelled interview needs no feedback"))
	if interviewer not in interview_panels([interview]).get(interview, []):
		frappe.throw(_("{0} is not on the panel of this interview").format(interviewer))
	if (interview, interviewer) in submitted_feedback([interview]):
		frappe.throw(_("{0} has already given feedback").format(interviewer))
	email = frappe.db.get_value(USER, interviewer, "email")
	if not email:
		frappe.throw(_("{0} has no email address").format(interviewer))
	check_once_a_day(INTERVIEW, interview, email, template)
	doc = frappe.get_doc(INTERVIEW, interview)
	sent = send_template(template, [email], reminder_context(doc), INTERVIEW, interview)
	can_read = doc.job_applicant and frappe.has_permission(JOB_APPLICANT, "email", doc=doc.job_applicant)
	return {"email": sent if can_read else None}


# Interview fields every interview row shows. The applicant name and job title come
# from the linked documents.
_INTERVIEW_FIELDS = [
	"name",
	"job_applicant",
	"job_applicant.applicant_name as applicant_name",
	"job_opening",
	"job_opening.job_title as job_title",
	"interview_type",
	"scheduled_on",
]


def _interview_row(row: frappe._dict) -> dict:
	return {
		"name": row.name,
		"job_applicant": row.job_applicant,
		"applicant_name": row.applicant_name or row.job_applicant,
		"job_opening": row.job_opening,
		"job_title": row.job_title,
		"interview_type": row.interview_type,
		"date": row.scheduled_on,
	}


def _held_interviews() -> list[frappe._dict]:
	"""Interviews of the last REVIEW_WINDOW_DAYS that have ended and wait for a decision, oldest first."""
	now = now_datetime()
	current = now.date()
	window = Period(current - timedelta(days=REVIEW_WINDOW_DAYS - 1), current)
	interviews = frappe.get_list(
		INTERVIEW,
		fields=[*_INTERVIEW_FIELDS, "to_time"],
		filters=[
			window.date_filter("scheduled_on"),
			["status", "in", INTERVIEW_UNDECIDED],
			NOT_CANCELLED,
			*interview_scope(),
		],
		order_by="scheduled_on asc, to_time asc",
		limit=MAX_REVIEW_INTERVIEWS,
	)
	return [row for row in interviews if interview_ended(row, now)]


def _average_feedback_days() -> float | None:
	"""Average days from the interview to its submitted feedback, for feedback of the last 90 days."""
	since = getdate(today()) - timedelta(days=FEEDBACK_HISTORY_DAYS - 1)
	rows = frappe.get_list(
		INTERVIEW_FEEDBACK,
		fields=["creation", "interview.scheduled_on as scheduled_on"],
		filters=[SUBMITTED, ["creation", ">=", f"{since} 00:00:00"]],
		order_by=None,
	)
	days = [
		max((getdate(row.creation) - getdate(row.scheduled_on)).days, 0) for row in rows if row.scheduled_on
	]
	return round(sum(days) / len(days), 1) if days else None


def _reference_titles(tasks: list[frappe._dict]) -> dict[tuple[str, str], str]:
	"""The title of each document a task points to, when its doctype has a title field
	and the user can read it."""
	by_doctype = defaultdict(set)
	for task in tasks:
		if task.reference_type and task.reference_name:
			by_doctype[task.reference_type].add(task.reference_name)

	titles = {}
	for doctype, names in by_doctype.items():
		title_field = frappe.get_meta(doctype).title_field
		if not title_field or title_field == "name" or not frappe.has_permission(doctype, "read"):
			continue
		for row in frappe.get_list(
			doctype, fields=["name", title_field], filters=[["name", "in", list(names)]], order_by=None
		):
			titles[(doctype, row.name)] = row.get(title_field)
	return titles


# With `_my_open_tasks`, as or_filters: a ToDo linked to a hiring document or to none.
HIRING_TASK = [["reference_type", "in", HIRING_DOCTYPES], ["reference_type", "is", "not set"]]


def _my_open_tasks() -> list:
	return [["allocated_to", "=", frappe.session.user], ["status", "=", TODO_OPEN]]


def _task_title(description: str | None) -> str:
	text = " ".join(html.unescape(strip_html(description or "")).split())
	return text if len(text) <= TASK_TITLE_LENGTH else text[: TASK_TITLE_LENGTH - 1] + "…"


def _calendar_week(day: date) -> Period:
	"""Monday to Sunday of the week the day is in."""
	start = day - timedelta(days=day.weekday())
	return Period(start, start + timedelta(days=6))


def _count_applicants(period: Period) -> int:
	return count(JOB_APPLICANT, [period.datetime_filter("creation")])


def _count_interviews(period: Period) -> int:
	return count(
		INTERVIEW,
		[
			period.date_filter("scheduled_on"),
			["status", "!=", INTERVIEW_CANCELLED],
			NOT_CANCELLED,
			*interview_scope(),
		],
	)


def _check_hr_staff() -> None:
	"""Remind and Nudge are HR's actions: a panel member cannot email colleagues or candidates from Home."""
	if not is_hr_staff():
		frappe.throw(_("Only HR can send reminders"), frappe.PermissionError)


def _count_hires(period: Period) -> int:
	"""Candidates who joined in the period: an Employee linked to their Job Applicant."""
	return count(EMPLOYEE, [["job_applicant", "is", "set"], period.date_filter("date_of_joining")])


def _can_read(doctype: str) -> bool:
	return bool(frappe.has_permission(doctype, "read"))


def _metric(value, previous) -> dict:
	return {"value": value, "previous": previous}
