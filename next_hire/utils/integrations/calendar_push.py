"""Frappe sends every save of a synced Event to Google, which emails every guest, also when the save
came from its own pull. These hooks turn the sync off for an interview Event with nothing
changed, then on again.
"""

import frappe
from frappe.utils import get_datetime

from next_hire.utils.constants import INTERVIEW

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


def hold_unchanged_push(doc, method=None) -> None:
	"""Turn the sync off for a save that changes nothing Google shows."""
	if doc.is_new() or not doc.sync_with_google_calendar or doc.reference_doctype != INTERVIEW:
		return
	before = doc.get_doc_before_save()
	if before and _pushed(doc) == _pushed(before):
		doc.sync_with_google_calendar = 0
		doc.flags[HELD_FLAG] = True


def release_push(doc, method=None) -> None:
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
