"""Invite replies: who accepted an interview's calendar invite, read from Google.

Frappe's Google Calendar sync brings an Event's time and title into Frappe, but not each
guest's reply, and frappe_appointment does not either. Next Hire reads the replies
(`attendees[].responseStatus`) of an interview's Event through the Google Calendar that
synced it, and keeps them where Frappe keeps a reply: a participant's `attending`, and
the Event's own `attending` for its owner. The Calendar, Home and the Candidate page read
who accepted from there (`accepted_invites`, `candidate_replies`).

- `sync_upcoming` runs on the scheduler for interviews from yesterday to UPCOMING_DAYS
  ahead.
- `sync_interview` reads one interview at once, when the user opens it; a read in the
  last FRESH_SECONDS is reused.
- `respond` keeps the user's own reply in Frappe and sends it to Google through the
  user's own connected calendar.

Replies are written with `db.set_value` and keep `modified`: a reply does not change the
interview, and saving the Event would push it to Google again.
"""

from datetime import timedelta

import frappe
from frappe.utils import now_datetime

from next_hire.api.integrations import connected_calendars
from next_hire.utils.constants import EVENT, EVENT_PARTICIPANTS, GOOGLE_CALENDAR, INTERVIEW, USER

# Google's answers as Frappe's Attending, and back. "needsAction" (no answer yet) is not
# copied: a reply kept only in Frappe (Accept without a connected Google Calendar) stays,
# and Google never moves an answer back to needsAction.
GOOGLE_TO_ATTENDING = {"accepted": "Yes", "declined": "No", "tentative": "Maybe"}
ATTENDING_TO_GOOGLE = {value: key for key, value in GOOGLE_TO_ATTENDING.items()}
FRESH_SECONDS = 300
FRESH_KEY = "next_hire:invite_replies:{}"


def signed_in_calendars() -> list[str]:
	"""Google Calendars that are enabled and have a refresh token: the others can only fail."""
	return [
		row.name
		for row in frappe.get_all(GOOGLE_CALENDAR, filters={"enable": 1}, fields=["name", "refresh_token"])
		if row.refresh_token
	]


def sync_interview(interview: str) -> bool:
	"""Read the replies of the interview's Event now, unless they were read in the last
	FRESH_SECONDS. Returns whether a reply changed. Google errors are logged, never
	raised: opening an interview must not fail because Google is unreachable."""
	name = interview_event(interview)
	if not name:
		return False
	key = FRESH_KEY.format(name)
	if frappe.cache.get_value(key):
		return False
	calendar = frappe.db.get_value(EVENT, name, "google_calendar")
	if not calendar or calendar not in signed_in_calendars():
		return False
	try:
		return sync_event(name)
	except Exception:
		# Google's sign-in raises with a message for the user: the user opened an interview
		# and did not ask for Google, so the message is dropped and the error logged.
		frappe.clear_last_message()
		frappe.log_error(f"Next Hire could not read the invite replies of Event {name}")
		return False
	finally:
		frappe.cache.set_value(key, 1, expires_in_sec=FRESH_SECONDS)


def sync_event(event_name: str, client: tuple | None = None) -> bool:
	"""Copy each guest's Google reply onto the Event. Returns whether one changed.
	`client` is the Google client of the Event's calendar, when the caller has one."""
	event = frappe.get_doc(EVENT, event_name)
	if not (event.google_calendar and event.google_calendar_event_id):
		return False
	google_calendar, account = client or calendar_client(event.google_calendar)
	body = (
		google_calendar.events()
		.get(
			calendarId=event.google_calendar_id or account.google_calendar_id,
			eventId=event.google_calendar_event_id,
		)
		.execute()
	)
	replies = {
		guest["email"].lower(): GOOGLE_TO_ATTENDING[guest["responseStatus"]]
		for guest in body.get("attendees") or []
		if guest.get("email") and guest.get("responseStatus") in GOOGLE_TO_ATTENDING
	}
	changed = False
	for row in event.event_participants:
		reply = replies.get((row.email or "").lower())
		if reply is not None and (row.attending or "") != reply:
			frappe.db.set_value(EVENT_PARTICIPANTS, row.name, "attending", reply, update_modified=False)
			changed = True
	owner = (frappe.db.get_value(USER, event.owner, "email") or "").lower()
	reply = replies.get(owner)
	if reply is not None and (event.attending or "") != reply:
		frappe.db.set_value(EVENT, event.name, "attending", reply, update_modified=False)
		changed = True
	return changed


def respond(interview: str, user: str, attending: str) -> bool:
	"""Keep `user`'s reply ("Yes", "No" or "Maybe") on the interview's Event, and send it
	to Google through the user's own connected calendar. Returns whether Google has it.
	The caller checks that the user is on the interview's panel."""
	name = interview_event(interview)
	if not name:
		frappe.throw(frappe._("This interview has no calendar invite to answer"))
	event = frappe.get_doc(EVENT, name)
	email = (frappe.db.get_value(USER, user, "email") or user).lower()
	row = next((row for row in event.event_participants if (row.email or "").lower() == email), None)
	if row:
		frappe.db.set_value(EVENT_PARTICIPANTS, row.name, "attending", attending, update_modified=False)
	elif event.owner == user:
		frappe.db.set_value(EVENT, event.name, "attending", attending, update_modified=False)
	else:
		frappe.throw(frappe._("You are not invited to this interview"))
	return _reply_in_google(event, user, email, attending)


def _reply_in_google(event, user: str, email: str, attending: str) -> bool:
	"""Set the user's own responseStatus on their copy of the Google event. An invite
	has the same event id in every guest's calendar; Google keeps only the guest's own
	reply from the change and tells the organizer."""
	calendar = connected_calendars([user], pulling=False).get(user)
	if not (calendar and event.google_calendar_event_id):
		return False
	try:
		google_calendar, account = calendar_client(calendar)
		events = google_calendar.events()
		ids = {"calendarId": account.google_calendar_id, "eventId": event.google_calendar_event_id}
		guests = events.get(**ids).execute().get("attendees") or []
		mine = [guest for guest in guests if (guest.get("email") or "").lower() == email]
		if not mine:
			return False
		for guest in mine:
			guest["responseStatus"] = ATTENDING_TO_GOOGLE[attending]
		events.patch(**ids, body={"attendees": guests}, sendUpdates="none").execute()
	except Exception:
		# Not signed in to Google any more (a revoked token raises google.auth's
		# RefreshError), or Google refused: the reply stays in Frappe.
		frappe.clear_last_message()
		frappe.log_error(f"Next Hire could not send {user}'s reply to Google for Event {event.name}")
		return False
	return True


def calendar_client(calendar: str) -> tuple:
	"""The Google Calendar API client and the Google Calendar record of `calendar`."""
	from frappe.integrations.doctype.google_calendar.google_calendar import (
		get_google_calendar_object,
	)

	return get_google_calendar_object(calendar)


def interview_event(interview: str) -> str | None:
	"""The interview's Event: the newest, if an older one is still linked."""
	return frappe.db.get_value(
		EVENT,
		{"reference_doctype": INTERVIEW, "reference_docname": interview},
		order_by="creation desc",
	)
