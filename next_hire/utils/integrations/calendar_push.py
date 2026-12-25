"""Frappe sends every save of a synced Event to Google, which emails every guest, also when the save
came from its own pull. These hooks turn the sync off for an interview Event with nothing
changed, then on again. Also: Events whose Google sign-in was revoked change without Google.
"""

import frappe
import requests
from frappe.integrations.google_oauth import GoogleOAuth
from frappe.utils import get_datetime
from frappe.utils.caching import request_cache

from next_hire.utils.constants import EVENT, GOOGLE_CALENDAR, INTERVIEW, JOB_APPLICANT

# What Frappe's update hook sends to Google, apart from times and guests.
PUSHED_FIELDS = (
	"subject",
	"description",
	"location",
	"status",
	"all_day",
	"add_video_conferencing",
	"repeat_this_event",
	"repeat_on",
	"repeat_till",
	"monday",
	"tuesday",
	"wednesday",
	"thursday",
	"friday",
	"saturday",
	"sunday",
)
HELD_FLAG = "next_hire_push_held"
# Google's answer to a refresh token that was revoked or has expired.
REVOKED = "invalid_grant"
TOKEN_TIMEOUT = 10


def hold_unchanged_push(doc) -> None:
	"""Turn the sync off for a save that changes nothing Google shows."""
	if (
		doc.is_new()
		or not doc.sync_with_google_calendar
		or not doc.google_calendar_event_id
		or doc.reference_doctype != INTERVIEW
	):
		return
	before = doc.get_doc_before_save()
	if before and _pushed(doc) == _pushed(before):
		doc.sync_with_google_calendar = 0
		doc.flags[HELD_FLAG] = True


def release_push(doc) -> None:
	"""Turn the sync on again, without a new `modified` or Version."""
	if not doc.flags.pop(HELD_FLAG, None):
		return
	doc.db_set("sync_with_google_calendar", 1, update_modified=False)


def _pushed(doc) -> tuple:
	"""The Event as Google sees it. Empty values count as one ("" and None)."""
	return (
		*(doc.get(field) or None for field in PUSHED_FIELDS),
		*(get_datetime(doc.get(field)) if doc.get(field) else None for field in ("starts_on", "ends_on")),
		sorted(row.email for row in doc.get("event_participants") or [] if row.email),
	)


@request_cache
def signed_in(calendar: str) -> bool:
	"""False when the calendar cannot sign in to Google for good: Google is off in Google Settings,
	the calendar has no sign-in, or Google answers `invalid_grant` (revoked). Any other failure
	counts as signed in, so a passing outage never turns an Event's sync off: Frappe's push then
	fails and logs it."""
	account = frappe.get_doc(GOOGLE_CALENDAR, calendar)
	try:
		settings = account.validate()
	except frappe.ValidationError:
		frappe.clear_last_message()
		return False
	refresh_token = account.get_password("refresh_token", raise_exception=False)
	if not refresh_token:
		return False
	data = {
		"client_id": settings.client_id,
		"client_secret": settings.get_password("client_secret", raise_exception=False),
		"refresh_token": refresh_token,
		"grant_type": "refresh_token",
	}
	try:
		answer = requests.post(GoogleOAuth.OAUTH_URL, data=data, timeout=TOKEN_TIMEOUT).json()
	except requests.RequestException:
		return True
	return answer.get("error") != REVOKED


def drop_dead_sync(event) -> bool:
	"""Turn the sync off on an Event whose calendar Google no longer signs in, so saving it does
	not fail. Checked also with the calendar's push off: connecting again turns push on."""
	calendar = event.get("google_calendar")
	if not event.get("sync_with_google_calendar") or not calendar or signed_in(calendar):
		return False
	event.sync_with_google_calendar = 0
	frappe.log_error(f"Next Hire changed Event {event.name} without Google: {calendar} is not signed in")
	return True


