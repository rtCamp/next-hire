"""Calendar page: the interviews of a date range with their panel, the interviews
that wait on the user, and scheduling: Schedule interview, Reschedule and Cancel.

Interviews are read through `frappe.get_list`, so the user's role permissions, user
permissions and permission query conditions apply. The panel, the invites and the
meeting links are read only for the interviews the user can read.

A scheduled interview keeps a stock Event linked to it (`reference_doctype`
Interview): its time, its participants (the panel and the candidate) and where it
happens. With "Send calendar invites" and the user's Google Calendar connected in
Desk, the Event syncs to Google, which emails the invites and adds a Meet link.
"""

from datetime import date, datetime, time, timedelta

import frappe
from frappe import _
from frappe.utils import add_days, cint, formatdate, get_datetime, getdate, now_datetime

from next_hire.api.integrations import connected_calendars
from next_hire.utils import (
	NOT_CANCELLED,
	Period,
	accepted_invites,
	as_time,
	candidate_replies,
	check_interview_change,
	check_on_panel,
	check_once_a_day,
	check_read,
	clock_time,
	event_replies,
	interview_email,
	interview_ended,
	interview_panels,
	interview_rounds,
	interview_scope,
	interviews,
	round_of,
	submitted_feedback,
	user_info,
)
from next_hire.utils.constants import (
	APPOINTMENT_GROUP,
	COMMUNICATION,
	DOCSTATUS_SUBMITTED,
	EMPLOYEE,
	EVENT,
	EVENT_ATTENDING,
	EVENT_DECLINED,
	EVENT_PARTICIPANTS,
	GOOGLE_CALENDAR,
	HR_SETTINGS,
	INTERVIEW,
	INTERVIEW_CANCELLED,
	INTERVIEW_DETAIL,
	INTERVIEW_FEEDBACK,
	INTERVIEW_TYPE,
	INTERVIEW_TYPE_PANEL,
	INTERVIEW_UNDECIDED,
	JOB_APPLICANT,
	LEAVE_APPLICATION,
	LEAVE_APPROVED,
	MEETING_TYPES,
	SCHEDULER_LINK,
	STAGE_LOG,
	USER,
)
from next_hire.utils.email import default_sender, send_template
from next_hire.utils.feedback import reminder_context
from next_hire.utils.integrations import frappe_appointment, invite_replies
from next_hire.utils.integrations.invite_replies import interview_event as _interview_event
from next_hire.utils.pipeline import job_stages, stage_interview
from next_hire.utils.settings import get_settings

# The month view shows six weeks, the longest range the page asks for.
MAX_CALENDAR_DAYS = 42
# Interviews sent for one range. Far more than a team holds in six weeks; the page
# says when the range has more.
MAX_EVENTS = 500
# "Needs your action" looks this many days back for feedback and ahead for invites.
FEEDBACK_WINDOW_DAYS = 30
INVITE_WINDOW_DAYS = 7
# A safety cap on each list of Needs your action. The windows above keep them short;
# the sidebar shows a few and the rest on Show all.
MAX_ACTIONS = 50
# Schedule and Reschedule look up free times for at most this many days and people.
MAX_BUSY_DAYS = 14
MAX_BUSY_PEOPLE = 12
# Candidates the picker asks match scores for at once.
MAX_MATCH_SCORES = 50
# How long a cancel can be undone.
UNDO_MINUTES = 10
# Scheduling links: interviews from today to this many days ahead, and interviews
# without a time made in the last NEEDS_TIME_DAYS days, at most MAX_TRACKER of each.
TRACKER_DAYS = 14
NEEDS_TIME_DAYS = 30
MAX_TRACKER = 200
# Functions called with (interview name, booking link) that return the link for that
# candidate, as their stage email sends it (careers adds its interview token).
BOOKING_LINK_HOOK = "next_hire_booking_link"
# Office hours free times use when Next Hire Settings has none, in minutes from midnight.
DAY_START = 9 * 60
DAY_END = 19 * 60
SLOT_STEP = 30

NO_MEETING = {
	"meeting_link": None,
	"location": None,
	"meeting_type": None,
	"meeting_made": False,
	"invited": False,
	"booked": False,
}

_EVENT_FIELDS = [
	"name",
	"job_applicant",
	"job_applicant.applicant_name as applicant_name",
	"job_applicant.email_id as email",
	"job_applicant.custom_nh_stage as stage",
	"job_applicant.custom_nh_match_score as match",
	"job_applicant.custom_nh_match_details as match_details",
	"job_opening",
	"job_opening.job_title as job_title",
	"interview_type",
	"status",
	"scheduled_on",
	"from_time",
	"to_time",
]


def _emailable_applicants(names: set[str]) -> set[str]:
	"""The applicants whose address the user may see: the email permission on Job
	Applicant, and the applicant readable by them."""
	if not names or not frappe.has_permission(JOB_APPLICANT, "email"):
		return set()
	return set(
		frappe.get_list(
			JOB_APPLICANT, filters=[["name", "in", list(names)]], pluck="name", limit_page_length=0
		)
	)


@frappe.whitelist(methods=["GET"])
def get_events(from_date: str, to_date: str) -> dict:
	"""Interviews from `from_date` to `to_date` (at most MAX_CALENDAR_DAYS), oldest
	first, with the panel, who accepted the invite or sent feedback, and where they happen.

	`truncated` is True when the range holds more than MAX_EVENTS interviews."""
	period = Period.from_args(from_date, to_date)
	if period.days > MAX_CALENDAR_DAYS:
		frappe.throw(_("The calendar shows at most {0} days").format(MAX_CALENDAR_DAYS))

	rows = frappe.get_list(
		INTERVIEW,
		fields=_EVENT_FIELDS,
		filters=[
			period.date_filter("scheduled_on"),
			["status", "!=", INTERVIEW_CANCELLED],
			NOT_CANCELLED,
			*interview_scope(),
		],
		order_by="scheduled_on asc, from_time asc",
		limit=MAX_EVENTS + 1,
	)
	truncated = len(rows) > MAX_EVENTS
	rows = rows[:MAX_EVENTS]
	names = [row.name for row in rows]
	panels = interview_panels(names)
	people = user_info(user for users in panels.values() for user in users)
	accepted = accepted_invites(names)
	replies = candidate_replies(names)
	submitted = submitted_feedback(names)
	meetings = _meetings(names)
	rounds = interview_rounds(rows)
	past_feedback = _feedback_counts(rows)
	reminded = _reminded_today(names, people)
	# The candidate's address goes only to users who may email candidates, as the
	# Candidate page gives it: the role's email permission, and the applicant among the
	# ones the user may read (user permissions and query conditions, in one list read
	# rather than a document load per interview). The send checks the record again.
	emailable = _emailable_applicants({row.job_applicant for row in rows if row.job_applicant})

	return {
		"truncated": truncated,
		# HRMS emails a daily feedback reminder to panelists who have not given feedback.
		"feedback_reminder": bool(
			frappe.db.get_single_value(HR_SETTINGS, "send_interview_feedback_reminder")
		),
		# The user has a Google Calendar in Desk, so Reschedule can offer Google Meet.
		"google_calendar": bool(_google_calendar()),
		"events": [
			{
				"name": row.name,
				"job_applicant": row.job_applicant,
				"applicant_name": row.applicant_name or row.job_applicant,
				"email": row.email if row.job_applicant in emailable else None,
				"stage": row.stage,
				"job_opening": row.job_opening,
				"job_title": row.job_title,
				"interview_type": row.interview_type,
				# The stage the interview belongs to: the Calendar groups and colors by it.
				"round": round_of(row, rounds),
				# The candidate's resume match, 0 to 100, or None.
				"match": _scored(row.match, row.match_details),
				# Feedback given on the candidate's other interviews.
				"past_feedback": past_feedback.get((row.job_applicant, row.name), 0),
				"status": row.status,
				"date": str(row.scheduled_on),
				"from_time": clock_time(row.from_time),
				"to_time": clock_time(row.to_time),
				**meetings.get(row.name, NO_MEETING),
				"candidate_reply": replies.get(row.name),
				"panel": [
					{
						**people[user],
						"accepted": (row.name, user) in accepted,
						"submitted": (row.name, user) in submitted,
						# A feedback reminder went to them in the last day (one a day at most).
						"reminded": (row.name, user) in reminded,
					}
					for user in panels.get(row.name, [])
					if user in people
				],
			}
			for row in rows
		],
	}


