"""In-app notifications: Notification Log rows whose `app` is Next Hire. A mention on a hiring
record gets the app here. Every notification on a hiring record (mention, assignment, share,
alert) gets its Next Hire page link, which Frappe's email uses too; exports and Next Hire's own
alerts set their own.
"""

import re
from urllib.parse import quote, urlencode, urlsplit

import frappe
from frappe.utils import get_url

from next_hire.utils.constants import (
	APP_NAME,
	APP_ROUTE,
	COMMENT,
	HIRING_DOCTYPES,
	INTERVIEW,
	INTERVIEW_FEEDBACK,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OPENING,
	NOTIFICATION_MENTION,
	STAFFING_PLAN,
)
from next_hire.utils.integrations.frappe_appointment import without_default_port

PAGE_PATHS = {JOB_APPLICANT: "candidates", JOB_OPENING: "jobs"}
# Records shown on their candidate's page.
CANDIDATE_RECORDS = (INTERVIEW, INTERVIEW_FEEDBACK, JOB_OFFER, "Appointment Letter")
# frappe_comment_xt links a thread reply's notification to `#comment-<name>` on the Desk form.
DESK_COMMENT_ANCHOR = re.compile(r"#comment-(\w+)$")


def set_page_link(doc, method=None) -> None:
	"""Runs after Frappe's own `before_insert`, which sets `app` to hrms and `link` to the Desk
	form."""
	if doc.document_type not in HIRING_DOCTYPES:
		return
	if doc.type == NOTIFICATION_MENTION:
		doc.app = APP_NAME
	elif urlsplit(doc.link or "").path.startswith(f"{APP_ROUTE}/"):
		return
	note = doc.source_name if doc.source_doctype == COMMENT else None
	if not note and (anchor := DESK_COMMENT_ANCHOR.search(doc.link or "")):
		note = anchor.group(1)
	if doc.document_type in CANDIDATE_RECORDS:
		path = candidate_page(doc.document_type, doc.document_name)
	else:
		path = page_path(doc.document_type, doc.document_name, doc.type, note)
	if path:
		doc.link = without_default_port(get_url(path))


def page_path(
	doctype: str | None, name: str | None, kind: str | None = None, note: str | None = None
) -> str | None:
	"""Return the Next Hire page of a record, or None if it has none. Candidate mentions open the
	Activity tab at the specified `note`, if given."""
	if not name:
		return None
	if doctype == STAFFING_PLAN:
		return f"{APP_ROUTE}/staffing-plans?open={quote(name, safe='')}"
	if not (folder := PAGE_PATHS.get(doctype)):
		return None
	path = f"{APP_ROUTE}/{folder}/{quote(name, safe='')}"
	if doctype == JOB_APPLICANT and kind == NOTIFICATION_MENTION:
		path += "?tab=activity&activity=notes"
		if note:
			path += f"&note={quote(note, safe='')}"
	return path


def candidate_page(doctype: str, name: str) -> str | None:
	"""One query, so it runs when a notification is saved, not for each row of the sheet."""
	applicant = frappe.db.get_value(doctype, name, "job_applicant")
	if not applicant:
		return None
	path = f"{APP_ROUTE}/candidates/{quote(applicant, safe='')}"
	if doctype == INTERVIEW:
		path += "?" + urlencode({"tab": "interview", "interview": name})
	elif doctype == INTERVIEW_FEEDBACK:
		path += "?tab=evaluation"
	return path
