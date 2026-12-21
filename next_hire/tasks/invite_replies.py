"""Reads the Google Calendar invite replies of upcoming interviews."""

from datetime import timedelta

import frappe
from frappe.utils import now_datetime

from next_hire.utils.constants import EVENT, INTERVIEW
from next_hire.utils.integrations.invite_replies import calendar_client, signed_in_calendars, sync_event

UPCOMING_DAYS = 14


def sync_upcoming() -> None:
	"""Scheduler: the replies of every interview Event in Google, from yesterday to
	UPCOMING_DAYS ahead. Only calendars that are enabled and signed in are read, each
	with one Google client. A calendar or an Event that fails is logged; the rest still
	sync."""
	calendars = signed_in_calendars()
	if not calendars:
		return
	now = now_datetime()
	events = {}
	for row in frappe.get_all(
		EVENT,
		filters=[
			["reference_doctype", "=", INTERVIEW],
			["google_calendar", "in", calendars],
			["google_calendar_event_id", "is", "set"],
			["status", "!=", "Cancelled"],
			["starts_on", ">=", now - timedelta(days=1)],
			["starts_on", "<=", now + timedelta(days=UPCOMING_DAYS)],
		],
		fields=["name", "google_calendar"],
	):
		events.setdefault(row.google_calendar, []).append(row.name)
	for calendar, names in events.items():
		try:
			client = calendar_client(calendar)
		except Exception:
			frappe.clear_last_message()
			frappe.log_error(f"Next Hire could not sign in to Google Calendar {calendar}")
			continue
		for name in names:
			try:
				sync_event(name, client)
			except Exception:
				frappe.clear_last_message()
				frappe.log_error(f"Next Hire could not read the invite replies of Event {name}")
