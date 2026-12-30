from urllib.parse import urlsplit

import frappe
import requests
from frappe import _
from frappe.rate_limiter import rate_limit
from frappe.utils import add_days, cint, getdate, now_datetime
from frappe.utils.html_utils import sanitize_html

from next_hire.permissions import interview_notes_has_permission
from next_hire.utils import (
	MAX_LIST_ROWS,
	check_read,
	clock_time,
	event_replies,
	field_filters,
	interview_panels,
	interview_rounds,
	like_pattern,
	list_count,
	page_size,
	paged,
	round_of,
	user_info,
)
from next_hire.utils.constants import (
	COMMENT,
	COMMENT_NOTE,
	GOOGLE_SETTINGS,
	INTERVIEW,
	INTERVIEW_DETAIL,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	JOB_OPENING,
)
from next_hire.utils.integrations import frappe_comment_xt
from next_hire.utils.integrations.google_meet import clean_gemini_notes
from next_hire.utils.interview_notes import (
	EMPTY,
	GOOGLE_MEET,
	WAITING,
	can_add_meeting_notes,
	check_notes_enabled,
	feedback_draft,
	keep_days,
	meet_event,
	save_meet_notes,
)
from next_hire.utils.notes import may_change_note, note_authors
from next_hire.utils.notes import notes as note_list

FETCH_LIMIT = 5
FETCH_SECONDS = 60
# How each provider's notes document is cut down to its notes.
NOTES_CLEANERS = {GOOGLE_MEET: clean_gemini_notes}
# A meeting notes document is a page or two; this keeps a runaway one out of the record.
MAX_MEETING_NOTES_CHARS = 200_000
MAX_NOTES = 200
LIST_FIELDS = ["name", "interview", "provider", "started_on", "recording_link"]
INTERVIEW_FIELDS = [
	"name",
	"interview_type",
	"scheduled_on",
	"from_time",
	"to_time",
	"status",
	"job_applicant",
	"job_opening",
]
# A search finds the notes of at most this many matching candidates.
MAX_SEARCH_APPLICANTS = 200


