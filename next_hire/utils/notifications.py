"""In-app notifications: Notification Log rows whose `app` is Next Hire. A mention on a hiring
record gets the app and its page link here; exports set their own.
"""

import re
from urllib.parse import quote

from frappe.utils import get_url

from next_hire.utils.constants import (
	APP_NAME,
	APP_ROUTE,
	COMMENT,
	HIRING_DOCTYPES,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	JOB_OPENING,
	NOTIFICATION_MENTION,
)
from next_hire.utils.integrations.frappe_appointment import without_default_port

PAGE_PATHS = {JOB_APPLICANT: "candidates", JOB_OPENING: "jobs", INTERVIEW_NOTES: "interview-notes"}
# frappe_comment_xt links a thread reply's notification to `#comment-<name>` on the Desk form.
DESK_COMMENT_ANCHOR = re.compile(r"#comment-(\w+)$")


def set_page_link(doc, method=None) -> None:
	"""Runs after Frappe's own `before_insert`, which sets `app` to hrms and `link` to the Desk
	form."""
	if doc.type != NOTIFICATION_MENTION or doc.document_type not in HIRING_DOCTYPES:
		return
	doc.app = APP_NAME
	note = doc.source_name if doc.source_doctype == COMMENT else None
	if not note and (anchor := DESK_COMMENT_ANCHOR.search(doc.link or "")):
		note = anchor.group(1)
	if path := page_path(doc.document_type, doc.document_name, doc.type, note):
		doc.link = without_default_port(get_url(path))


def page_path(
	doctype: str | None, name: str | None, kind: str | None = None, note: str | None = None
) -> str | None:
	"""Return the Next Hire record page, or None if unavailable. Candidate mentions open the Activity
	tab at the specified `note`, if given; Interview Notes mentions open the note on its page."""
	if not (name and (folder := PAGE_PATHS.get(doctype))):
		return None
	path = f"{APP_ROUTE}/{folder}/{quote(name, safe='')}"
	if doctype == JOB_APPLICANT and kind == NOTIFICATION_MENTION:
		path += "?tab=activity&activity=notes"
		if note:
			path += f"&note={quote(note, safe='')}"
	elif doctype == INTERVIEW_NOTES and kind == NOTIFICATION_MENTION and note:
		path += f"?note={quote(note, safe='')}"
	return path