def _feedback_counts(rows) -> dict[tuple[str, str], int]:
	"""Submitted feedback on each candidate's other interviews, by (applicant, interview).
	Only counts are read, so feedback is read without its permissions."""
	applicants = list({row.job_applicant for row in rows if row.job_applicant})
	if not applicants:
		return {}
	given = frappe.get_all(
		INTERVIEW_FEEDBACK,
		fields=["job_applicant", "interview"],
		filters={"job_applicant": ["in", applicants], "docstatus": DOCSTATUS_SUBMITTED},
	)
	return {
		(row.job_applicant, row.name): sum(
			1
			for feedback in given
			if feedback.job_applicant == row.job_applicant and feedback.interview != row.name
		)
		for row in rows
	}


def _reminded_today(interview_names: list[str], users) -> set[tuple[str, str]]:
	"""The (interview, user) pairs sent the feedback reminder (Nudge) about the
	interview in the last day: the Communication `check_once_a_day` looks for."""
	template = frappe.db.get_single_value(HR_SETTINGS, "feedback_reminder_notification_template")
	if not (interview_names and template):
		return set()
	sent = frappe.get_all(
		COMMUNICATION,
		fields=["reference_name", "recipients"],
		filters={
			"reference_doctype": INTERVIEW,
			"reference_name": ["in", interview_names],
			"email_template": template,
			"sent_or_received": "Sent",
			"creation": [">=", now_datetime() - timedelta(days=1)],
		},
	)
	if not sent:
		return set()
	emails = dict(
		frappe.get_all(USER, fields=["name", "email"], filters={"name": ["in", list(users)]}, as_list=True)
	)
	return {
		(message.reference_name, user)
		for message in sent
		for user, email in emails.items()
		if email and email in (message.recipients or "")
	}


@frappe.whitelist(methods=["GET"])
def get_actions() -> dict:
	"""Interviews that wait on the user, newest need first. Each list reads at most
	MAX_ACTIONS interviews:

	- `feedback`: the user is on the panel of an interview that ended in the last
	  FEEDBACK_WINDOW_DAYS, still waits for a decision, and has no feedback from them.
	- `unconfirmed`: an interview in the next INVITE_WINDOW_DAYS whose calendar invite
	  went out (its Event syncs to Google) and some of the panel has not accepted.
	  Interviews without an invite are left out, as nobody could accept them."""
	return {"rows": [*_feedback_due(), *_unconfirmed()]}


def _feedback_due() -> list[dict]:
	user = frappe.session.user
	now = now_datetime()
	current = now.date()
	window = Period(current - timedelta(days=FEEDBACK_WINDOW_DAYS - 1), current)
	rows = frappe.get_list(
		INTERVIEW,
		fields=_EVENT_FIELDS,
		filters=[
			window.date_filter("scheduled_on"),
			["status", "in", INTERVIEW_UNDECIDED],
			[INTERVIEW_DETAIL, "interviewer", "=", user],
			NOT_CANCELLED,
		],
		order_by="scheduled_on desc, to_time desc",
		limit=MAX_ACTIONS,
	)
	rows = [row for row in rows if interview_ended(row, now)]
	submitted = submitted_feedback([row.name for row in rows])
	return [_action(row, "feedback", []) for row in rows if (row.name, user) not in submitted]


def _unconfirmed() -> list[dict]:
	current = getdate()
	window = Period(current, current + timedelta(days=INVITE_WINDOW_DAYS - 1))
	rows = frappe.get_list(
		INTERVIEW,
		fields=_EVENT_FIELDS,
		filters=[
			window.date_filter("scheduled_on"),
			["status", "in", INTERVIEW_UNDECIDED],
			NOT_CANCELLED,
		],
		order_by="scheduled_on asc, from_time asc",
		limit=MAX_ACTIONS,
	)
	names = [row.name for row in rows]
	invited = {name for name, meeting in _meetings(names).items() if meeting["invited"]}
	panels = interview_panels(names)
	accepted = accepted_invites(names)
	waiting = {
		row.name: [user for user in panels.get(row.name, []) if (row.name, user) not in accepted]
		for row in rows
		if row.name in invited
	}
	people = user_info(user for users in waiting.values() for user in users)
	return [
		_action(row, "unconfirmed", [people[user] for user in waiting[row.name] if user in people])
		for row in rows
		if waiting.get(row.name)
	]


def _action(row: frappe._dict, kind: str, people: list[dict]) -> dict:
	return {
		"kind": kind,
		"name": row.name,
		"applicant_name": row.applicant_name or row.job_applicant,
		"interview_type": row.interview_type,
		"date": str(row.scheduled_on),
		"from_time": clock_time(row.from_time),
		"people": people,
	}


def _meetings(interview_names: list[str]) -> dict[str, dict]:
	"""Where each interview with a calendar Event happens: its meeting link (the
	Google Meet link, or a link kept as the location), its location, its meeting type,
	whether the Event syncs to Google, which means the invites went out, and whether the
	candidate booked it on a frappe_appointment booking page (`booked`).

	Event is read without its permissions, as `accepted_invites` does: only these are
	returned, for interviews the user can read."""
	if not interview_names:
		return {}
	booking = frappe_appointment.installed()
	meetings = {}
	for row in frappe.get_all(
		EVENT,
		fields=[
			"reference_docname",
			"google_meet_link",
			"location",
			"sync_with_google_calendar",
			"add_video_conferencing",
			"custom_nh_meeting_type",
			*(frappe_appointment.EVENT_FIELDS if booking else ()),
			*(("custom_meet_data",) if booking else ()),
		],
		filters={"reference_doctype": INTERVIEW, "reference_docname": ["in", interview_names]},
		order_by="creation asc",
	):
		location = row.location or None
		link = (
			row.google_meet_link
			or (location if _is_link(location) else None)
			or (row.custom_meet_link if booking and _is_link(row.custom_meet_link) else None)
		)
		meetings[row.reference_docname] = {
			"meeting_link": link,
			"location": location,
			# The type picked in Next Hire, else frappe_appointment's provider for a
			# booking, else read from the Event's Meet setting and its location.
			"meeting_type": row.custom_nh_meeting_type
			or (frappe_appointment.meeting_type(row.custom_meeting_provider) if booking else None)
			or ("google_meet" if row.add_video_conferencing else None)
			or _meeting_type(row.google_meet_link, location),
			# Next Hire made the meeting (Google Meet with the invite, or Zoom through
			# frappe_appointment): a reschedule keeps it, an undone cancel makes a new one.
			"meeting_made": bool(
				row.add_video_conferencing
				or (row.get("custom_meet_data") and not frappe_appointment.is_booked(row))
			),
			"invited": bool(row.sync_with_google_calendar),
			"booked": frappe_appointment.is_booked(row),
		}
	return meetings