@frappe.whitelist(methods=["POST"])
@rate_limit(key="interview", limit=FETCH_LIMIT, seconds=FETCH_SECONDS, user_based=True)
def fetch_interview_notes(interview: str) -> dict:
	"""Copy the interview's Google Meet transcript and recording link now, or again, with the
	organizer's Google sign-in. Meeting notes text and comments stay. Returns `status`: saved, waiting (Meet is
	still making the files) or empty (the call has neither)."""
	row = _interview_with_access(interview)
	event = meet_event(interview)
	if not event:
		frappe.throw(_("This interview has no Google Meet link from a connected Google Calendar."))
	try:
		status = save_meet_notes(row, event)
	except requests.RequestException:
		frappe.log_error(title=f"Next Hire: transcript of {interview} failed")
		frappe.throw(_("Google Meet did not answer. Try again in a few minutes."))
	if status == WAITING:
		return {"status": status, "message": _("Google Meet is still preparing this call's files.")}
	if status == EMPTY:
		return {"status": status, "message": _("This call has no transcript or recording in Google Meet.")}
	return {"status": status}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_notes_list(
	search: str | None = None,
	conditions: str | list | None = None,
	limit: int = 20,
	offset: int = 0,
	quick: str | dict | None = None,
) -> dict:
	"""One page of the Interview Notes the user may see, newest call first, with each
	interview's candidate, job, round, time and panel. `search` finds a candidate (name or
	ID), an interview or a meeting link; `quick` are the toolbar's filters (see `_quick`);
	`conditions` are the Filter menu's rows, as in Desk."""
	check_notes_enabled()
	check_read(INTERVIEW_NOTES)
	limit = page_size(limit, MAX_LIST_ROWS)
	rows = frappe.get_list(
		INTERVIEW_NOTES,
		fields=LIST_FIELDS,
		filters=_filters(conditions) + _quick(quick),
		or_filters=_search(search),
		order_by="started_on desc, creation desc",
		start=max(cint(offset), 0),
		limit=limit + 1,
	)
	page = paged(rows, limit)
	return {**page, "rows": _rows(page["rows"]), "keep_days": keep_days()}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_notes_count(
	search: str | None = None,
	conditions: str | list | None = None,
	exact: bool = False,
	quick: str | dict | None = None,
) -> dict:
	"""The number of records `get_notes_list` lists with the same filters. See `list_count`."""
	check_notes_enabled()
	check_read(INTERVIEW_NOTES)
	return list_count(
		INTERVIEW_NOTES, _filters(conditions) + _quick(quick), or_filters=_search(search), exact=exact
	)


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_interview_notes(interview: str) -> dict:
	"""The interview (candidate, job, round, time, panel) and its notes: transcript lines,
	recording link and meeting notes. `notes` is None until the call's transcript is copied;
	`can_fetch` says whether the interview has a Google Meet link to fetch from."""
	row = _interview_with_access(interview)
	name = frappe.db.exists(INTERVIEW_NOTES, {"interview": interview})
	notes = frappe.get_doc(INTERVIEW_NOTES, name) if name else None
	event = meet_event(interview)
	panel = interview_panels([interview]).get(interview, [])
	team_notes = note_list(INTERVIEW_NOTES, notes.name, MAX_NOTES) if notes else []
	people = _avatars(
		panel + ([notes.meeting_notes_by] if notes.meeting_notes_by else []) + list(note_authors(team_notes))
		if notes
		else panel
	)
	return {
		"interview": {
			**_interview_info([row])[interview],
			"panel": _panel(interview, panel, people, notes),
		},
		"notes": notes
		and {
			"provider": notes.provider,
			"recording_link": _safe_link(notes.recording_link),
			"meeting_notes_link": _safe_link(notes.meeting_notes_link),
			"meeting_notes": sanitize_html(notes.meeting_notes) if notes.meeting_notes else None,
			"started_on": notes.started_on,
			"ended_on": notes.ended_on,
			"transcript": frappe.parse_json(notes.transcript) or [],
			"meeting_notes_by": people.get(notes.meeting_notes_by),
			"meeting_notes_on": notes.meeting_notes_on,
			"team_notes": team_notes,
		},
		"people": people,
		"meeting_link": _safe_link(
			(notes and notes.meeting_link) or (event.google_meet_link if event else None)
		),
		"can_fetch": bool(event),
		"picker": _picker()
		if notes and notes.meeting_notes_link and can_add_meeting_notes(frappe.session.user, event)
		else None,
	}


@frappe.whitelist(methods=["POST"])
@rate_limit(key="interview", limit=FETCH_LIMIT, seconds=FETCH_SECONDS, user_based=True)
def save_meeting_notes(interview: str, html: str) -> None:
	"""Keep the text of the call's meeting notes, read by the user's browser from the meeting
	provider after they granted Next Hire that one file. Stored cleaned for the provider and
	sanitized, in place of any earlier copy. Only HR staff and the meeting's organizer add them."""
	_interview_with_access(interview)
	if not can_add_meeting_notes(frappe.session.user, meet_event(interview)):
		frappe.throw(_("Only HR or the meeting organizer can add the meeting notes."), frappe.PermissionError)
	name, provider = frappe.db.get_value(
		INTERVIEW_NOTES, {"interview": interview, "meeting_notes_link": ["is", "set"]}, ["name", "provider"]
	) or (None, None)
	if not name:
		frappe.throw(_("This call has no meeting notes."), frappe.DoesNotExistError)
	if len(html) > MAX_MEETING_NOTES_CHARS:
		frappe.throw(_("These meeting notes are too long to keep."))
	# Checked above: HR staff or the organizer, who may see this interview's notes.
	frappe.db.set_value(
		INTERVIEW_NOTES,
		name,
		{
			"meeting_notes": NOTES_CLEANERS.get(provider, _sanitized)(html) or None,
			"meeting_notes_by": frappe.session.user,
			"meeting_notes_on": now_datetime(),
		},
	)


@frappe.whitelist(methods=["POST"])
@rate_limit(key="interview", limit=FETCH_LIMIT, seconds=FETCH_SECONDS, user_based=True)
def get_feedback_draft(interview: str) -> dict:
	"""An overall comment for the user's evaluation, drafted by AI from the interview's
	transcript and meeting notes. Nothing is saved: the form shows it for the user to edit
	and submit. Returns `comment`."""
	row = _interview_with_access(interview)
	info = _interview_info([row])[interview]
	return {"comment": feedback_draft(row, info["title"], info["job_title"], info["applicant_name"])}


