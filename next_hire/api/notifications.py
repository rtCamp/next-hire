"""The user's own Next Hire notifications. Marking read writes with `db.set_value`, because
Notification Log gives no write permission.
"""

from html import unescape
from urllib.parse import parse_qs, urlsplit

import frappe
from frappe.utils import cint, strip_html

from next_hire.api.candidate import journey_steps
from next_hire.utils import STAGES_FIELD, page_size, user_info
from next_hire.utils.constants import (
	APP_NAME,
	APP_ROUTE,
	COMMENT,
	INTERVIEW_NOTES,
	JOB_APPLICANT,
	JOB_OPENING,
	JOB_OPENING_STAGE,
	NOTIFICATION_LOG,
	NOTIFICATION_MENTION,
	STAGE_LOG,
)
from next_hire.utils.notifications import page_path

MAX_NOTIFICATIONS = 50
QUOTE_LENGTH = 300
TABS = ("all", "unread", "mention")


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_notifications(tab: str = "all", limit: int = 20, offset: int = 0) -> dict:
	"""Newest first, `limit` at a time. `tab` is all, unread or mention."""
	if tab not in TABS:
		frappe.throw(frappe._("Unknown tab {0}").format(tab))
	limit = page_size(limit, MAX_NOTIFICATIONS)
	rows = frappe.get_list(
		NOTIFICATION_LOG,
		fields=[
			"name",
			"type",
			"subject",
			"email_content",
			"document_type",
			"document_name",
			"source_doctype",
			"source_name",
			"from_user",
			"read",
			"creation",
			"link",
		],
		filters=_filters(tab),
		order_by="creation desc",
		limit=limit + 1,
		offset=max(cint(offset), 0),
	)
	has_more = len(rows) > limit
	rows = rows[:limit]
	titles = _titles(rows)
	items = []
	for row in rows:
		title = titles.get((row.document_type, row.document_name), {})
		items.append(
			{
				"name": row.name,
				"type": row.type,
				"read": bool(row.read),
				"on": row.creation,
				"by": row.from_user,
				"doctype": row.document_type,
				"docname": row.document_name,
				"title": title.get("title") or row.document_name,
				"subtitle": title.get("subtitle"),
				"journey": title.get("journey") if row.type == NOTIFICATION_MENTION else None,
				"text": _plain(row.subject),
				"quote": _quote(row.email_content) if row.type == NOTIFICATION_MENTION else None,
				"path": page_path(row.document_type, row.document_name, row.type, _note(row))
				or _app_path(row.link),
				"reply": _is_reply(row),
			}
		)
	return {
		"items": items,
		"has_more": has_more,
		"people": user_info(row.from_user for row in rows),
		"unread": _unread(),
	}


@frappe.whitelist(methods=["GET"])
@frappe.read_only()
def get_unread_count() -> int:
	return _unread()


@frappe.whitelist(methods=["POST"])
def mark_read(names: str | list | None = None, read: int = 1) -> int:
	"""Mark the user's notifications read (or unread with `read=0`). Without `names`, all of
	their unread hiring notifications. Returns the unread count after."""
	if frappe.flags.read_only:
		return _unread()
	filters = {"for_user": frappe.session.user, "app": APP_NAME}
	if names is not None:
		names = frappe.parse_json(names)
		# A list of names only: a dict here would reach the query as a filter.
		if not isinstance(names, list) or not all(isinstance(name, str) for name in names):
			frappe.throw(frappe._("Pass a list of notification names"), frappe.ValidationError)
		if not names:
			return _unread()
		filters["name"] = ["in", names]
	else:
		filters["read"] = 0
	frappe.db.set_value(NOTIFICATION_LOG, filters, "read", 1 if cint(read) else 0, update_modified=False)
	return _unread()


def _note(row) -> str | None:
	return row.source_name if row.source_doctype == COMMENT else _link_note(row.link)


def _link_note(link: str | None) -> str | None:
	"""The `note` in a Next Hire link: frappe_comment_xt's thread notices have no source comment."""
	return parse_qs(urlsplit(link or "").query).get("note", [None])[0]


def _is_reply(row) -> bool:
	"""A frappe_comment_xt "replied in thread" notice: a Mention linked to a note, without a source."""
	return row.type == NOTIFICATION_MENTION and row.source_doctype != COMMENT and bool(_link_note(row.link))


def _app_path(link: str | None) -> str | None:
	"""The Next Hire page of a notice without a record (an export that is ready), from its
	link: the path and query, when the path is in the app."""
	parts = urlsplit(link or "")
	if not parts.path.startswith(f"{APP_ROUTE}/"):
		return None
	return parts.path + (f"?{parts.query}" if parts.query else "")


def _filters(tab: str) -> dict:
	filters = {"for_user": frappe.session.user, "app": APP_NAME}
	if tab == "unread":
		filters["read"] = 0
	elif tab == "mention":
		filters["type"] = NOTIFICATION_MENTION
	return filters


def _unread() -> int:
	return frappe.db.count(NOTIFICATION_LOG, _filters("unread"))