def _is_link(text: str | None) -> bool:
	return bool(text) and text.strip().lower().startswith(("http://", "https://"))


def _meeting_type(meet_link: str | None, location: str | None) -> str | None:
	"""The meeting type an Event made before it was kept shows, from its Meet link or
	the link in its location. Plain text (an address) has no type."""
	if meet_link:
		return "google_meet"
	if not _is_link(location):
		return None
	text = location.lower()
	if "meet.google." in text:
		return "google_meet"
	return "zoom" if "zoom." in text else "link"


@frappe.whitelist(methods=["GET"])
def get_schedule_options(applicant: str) -> dict:
	"""What Schedule interview offers for a candidate: their job's stages that have an
	Interview Type, each with the undecided Interview it already has (if any) and its
	panel, the stage to start on, and whether the user can send Google invites.

	The panel of a stage is its Interview's panel, else the Interview Type's
	interviewers, as `pipeline.create_stage_interview` fills it."""
	frappe.has_permission(JOB_APPLICANT, "read", doc=applicant, throw=True)
	frappe.has_permission(INTERVIEW, "write", throw=True)
	doc = frappe.get_doc(JOB_APPLICANT, applicant)
	rows = [row for row in job_stages(doc.job_title) if row.interview_type]
	types = list({row.interview_type for row in rows})
	interviews = {}
	for row in frappe.get_list(
		INTERVIEW,
		fields=["name", "interview_type", "scheduled_on", "from_time", "to_time"],
		filters=[
			["job_applicant", "=", applicant],
			["job_opening", "=", doc.job_title],
			["status", "in", INTERVIEW_UNDECIDED],
			["docstatus", "=", 0],
		],
	):
		interviews.setdefault(row.interview_type, row)
	panels = interview_panels([row.name for row in interviews.values()])
	type_panels = {}
	for row in frappe.get_all(
		INTERVIEW_TYPE_PANEL,
		filters={"parent": ["in", types], "parenttype": INTERVIEW_TYPE},
		fields=["parent", "user"],
	):
		if row.user:
			type_panels.setdefault(row.parent, []).append(row.user)

	def panel_of(row) -> list[str]:
		interview = interviews.get(row.interview_type)
		return (panels.get(interview.name) if interview else None) or type_panels.get(row.interview_type, [])

	people = user_info(user for row in rows for user in panel_of(row))
	stages = [
		{
			"stage": row.stage,
			"interview_type": row.interview_type,
			"interview": interviews[row.interview_type].name if row.interview_type in interviews else None,
			"scheduled_on": str(interviews[row.interview_type].scheduled_on)
			if row.interview_type in interviews and interviews[row.interview_type].scheduled_on
			else None,
			"panel": [people[user] for user in panel_of(row) if user in people],
			# The stage emails the candidate gets on a move: they may carry a booking or
			# meeting link of their own.
			"candidate_email": bool(row.candidate_email_template),
		}
		for row in rows
	]
	return {
		"applicant": {
			"name": doc.name,
			"applicant_name": doc.applicant_name or doc.name,
			"job_opening": doc.job_title,
			"job_title": frappe.db.get_value("Job Opening", doc.job_title, "job_title")
			if doc.job_title
			else None,
			"stage": doc.get("custom_nh_stage"),
			"email": doc.email_id if frappe.has_permission(JOB_APPLICANT, "email", doc=doc) else None,
		},
		"stages": stages,
		"default_stage": _default_stage(
			doc.get("custom_nh_stage"), [row.stage for row in rows], job_stages(doc.job_title)
		),
		"google_calendar": bool(_google_calendar()),
	}


def _default_stage(current: str | None, interview_stages: list[str], all_rows) -> str | None:
	"""The candidate's stage when it has an interview, else the next stage that has one."""
	if not interview_stages:
		return None
	if current in interview_stages:
		return current
	order = [row.stage for row in all_rows]
	position = order.index(current) if current in order else -1
	later = [stage for stage in order[position + 1 :] if stage in interview_stages]
	return later[0] if later else interview_stages[0]


@frappe.whitelist(methods=["GET"])
def get_match_scores(applicants: str | list) -> dict[str, float | None]:
	"""The resume match of each candidate in the Schedule interview picker, 0 to 100, or
	None until a provider scored them. At most MAX_MATCH_SCORES, read with permissions."""
	frappe.has_permission(JOB_APPLICANT, "read", throw=True)
	names = frappe.parse_json(applicants) if isinstance(applicants, str) else applicants
	names = [name for name in (names or []) if isinstance(name, str)][:MAX_MATCH_SCORES]
	if not names:
		return {}
	rows = frappe.get_list(
		JOB_APPLICANT,
		fields=["name", "custom_nh_match_score", "custom_nh_match_details"],
		filters={"name": ["in", names]},
		limit=len(names),
	)
	return {row.name: _scored(row.custom_nh_match_score, row.custom_nh_match_details) for row in rows}


def _scored(score, details) -> float | None:
	"""The match score, or None until a provider scored the candidate: an empty Percent
	reads as 0 (see `candidate._match`)."""
	return score if details and details not in ("[]", "null") else None


@frappe.whitelist(methods=["GET"])
def get_schedule_hours() -> dict:
	"""The office hours free times are offered in, from Next Hire Settings: the first
	start (`start`) and the latest end (`end`), in minutes from midnight, and the gap
	between start times (`step`)."""
	frappe.has_permission(INTERVIEW, "read", throw=True)
	settings = get_settings()
	start = _minutes(settings.interview_day_start, DAY_START)
	end = _minutes(settings.interview_day_end, DAY_END)
	step = cint(settings.slot_interval) or SLOT_STEP
	if end - start < step:
		start, end = DAY_START, DAY_END
	return {"start": start, "end": end, "step": step}


def _minutes(value, default: int) -> int:
	if not value:
		return default
	moment = as_time(value)
	return moment.hour * 60 + moment.minute