@frappe.whitelist(methods=["POST"])
def update_note(name: str, content: str) -> None:
	"""Change the user's own note on an interview's notes. The people tagged by the edit are notified."""
	doc = frappe.get_doc(COMMENT, _note(name).name)
	doc.content = content
	if frappe_comment_xt.installed():
		frappe_comment_xt.set_mentions(doc)
	# The writer's own note, checked by `_note`; Comment's write permission is System Manager only.
	doc.save(ignore_permissions=True)


@frappe.whitelist(methods=["POST"])
def delete_note(name: str) -> None:
	"""Delete the user's own note on an interview's notes (a System Manager deletes anyone's),
	with its replies."""
	note = _note(name, deleting=True)
	names = [note.name]
	if frappe_comment_xt.installed():
		names += frappe_comment_xt.thread(INTERVIEW_NOTES, note.reference_name, note.name)
	for comment in names:
		# Checked by `_note`; Comment's delete permission is System Manager only.
		frappe.delete_doc(COMMENT, comment, ignore_permissions=True)


def _note(name: str, deleting: bool = False) -> frappe._dict:
	"""A note on an Interview Notes record the user may see, and change (`may_change_note`)."""
	check_notes_enabled()
	check_read(INTERVIEW_NOTES)
	note = frappe.db.get_value(
		COMMENT, name, ["name", "comment_type", "reference_doctype", "reference_name", "owner"], as_dict=True
	)
	if not note or note.comment_type != COMMENT_NOTE or note.reference_doctype != INTERVIEW_NOTES:
		frappe.throw(_("Note {0} not found").format(name), frappe.DoesNotExistError)
	_interview_with_access(frappe.db.get_value(INTERVIEW_NOTES, note.reference_name, "interview"))
	if not may_change_note(note.owner, deleting):
		frappe.throw(_("Only the person who wrote a note can change it"), frappe.PermissionError)
	return note


def _panel(interview: str, panel: list[str], people: dict, notes) -> list[dict]:
	"""Each panel member with their reply to the calendar invite (Yes, No, Maybe or None) and,
	once the call's participants are copied, whether Meet saw them in it (`_seen`)."""
	replies = event_replies([interview])
	seen = (frappe.parse_json(notes.participants) or []) if notes else []
	return [
		{
			**people[user],
			"reply": replies.get((interview, user)),
			"joined": _seen(people[user]["full_name"], seen) if seen else None,
		}
		for user in panel
		if user in people
	]


def _seen(full_name: str, participants: list[str]) -> bool:
	"""Whether a Meet participant is this person: Meet shows the Google account's name, which
	may leave out a middle name ("Asha Rao" for "Asha Devi Rao"), so every word of it must be
	in the full name."""
	words = set(full_name.casefold().split())
	return any(name.split() and set(name.casefold().split()) <= words for name in participants)


def _sanitized(html: str) -> str:
	return sanitize_html(html, always_sanitize=True)


def _picker() -> dict | None:
	"""What Google's file picker needs: the OAuth client and its Cloud project number."""
	settings = frappe.get_cached_doc(GOOGLE_SETTINGS)
	if not (settings.enable and settings.client_id):
		return None
	return {"client_id": settings.client_id, "app_id": settings.app_id or settings.client_id.split("-")[0]}


def _avatars(users: list[str]) -> dict[str, dict]:
	return {
		user: {"user": user, "full_name": person["full_name"], "image": person["image"]}
		for user, person in user_info(users).items()
	}


def _interview_with_access(interview: str | None) -> frappe._dict:
	"""The interview, when the user may read Interview Notes (their role), the Interview, and
	this interview's notes (HR staff, its panel, the job's hiring managers)."""
	check_notes_enabled()
	check_read(INTERVIEW_NOTES)
	row = frappe.db.get_value(INTERVIEW, interview, INTERVIEW_FIELDS, as_dict=True) if interview else None
	if not row:
		frappe.throw(_("Interview {0} not found").format(interview), frappe.DoesNotExistError)
	frappe.has_permission(INTERVIEW, "read", doc=row.name, throw=True)
	if not interview_notes_has_permission(frappe._dict(interview=row.name, job_opening=row.job_opening)):
		raise frappe.PermissionError
	return row


