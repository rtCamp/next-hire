"""Optional frappe_comment_xt integration: replies to notes and comment visibility.

The app stores a reply as a Comment whose `custom_reply_to` is the parent, and hides a comment
from users its `custom_visibility` leaves out. Its `add_comment` override saves replies and
notifies the thread.
"""

import frappe

from next_hire.utils.constants import COMMENT, FRAPPE_COMMENT_XT

REPLY_FIELDS = ("custom_reply_to", "custom_visibility")
MAX_REPLIES = 500


def installed() -> bool:
	return FRAPPE_COMMENT_XT in frappe.get_installed_apps()


def visible(comments: list) -> list:
	"""The comments the session user may see, by the app's visibility rules."""
	from frappe_comment_xt.helpers.comment import filter_comments_by_visibility

	return filter_comments_by_visibility(comments, frappe.session.user)


def replies(doctype: str, name: str, fields: list[str]) -> dict[str, list]:
	"""The visible replies on a document, oldest first, by the comment they answer."""
	rows = frappe.get_all(
		COMMENT,
		fields=[*fields, *REPLY_FIELDS],
		filters={
			"reference_doctype": doctype,
			"reference_name": name,
			"custom_reply_to": ["is", "set"],
		},
		order_by="creation asc",
		limit=MAX_REPLIES,
	)
	by_parent: dict[str, list] = {}
	for row in visible(rows):
		by_parent.setdefault(row.custom_reply_to, []).append(row)
	return by_parent


def thread(doctype: str, name: str, comment: str) -> list[str]:
	"""The replies under a comment on a document, at every depth. The document filter uses the
	Comment reference index: `custom_reply_to` has none."""
	found, parents = [], [comment]
	while parents:
		parents = frappe.get_all(
			COMMENT,
			filters={
				"reference_doctype": doctype,
				"reference_name": name,
				"custom_reply_to": ["in", parents],
			},
			pluck="name",
		)
		found += parents
	return found


def set_mentions(doc) -> None:
	"""Keep the app's mention rows in step with an edit, as its own `update_comment` does."""
	from frappe_comment_xt.helpers.comment import get_mention_user

	doc.set("custom_mentions", get_mention_user(doc.content))