@frappe.whitelist(methods=["GET"])
def get_busy(
	users: str | list, from_date: str, to_date: str, applicant: str | None = None, exclude: str | None = None
) -> dict:
	"""When each person is busy from `from_date` to `to_date`, to suggest free times:

	- `busy`: per user, their other interviews (on the panel) and calendar Events (as
	  a participant or the owner), as {date, from, to}. An all-day Event fills the day.
	- `away`: per user, the days of their approved leave.
	- `candidate`: the candidate's other interviews.
	- `calendars`: per user, whether their Google Calendar is connected, so their own
	  Google events are counted too.

	`exclude` leaves out the interview being rescheduled. Only times are returned, no
	titles, so other people's interviews and Events are read without their permissions."""
	check_read(INTERVIEW)
	users = frappe.parse_json(users) if isinstance(users, str) else users
	users = list(dict.fromkeys(user for user in users or [] if user))[:MAX_BUSY_PEOPLE]
	period = Period.from_args(from_date, to_date)
	if period.days > MAX_BUSY_DAYS:
		frappe.throw(_("Free times can be looked up for at most {0} days").format(MAX_BUSY_DAYS))
	busy = {user: [] for user in users}
	if users:
		for row in _panel_interviews(users, period, exclude):
			busy[row.interviewer].append(_block(row.scheduled_on, row.from_time, row.to_time))
		for user, block in _event_blocks(users, period, exclude):
			busy[user].append(block)
	candidate = []
	if applicant:
		frappe.has_permission(JOB_APPLICANT, "read", doc=applicant, throw=True)
		candidate = [
			_block(row.scheduled_on, row.from_time, row.to_time)
			for row in frappe.get_all(
				INTERVIEW,
				fields=["scheduled_on", "from_time", "to_time"],
				filters=[
					["job_applicant", "=", applicant],
					period.date_filter("scheduled_on"),
					["status", "!=", INTERVIEW_CANCELLED],
					NOT_CANCELLED,
					["name", "!=", exclude or ""],
				],
			)
			if row.from_time
		]
	connected = connected_calendars(users)
	return {
		"busy": {user: [block for block in blocks if block] for user, blocks in busy.items()},
		"away": _leave_days(users, period),
		"candidate": candidate,
		# Users whose Google Calendar is connected: their Google events count as busy.
		# For the others, only interviews, Next Hire's events and leave do.
		"calendars": {user: user in connected for user in users},
	}


def _panel_interviews(users: list[str], period: Period, exclude: str | None) -> list:
	interview = frappe.qb.DocType(INTERVIEW)
	detail = frappe.qb.DocType(INTERVIEW_DETAIL)
	return (
		frappe.qb.from_(detail)
		.join(interview)
		.on(interview.name == detail.parent)
		.select(detail.interviewer, interview.scheduled_on, interview.from_time, interview.to_time)
		.where(
			(detail.parenttype == INTERVIEW)
			& detail.interviewer.isin(users)
			& interview.scheduled_on[period.start : period.end]
			& (interview.status != INTERVIEW_CANCELLED)
			& (interview.docstatus != 2)
			& (interview.name != (exclude or ""))
			& interview.from_time.isnotnull()
		)
		.run(as_dict=True)
	)


def _event_blocks(users: list[str], period: Period, exclude: str | None):
	"""(user, block) for each day an open Event of theirs covers: one they own, one
	they take part in, or one pulled from their connected Google Calendar. Events linked
	to an interview are left out: the interview is counted already."""
	emails = dict(
		frappe.get_all(USER, filters={"name": ["in", users]}, fields=["email", "name"], as_list=True)
	)
	start = datetime.combine(period.start, time.min)
	end = datetime.combine(period.end, time.max)
	event = frappe.qb.DocType(EVENT)
	participant = frappe.qb.DocType(EVENT_PARTICIPANTS)
	base = (
		(event.starts_on <= end)
		# An Event with no end lasts its start day: bound it, or every old one is read.
		& (
			(event.ends_on >= start)
			| (event.ends_on.isnull() & (event.starts_on >= start - timedelta(days=1)))
		)
		& (event.status != "Cancelled")
		& (event.reference_doctype.isnull() | (event.reference_doctype != INTERVIEW))
	)
	owned = (
		frappe.qb.from_(event)
		.select(event.owner.as_("user"), event.starts_on, event.ends_on, event.all_day)
		.where(base & event.owner.isin(users))
		.run(as_dict=True)
	)
	# Events pulled from a connected Google Calendar belong to it, not to an owner or
	# participant: they count for the calendar's user.
	calendars = {name: user for user, name in connected_calendars(users).items()}
	pulled = (
		frappe.qb.from_(event)
		.select(event.google_calendar.as_("calendar"), event.starts_on, event.ends_on, event.all_day)
		.where(base & event.google_calendar.isin(list(calendars) or [""]))
		.run(as_dict=True)
	)
	for row in pulled:
		row.user = calendars[row.calendar]
	joined = (
		frappe.qb.from_(participant)
		.join(event)
		.on(event.name == participant.parent)
		.select(participant.email.as_("user"), event.starts_on, event.ends_on, event.all_day)
		.where(base & (participant.parenttype == EVENT) & participant.email.isin(list(emails) or [""]))
		.run(as_dict=True)
	)
	for row in [*owned, *joined, *pulled]:
		user = emails.get(row.user, row.user)
		if user not in users:
			continue
		starts = get_datetime(row.starts_on)
		ends = get_datetime(row.ends_on) if row.ends_on else starts + timedelta(hours=1)
		day = max(starts.date(), period.start)
		while day <= min(ends.date(), period.end):
			if row.all_day:
				yield user, {"date": str(day), "from": "00:00", "to": "23:59"}
			else:
				first = starts.time() if day == starts.date() else time.min
				last = ends.time() if day == ends.date() else time.max
				yield user, {"date": str(day), "from": first.strftime("%H:%M"), "to": last.strftime("%H:%M")}
			day += timedelta(days=1)


def _leave_days(users: list[str], period: Period) -> dict[str, list[str]]:
	employees = dict(
		frappe.get_all(
			EMPLOYEE, filters={"user_id": ["in", users or [""]]}, fields=["name", "user_id"], as_list=True
		)
	)
	away = {user: [] for user in users}
	if not employees:
		return away
	for row in frappe.get_all(
		LEAVE_APPLICATION,
		fields=["employee", "from_date", "to_date"],
		filters=[
			["employee", "in", list(employees)],
			["status", "=", LEAVE_APPROVED],
			["docstatus", "=", DOCSTATUS_SUBMITTED],
			["from_date", "<=", period.end],
			["to_date", ">=", period.start],
		],
	):
		day = max(getdate(row.from_date), period.start)
		while day <= min(getdate(row.to_date), period.end):
			away[employees[row.employee]].append(str(day))
			day += timedelta(days=1)
	return away


def _block(day, from_time, to_time) -> dict | None:
	start = as_time(from_time)
	if not day or not start:
		return None
	end = as_time(to_time) or (datetime.combine(date.min, start) + timedelta(hours=1)).time()
	return {"date": str(day), "from": start.strftime("%H:%M"), "to": end.strftime("%H:%M")}


