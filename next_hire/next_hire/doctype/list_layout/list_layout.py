# Copyright (c) 2026, rtCamp and contributors
# For license information, please see license.txt

import json
import re

import frappe
from frappe import _
from frappe.model.document import Document

from next_hire.utils import plain_text
from next_hire.utils.constants import LAYOUT_PAGES

MAX_TITLE = 60
# A layout keeps a few URL keys and the table columns; this stops a pasted blob.
MAX_JSON = 8000
MAX_COLUMNS = 40
WIDTH = re.compile(r"^\d{1,4}px$")


class ListLayout(Document):
	def validate(self):
		if self.page not in LAYOUT_PAGES:
			frappe.throw(_("Unknown page {0}").format(self.page))
		frappe.has_permission(LAYOUT_PAGES[self.page], "read", throw=True)
		self.title = (plain_text(self.title) or "").strip()[:MAX_TITLE]
		if not self.title:
			frappe.throw(_("Give the layout a name"))
		self.query = _valid_query(self.query)
		self.columns = _valid_columns(self.columns)


def _load(value):
	if isinstance(value, str):
		if len(value) > MAX_JSON:
			frappe.throw(_("The layout is too large to save"))
		try:
			return frappe.parse_json(value) if value else None
		except ValueError:
			frappe.throw(_("The layout could not be read"))
	return value


def _valid_query(value) -> str:
	query = _load(value) or {}
	if not isinstance(query, dict) or not all(
		isinstance(key, str) and isinstance(item, str) for key, item in query.items()
	):
		frappe.throw(_("The layout's filters could not be read"))
	return json.dumps(query)


def _valid_columns(value) -> str:
	columns = _load(value) or []
	if (
		not isinstance(columns, list)
		or len(columns) > MAX_COLUMNS
		or not all(
			isinstance(column, dict)
			and isinstance(column.get("key"), str)
			and (column.get("width") is None or WIDTH.match(str(column["width"])))
			for column in columns
		)
	):
		frappe.throw(_("The layout's columns could not be read"))
	return json.dumps([{"key": column["key"], "width": column.get("width")} for column in columns])
