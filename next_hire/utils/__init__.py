import html
import re
from collections import Counter, defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from functools import wraps

import frappe
from frappe import _
from frappe.model import no_value_fields, std_fields, table_fields
from frappe.query_builder import Criterion
from frappe.query_builder.functions import Count
from frappe.utils import (
	add_months,
	cint,
	get_datetime,
	getdate,
	now_datetime,
	parse_addr,
	sbool,
	split_emails,
	today,
)
from frappe.utils.caching import request_cache
from pypika.terms import Tuple

from next_hire.utils.constants import (
	BOOKING_FIELDS,
	COMMENT,
	COMMUNICATION,
	CURRENCY,
	DOCSTATUS_CANCELLED,
	DOCSTATUS_SUBMITTED,
	EMPLOYEE,
	EMPLOYEE_ACTIVE,
	EVENT,
	EVENT_ATTENDING,
	EVENT_PARTICIPANTS,
	HR_SETTINGS,
	HR_STAFF_ROLES,
	INTERVIEW,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	JOB_APPLICANT,
	JOB_OPENING,
	JOB_OPENING_OPEN,
	JOB_OPENING_STAGE,
	USER,
)
from next_hire.utils.settings import closed_statuses

DEFAULT_PERIOD_DAYS = 30
MAX_PERIOD_DAYS = 366
MAX_PAGE_ROWS = 100
# A list with a page size picker (20, 100, 500, 2500), like the Desk list view.
MAX_LIST_ROWS = 2500
# A list count stops after this many rows, like the Desk list view. The page shows
# "1000+" and counts every row only when the user asks.
COUNT_LIMIT = 1000
# Seconds an exact count may run on MariaDB before it gives up.
COUNT_TIMEOUT = 5
# Names per `in` filter, so a large cohort stays a reasonable query.
IN_FILTER_CHUNK = 1000

# A `frappe.get_list` field that counts rows. It keeps the doctype permissions.
COUNT = {"COUNT": "*", "as": "count"}
NOT_CANCELLED = ["docstatus", "!=", DOCSTATUS_CANCELLED]
SUBMITTED = ["docstatus", "=", DOCSTATUS_SUBMITTED]
STAGES_FIELD = "custom_nh_stages"


@dataclass(frozen=True)
class Period:
	start: date
	end: date

	@classmethod
	def from_args(cls, from_date: str | None = None, to_date: str | None = None) -> "Period":
		end = getdate(to_date or today())
		start = getdate(from_date) if from_date else end - timedelta(days=DEFAULT_PERIOD_DAYS - 1)
		if start > end:
			frappe.throw(_("The start date must be on or before the end date"))
		if (end - start).days >= MAX_PERIOD_DAYS:
			frappe.throw(_("The date range can be at most {0} days").format(MAX_PERIOD_DAYS))
		return cls(start, end)

	@property
	def days(self) -> int:
		return (self.end - self.start).days + 1

	@property
	def previous(self) -> "Period":
		"""The period of the same length just before this one, for the change figures."""
		end = self.start - timedelta(days=1)
		return Period(end - timedelta(days=self.days - 1), end)

	def date_filter(self, field: str) -> list:
		return [field, "between", [self.start, self.end]]

	def datetime_filter(self, field: str) -> list:
		return [field, "between", [f"{self.start} 00:00:00", f"{self.end} 23:59:59.999999"]]


def count(doctype: str, filters: list, or_filters: list | None = None) -> int:
	rows = frappe.get_list(doctype, fields=[COUNT], filters=filters, or_filters=or_filters, order_by=None)
	return cint(rows[0].count) if rows else 0


def list_count(
	doctype: str, filters: list, or_filters: list | None = None, exact=False, limit: int | None = None
) -> dict:
	"""Count of a list, capped at `limit` (COUNT_LIMIT). `more` is True above it. With `exact`,
	counts every row; `count` is None when MariaDB times out."""
	# `db_query_compat`: a Not Equals, Not In, Not Like or Less than keeps the rows
	# whose field is empty, as `frappe.get_list` (the rows) and Desk count them.
	rows = frappe.qb.get_query(
		doctype,
		fields=["name"],
		filters=filters,
		or_filters=or_filters,
		ignore_permissions=False,
		db_query_compat=True,
	)
	if not sbool(exact):
		limit = limit or COUNT_LIMIT
		rows = rows.limit(limit + 1)
		total = frappe.qb.from_(rows).select(Count("*")).run()[0][0]
		return {"count": min(total, limit), "more": total > limit}

	sql, values = frappe.qb.from_(rows).select(Count("*")).walk()
	if frappe.db.db_type == "mariadb":
		sql = f"SET STATEMENT max_statement_time={COUNT_TIMEOUT} FOR {sql}"
	try:
		return {"count": frappe.db.sql(sql, values)[0][0], "more": False}
	except Exception as error:
		if not frappe.db.is_statement_timeout(error):
			raise
		return {"count": None, "more": True}