@frappe.whitelist(methods=["GET"])
def get_booking_panel_check(
	interview_type: str | None = None,
	scheduler_link: str | None = None,
	interviewers: str | None = None,
) -> dict | None:
	"""How an Interview Type's panel differs from the members of its booking page (see
	`frappe_appointment.panel_check`), with the people's names. With `interview_type`,
	its saved panel and link; else `interviewers` (a JSON list of users) and
	`scheduler_link`, for a form being edited. None when frappe_appointment is not
	installed, the link is not a booking page, or the user cannot read that page."""
	check_read(INTERVIEW_TYPE)
	if not frappe_appointment.installed():
		return None
	if interview_type:
		frappe.has_permission(INTERVIEW_TYPE, "read", doc=interview_type, throw=True)
		scheduler_link = frappe.db.get_value(INTERVIEW_TYPE, interview_type, SCHEDULER_LINK)
		users = frappe.get_all(
			INTERVIEW_TYPE_PANEL,
			filters={"parent": interview_type, "parenttype": INTERVIEW_TYPE},
			pluck="user",
		)
	else:
		users = frappe.parse_json(interviewers) if interviewers else []
		if not isinstance(users, list) or not all(isinstance(user, str) for user in users):
			frappe.throw(_("Interviewers must be a list of users"))
	group = frappe_appointment.group_of(scheduler_link)
	if not group or not frappe.has_permission(APPOINTMENT_GROUP, "read", doc=group):
		return None
	check = frappe_appointment.panel_check(users, group)
	return {
		**check,
		"people": user_info(check["not_in_group"] + check["not_mandatory"] + check["not_on_panel"]),
	}


@frappe.whitelist(methods=["GET"])
def get_tracker() -> dict:
	"""Scheduling links: the undecided interviews by what they need.

	- `needs_time`: no date yet, made in the last NEEDS_TIME_DAYS days. The candidate
	  may have the round's scheduler link from the stage email.
	- `declined`: a panel member declined the invite.
	- `confirmed`: the whole panel accepted.
	- `waiting`: the rest, from today to TRACKER_DAYS days ahead.

	The candidate's reply is not used: the candidate is emailed, not invited. Read
	through `frappe.get_list` with `interview_scope`, so an interviewer sees only the
	interviews they are on. `truncated` is True when a list has more than MAX_TRACKER."""
	check_read(INTERVIEW)
	today = getdate()
	base = [["status", "in", INTERVIEW_UNDECIDED], ["docstatus", "=", 0], *interview_scope()]
	unscheduled = frappe.get_list(
		INTERVIEW,
		fields=_EVENT_FIELDS,
		filters=[
			*base,
			["scheduled_on", "is", "not set"],
			["creation", ">=", add_days(today, -NEEDS_TIME_DAYS)],
		],
		order_by="creation desc",
		limit=MAX_TRACKER + 1,
	)
	upcoming = frappe.get_list(
		INTERVIEW,
		fields=_EVENT_FIELDS,
		filters=[*base, ["scheduled_on", "between", [today, add_days(today, TRACKER_DAYS)]]],
		order_by="scheduled_on asc, from_time asc",
		limit=MAX_TRACKER + 1,
	)
	truncated = len(unscheduled) > MAX_TRACKER or len(upcoming) > MAX_TRACKER
	rows = unscheduled[:MAX_TRACKER] + upcoming[:MAX_TRACKER]
	names = [row.name for row in rows]
	panels = interview_panels(names)
	people = user_info(user for users in panels.values() for user in users)
	replies = event_replies(names)
	meetings = _meetings(names)
	rounds = interview_rounds(rows)
	links = _scheduler_links({row.interview_type for row in unscheduled if row.interview_type})
	moves = _stage_moves({(row.job_applicant, round_of(row, rounds)) for row in unscheduled})

	result = []
	for row in rows:
		round_ = round_of(row, rounds)
		meeting = meetings.get(row.name, NO_MEETING)
		panel = [
			{**people[user], "reply": replies.get((row.name, user))}
			for user in panels.get(row.name, [])
			if user in people
		]
		result.append(
			{
				"name": row.name,
				"job_applicant": row.job_applicant,
				"applicant_name": row.applicant_name or row.job_applicant,
				"job_opening": row.job_opening,
				"job_title": row.job_title,
				"interview_type": row.interview_type,
				"round": round_,
				"group": _tracker_group(row, panel),
				"date": str(row.scheduled_on) if row.scheduled_on else None,
				"from_time": clock_time(row.from_time),
				"to_time": clock_time(row.to_time),
				"meeting_type": meeting["meeting_type"],
				"meeting_link": meeting["meeting_link"],
				"invited": meeting["invited"],
				"booked": meeting["booked"],
				"scheduler_link": None
				if row.scheduled_on
				else candidate_booking_link(row.name, links.get(row.interview_type)),
				# When the candidate last moved to the round's stage, which sends its emails.
				"moved_on": moves.get((row.job_applicant, round_)),
				"panel": panel,
			}
		)
	return {"truncated": truncated, "rows": result}


@frappe.whitelist(methods=["GET"])
def get_scheduling_setup() -> dict:
	"""What scheduling offers the user: the meetings Next Hire makes when HR schedules
	with no link pasted (Google Meet with the user's Google Calendar, on an interview
	whose invites go to Google; Zoom when frappe_appointment can make it with that
	calendar), and whether Next Hire Settings has the candidate's emails
	(`candidate_email`: scheduled, moved, cancelled; `booking_link_email`: Resend)."""
	check_read(INTERVIEW)
	calendar = _google_calendar()
	return {
		"google_meet": bool(calendar),
		"zoom": frappe_appointment.zoom_ready(calendar),
		"candidate_email": bool(interview_email.template_of(interview_email.INTERVIEW_TEMPLATE_FIELD)),
		"booking_link_email": bool(interview_email.template_of(interview_email.BOOKING_LINK_TEMPLATE_FIELD)),
	}


@frappe.whitelist(methods=["POST"])
def send_booking_link(interview: str) -> dict:
	"""Email the candidate the booking link of their interview's round again, from
	Scheduling links. Needs the email permission on the candidate."""
	doc = frappe.get_doc(INTERVIEW, interview)
	doc.check_permission("read")
	frappe.has_permission(JOB_APPLICANT, "email", doc=doc.job_applicant, throw=True)
	if doc.docstatus != 0 or doc.status not in INTERVIEW_UNDECIDED:
		frappe.throw(_("Only an interview that waits for a decision gets a booking link"))
	if doc.scheduled_on:
		frappe.throw(_("This interview already has a time"))
	link = candidate_booking_link(doc.name, _scheduler_links({doc.interview_type}).get(doc.interview_type))
	if not link:
		frappe.throw(_("This round has no booking link"))
	if not interview_email.template_of(interview_email.BOOKING_LINK_TEMPLATE_FIELD):
		frappe.throw(_("Set a Booking Link Email in Next Hire Settings first"))
	if not interview_email.email_booking_link(doc, link):
		frappe.throw(_("The candidate has no email address"))
	return {"sent": True}


def _tracker_group(row, panel: list[dict]) -> str:
	if not row.scheduled_on:
		return "needs_time"
	replies = [person["reply"] for person in panel]
	if EVENT_DECLINED in replies:
		return "declined"
	if replies and all(reply == EVENT_ATTENDING for reply in replies):
		return "confirmed"
	return "waiting"


