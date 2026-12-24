"""Frappe sends every save of a synced Event to Google, which emails every guest, also when the save
came from its own pull. These hooks turn the sync off for an interview Event with nothing
changed, then on again. Also: Events whose Google sign-in was revoked change without Google.
"""

import frappe
import requests
from frappe.integrations.google_oauth import GoogleOAuth
from frappe.utils import get_datetime

from next_hire.utils.constants import EVENT, GOOGLE_CALENDAR, INTERVIEW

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


def pushing(calendar: str | None) -> bool:
	return bool(
		calendar and frappe.db.exists(GOOGLE_CALENDAR, {"name": calendar, "push_to_google_calendar": 1})
	)


def drop_dead_sync(event) -> bool:
	"""Turn the sync off on an Event whose calendar Google no longer signs in, so saving it does
	not fail."""
	calendar = event.get("google_calendar")
	if not event.get("sync_with_google_calendar") or not pushing(calendar) or signed_in(calendar):
		return False
	event.sync_with_google_calendar = 0
	frappe.log_error(f"Next Hire changed Event {event.name} without Google: {calendar} is not signed in")
	return True


def delete_event(name: str) -> None:
	"""Delete an Event. Its Google copy is cancelled only while Google signs its calendar in, so a
	revoked sign-in never blocks a cancel or a rejection."""
	calendar = frappe.db.get_value(EVENT, name, "google_calendar")
	if pushing(calendar) and not signed_in(calendar):
		frappe.db.set_value(EVENT, name, "google_calendar", None, update_modified=False)
		frappe.log_error(f"Next Hire deleted Event {name} without Google: {calendar} is not signed in")
	frappe.delete_doc(EVENT, name, ignore_permissions=True)