def like_pattern(text: str, inside: bool = True) -> str:
	"""A LIKE pattern that finds `text` as typed: `%` and `_` in it are characters, not
	wildcards. With `inside`, it matches anywhere; without, at the start."""
	escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
	return f"%{escaped}%" if inside else f"{escaped}%"


# How many renames in a row `renamed_job` follows.
MAX_RENAMES = 5


def renamed_job(name: str) -> str:
	"""`name`, or the job's newer name after a rename. Frappe logs each rename as an Edit comment on
	the job; this follows them."""
	seen = {name}
	while not frappe.db.exists(JOB_OPENING, name):
		newer = frappe.db.get_value(
			COMMENT,
			{
				"reference_doctype": JOB_OPENING,
				"reference_name": ["!=", name],
				"comment_type": "Edit",
				"content": ["like", like_pattern(f"<strong>{name}</strong>")],
			},
			"reference_name",
			order_by="creation desc",
		)
		if not newer or newer in seen or len(seen) > MAX_RENAMES:
			break
		seen.add(newer)
		name = newer
	return name


# A tag starts with a letter after "<" or "</", so "< 1 year" and "> 3 years" stay text.
HTML_TAG = re.compile(r"</?[a-zA-Z][^>]*>")


def plain_text(value):
	"""A string the user typed, as plain text: tags gone and `&amp;` back to `&`.
	Frappe strips unsafe tags from a text field on save, and that escapes the
	ampersands too, so "Tom & Jerry <b>x</b>" would be stored as "Tom &amp; Jerry x".
	Values that are not strings pass through."""
	if not isinstance(value, str):
		return value
	return html.unescape(HTML_TAG.sub("", value)) if "<" in value else value


def paged(rows: list, limit: int) -> dict:
	"""One page of a list: the first `limit` rows, and whether more follow. The caller
	reads `limit + 1` rows, so it knows about the next page without a COUNT."""
	return {"has_more": len(rows) > limit, "rows": rows[:limit]}


def count_by(doctype: str, field: str, filters: list) -> dict:
	rows = frappe.get_list(doctype, fields=[field, COUNT], filters=filters, group_by=field, order_by=None)
	# Empty and unset values are one bucket.
	counts = Counter()
	for row in rows:
		counts[row[field] or None] += cint(row.count)
	return dict(counts)


def posted_filters(operator: str, value) -> list[list]:
	"""Filters for "posted <operator> value", where posted is Posted On, or the created
	date when Posted On is empty. Two filter sets, one query each.

	Frappe compares an empty Posted On as the earliest possible date, so a single
	filter would treat a job with no Posted On as posted long ago.
	"""
	return [
		[["posted_on", "is", "set"], ["posted_on", operator, value]],
		[["posted_on", "is", "not set"], ["creation", operator, value]],
	]