def _scheduler_links(interview_types: set[str]) -> dict[str, str]:
	"""Each Interview Type's scheduler link, the booking link its stage emails send.
	Only the link is read, for the types of interviews the user can read."""
	if not interview_types:
		return {}
	return {
		row.name: row.get(SCHEDULER_LINK)
		for row in frappe.get_all(
			INTERVIEW_TYPE,
			filters={"name": ["in", list(interview_types)]},
			fields=["name", SCHEDULER_LINK],
		)
		if row.get(SCHEDULER_LINK)
	}


def candidate_booking_link(interview: str, link: str | None) -> str | None:
	"""The round's booking link for this candidate, as their stage email sends it: an app
	may add what ties a booking to the Interview (`next_hire_booking_link`, called with
	the interview name and the link). Without one, the link as set on the Interview Type."""
	if not link:
		return None
	for method_path in frappe.get_hooks(BOOKING_LINK_HOOK):
		link = frappe.get_attr(method_path)(interview, link) or link
	return link


def _stage_moves(pairs: set[tuple[str, str | None]]) -> dict[tuple[str, str], str]:
	"""When each (applicant, stage) was last moved to, from Stage Log, read with its
	permissions (it follows the applicant's)."""
	applicants = {applicant for applicant, stage in pairs if applicant and stage}
	if not applicants:
		return {}
	moves = {}
	for row in frappe.get_list(
		STAGE_LOG,
		fields=["applicant", "to_stage", "changed_on"],
		filters=[
			["applicant", "in", list(applicants)],
			["to_stage", "in", list({stage for _applicant, stage in pairs if stage})],
		],
		order_by="changed_on asc",
		limit_page_length=0,
	):
		if (row.applicant, row.to_stage) in pairs:
			moves[(row.applicant, row.to_stage)] = str(row.changed_on)
	return moves


@frappe.whitelist(methods=["POST"])
def refresh_replies(interview: str) -> dict:
	"""Read who accepted the interview's invite from Google now, when the user opens the
	interview. `changed` tells the page to load the interview again."""
	frappe.has_permission(INTERVIEW, "read", doc=interview, throw=True)
	return {"changed": invite_replies.sync_interview(interview)}


@frappe.whitelist(methods=["POST"])
def respond_to_invite(interview: str, attending: str = "Yes") -> dict:
	"""The user's own reply to an interview's invite, for an interview they are on the
	panel of: kept on its Event and sent to Google through their connected calendar.
	`google` is False when Google could not get it (no connected calendar)."""
	if attending not in invite_replies.ATTENDING_TO_GOOGLE:
		frappe.throw(_("Reply Yes, No or Maybe"))
	frappe.has_permission(INTERVIEW, "read", doc=interview, throw=True)
	user = frappe.session.user
	if user not in interview_panels([interview]).get(interview, []):
		frappe.throw(_("You are not on the panel of this interview"), frappe.PermissionError)
	return {"attending": attending, "google": invite_replies.respond(interview, user, attending)}


@frappe.whitelist(methods=["POST"])
def schedule_interview(
	applicant: str,
	stage: str,
	scheduled_on: str,
	from_time: str,
	to_time: str,
	interviewers: str | list,
	meeting_type: str | None = None,
	location: str | None = None,
	send_invites: bool = False,
	send_emails: bool = True,
	email_candidate: bool = True,
) -> dict:
	"""Schedule the candidate's interview for `stage`: move them to the stage if they
	are not there (its Interview is created then, and the stage emails go when
	`send_emails`), or take the undecided Interview they have, then set its date, times
	and panel, and keep its calendar Event in step. With `email_candidate`, the
	candidate gets the time and how to join by email (`interview_email`)."""
	frappe.has_permission(INTERVIEW, "write", throw=True)
	frappe.has_permission(JOB_APPLICANT, "write", doc=applicant, throw=True)
	users = _checked_panel(scheduled_on, from_time, to_time, interviewers)
	interview = stage_interview(applicant, stage, bool(cint(send_emails)))
	_set_schedule(interview, scheduled_on, from_time, to_time, users)
	interview.save()
	event = _sync_event(interview, meeting_type, location, bool(cint(send_invites)))
	if cint(email_candidate) and not frappe_appointment.is_booked(event):
		interview_email.email_candidate(interview, interview_email.SCHEDULED, event)
	return {"interview": interview.name, "date": str(interview.scheduled_on)}


@frappe.whitelist(methods=["POST"])
def reschedule_interview(
	interview: str,
	scheduled_on: str,
	from_time: str,
	to_time: str,
	interviewers: str | list,
	reason: str,
	note: str | None = None,
	notify: bool = True,
	meeting_type: str | None = None,
	location: str | None = None,
) -> dict:
	"""Move an undecided interview to a new time (and panel or place). The old time and
	the reason go on the interview as a comment. With `notify`, everyone hears of the
	new time once: the panel through Google's updated invite for an Event synced to it,
	else by email; the candidate by email with an .ics. frappe_appointment emails both
	for a slot the candidate booked."""
	if not (reason or "").strip():
		frappe.throw(_("Pick a reason"))
	doc = frappe.get_doc(INTERVIEW, interview)
	check_interview_change(doc)
	if doc.docstatus != 0 or doc.status not in INTERVIEW_UNDECIDED:
		frappe.throw(_("Only an interview that waits for a decision can be rescheduled"))
	users = _checked_panel(scheduled_on, from_time, to_time, interviewers)
	before = _when(doc)
	_set_schedule(doc, scheduled_on, from_time, to_time, users)
	doc.save()
	after = _when(doc)
	doc.add_comment(
		"Info",
		_("Rescheduled from {0} to {1}. Reason: {2}").format(before, after, reason.strip())
		+ (f"\n{note.strip()}" if (note or "").strip() else ""),
	)
	notify = bool(cint(notify))
	event = _sync_event(doc, meeting_type, location, notify, notify=notify)
	booked = frappe_appointment.is_booked(event)
	if notify and not booked:
		interview_email.email_candidate(doc, interview_email.RESCHEDULED, event, note)
		# Google sends the panel the update for an Event in Google.
		if not event.get("google_calendar_event_id"):
			_email_new_time(doc, before, after, note)
	return {"interview": doc.name, "date": str(doc.scheduled_on)}


@frappe.whitelist(methods=["POST"])
def cancel_interview(interview: str, reason: str, email_candidate: bool = True) -> None:
	"""Cancel an undecided interview: its status becomes Cancelled (as HRMS does when a
	draft is discarded), the reason goes on it as a comment, and its calendar Event is
	cancelled, which Google passes on to the panel. With `email_candidate`, the
	candidate gets an email; the reason is not in it."""
	if not (reason or "").strip():
		frappe.throw(_("Give a reason"))
	doc = frappe.get_doc(INTERVIEW, interview)
	check_interview_change(doc)
	if doc.docstatus != 0 or doc.status not in INTERVIEW_UNDECIDED:
		frappe.throw(_("Only an interview that waits for a decision can be cancelled"))
	if cint(email_candidate):
		interview_email.email_candidate(doc, interview_email.CANCELLED)
	interviews.cancel(doc, reason.strip())


