"""An interview's Interview Notes record: its meeting's transcript and recording link, copied from
Google Meet after the call."""

from html import unescape

import frappe
from frappe import _
from frappe.desk.doctype.notification_log.notification_log import enqueue_create_notification
from frappe.utils import add_days, cint, get_url, getdate, strip_html

from next_hire.permissions import is_hr_staff
from next_hire.utils import interview_ended
from next_hire.utils.ai import AIMatchError, ai_paused, ai_settings, complete, within_daily_limit
from next_hire.utils.constants import (
	APP_NAME,
	COMMENT,
	EVENT,
	GOOGLE_CALENDAR,
	HIRING_MANAGERS_FIELD,
	INTERVIEW,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	JOB_HIRING_MANAGER,
	JOB_OPENING,
	NOTIFICATION_ALERT,
	NOTIFICATION_LOG,
)
from next_hire.utils.integrations.frappe_appointment import without_default_port
from next_hire.utils.integrations.google_meet import KEEP_DAYS as MEET_KEEP_DAYS
from next_hire.utils.integrations.google_meet import fetch_meeting
from next_hire.utils.notifications import page_path
from next_hire.utils.settings import get_settings

GOOGLE_MEET = "Google Meet"
SAVED = "saved"
# Meet has not finished the call's files yet.
WAITING = "waiting"
# The call ended with no transcript and no recording.
EMPTY = "empty"
# The transcript sent to the model for a feedback draft is cut to this many characters.
MAX_DRAFT_CHARS = 150_000
DRAFT_SYSTEM = (
	"You draft an interviewer's overall comment for an interview evaluation, from the call's"
	" transcript and meeting notes. The interviewer reviews and edits it before submitting."
	" Write plain text in the first person as the interviewer, 80 to 180 words: what the candidate"
	" did well and the concerns, each with a short example from the call. State only what the"
	" transcript or notes support. Give no hire decision and no rating."
	' Answer as JSON: {"comment": "..."}.'
)
DRAFT_SCHEMA = {
	"type": "object",
	"properties": {"comment": {"type": "string"}},
	"required": ["comment"],
	"additionalProperties": False,
}


def notes_enabled() -> bool:
	"""Take Interview Notes is on (Next Hire Settings)."""
	return bool(cint(get_settings().interview_transcripts))


def check_notes_enabled() -> None:
	# Turned off, the feature is hidden: its pages and calls answer Not found.
	if not notes_enabled():
		raise frappe.DoesNotExistError(_("Interview notes are turned off"))


def can_draft_feedback(interview: str) -> bool:
	"""The user may see the interview's notes, they hold a transcript or meeting notes, and AI
	(Settings > Match scoring) is set up."""
	if not (notes_enabled() and ai_settings()):
		return False
	notes = frappe.db.get_value(
		INTERVIEW_NOTES, {"interview": interview}, ["name", "transcript", "meeting_notes"], as_dict=True
	)
	return bool(
		notes
		and (frappe.parse_json(notes.transcript) or notes.meeting_notes)
		and frappe.has_permission(INTERVIEW_NOTES, "read", doc=notes.name)
	)


def feedback_draft(
	interview: frappe._dict, round_title: str, job_title: str | None, applicant_name: str
) -> str:
	"""An overall comment for the interviewer's evaluation, drafted by the model from the call's
	transcript and meeting notes. Raises a ValidationError the user can read when it cannot."""
	settings = ai_settings()
	if not settings:
		frappe.throw(_("Set up AI in Settings > Match scoring to draft a comment."))
	if ai_paused() or not within_daily_limit():
		frappe.throw(_("AI is paused or has reached today's limit. Try again later."))
	notes = frappe.db.get_value(
		INTERVIEW_NOTES, {"interview": interview.name}, ["transcript", "meeting_notes"], as_dict=True
	)
	transcript = "\n".join(
		f"{line.get('speaker') or 'Unknown speaker'}: {line.get('text', '')}"
		for line in (frappe.parse_json(notes.transcript) if notes else None) or []
	)
	meeting_notes = " ".join(unescape(strip_html(notes.meeting_notes or "")).split()) if notes else ""
	if not (transcript or meeting_notes):
		frappe.throw(_("This interview has no transcript or meeting notes yet."))
	prompt = (
		f"Candidate: {applicant_name}\nJob: {job_title or '-'}\nRound: {round_title}\n\n"
		f"Meeting notes:\n{meeting_notes or '-'}\n\nTranscript:\n{transcript[:MAX_DRAFT_CHARS] or '-'}"
	)
	try:
		answer = frappe.parse_json(complete(settings, DRAFT_SYSTEM, prompt, DRAFT_SCHEMA, attempts=1))
	except (AIMatchError, ValueError):
		answer = None
	comment = answer.get("comment", "").strip() if isinstance(answer, dict) else ""
	if not comment:
		frappe.log_error(title=f"Next Hire: feedback draft for {interview.name} failed")
		frappe.throw(_("The AI could not draft a comment. Try again in a few minutes."))
	return comment


def meet_event(interview: str) -> frappe._dict | None:
	"""The interview's Event with a Google Meet link, synced from the organizer's Google Calendar."""
	return meet_events([interview]).get(interview)


