"""Google Calendar push: an interview's Event goes to Google only when it changed.

Frappe's update hook (`update_event_in_google_calendar`) sends every save of a synced
Event to Google with sendUpdates="all", so Google emails every guest an updated invite.
Frappe's pull from Google saves each Event it brings in, also one that came from Frappe.
So an interview Event that comes back in a pull (the first pull after it was created,
and the next pull after that push changed it in Google) went back to Google, and its
candidate and panel got the invite again with nothing changed.

- `hold_unchanged_push` (before_save) turns the sync off for a save that changes nothing
  Frappe sends to Google, so Frappe's hook skips it.
- `release_push` (on_update, after Frappe's hook) turns the sync back on.

A change made in Google and pulled in is still sent back: Frappe's pull gives no sign
that a save came from it.
"""

import frappe
from frappe.utils import get_datetime

from next_hire.utils.constants import INTERVIEW

# What Frappe's update hook (and Next Hire's quiet save) sends to Google, apart from the times and the guests.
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
	"""Event hook: an interview's synced Event saved with nothing Google shows changed is
	not sent to Google."""
	if doc.is_new() or not doc.sync_with_google_calendar or doc.reference_doctype != INTERVIEW:
		return
	before = doc.get_doc_before_save()
	if before and _pushed(doc) == _pushed(before):
		doc.sync_with_google_calendar = 0
		doc.flags[HELD_FLAG] = True


def release_push(doc, method=None) -> None:
	"""Event hook: the sync `hold_unchanged_push` turned off is on again, without a new
	`modified` or Version."""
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