@frappe.whitelist(methods=["POST"])
def restore_interview(
	interview: str,
	status: str,
	meeting_type: str | None = None,
	location: str | None = None,
	invite: bool = False,
	email_candidate: bool = False,
) -> None:
	"""Undo a cancel made in the last UNDO_MINUTES: the interview gets its status back and
	a new calendar Event, sent to Google again when it had invites (`invite`). With
	`email_candidate` (the cancel emailed them), the candidate gets the time again."""
	if status not in INTERVIEW_UNDECIDED:
		frappe.throw(_("{0} is not a status that waits for a decision").format(status))
	doc = frappe.get_doc(INTERVIEW, interview)
	check_interview_change(doc)
	if doc.status != INTERVIEW_CANCELLED or doc.docstatus != 0:
		frappe.throw(_("Only a cancelled interview can be restored"))
	if get_datetime(doc.modified) < now_datetime() - timedelta(minutes=UNDO_MINUTES):
		frappe.throw(_("It is too late to undo this cancel"))
	doc.status = status
	doc.save()
	doc.add_comment("Info", _("Cancel undone"))
	event = _sync_event(doc, meeting_type, location, bool(cint(invite)))
	if cint(email_candidate):
		interview_email.email_candidate(doc, interview_email.SCHEDULED, event)


def _checked_panel(scheduled_on: str, from_time: str, to_time: str, interviewers) -> list[str]:
	"""Check the date, the times and the panel before anything changes; return the panel."""
	if not (scheduled_on and from_time and to_time):
		frappe.throw(_("Pick the date and the times"))
	if as_time(from_time) >= as_time(to_time):
		frappe.throw(_("The interview must end after it starts"))
	users = frappe.parse_json(interviewers) if isinstance(interviewers, str) else interviewers
	users = list(dict.fromkeys(user for user in users or [] if user))
	if not users:
		frappe.throw(_("Add at least one interviewer"))
	enabled = set(frappe.get_all(USER, filters={"name": ["in", users], "enabled": 1}, pluck="name"))
	if missing := [user for user in users if user not in enabled]:
		frappe.throw(_("Not an active user: {0}").format(", ".join(missing)))
	return users


def _set_schedule(doc, scheduled_on: str, from_time: str, to_time: str, users: list[str]) -> None:
	doc.update({"scheduled_on": getdate(scheduled_on), "from_time": from_time, "to_time": to_time})
	doc.set("interview_details", [{"interviewer": user} for user in users])


def _sync_event(doc, meeting_type: str | None, location: str | None, invite: bool, notify: bool = True):
	"""Create or update the interview's Event: its time, the panel as participants
	(keeping who accepted), and where it happens. With `invite` and the user's Google
	Calendar, the Event syncs to Google, which emails the panel the invites. Without
	`notify`, a change to an Event already in Google goes there without emails.

	The candidate is not a participant: they get their own email (`interview_email`), so
	they never see the panel's or HR's addresses. An older Event that invited them keeps
	them, so Google does not send them a cancellation.

	The meeting (`_set_meeting`): Google Meet and Zoom are made for the interview when no
	link is pasted and they can be; else the pasted link is kept.

	An Event the candidate booked on a frappe_appointment booking page only moves to
	the Interview's time: frappe_appointment moves its Zoom meeting and Google invite and
	emails the new time, and its meeting and participants stay as it made them.
	Returns the Event."""
	name = _interview_event(doc.name)
	event = frappe.get_doc(EVENT, name) if name else frappe.new_doc(EVENT)
	if name and frappe_appointment.is_booked(event):
		day = getdate(doc.scheduled_on)
		event.starts_on = datetime.combine(day, as_time(doc.from_time))
		event.ends_on = datetime.combine(day, as_time(doc.to_time))
		event.flags.ignore_permissions = True
		event.save()
		return event
	if meeting_type and meeting_type not in MEETING_TYPES:
		frappe.throw(_("Unknown meeting type: {0}").format(meeting_type))
	synced = bool(event.get("sync_with_google_calendar"))
	calendar = _google_calendar() if invite else None
	applicant = frappe.db.get_value(
		JOB_APPLICANT, doc.job_applicant, ["applicant_name", "email_id"], as_dict=True
	)
	day = getdate(doc.scheduled_on)
	starts_on = datetime.combine(day, as_time(doc.from_time))
	ends_on = datetime.combine(day, as_time(doc.to_time))
	# The time or the length changed: a Zoom meeting Next Hire made follows it.
	moved = bool(event.get("starts_on")) and (
		get_datetime(event.starts_on) != starts_on or get_datetime(event.ends_on) != ends_on
	)
	event.update(
		{
			"subject": _("{0}: {1}").format(
				doc.interview_type, applicant.applicant_name or doc.job_applicant
			),
			"event_type": "Private",
			"event_category": "Meeting",
			"starts_on": starts_on,
			"ends_on": ends_on,
			"reference_doctype": INTERVIEW,
			"reference_docname": doc.name,
			# Frappe's morning digest would email the scheduler about each interview again.
			"send_reminder": 0,
		}
	)
	if invite and calendar and not synced:
		event.update({"sync_with_google_calendar": 1, "google_calendar": calendar})
	_set_meeting(event, meeting_type, location, moved)
	attending = {row.email: row.attending for row in event.get("event_participants") or []}
	interviewers = [row.interviewer for row in doc.interview_details]
	emails = dict(
		frappe.get_all(
			USER, filters={"name": ["in", interviewers or [""]]}, fields=["name", "email"], as_list=True
		)
	)
	participants = [
		{"reference_doctype": USER, "reference_docname": user, "email": emails.get(user)}
		for user in interviewers
	]
	if applicant.email_id and applicant.email_id in attending:
		participants.append(
			{
				"reference_doctype": JOB_APPLICANT,
				"reference_docname": doc.job_applicant,
				"email": applicant.email_id,
			}
		)
	event.set(
		"event_participants",
		[{**row, "attending": attending.get(row["email"])} for row in participants],
	)
	event.flags.ignore_permissions = True
	if synced and not notify and event.get("google_calendar_event_id"):
		_save_quietly(event)
	else:
		event.save()
		if invite and calendar and not frappe.db.get_value(EVENT, event.name, "google_calendar_event_id"):
			_insert_in_google(event)
	return event


def _set_meeting(event, meeting_type: str | None, location: str | None, moved: bool) -> None:
	"""Where the interview happens, on the Event.

	- Google Meet without a pasted link (or with the Event's own Meet link), on an Event
	  that syncs to Google: Google makes the Meet (`add_video_conferencing`, and with
	  frappe_appointment its Google Meet provider, which its Google push reads).
	- Zoom without a pasted link (or with the Event's own Zoom link), when
	  frappe_appointment can make Zoom meetings with the Event's Google Calendar: it
	  makes the meeting, or moves it when the time changed.
	- Else the pasted link, which every type needs (`_checked_location`).

	A Zoom meeting Next Hire made that is no longer used is deleted."""
	pasted = (location or "").strip()
	calendar = event.get("google_calendar") if event.get("sync_with_google_calendar") else None
	own_meet = pasted and pasted == event.get("google_meet_link")
	own_zoom = pasted and frappe_appointment.has_zoom(event) and pasted == event.get("custom_meet_link")
	auto_meet = meeting_type == "google_meet" and bool(calendar) and (not pasted or own_meet)
	auto_zoom = (
		meeting_type == "zoom" and frappe_appointment.zoom_ready(calendar) and (not pasted or own_zoom)
	)

	if frappe_appointment.has_zoom(event) and not auto_zoom:
		frappe_appointment.drop_zoom(event)
	event.add_video_conferencing = int(auto_meet)
	if frappe_appointment.installed():
		event.custom_meeting_provider = frappe_appointment.GOOGLE_MEET_PROVIDER if auto_meet else None

	if auto_meet:
		event.location = None
	elif auto_zoom:
		if frappe_appointment.has_zoom(event):
			if moved:
				frappe_appointment.move_zoom(event)
		else:
			frappe_appointment.create_zoom(event, calendar)
		event.location = event.custom_meet_link
	else:
		event.location = _checked_location(meeting_type, pasted)
	event.custom_nh_meeting_type = meeting_type or None
	# Frappe sends Google the description but not the location: the link goes in the
	# invite through it. Google adds its own Meet to the invite.
	event.description = _meeting_note(meeting_type, event.location)


