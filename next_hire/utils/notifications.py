"""In-app notifications: Frappe's Notification Log, read in Next Hire for hiring records.

The sheet (`api.notifications`) shows only Next Hire's own notifications: rows whose `app`
is Next Hire, as Helpdesk scopes its own panel. Today that is an @mention in a note on a
hiring record, which also links to its Next Hire page, so its email and the Desk bell
open the candidate or the job. Frappe's assignments, shares and alerts are left as Frappe
made them. A notification Next Hire creates later sets `app` and `link` itself.
"""

from urllib.parse import quote

from frappe.utils import get_url

from next_hire.utils.constants import (
	APP_NAME,
	APP_ROUTE,
	HIRING_DOCTYPES,
	JOB_APPLICANT,
	JOB_OFFER,
	JOB_OPENING,
	NOTIFICATION_MENTION,
)
from next_hire.utils.integrations.frappe_appointment import without_default_port

PAGE_PATHS = {JOB_APPLICANT: "candidates", JOB_OPENING: "jobs", JOB_OFFER: "offers"}


def set_page_link(doc, method=None) -> None:
	"""Notification Log `before_insert`: a mention on a hiring record is Next Hire's (Frappe's
	own `before_insert` set the doctype's app, hrms, first), and a mention on a candidate or
	a job links to its page, in place of the Desk form link Frappe sets. Other kinds stay
	as Frappe made them."""
	if doc.type != NOTIFICATION_MENTION or doc.document_type not in HIRING_DOCTYPES:
		return
	doc.app = APP_NAME
	if path := page_path(doc.document_type, doc.document_name, doc.type):
		doc.link = without_default_port(get_url(path))


def page_path(doctype: str | None, name: str | None, kind: str | None = None) -> str | None:
	"""The Next Hire page of a record, or None for a doctype without one. A mention on a
	candidate opens the Activity tab, where the note is."""
	if not (name and (folder := PAGE_PATHS.get(doctype))):
		return None
	path = f"{APP_ROUTE}/{folder}/{quote(name, safe='')}"
	if doctype == JOB_APPLICANT and kind == NOTIFICATION_MENTION:
		path += "?tab=activity"
	return path