def _safe_link(link: str | None) -> str | None:
	"""Only http and https links reach the page: an Event's meeting link can be edited in Desk."""
	return link if link and urlsplit(link).scheme in ("http", "https") else None


def _filters(conditions: str | list | None) -> list:
	rows = frappe.parse_json(conditions) if isinstance(conditions, str) else conditions
	return field_filters(INTERVIEW_NOTES, rows)


def _search(search: str | None) -> list | None:
	if not search or not search.strip():
		return None
	pattern = like_pattern(search.strip())
	applicants = frappe.get_list(
		JOB_APPLICANT,
		or_filters=[["name", "like", pattern], ["applicant_name", "like", pattern]],
		pluck="name",
		order_by=None,
		limit=MAX_SEARCH_APPLICANTS,
	)
	return [["interview", "like", pattern], ["meeting_link", "like", pattern]] + (
		[["job_applicant", "in", applicants]] if applicants else []
	)


def _quick(quick: str | dict | None) -> list:
	"""The toolbar's filters: `job_applicant`, `job_opening`, `interviewer` (on the panel),
	`from_date` and `to_date` (the call's day), `provider`, and `recording` ("1" with one,
	"0" without)."""
	values = frappe._dict(frappe.parse_json(quick) if isinstance(quick, str) else quick or {})
	filters = [
		[field, "=", values[field]]
		for field in ("job_applicant", "job_opening", "provider")
		if values.get(field)
	]
	if values.from_date:
		filters.append(["started_on", ">=", getdate(values.from_date)])
	if values.to_date:
		filters.append(["started_on", "<", add_days(getdate(values.to_date), 1)])
	if values.get("recording") in ("0", "1"):
		filters.append(["recording_link", "is", "set" if values.recording == "1" else "not set"])
	if values.interviewer:
		interviews = frappe.get_all(
			INTERVIEW_DETAIL,
			filters={"parenttype": INTERVIEW, "interviewer": values.interviewer},
			pluck="parent",
		)
		filters.append(["interview", "in", interviews or [""]])
	return filters


def _rows(rows: list[frappe._dict]) -> list[dict]:
	interviews = {
		row.name: row
		for row in frappe.get_all(
			INTERVIEW, fields=INTERVIEW_FIELDS, filters={"name": ["in", [row.interview for row in rows]]}
		)
	}
	info = _interview_info(list(interviews.values()))
	panels = interview_panels(list(interviews))
	people = _avatars([user for panel in panels.values() for user in panel])
	return [
		{
			"name": row.name,
			"interview": row.interview,
			**info.get(row.interview, {}),
			"provider": row.provider,
			"started_on": row.started_on,
			"has_recording": bool(row.recording_link),
			"panel": [people[user] for user in panels.get(row.interview, []) if user in people],
		}
		for row in rows
	]


def _interview_info(interviews: list[frappe._dict]) -> dict[str, dict]:
	"""Each interview's candidate, job, round and time, by interview. Names and titles are
	read without permissions: the caller may see the interview's notes."""
	applicants = dict(
		frappe.get_all(
			JOB_APPLICANT,
			filters={"name": ["in", [row.job_applicant for row in interviews]]},
			fields=["name", "applicant_name"],
			as_list=True,
		)
	)
	jobs = dict(
		frappe.get_all(
			JOB_OPENING,
			filters={"name": ["in", [row.job_opening for row in interviews if row.job_opening]]},
			fields=["name", "job_title"],
			as_list=True,
		)
	)
	rounds = interview_rounds(interviews)
	return {
		row.name: {
			"title": round_of(row, rounds) or row.interview_type,
			"interview_type": row.interview_type,
			"date": row.scheduled_on,
			"from_time": clock_time(row.from_time),
			"to_time": clock_time(row.to_time),
			"status": row.status,
			"job_applicant": row.job_applicant,
			"applicant_name": applicants.get(row.job_applicant) or row.job_applicant,
			"job_title": jobs.get(row.job_opening) or row.job_opening,
		}
		for row in interviews
	}