def _insert_in_google(event) -> None:
	"""Send Google an Event that was made without invites. Frappe's update hook inserts
	such an Event once its sync is on, but not one marked as pulled from Google, and
	frappe_appointment marks every Event it saves so."""
	from frappe.integrations.doctype.google_calendar.google_calendar import (
		insert_event_in_google_calendar,
	)

	event.pulled_from_google_calendar = 0
	insert_event_in_google_calendar(event)
	event.google_calendar_event_id = frappe.db.get_value(EVENT, event.name, "google_calendar_event_id")


def _save_quietly(event) -> None:
	"""Save an Event that is in Google without emailing anyone. Frappe's update hook
	sends every change to Google with sendUpdates="all", so the Event is saved with
	the sync off (the hook skips it), and the change goes to Google here with
	sendUpdates="none", the way the hook builds it."""
	from frappe.integrations.doctype.google_calendar.google_calendar import (
		format_date_according_to_google_calendar,
		get_attendees,
		get_conference_data,
		get_google_calendar_object,
	)
	from googleapiclient.errors import HttpError

	had_meet = frappe.db.get_value(EVENT, event.name, "add_video_conferencing")
	# Event.validate turns the Meet off for an Event that does not sync: keep it.
	meet = event.add_video_conferencing
	event.sync_with_google_calendar = 0
	event.save()
	event.db_set({"sync_with_google_calendar": 1, "add_video_conferencing": meet}, update_modified=False)
	google_calendar, account = get_google_calendar_object(event.google_calendar)
	if not account.push_to_google_calendar:
		return
	events = google_calendar.events()
	ids = {"calendarId": event.google_calendar_id, "eventId": event.google_calendar_event_id}
	try:
		body = events.get(**ids).execute()
		body.update(
			{
				"summary": event.subject,
				"description": event.description,
				"location": event.location,
				"attendees": get_attendees(event),
				**format_date_according_to_google_calendar(
					event.all_day, get_datetime(event.starts_on), get_datetime(event.ends_on)
				),
			}
		)
		version = 0
		if event.add_video_conferencing:
			body["conferenceData"] = get_conference_data(event)
			version = 1
		elif had_meet or body.get("hangoutLink"):
			body["conferenceData"] = None
			version = 1
		body = events.update(**ids, body=body, conferenceDataVersion=version, sendUpdates="none").execute()
	except HttpError as err:
		frappe.throw(
			_("Google Calendar could not update the interview, error code {0}").format(err.resp.status)
		)
	event.db_set("google_meet_link", body.get("hangoutLink"), update_modified=False)


def _google_calendar() -> str | None:
	"""The user's connected Google Calendar (enabled, signed in and pushing to Google),
	which sends the invites. Frappe pushes nothing for a calendar with push off."""
	return connected_calendars([frappe.session.user], pulling=False, pushing=True).get(frappe.session.user)


def _checked_location(meeting_type: str | None, location: str | None) -> str | None:
	"""The pasted meeting link, checked: every type needs one starting with https://.
	Not set keeps none."""
	if not meeting_type:
		return None
	location = (location or "").strip()
	if not _is_link(location):
		frappe.throw(_("Add the meeting link, starting with https://"))
	return location


def _meeting_note(meeting_type: str | None, location: str | None) -> str | None:
	"""How to join, for the invite."""
	if not location:
		return None
	label = {
		"google_meet": _("Join on Google Meet: {0}"),
		"zoom": _("Join on Zoom: {0}"),
	}.get(meeting_type or "", _("Join: {0}"))
	return label.format(location)


def _when(doc) -> str:
	"""'27-10-2026, 10:00-11:00', in the site's date format."""
	return f"{formatdate(doc.scheduled_on)}, {clock_time(doc.from_time)}-{clock_time(doc.to_time)}"


def _email_new_time(doc, before: str, after: str, note: str | None) -> None:
	"""The new time, to the panel, for an Event not in Google. The reason stays on the
	interview; the candidate gets their own email (`interview_email`)."""
	interviewers = [row.interviewer for row in doc.interview_details if row.interviewer]
	recipients = frappe.get_all(USER, filters={"name": ["in", interviewers or [""]]}, pluck="email")
	recipients = [email for email in recipients if email]
	message = _("Your interview has moved from {0} to {1}.").format(before, after)
	if (note or "").strip():
		message += "<br><br>" + frappe.utils.escape_html(note.strip())
	frappe.sendmail(
		recipients=recipients,
		sender=default_sender(),
		subject=_("Interview rescheduled: {0}").format(doc.interview_type),
		message=message,
		reference_doctype=INTERVIEW,
		reference_name=doc.name,
	)


@frappe.whitelist(methods=["POST"])
def remind_panel(interview: str) -> dict:
	"""Email the panel the stock HRMS interview reminder (the Interview Reminder
	template of HR Settings), for an interview still to happen. A panel member reminded
	about it in the last day is left out, and so is the user who sends it. Returns how
	many were reminded."""
	frappe.has_permission(INTERVIEW, "email", doc=interview, throw=True)
	template = frappe.db.get_single_value(HR_SETTINGS, "interview_reminder_template")
	if not template:
		frappe.throw(_("Set the Interview Reminder template in HR Settings first"))
	doc = frappe.get_doc(INTERVIEW, interview)
	check_on_panel(doc)
	if doc.docstatus != 0 or doc.status not in INTERVIEW_UNDECIDED:
		frappe.throw(_("Only an interview that waits for a decision can be reminded"))
	others = [row.interviewer for row in doc.interview_details if row.interviewer != frappe.session.user]
	if not others:
		frappe.throw(_("Nobody else is on the panel to remind"))
	emails = [
		email
		for email in frappe.get_all(USER, filters={"name": ["in", others]}, pluck="email")
		if email and _not_reminded(doc.name, email, template)
	]
	if not emails:
		frappe.throw(_("Everyone on the panel was reminded in the last 24 hours"))
	send_template(template, emails, reminder_context(doc), INTERVIEW, doc.name)
	return {"reminded": len(emails)}


def _not_reminded(interview: str, email: str, template: str) -> bool:
	try:
		check_once_a_day(INTERVIEW, interview, email, template)
	except frappe.ValidationError:
		frappe.clear_last_message()
		return False
	return True