def bucket(day: date, period: Period, grain: str) -> date:
	if grain == "week":
		return period.start + timedelta(days=7 * ((day - period.start).days // 7))
	return day.replace(day=1)


def buckets(period: Period, grain: str) -> list[date]:
	if grain == "week":
		return [period.start + timedelta(days=7 * week) for week in range((period.days + 6) // 7)]
	months, month = [], period.start.replace(day=1)
	while month <= period.end:
		months.append(month)
		month = getdate(add_months(month, 1))
	return months


def is_hr_staff(user: str | None = None) -> bool:
	"""Whether the user has one of the roles that run hiring (`HR_STAFF_ROLES`). A user
	without one, such as an Interviewer, is a panel member."""
	return bool(set(frappe.get_roles(user)) & set(HR_STAFF_ROLES))


def on_my_panel(user: str | None = None):
	"""A filter for interviews whose panel has the user: a subquery on Interview Detail,
	as one item of a filter list (see `in_open_jobs`)."""
	detail = frappe.qb.DocType(INTERVIEW_DETAIL)
	mine = (
		frappe.qb.from_(detail)
		.select(detail.parent)
		.where((detail.parenttype == INTERVIEW) & (detail.interviewer == (user or frappe.session.user)))
	)
	return frappe.qb.DocType(INTERVIEW).name.isin(mine)


def interview_scope() -> list:
	"""The interviews Home and the Calendar show: every one the user can read for HR staff;
	for a panel member (an Interviewer), only the interviews they are on, whatever the role
	may read."""
	return [] if is_hr_staff() else [on_my_panel()]


def check_interview_change(doc) -> None:
	"""HR staff may reschedule or cancel any interview they can write; a panel member only
	one they are on, as the Calendar shows them."""
	doc.check_permission("write")
	check_on_panel(doc)


def check_on_panel(doc) -> None:
	"""A panel member (not HR staff) acts only on the interviews they are on."""
	if not is_hr_staff() and frappe.session.user not in {row.interviewer for row in doc.interview_details}:
		frappe.throw(_("You can change only the interviews you are on"), frappe.PermissionError)


def check_read(*doctypes: str) -> None:
	for doctype in doctypes:
		frappe.has_permission(doctype, "read", throw=True)


def exportable_doctypes() -> list[str]:
	"""Doctypes the user may export as a list. Frappe's Export permission, but not an
	owner-only one: a list holds other people's records too."""
	user = frappe.get_user()
	user.get_can_read()
	return [doctype for doctype in user.can_export if frappe.permissions.can_export(doctype)]


def check_export(doctype: str) -> None:
	if doctype not in exportable_doctypes():
		frappe.throw(_("You are not allowed to export {0}").format(_(doctype)), frappe.PermissionError)


def requires_hr_staff(fn: Callable) -> Callable:
	"""Decorator: refuse users without an HR role. Put it above a cache decorator."""

	@wraps(fn)
	def wrapper(*args, **kwargs):
		if not is_hr_staff():
			frappe.throw(_("Only HR staff can see this"), frappe.PermissionError)
		return fn(*args, **kwargs)

	return wrapper


def requires_read(*doctypes: str):
	"""Decorator: `check_read` before the function runs. Put it above a cache decorator,
	so the check runs on every call, also when the result comes from the cache."""

	def decorator(fn):
		@wraps(fn)
		def wrapper(*args, **kwargs):
			check_read(*doctypes)
			return fn(*args, **kwargs)

		return wrapper

	return decorator


def overdue_criterion(applicant, limits: dict[tuple[str, str], int], now):
	"""Candidates in the stage since before now minus the stage's time limit, for `limits`
	by (job, stage). One condition per distinct limit, with the (job, stage) pairs in an IN
	list: one OR term per pair nests too deep for pypika once there are many jobs."""
	pairs = defaultdict(list)
	for (job, stage), days in limits.items():
		pairs[days].append(Tuple(job, stage))
	return Criterion.any(
		Tuple(applicant.job_title, applicant.custom_nh_stage).isin(rows)
		& (applicant.custom_nh_stage_since < now - timedelta(days=days))
		for days, rows in pairs.items()
	)


def number_format(currency: str | None) -> str:
	"""How a currency writes numbers ("#,##,###.##" for INR), as Desk does: the Currency's
	`number_format`, else the site's."""
	return (currency and frappe.db.get_value(CURRENCY, currency, "number_format")) or (
		frappe.db.get_default("number_format") or "#,###.##"
	)


def page_size(limit, maximum: int = MAX_PAGE_ROWS) -> int:
	return min(max(cint(limit), 1), maximum)


def posted_on(job: frappe._dict):
	"""The posted date of a job: Posted On, or the created date when it is empty."""
	return job.posted_on or job.creation


def opened_on(job: frappe._dict):
	"""When a job last opened (Opened On), from which its days open count; its posted
	date for a job without one."""
	return job.get("custom_nh_opened_on") or posted_on(job)


def in_open_jobs(doctype: str, field: str = "job_title"):
	"""A filter for rows whose `field` links an open job. It skips Job Opening permissions,
	which a panel member does not have: the rows' own permissions decide what the user sees.

	It is a subquery, `field IN (SELECT name FROM tabJob Opening WHERE ...)`, so the job
	names never travel to Python and the database plans both parts together. Frappe
	takes it as one item of a filter list.
	"""
	jobs = frappe.qb.get_query(JOB_OPENING, fields=["name"], filters=[["status", "=", JOB_OPENING_OPEN]])
	return frappe.qb.DocType(doctype)[field].isin(jobs)


def applicant_statuses(job_names: list[str]) -> dict[str, Counter]:
	"""Applicants per job and status, in one grouped query."""
	if not job_names:
		return {}
	statuses = defaultdict(Counter)
	for row in frappe.get_list(
		JOB_APPLICANT,
		fields=["job_title", "status", COUNT],
		filters=[["job_title", "in", job_names]],
		group_by="job_title, status",
		order_by=None,
	):
		statuses[row.job_title][row.status] = row.count
	return statuses


def source_key(source: str | None, utm_source: str | None) -> tuple[str | None, str | None]:
	"""The one source an applicant counts in: their `source` when set (an employee
	referral sets it to Employee Referral), otherwise their UTM source, lowercased and
	tagged "campaign", otherwise not set."""
	if source:
		return (source, None)
	utm = (utm_source or "").strip().lower()
	return (utm, "campaign") if utm else (None, None)


def applicant_status_options() -> list[str]:
	"""Job Applicant statuses in the order of the field options. A status that a site
	adds is included, so lists and boards follow the site."""
	options = frappe.get_meta(JOB_APPLICANT).get_options("status") or ""
	return [option for option in options.split("\n") if option]


def active_statuses() -> list[str]:
	"""Statuses of a candidate still in the process: every status except Accepted and Rejected."""
	return [status for status in applicant_status_options() if status not in closed_statuses()]


def user_info(users) -> dict[str, dict]:
	"""Full name, image and designation of each user, for avatars and panel rows.

	Reads User without the doctype permissions: Desk shows the name and image of
	any user to every desk user, and this returns nothing more. The designation is
	the one on the user's active Employee, read the same way: only that one field.
	"""
	names = sorted({user for user in users if user})
	if not names:
		return {}
	designations = designations_of(names)
	return {
		row.name: {
			"user": row.name,
			"full_name": row.full_name or row.name,
			"image": row.user_image,
			"designation": designations.get(row.name),
		}
		for row in frappe.get_all(
			USER, fields=["name", "full_name", "user_image"], filters={"name": ["in", names]}
		)
	}


def designations_of(users: list[str]) -> dict[str, str]:
	"""The designation of each user's active Employee."""
	if not users:
		return {}
	return {
		row.user_id: row.designation
		for row in frappe.get_all(
			EMPLOYEE,
			fields=["user_id", "designation"],
			filters={"user_id": ["in", users], "status": EMPLOYEE_ACTIVE, "designation": ["is", "set"]},
		)
	}


def submitted_feedback(interview_names: list[str]) -> set[tuple[str, str]]:
	"""The (interview, interviewer) pairs with submitted feedback.

	Reads Interview Feedback without the doctype permissions: an interviewer can read
	only their own feedback, so the panel progress would look incomplete to them. This
	returns only who submitted, never the feedback, and only for interviews the user
	can read.
	"""
	if not interview_names:
		return set()
	return {
		(row.interview, row.interviewer)
		for row in frappe.get_all(
			INTERVIEW_FEEDBACK,
			fields=["interview", "interviewer"],
			filters=[["interview", "in", interview_names], SUBMITTED],
		)
	}


def interview_rounds(rows) -> dict[tuple[str, str], str]:
	"""The round of each (job, Interview Type): the job's stage that uses the type.
	Interview Types are often per job ("QA Engineer | HM Technical Interview"); the
	stage ("HM Technical Interview") names the round the same way across jobs.

	Reads the stage rows without Job Opening permissions: only stage names of the
	jobs of interviews the user can read are returned."""
	jobs = {row.job_opening for row in rows if row.get("job_opening")}
	if not jobs:
		return {}
	return {
		(row.parent, row.interview_type): row.stage
		for row in frappe.get_all(
			JOB_OPENING_STAGE,
			fields=["parent", "stage", "interview_type"],
			filters={
				"parent": ["in", list(jobs)],
				"parenttype": JOB_OPENING,
				"parentfield": STAGES_FIELD,
				"interview_type": ["is", "set"],
			},
			order_by="idx asc",
		)
	}


def round_of(row, rounds: dict[tuple[str, str], str]) -> str | None:
	"""The interview's round, else its Interview Type."""
	return rounds.get((row.get("job_opening"), row.get("interview_type"))) or row.get("interview_type")


def interview_panels(interview_names: list[str]) -> dict[str, list[str]]:
	"""The interviewers of each interview, in the order of the panel table."""
	if not interview_names:
		return {}
	panels = defaultdict(list)
	for row in frappe.get_list(
		INTERVIEW_DETAIL,
		fields=["parent", "interviewer"],
		filters=[["parent", "in", interview_names]],
		parent_doctype=INTERVIEW,
		order_by="idx asc",
	):
		if row.interviewer and row.interviewer not in panels[row.parent]:
			panels[row.parent].append(row.interviewer)
	return panels


def check_once_a_day(doctype: str, name: str, email: str, template: str) -> None:
	"""Refuse a second reminder to the same person about the same document within a day."""
	if reminded_recently(doctype, name, email, template):
		frappe.throw(_("A reminder was already sent to {0} in the last 24 hours").format(email))


def reminded_recently(doctype: str, name: str, email: str, template: str) -> bool:
	"""Whether the person got the reminder about the document in the last 24 hours.
	Only an email sent with that reminder's `template` counts, not any other email
	about the document (a reschedule, a stage email)."""
	since = now_datetime() - timedelta(days=1)
	sent = frappe.get_all(
		COMMUNICATION,
		filters={
			"reference_doctype": doctype,
			"reference_name": name,
			"email_template": template,
			"sent_or_received": "Sent",
			"recipients": ["like", f"%{email}%"],
			"creation": [">=", since],
		},
		pluck="recipients",
	)
	# The LIKE also matches "joann@x.com" for "ann@x.com": compare whole addresses.
	email = email.strip().lower()
	return any(
		parse_addr(address)[1].lower() == email
		for recipients in sent
		for address in split_emails(recipients or "")
	)


def check_modified(doc, modified: str | None) -> None:
	if modified and get_datetime(modified) != get_datetime(doc.modified):
		frappe.throw(
			_(
				"{0} {1} was saved by someone else after you opened it. Open it again to see their changes."
			).format(_(doc.doctype), doc.name),
			frappe.TimestampMismatchError,
		)


def table_rows(value) -> list[dict]:
	"""The rows a form sent for a table. Anything but a list of rows is refused."""
	rows = value or []
	if not isinstance(rows, list) or not all(isinstance(row, dict) for row in rows):
		frappe.throw(_("Each row of a table must be a set of fields"))
	return rows


def merge_rows(doc, fieldname: str, rows: list[dict], columns) -> None:
	# A row sent with its `name` updates that row, so the columns the form leaves out keep their values.
	existing = {row.name: row for row in doc.get(fieldname) or []}
	merged = []
	for row in rows:
		values = {column: row.get(column) for column in columns}
		name = row.get("name")
		child = existing.pop(name, None) if isinstance(name, str) and name else None
		if child is not None:
			child.update(values)
		merged.append(values if child is None else child)
	doc.set(fieldname, merged)
	for idx, row in enumerate(doc.get(fieldname), start=1):
		row.idx = idx


def feedback_reminders(
	interview_names: list[str], sent_after: datetime | None = None
) -> dict[tuple[str, str], dict]:
	"""The feedback reminders sent about each interview, per (interview, user): how many
	(`count`), the last one's time (`last`) and Communication (`email`), and whether it
	was sent in the last 24 hours (`recent`), which holds back the next. Counts the
	emails sent with HR Settings' feedback reminder template, by hand or by the hourly job.
	`sent_after` reads only the reminders sent since then."""
	template = frappe.db.get_single_value(HR_SETTINGS, "feedback_reminder_notification_template")
	if not (interview_names and template):
		return {}
	sent = frappe.get_all(
		COMMUNICATION,
		fields=["name", "reference_name", "recipients", "creation"],
		filters={
			"reference_doctype": INTERVIEW,
			"reference_name": ["in", interview_names],
			"email_template": template,
			"sent_or_received": "Sent",
			**({"creation": [">=", sent_after]} if sent_after else {}),
		},
		order_by="creation asc",
	)
	if not sent:
		return {}
	addresses = {
		email.strip().lower() for row in sent for email in (row.recipients or "").split(",") if email.strip()
	}
	users = {
		email.lower(): user
		for user, email in frappe.get_all(
			USER, filters={"email": ["in", list(addresses)]}, fields=["name", "email"], as_list=True
		)
	}
	since = now_datetime() - timedelta(days=1)
	reminders = {}
	for row in sent:
		for email in (row.recipients or "").split(","):
			user = users.get(email.strip().lower())
			if not user:
				continue
			key = (row.reference_name, user)
			count = reminders[key]["count"] if key in reminders else 0
			reminders[key] = {
				"count": count + 1,
				"last": row.creation,
				"email": row.name,
				"recent": row.creation >= since,
			}
	return reminders


def accepted_invites(interview_names: list[str]) -> set[tuple[str, str]]:
	"""The (interview, interviewer) pairs who accepted the calendar invite."""
	return {key for key, reply in event_replies(interview_names).items() if reply == EVENT_ATTENDING}


def event_replies(interview_names: list[str]) -> dict[tuple[str, str], str]:
	"""Each (interview, user or email)'s reply to the calendar invite: Yes, No or Maybe.

	Reads the stock Event linked to the interview (`reference_doctype` Interview): its
	participants' Attending, and its owner's from the Event's own Attending (Frappe keeps
	the owner's reply there, not in a participant row). A participant with a User is
	keyed by the user, else by the email. Event and its participants are read without
	their permissions, the same as `submitted_feedback`: only the replies are returned,
	for interviews the user can read.
	"""
	if not interview_names:
		return {}
	rows = frappe.get_all(
		EVENT,
		fields=["name", "reference_docname", "owner", "attending"],
		filters={"reference_doctype": INTERVIEW, "reference_docname": ["in", interview_names]},
	)
	events = {row.name: row.reference_docname for row in rows}
	if not events:
		return {}
	replies = {(row.reference_docname, row.owner): row.attending for row in rows if row.attending}
	participants = frappe.get_all(
		EVENT_PARTICIPANTS,
		fields=["parent", "email", "attending"],
		filters={"parent": ["in", list(events)], "parenttype": EVENT, "attending": ["is", "set"]},
	)
	emails = {row.email for row in participants if row.email}
	users = (
		dict(
			frappe.get_all(
				USER, fields=["email", "name"], filters={"email": ["in", list(emails)]}, as_list=True
			)
		)
		if emails
		else {}
	)
	for row in participants:
		replies[(events[row.parent], users.get(row.email, row.email))] = row.attending
	return replies


CANDIDATE_REPLIES = {"Yes": "accepted", "No": "declined", "Maybe": "maybe"}


def candidate_replies(interview_names: list[str]) -> dict[str, str]:
	"""The candidate's answer per interview: accepted, declined, maybe, booked or no_reply. Read
	without Event permissions, so pass only interviews the user can read."""
	if not interview_names:
		return {}
	meta = frappe.get_meta(EVENT)
	booking = [field for field in BOOKING_FIELDS if meta.has_field(field)]
	rows = frappe.get_all(
		EVENT,
		fields=["name", "reference_docname", *booking],
		filters={"reference_doctype": INTERVIEW, "reference_docname": ["in", interview_names]},
		order_by="creation asc",
	)

	events = {row.reference_docname: row for row in rows}
	if not events:
		return {}
	attending = {
		row.parent: row.attending
		for row in frappe.get_all(
			EVENT_PARTICIPANTS,
			fields=["parent", "attending"],
			filters={
				"parent": ["in", [row.name for row in events.values()]],
				"parenttype": EVENT,
				"reference_doctype": JOB_APPLICANT,
			},
		)
	}
	replies = {}
	for interview, event in events.items():
		reply = CANDIDATE_REPLIES.get(attending.get(event.name) or "")
		if reply:
			replies[interview] = reply
		elif any(event.get(field) for field in booking):
			replies[interview] = "booked"
		elif event.name in attending:
			replies[interview] = "no_reply"
	return replies


def as_time(value) -> time | None:
	if value is None or value == "":
		return None
	if isinstance(value, time):
		return value
	if isinstance(value, timedelta):
		return (datetime.min + value).time()
	return get_datetime(f"2000-01-01 {value}").time()


def interview_ended(interview: frappe._dict, now: datetime) -> bool:
	"""True once the interview's day is past, or its end time has passed today."""
	day = getdate(interview.scheduled_on)
	if day != now.date():
		return day < now.date()
	end = as_time(interview.to_time)
	return end is not None and datetime.combine(day, end) <= now


def clock_time(value) -> str | None:
	"""A Time field as HH:MM."""
	parsed = as_time(value)
	return parsed.strftime("%H:%M") if parsed else None


def job_titles(names) -> dict[str, str]:
	"""The title of each job, read without Job Opening permissions: pass only the jobs of
	candidates or interviews the user may read. A panel member cannot read Job Opening."""
	names = list({name for name in names if name})
	if not names:
		return {}
	return dict(
		frappe.get_all(
			JOB_OPENING, fields=["name", "job_title"], filters={"name": ["in", names]}, as_list=True
		)
	)


def set_job_titles(rows: list[frappe._dict]) -> list[frappe._dict]:
	"""Set `job_title` on interview rows from their `job_opening` (`job_titles`)."""
	titles = job_titles(row.job_opening for row in rows)
	for row in rows:
		row.job_title = titles.get(row.job_opening)
	return rows


def first_assignee(assign: str | None) -> str | None:
	"""The first user a document is assigned to, from the standard `_assign` column."""
	if not assign:
		return None
	try:
		users = frappe.parse_json(assign)
	except ValueError:
		return None
	return users[0] if isinstance(users, list) and users else None


# Desk-style filters: the fields and operators Desk's list view offers for a doctype.
# `filter_fields` lists them for the Filter menu and `field_filters` turns its
# [field, operator, value] rows into filters. The rules follow Frappe's
# `frappe/public/js/frappe/ui/filters/` (`field_select.js`, `filter.js`).
NUMBER_FIELD_TYPES = ("Int", "Float", "Currency", "Percent", "Rating", "Duration")
DATE_FIELD_TYPES = ("Date", "Datetime")
# Every condition of Desk's filter, in its order. The tree conditions apply to a Link
# to a tree doctype only (`frappe.boot.nested_set_doctypes`).
CONDITIONS = (
	"=",
	"!=",
	"like",
	"not like",
	"in",
	"not in",
	"is",
	">",
	"<",
	">=",
	"<=",
	"between",
	"timespan",
)
TREE_CONDITIONS = (
	"descendants of",
	"descendants of (inclusive)",
	"not descendants of",
	"ancestors of",
	"not ancestors of",
)
# Desk's `invalid_condition_map`: the conditions a field type does not offer.
INVALID_CONDITIONS = {
	"Date": ("like", "not like"),
	"Datetime": ("like", "not like", "in", "not in", "=", "!="),
	"Data": ("between", "timespan"),
	"Time": ("between", "timespan"),
	"Select": ("like", "not like", "between", "timespan"),
	"Link": ("between", "timespan", ">", "<", ">=", "<="),
	"Currency": ("between", "timespan"),
	"Color": ("between", "timespan"),
	"Check": tuple(condition for condition in CONDITIONS if condition != "="),
	"Code": ("between", "timespan", ">", "<", ">=", "<=", "in", "not in"),
	"HTML Editor": ("between", "timespan", ">", "<", ">=", "<=", "in", "not in"),
	"Markdown Editor": ("between", "timespan", ">", "<", ">=", "<=", "in", "not in"),
	"Password": ("between", "timespan", ">", "<", ">=", "<=", "in", "not in"),
	"Rating": ("like", "not like", "between", "in", "not in", "timespan"),
	"Int": ("like", "not like", "between", "in", "not in", "timespan"),
	"Float": ("like", "not like", "between", "in", "not in", "timespan"),
	"Percent": ("like", "not like", "between", "in", "not in", "timespan"),
}
# The values of the "is" and "timespan" conditions, as Desk offers them.
IS_VALUES = ("set", "not set")
TIMESPANS = (
	"last 7 days",
	"last 14 days",
	"last 30 days",
	"last 90 days",
	"last week",
	"last month",
	"last quarter",
	"last 6 months",
	"last year",
	"yesterday",
	"today",
	"tomorrow",
	"this week",
	"this month",
	"this quarter",
	"this year",
	"next 7 days",
	"next 14 days",
	"next 30 days",
	"next week",
	"next month",
	"next quarter",
	"next 6 months",
	"next year",
)


def filter_kind(fieldtype: str) -> str:
	"""Which value control the Filter menu draws for a field type."""
	if fieldtype in NUMBER_FIELD_TYPES:
		return "number"
	if fieldtype in DATE_FIELD_TYPES:
		return "date"
	return {"Select": "select", "Link": "link", "Check": "check"}.get(fieldtype, "text")


@request_cache
def tree_doctypes() -> set[str]:
	"""Doctypes stored as a tree, for the tree conditions."""
	return set(frappe.get_all("DocField", {"fieldname": "lft"}, pluck="parent"))


def filter_conditions(fieldtype: str, options: str | None) -> tuple[str, ...]:
	"""The conditions Desk's filter offers for a field: all, minus the invalid ones for
	its type, plus the tree conditions on a Link to a tree doctype."""
	invalid = INVALID_CONDITIONS.get(fieldtype, ())
	conditions = tuple(condition for condition in CONDITIONS if condition not in invalid)
	if fieldtype == "Link" and options in tree_doctypes():
		conditions += TREE_CONDITIONS
	return conditions


UNFILTERABLE_FIELDS = ("_comments",)


def filter_fields(doctype: str, skip: tuple = ()) -> list[dict]:
	"""Fields the Filter menu offers, child fields as `Child Doctype.fieldname`. Unlike Desk, hidden
	fields are left out."""
	meta = frappe.get_meta(doctype)
	readable = meta.get_permlevel_access("read")
	own, tables = [], []
	for std in std_fields:
		fieldname = std["fieldname"]
		if (
			fieldname in skip
			or fieldname in UNFILTERABLE_FIELDS
			or (fieldname == "docstatus" and not meta.is_submittable)
		):
			continue
		options = doctype if fieldname == "name" else std.get("options")
		own.append(_filter_field(fieldname, std["fieldtype"], _(std["label"]), options))
	for df in meta.fields:
		if (
			df.is_virtual
			or df.hidden
			or df.fieldname in skip
			or df.fieldname in UNFILTERABLE_FIELDS
			or df.permlevel not in readable
		):
			continue
		if df.fieldtype in table_fields:
			tables.append(df)
		elif df.fieldtype not in no_value_fields:
			own.append(_filter_field(df.fieldname, df.fieldtype, _label(df), df.options))
	fields = sorted(own, key=lambda field: field["label"].lower())
	seen = set()
	for table in tables:
		children = [
			df
			for df in frappe.get_meta(table.options).fields
			if not df.is_virtual and not df.hidden and df.fieldtype not in no_value_fields
		]
		if table.fieldtype == "Table MultiSelect":
			children = [df for df in children if df.fieldtype == "Link"][:1]
		suffix = _(table.label) if table.label else table.options
		for df in sorted(children, key=lambda df: _label(df).lower()):
			key = f"{table.options}.{df.fieldname}"
			if key in seen:
				continue
			seen.add(key)
			fields.append(_filter_field(key, df.fieldtype, f"{_label(df)} ({suffix})", df.options))
	return fields


def _label(df) -> str:
	return _(df.label) if df.label else df.fieldname


def _filter_field(key: str, fieldtype: str, label: str, options) -> dict:
	kind = filter_kind(fieldtype)
	return {
		"fieldname": key,
		"label": label,
		"fieldtype": fieldtype,
		"kind": kind,
		"operators": filter_conditions(fieldtype, options),
		"options": [option for option in (options or "").split("\n") if option] if kind == "select" else None,
		"doctype": options if kind == "link" else None,
	}


def field_filters(doctype: str, rows, skip: tuple = ()) -> list[list]:
	"""Filters from the Filter menu's [field, operator, value] rows. Each field and
	operator is checked against `filter_fields`, so a URL edited by hand cannot filter on a level the user
	cannot read. A child table field becomes a [child doctype, field, operator, value]
	filter. Rows without a value are drafts."""
	if not rows:
		return []
	allowed = {field["fieldname"]: field for field in filter_fields(doctype, skip)}
	filters = []
	for row in rows:
		if not isinstance(row, list | tuple) or len(row) != 3:
			frappe.throw(_("A filter needs a field, an operator and a value"))
		fieldname, operator, value = row
		field = allowed.get(fieldname)
		if not field or operator not in field["operators"]:
			frappe.throw(_("Unknown filter: {0} {1}").format(fieldname, operator))
		if value in (None, ""):
			continue
		condition = _field_filter(field, operator, value)
		child, _dot, column = fieldname.partition(".")
		filters.append([child, column, *condition[1:]] if column else condition)
	return filters


def _field_filter(field: dict, operator: str, value) -> list:
	"""One filter, with the value as Desk sends it for the condition."""
	fieldname = field["fieldname"].rpartition(".")[2]
	text = str(value).strip()
	if operator == "is":
		if text not in IS_VALUES:
			frappe.throw(_("Unknown filter value: {0}").format(value))
		return [fieldname, "is", text]
	if operator == "timespan":
		if text not in TIMESPANS:
			frappe.throw(_("Unknown timespan: {0}").format(value))
		return [fieldname, "timespan", text]
	if operator in ("like", "not like"):
		return [fieldname, operator, text if "%" in text else f"%{text}%"]
	if operator in ("in", "not in"):
		values = value if isinstance(value, list | tuple) else [part.strip() for part in text.split(",")]
		return [fieldname, operator, [part for part in values if part != ""]]
	if field["kind"] == "check":
		return [fieldname, "=", 1 if text in ("1", "Yes", "true") else 0]
	if operator == "between" or field["fieldtype"] in DATE_FIELD_TYPES:
		return _date_filter(fieldname, field["fieldtype"], operator, value)
	return [fieldname, operator, value]


def _date_filter(fieldname: str, fieldtype: str, operator: str, value) -> list:
	"""A date condition. On a Datetime field, a day means the whole day."""
	if operator == "between":
		parts = value if isinstance(value, list | tuple) else str(value).split(",")
		if len(parts) != 2 or not all(parts):
			frappe.throw(_("A date range needs a start and an end date"))
		start, end = getdate(parts[0]), getdate(parts[1])
		if start > end:
			frappe.throw(_("The start date must be on or before the end date"))
		if fieldtype == "Datetime":
			return [fieldname, "between", [f"{start} 00:00:00", f"{end} 23:59:59.999999"]]
		return [fieldname, "between", [str(start), str(end)]]
	day = getdate(value)
	if fieldtype != "Datetime":
		return [fieldname, operator, str(day)]
	moment = get_datetime(value)
	if operator not in (">", ">=", "<", "<=") or moment.time() != time.min:
		return [fieldname, operator, str(moment)]
	start, end = f"{day} 00:00:00", f"{day} 23:59:59.999999"
	return {
		">": [fieldname, ">", end],
		">=": [fieldname, ">=", start],
		"<": [fieldname, "<", start],
		"<=": [fieldname, "<=", end],
	}[operator]


def json_list(value) -> list:
	"""A list, or a JSON list as a request sends it."""
	if not value:
		return []
	return list(frappe.parse_json(value) if isinstance(value, str) else value)


def as_list(value) -> list[str]:
	"""One value, a list, or a JSON list (as a GET sends it), as a list of non-empty values."""
	if not value:
		return []
	if isinstance(value, str) and value.startswith("["):
		value = frappe.parse_json(value)
	values = value if isinstance(value, list | tuple) else [value]
	# Names only: anything else (a dict, a nested list) would reach the filter as an operator.
	return [item for item in values if isinstance(item, str) and item]