def delete_event(name: str) -> bool:
	"""Delete an Event. True when Google will cancel its copy and email the guests, False when the
	caller must tell them. Google is asked once the delete is committed, also when the calendar's
	push is off (disconnected), so a rollback never leaves guests told of a cancel that did not
	happen. A revoked sign-in or a Google error never blocks the delete."""
	event = frappe.get_doc(EVENT, name)
	sent = None
	if event.google_calendar:
		if event.google_calendar_event_id and signed_in(event.google_calendar):
			sent = google_copy(event)
		elif event.google_calendar_event_id:
			frappe.log_error(
				f"Next Hire deleted Event {name} without Google: {event.google_calendar} is not signed in"
			)
		_unlink_from_google(event)
	# The caller has checked the interview change; the Event is the scheduler's, not the user's.
	frappe.delete_doc(EVENT, name, ignore_permissions=True)
	if sent:
		frappe.db.after_commit.add(lambda: _cancel_if_deleted(sent))
	return bool(sent)


def google_copy(event) -> frappe._dict:
	"""What cancelling the interview Event in Google needs, read now: after a commit or a rollback
	the Event may be gone."""
	applicant = None
	if event.reference_doctype == INTERVIEW and event.reference_docname:
		applicant = frappe.db.get_value(INTERVIEW, event.reference_docname, "job_applicant")
	email = frappe.db.get_value(JOB_APPLICANT, applicant, "email_id") if applicant else None
	return frappe._dict(
		name=event.name,
		google_calendar=event.google_calendar,
		google_calendar_id=event.google_calendar_id,
		google_calendar_event_id=event.google_calendar_event_id,
		candidate=(email or "").lower() or None,
	)


def cancel_in_google(sent: frappe._dict) -> None:
	"""Cancel the Event in Google with sendUpdates="all" (Frappe's delete hook sends none, so Google
	may email nobody). The candidate, whom an older Event invited, is taken off quietly first: they
	hear only from Next Hire. Every other guest (panel, booking group) gets Google's cancellation.
	Runs after the transaction: a failure is logged."""
	from frappe.integrations.doctype.google_calendar.google_calendar import get_google_calendar_object
	from google.auth.exceptions import GoogleAuthError
	from googleapiclient.errors import HttpError

	ids = {"calendarId": sent.google_calendar_id, "eventId": sent.google_calendar_event_id}
	try:
		client, _account = get_google_calendar_object(sent.google_calendar)
		events = client.events()
		body = events.get(**ids).execute()
		attendees = body.get("attendees") or []
		kept = [row for row in attendees if (row.get("email") or "").lower() != sent.candidate]
		if len(kept) < len(attendees):
			# Google tells a guest taken off in a sendUpdates="all" update too.
			body = events.update(**ids, body={**body, "attendees": kept}, sendUpdates="none").execute()
		body.update({"recurrence": None, "status": "cancelled"})
		events.update(**ids, body=body, sendUpdates="all").execute()
	except (HttpError, GoogleAuthError, frappe.ValidationError, requests.RequestException):
		frappe.clear_last_message()
		frappe.log_error(
			f"Next Hire could not cancel the Google event of Event {sent.name}", defer_insert=True
		)


def _cancel_if_deleted(sent: frappe._dict) -> None:
	"""After commit. A savepoint rollback keeps this callback but brings the Event back: then the
	interview stands and Google is left alone."""
	if not frappe.db.exists(EVENT, sent.name):
		cancel_in_google(sent)


def _unlink_from_google(event) -> None:
	"""Clear the calendar, so Frappe's delete hook leaves Google alone. The Zoom meeting is dropped
	first: Next Hire's delete hook finds it through the calendar."""
	# frappe_appointment imports this module.
	from next_hire.utils.integrations.frappe_appointment import drop_zoom

	drop_zoom(event)
	frappe.db.set_value(
		EVENT,
		event.name,
		{"google_calendar": None, "sync_with_google_calendar": 0, "google_calendar_event_id": None},
		update_modified=False,
	)