def meet_events(interviews: list[str]) -> dict[str, frappe._dict]:
	"""Each interview's Event with a Google Meet link and the organizer's Google Calendar, by interview."""
	if not interviews:
		return {}
	rows = frappe.get_all(
		EVENT,
		filters={
			"reference_doctype": INTERVIEW,
			"reference_docname": ["in", interviews],
			"google_meet_link": ["is", "set"],
			"google_calendar": ["is", "set"],
		},
		fields=["reference_docname", "google_meet_link", "google_calendar", "starts_on", "ends_on"],
		# An interview moved to a new Event: the newest one wins.
		order_by="modified asc",
	)
	return {row.reference_docname: row for row in rows}


def save_meet_notes(interview: frappe._dict, event: frappe._dict) -> str:
	"""Copy the call's transcript and recording link into the interview's Interview Notes,
	making it or replacing them (meeting notes text and comments stay). Raises when Google refuses."""
	meeting = fetch_meeting(event.google_calendar, event.google_meet_link, event.starts_on, event.ends_on)
	if not meeting:
		return WAITING
	if not (meeting["transcript"] or meeting["recording_link"] or meeting.get("meeting_notes_link")):
		return EMPTY
	name = frappe.db.exists(INTERVIEW_NOTES, {"interview": interview.name})
	doc = (
		frappe.get_doc(INTERVIEW_NOTES, name)
		if name
		else frappe.new_doc(INTERVIEW_NOTES, interview=interview.name)
	)
	new_doc = bool(meeting.get("meeting_notes_link")) and doc.meeting_notes_link != meeting.get(
		"meeting_notes_link"
	)
	if doc.meeting_notes_link != meeting.get("meeting_notes_link"):
		doc.meeting_notes = doc.meeting_notes_by = doc.meeting_notes_on = None
	doc.update(
		{
			"job_applicant": interview.job_applicant,
			"job_opening": interview.job_opening,
			"provider": GOOGLE_MEET,
			"meeting_link": event.google_meet_link,
			**meeting,
			"transcript": frappe.as_json(meeting["transcript"], indent=None),
			"participants": frappe.as_json(meeting.get("participants") or [], indent=None),
		}
	)
	# Copied from Google by a scheduled job, or by Fetch after its permission check.
	doc.save(ignore_permissions=True)
	if new_doc:
		_nudge_organizer(doc, event)
	return SAVED


def organizer(event: frappe._dict | None) -> str | None:
	"""The user whose Google Calendar holds the interview's Meet Event."""
	return frappe.db.get_value(GOOGLE_CALENDAR, event.google_calendar, "user") if event else None


def can_add_meeting_notes(user: str, event: frappe._dict | None) -> bool:
	"""HR staff, or the meeting's organizer: the provider keeps the document in the organizer's account."""
	return is_hr_staff(user) or (bool(user) and user == organizer(event))


def _nudge_organizer(doc, event: frappe._dict) -> None:
	"""Ask the organizer, once per meeting notes document, to add its notes to the page."""
	user = organizer(event)
	if not user or user == frappe.session.user:
		return
	enqueue_create_notification(
		[user],
		{
			"type": NOTIFICATION_ALERT,
			"app": APP_NAME,
			"link": without_default_port(get_url(page_path(INTERVIEW_NOTES, doc.name))),
			"document_type": INTERVIEW_NOTES,
			"document_name": doc.name,
			"subject": _("Meeting notes are ready for {0}'s interview. Add them to the page.").format(
				frappe.bold(frappe.db.get_value(JOB_APPLICANT, doc.job_applicant, "applicant_name"))
			),
		},
	)


def notes_states(interviews: list[frappe._dict], panels: dict[str, list[str]], now) -> dict[str, str]:
	"""Which interviews the user may open notes for, by interview: SAVED when the record is
	there, WAITING when the interview ended in the last MEET_KEEP_DAYS (Meet still has its
	transcript) and transcripts are on, but nothing is copied yet."""
	if not notes_enabled():
		return {}
	user = frappe.session.user
	saved = set(
		frappe.get_list(
			INTERVIEW_NOTES,
			filters={"interview": ["in", [row.name for row in interviews]]},
			pluck="interview",
		)
	)
	states = dict.fromkeys(saved, SAVED)
	managed = (
		set()
		if is_hr_staff(user)
		else set(
			frappe.get_all(
				JOB_HIRING_MANAGER,
				filters={
					"parent": ["in", [row.job_opening for row in interviews if row.job_opening]],
					"parenttype": JOB_OPENING,
					"parentfield": HIRING_MANAGERS_FIELD,
					"user": user,
				},
				pluck="parent",
			)
		)
	)
	for row in interviews:
		visible = is_hr_staff(user) or user in panels.get(row.name, []) or row.job_opening in managed
		recent = row.scheduled_on and getdate(row.scheduled_on) >= add_days(getdate(now), -MEET_KEEP_DAYS)
		if row.name not in saved and visible and recent and interview_ended(row, now):
			states[row.name] = WAITING
	return states


def keep_days() -> int:
	"""Days after the hiring decision that notes stay (Next Hire Settings); 0 keeps them."""
	return cint(get_settings().interview_notes_keep_days)


def delete_notes(filters: dict) -> None:
	"""Delete Interview Notes records with their comments and the notifications that open them.
	The recording and the meeting notes document stay with the meeting provider."""
	names = frappe.get_all(INTERVIEW_NOTES, filters=filters, pluck="name")
	if not names:
		return
	frappe.db.delete(COMMENT, {"reference_doctype": INTERVIEW_NOTES, "reference_name": ["in", names]})
	frappe.db.delete(NOTIFICATION_LOG, {"document_type": INTERVIEW_NOTES, "document_name": ["in", names]})
	frappe.db.delete(INTERVIEW_NOTES, {"name": ["in", names]})