def _titles(rows: list) -> dict[tuple[str, str], dict]:
	"""Title per record, read without permissions: Frappe already wrote it in the subject. Status
	and journey only for candidates the user may read."""
	names = {
		doctype: {row.document_name for row in rows if row.document_type == doctype}
		for doctype in (JOB_APPLICANT, JOB_OPENING)
	}
	applicants = (
		frappe.get_all(
			JOB_APPLICANT,
			fields=[
				"name",
				"applicant_name",
				"job_title",
				"status",
				"custom_nh_stage",
				"custom_nh_stage_since",
			],
			filters={"name": ["in", list(names[JOB_APPLICANT])]},
		)
		if names[JOB_APPLICANT]
		else []
	)
	jobs = {applicant.job_title for applicant in applicants if applicant.job_title} | names[JOB_OPENING]
	job_titles = (
		dict(
			frappe.get_all(
				JOB_OPENING, fields=["name", "job_title"], filters={"name": ["in", list(jobs)]}, as_list=True
			)
		)
		if jobs
		else {}
	)
	# One query each, not one per row: which candidates the user may read (with their
	# permission query, as the lists), and the stages and stage logs of the mentioned ones.
	readable = (
		set(
			frappe.get_list(
				JOB_APPLICANT,
				filters={"name": ["in", list(names[JOB_APPLICANT])]},
				pluck="name",
				limit=len(names[JOB_APPLICANT]),
			)
		)
		if names[JOB_APPLICANT]
		else set()
	)
	mention_names = {
		row.document_name
		for row in rows
		if row.document_type == JOB_APPLICANT and row.type == NOTIFICATION_MENTION
	}
	mentioned = [
		applicant
		for applicant in applicants
		if applicant.name in readable and applicant.name in mention_names
	]
	stages, entered = _journey_data(mentioned)
	titles = {}
	for row in applicants:
		can_read = row.name in readable
		titles[(JOB_APPLICANT, row.name)] = {
			"title": row.applicant_name,
			"subtitle": " · ".join(filter(None, (job_titles.get(row.job_title), row.status)))
			if can_read
			else None,
			"journey": journey_steps(row, stages.get(row.job_title, []), entered.get(row.name, {}))
			if can_read and row.name in mention_names
			else None,
		}
	titles.update({(JOB_OPENING, name): {"title": job_titles.get(name)} for name in names[JOB_OPENING]})
	titles.update(_interview_notes_titles(rows))
	return titles


def _interview_notes_titles(rows: list) -> dict[tuple[str, str], dict]:
	"""The candidate and job of each Interview Notes record, read as the other titles are."""
	names = {row.document_name for row in rows if row.document_type == INTERVIEW_NOTES}
	if not names:
		return {}
	notes = frappe.get_all(
		INTERVIEW_NOTES,
		fields=["name", "job_applicant", "job_opening"],
		filters={"name": ["in", list(names)]},
	)
	applicants = dict(
		frappe.get_all(
			JOB_APPLICANT,
			fields=["name", "applicant_name"],
			filters={"name": ["in", [row.job_applicant for row in notes]]},
			as_list=True,
		)
	)
	jobs = dict(
		frappe.get_all(
			JOB_OPENING,
			fields=["name", "job_title"],
			filters={"name": ["in", [row.job_opening for row in notes if row.job_opening]]},
			as_list=True,
		)
	)
	return {
		(INTERVIEW_NOTES, row.name): {
			"title": applicants.get(row.job_applicant),
			"subtitle": jobs.get(row.job_opening),
		}
		for row in notes
	}


def _journey_data(applicants: list) -> tuple[dict[str, list[str]], dict[str, dict]]:
	"""The stages of the applicants' jobs, in order, and when each applicant last entered
	each stage, in two queries. Read without the doctype permissions, as the Candidate
	page reads them: the applicants were checked."""
	if not applicants:
		return {}, {}
	stages: dict[str, list[str]] = {}
	jobs = list({applicant.job_title for applicant in applicants if applicant.job_title})
	for row in (
		frappe.get_all(
			JOB_OPENING_STAGE,
			fields=["parent", "stage"],
			filters={
				"parent": ["in", jobs],
				"parenttype": JOB_OPENING,
				"parentfield": STAGES_FIELD,
			},
			order_by="parent asc, idx asc",
		)
		if jobs
		else []
	):
		stages.setdefault(row.parent, []).append(row.stage)
	entered: dict[str, dict] = {}
	for row in frappe.get_all(
		STAGE_LOG,
		fields=["applicant", "to_stage", "changed_on"],
		filters={"applicant": ["in", [applicant.name for applicant in applicants]]},
		order_by="changed_on asc",
	):
		entered.setdefault(row.applicant, {})[row.to_stage] = row.changed_on
	return stages, entered


def _plain(html: str | None) -> str:
	return " ".join(unescape(strip_html(html or "")).split())


def _quote(html: str | None) -> str | None:
	text = _plain(html)
	if len(text) > QUOTE_LENGTH:
		text = text[: QUOTE_LENGTH - 1] + "…"
	return text or None
