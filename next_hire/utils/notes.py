"""Notes: Comments the hiring team writes on a record (a candidate, an interview's notes), read
like the Desk form timeline. With frappe_comment_xt, only the notes the user may see, each
with its replies nested."""

from html import unescape

import frappe
from frappe.utils import strip_html
from frappe.utils.html_utils import sanitize_html

from next_hire.utils.constants import COMMENT, COMMENT_NOTE, SYSTEM_MANAGER
from next_hire.utils.integrations import frappe_comment_xt

TEXT_LENGTH = 600
FIELDS = ["name", "creation", "modified", "owner", "content"]


def notes(doctype: str, name: str, limit: int) -> list[dict]:
	"""The record's notes, newest first. The caller checked the user may read the record."""
	filters = {"reference_doctype": doctype, "reference_name": name, "comment_type": COMMENT_NOTE}
	if not frappe_comment_xt.installed():
		rows = frappe.get_all(COMMENT, fields=FIELDS, filters=filters, order_by="creation desc", limit=limit)
		return [note_item(row) for row in rows]

	filters["custom_reply_to"] = ["is", "not set"]
	rows = frappe.get_all(
		COMMENT,
		fields=[*FIELDS, *frappe_comment_xt.REPLY_FIELDS],
		filters=filters,
		order_by="creation desc",
		limit=limit,
	)
	replies = frappe_comment_xt.replies(doctype, name, FIELDS)
	return [note_item(row, replies) for row in frappe_comment_xt.visible(rows)]


def note_item(row, replies: dict[str, list] | None = None) -> dict:
	"""`html` keeps the @mentions. It is sanitized again here, JSON-looking text too, since
	the page shows it as HTML and a row may not have gone through Comment's `validate`."""
	item = {
		"kind": "note",
		"name": row.name,
		"on": row.creation,
		"by": row.owner,
		"text": preview_text(row.content),
		"html": sanitize_html(row.content or "", always_sanitize=True),
		"edited": row.modified > row.creation,
		"can_edit": may_change_note(row.owner),
		"can_delete": may_change_note(row.owner, deleting=True),
	}
	if replies is not None:
		item["replies"] = [note_item(reply, replies) for reply in replies.get(row.name, [])]
	return item


def note_authors(items: list[dict]):
	for item in items:
		yield item["by"]
		yield from note_authors(item.get("replies", []))


def may_change_note(owner: str, deleting: bool = False) -> bool:
	"""Only the writer edits a note, as Desk's `update_comment`. The writer or a System
	Manager deletes it, as the Desk timeline offers."""
	user = frappe.session.user
	if user in (owner, "Administrator"):
		return True
	return deleting and SYSTEM_MANAGER in frappe.get_roles(user)


def preview_text(html: str | None) -> str | None:
	"""Plain text of HTML, cut at TEXT_LENGTH."""
	text = " ".join(unescape(strip_html(html or "")).split())
	if len(text) > TEXT_LENGTH:
		text = text[: TEXT_LENGTH - 1] + "…"
	return text or None
